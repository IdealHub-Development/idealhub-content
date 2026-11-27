#!/usr/bin/env node
/**
 * SEO audit of a live page via Chrome CDP (port 9222).
 *   node seo-audit.mjs [url]
 */
const PORT = Number(process.env.CDP_PORT || 9222);
const HOST = `http://127.0.0.1:${PORT}`;
const URL_TO_CHECK = process.argv[2] || 'https://www.idealhub.com/estamp-services';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', () => rej(new Error('WS error ' + this.wsUrl)), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id != null && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
    });
    return this;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout ' + method)); } }, 60000);
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch {} }
}

async function openPage(url) {
  const version = await (await fetch(`${HOST}/json/version`)).json();
  const browser = await new CDP(version.webSocketDebuggerUrl).connect();
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', background: false });
  browser.close();
  let page;
  for (let i = 0; i < 40; i++) {
    await sleep(300);
    page = (await (await fetch(`${HOST}/json/list`)).json()).find((t) => t.id === targetId);
    if (page?.webSocketDebuggerUrl) break;
  }
  const cdp = await new CDP(page.webSocketDebuggerUrl).connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Page.navigate', { url });
  await sleep(5000); // let it render (SPA / hydration)
  return cdp;
}

const AUDIT_JS = `(() => {
  const clean = s => (s || '').replace(/\\s+/g, ' ').trim();
  const q = s => document.querySelector(s);
  const qa = s => [...document.querySelectorAll(s)];
  const meta = name => {
    let el = q('meta[name="' + name + '"]') || q('meta[property="' + name + '"]') || q('meta[name="' + name.toLowerCase() + '"]');
    return el ? el.getAttribute('content') : null;
  };
  const out = {};

  out.url = location.href;
  out.title = document.title;
  out.titleLength = document.title.length;
  out.metaDescription = meta('description');
  out.metaDescriptionLength = out.metaDescription ? out.metaDescription.length : 0;
  out.robotsMeta = meta('robots');
  out.charset = (q('meta[charset]') || {}).getAttribute ? q('meta[charset]').getAttribute('charset') : null;
  out.viewport = meta('viewport');
  out.canonical = (q('link[rel="canonical"]') || {}).href || null;
  out.hreflang = qa('link[rel="alternate"][hreflang]').map(l => ({ lang: l.hreflang, href: l.href }));
  out.prevNext = { prev: (q('link[rel="prev"]')||{}).href || null, next: (q('link[rel="next"]')||{}).href || null };

  // Open Graph
  out.og = {};
  qa('meta[property^="og:"]').forEach(m => { out.og[m.getAttribute('property')] = m.getAttribute('content'); });
  // Twitter
  out.twitter = {};
  qa('meta[name^="twitter:"]').forEach(m => { out.twitter[m.getAttribute('name')] = m.getAttribute('content'); });

  // Headings
  const heads = [];
  for (let i = 1; i <= 6; i++) qa('h' + i).forEach(h => heads.push({ level: i, text: clean(h.innerText).slice(0, 120) }));
  out.headings = heads;
  out.headingCounts = { h1: qa('h1').length, h2: qa('h2').length, h3: qa('h3').length };

  // Structured data
  out.jsonLd = [];
  qa('script[type="application/ld+json"]').forEach(s => {
    try { out.jsonLd.push(JSON.parse(s.textContent)); } catch (e) { out.jsonLd.push({ parseError: String(e).slice(0,100), raw: s.textContent.slice(0, 200) }); }
  });
  out.microdata = qa('[itemscope]').length;

  // Images
  const imgs = qa('img');
  out.images = { total: imgs.length, missingAlt: imgs.filter(i => !i.hasAttribute('alt')).length,
    emptyAlt: imgs.filter(i => i.hasAttribute('alt') && i.getAttribute('alt').trim() === '').length,
    lazy: imgs.filter(i => i.loading === 'lazy').length,
    noDimensions: imgs.filter(i => !i.getAttribute('width') || !i.getAttribute('height')).length,
    samples: imgs.filter(i => !i.hasAttribute('alt')).slice(0, 8).map(i => (i.currentSrc || i.src || '').slice(0, 120)) };

  // Links
  const links = qa('a[href]');
  const abs = a => { try { return new URL(a.getAttribute('href'), location.href); } catch { return null; } };
  const parsed = links.map(abs).filter(Boolean);
  out.links = {
    total: links.length,
    internal: parsed.filter(u => u.host === location.host).length,
    external: parsed.filter(u => u.host !== location.host).length,
    noFollow: qa('a[rel~="nofollow"]').length,
    emptyHref: links.filter(a => !a.getAttribute('href') || a.getAttribute('href') === '#' || a.getAttribute('href').startsWith('javascript')).length,
    hashOnly: links.filter(a => (a.getAttribute('href') || '').startsWith('#')).length,
    targetBlankNoNoopener: qa('a[target="_blank"]:not([rel*="noopener"]):not([rel*="noreferrer"])').length
  };

  // Content volume
  out.wordCount = clean(document.body.innerText).split(/\\s+/).filter(Boolean).length;
  out.textLength = clean(document.body.innerText).length;

  // Schema-ish / misc
  out.lang = document.documentElement.lang || null;
  out.doctype = '<!DOCTYPE ' + (document.doctype ? document.doctype.name : '?') + '>';
  out.charsetFromHeader = document.characterSet;
  out.amp = !!q('link[rel="amphtml"]');
  out.permalink = !!q('link[rel="permalink"]');

  // i18n / indexability hints
  out.metaGooglebot = meta('googlebot') || meta('Googlebot');

  // Anchor text quality
  out.emptyAnchorText = qa('a').filter(a => !clean(a.innerText) && !a.querySelector('img[alt],svg title')).length;

  // Fetch all performance entries
  const nav = performance.getEntriesByType('navigation')[0];
  if (nav) out.performance = {
    ttfb: Math.round(nav.responseStart - nav.requestStart),
    domContentLoaded: Math.round(nav.domContentLoadedEventEnd),
    loadEvent: Math.round(nav.loadEventEnd),
    transferSize: nav.transferSize,
    protocol: nav.nextHopProtocol
  };
  const res = performance.getEntriesByType('resource');
  out.resources = {
    count: res.length,
    js: res.filter(r => /\\.js(\\?|$)/.test(r.name) || r.initiatorType === 'script').length,
    css: res.filter(r => /\\.css(\\?|$)/.test(r.name) || r.initiatorType === 'link').length,
    images: res.filter(r => r.initiatorType === 'img').length,
    totalTransferKB: Math.round(res.reduce((s, r) => s + (r.transferSize || 0), 0) / 1024)
  };

  return out;
})()`;

async function main() {
  const cdp = await openPage(URL_TO_CHECK);
  const audit = await cdp.eval(AUDIT_JS);

  // Network-level checks: status, redirects, headers for the main doc
  const navEntries = await cdp.eval(`performance.getEntriesByType('navigation').map(n => ({name:n.name, type:n.type}))`);

  // Check for noindex in raw HTML served (in case SPA strips it)
  const rawHtmlHead = await cdp.eval(`fetch(location.href).then(r => r.text()).then(t => {
    const head = (t.match(/<head[\\s\\S]*?<\\/head>/i) || [''])[0];
    return {
      noindexRaw: /meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(head) || /meta[^>]+content=["'][^"']*noindex[^"']*["'][^>]+name=["']robots/i.test(head),
      charsetRaw: (head.match(/<meta[^>]+charset=[^>]+>/i) || [null])[0],
      h1CountRaw: (t.match(/<h1[\\s>]/gi) || []).length,
      titleRaw: (head.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i) || [null, null])[1],
      descRaw: (head.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) || [null, null])[1],
      canonicalRaw: (head.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i) || [null, null])[1],
      ogImage: (head.match(/property=["']og:image["'][^>]+content=["']([^"']*)["']/i) || [null, null])[1],
      langRaw: (t.match(/<html[^>]+lang=["']([^"']*)["']/i) || [null, null])[1],
      prerender: /prerender|next-.*head|__NEXT_DATA__|self\\.__next_f/.test(t) ? 'yes' : 'no'
    };
  })`);

  console.log(JSON.stringify({ audit, rawHead: rawHtmlHead, navEntries }, null, 2));
  cdp.close();
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
