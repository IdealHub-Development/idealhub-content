#!/usr/bin/env node
/** Diagnose what happens when Chrome navigates to the estamp-services URL. */
const PORT = 9222;
const HOST = `http://127.0.0.1:${PORT}`;
const TARGET = process.argv[2] || 'https://www.idealhub.com/estamp-services';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.events = []; }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', () => rej(new Error('WS error')), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id != null && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method) this.events.push(msg);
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

async function main() {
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
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

  const nav = await cdp.send('Page.navigate', { url: TARGET });
  console.log('navigate result:', JSON.stringify(nav));
  await sleep(6000);

  const state = await cdp.eval(`({href: location.href, title: document.title, h1: (document.querySelector('h1')||{}).innerText || null})`);
  console.log('final state:', JSON.stringify(state, null, 2));

  // Network: main document requests + redirects
  const docs = cdp.events
    .filter(e => e.method === 'Network.requestWillBeSent' && e.params.type === 'Document')
    .map(e => ({ url: e.params.request.url, redirect: e.params.redirectResponse ? { status: e.params.redirectResponse.status, location: e.params.redirectResponse.headers.location || e.params.redirectResponse.headers.Location } : null }));
  console.log('document requests:', JSON.stringify(docs, null, 2));

  const responses = cdp.events
    .filter(e => e.method === 'Network.responseReceived' && e.params.type === 'Document')
    .map(e => ({ url: e.params.response.url, status: e.params.response.status, fromDiskCache: e.params.response.fromDiskCache }));
  console.log('document responses:', JSON.stringify(responses, null, 2));

  cdp.close();
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
