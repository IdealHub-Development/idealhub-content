/**
 * Merges Figma-exported checklist PDFs into the three published free-tool files.
 *
 * Handles the shapes a Figma PDF-export plugin can produce:
 *   - 15 single-frame PDFs            (checklist-page-1.pdf, checklist-bm-3.pdf, ...)
 *   - 3 multi-page PDFs, one per lang (en.pdf with 5 pages, ...)
 *   - 1 multi-page PDF with all 15    (page/frame order: EN 1-5, BM 1-5, CN 1-5)
 *
 * Outputs: ../../defect-check-guide-{en,my,cn}.pdf
 *
 * Usage:
 *   node merge-figma.mjs --in "C:/Users/William/Downloads"
 *   node merge-figma.mjs --files a.pdf b.pdf c.pdf
 *   node merge-figma.mjs --in <dir> --keep-size      # keep 794x1123pt instead of A4
 *   node merge-figma.mjs --in <dir> --dry-run
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOC = path.resolve(HERE, '..');
const A4 = { w: 595.28, h: 841.89 };
const SUFFIX = { en: 'en', ms: 'my', zh: 'cn' };
const LABEL = { en: 'English', ms: 'Bahasa Malaysia', zh: '中文' };

const argv = process.argv.slice(2);
const arg = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : i >= 0 ? true : dflt;
};
const keepSize = !argv.includes('--a4');
const dryRun = argv.includes('--dry-run');
const filesFlagIdx = argv.indexOf('--files');
const explicitFiles = filesFlagIdx >= 0 ? argv.slice(filesFlagIdx + 1).filter((a) => !a.startsWith('--')) : null;
const inDir = explicitFiles ? null : String(arg('in', 'C:/Users/William/Downloads'));

// ------------------------------------------------------------------ lightweight pdf reader (for page fingerprints)
function readPdf(input) {
  const buf = Buffer.isBuffer(input) ? input : input instanceof Uint8Array ? Buffer.from(input) : fs.readFileSync(input);
  const s = buf.toString('latin1');
  const objs = new Map();
  for (const m of s.matchAll(/(\d+)\s+0\s+obj\b([\s\S]*?)\bendobj/g)) objs.set(Number(m[1]), m[2]);
  const pages = [];
  for (const [num, body] of objs) {
    if (!/\/Type\s*\/Page[^s]/.test(body)) continue;
    const box = (body.match(/\/MediaBox\s*\[([^\]]*)\]/) || [])[1] || '';
    const refs = [];
    const one = (body.match(/\/Contents\s+(\d+)\s+0\s+R/) || [])[1];
    if (one) refs.push(Number(one));
    const many = (body.match(/\/Contents\s*\[([^\]]*)\]/) || [])[1];
    if (many) for (const r of many.matchAll(/(\d+)\s+0\s+R/g)) refs.push(Number(r[1]));
    const chunks = [];
    for (const r of refs) {
      const o = objs.get(r) || '';
      const i = o.indexOf('stream');
      if (i < 0) continue;
      let st = i + 6;
      if (o[st] === '\r') st++;
      if (o[st] === '\n') st++;
      let raw = Buffer.from(o.slice(st, o.lastIndexOf('endstream')), 'latin1');
      while (raw.length && (raw[raw.length - 1] === 0x0a || raw[raw.length - 1] === 0x0d)) raw = raw.subarray(0, -1);
      try {
        chunks.push(/FlateDecode/.test(o.slice(0, i)) ? zlib.inflateSync(raw) : raw);
      } catch {
        chunks.push(raw);
      }
    }
    const mb = box.match(/(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/);
    const size = { w: mb ? Number(mb[3]) : 0, h: mb ? Number(mb[4]) : 0 };
    pages.push({
      size,
      fingerprint: crypto.createHash('sha256').update(Buffer.concat(chunks)).digest('hex').slice(0, 16),
    });
  }
  return { pages, objectCount: objs.size };
}

// ------------------------------------------------------------------ discover inputs
function detectLang(name, parent) {
  const n = `${parent}/${name}`.toLowerCase();
  if (/[\-_/ ](bm|ms|malay|my)\b|bahasa/.test(n)) return 'ms';
  if (/[\-_/ ](cn|zh|chi|chinese|sc)\b|中文/.test(n)) return 'zh';
  if (/\ben\b|eng|english/.test(n)) return 'en';
  if (/bm/.test(n)) return 'ms';
  if (/cn|zh/.test(n)) return 'zh';
  return 'en'; // "checklist-page-N.pdf" style names are the English set
}

function pageIndex(name) {
  if (/defect|example/i.test(name)) return 5;
  const m = name.match(/(\d+)(?!.*\d)/);
  return m ? Number(m[1]) : null;
}

const candidateFiles = explicitFiles
  ? explicitFiles.map((f) => path.resolve(f))
  : fs
      .readdirSync(inDir, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.pdf$/i.test(e.name))
      .filter((e) => /checklist|defect|page|bm|cn|\ben\b/i.test(e.name) || Date.now() - fs.statSync(path.join(inDir, e.name)).mtimeMs < 60 * 60 * 1000)
      .map((e) => path.join(inDir, e.name));

if (!candidateFiles.length) {
  console.error(explicitFiles ? 'no such files' : `no recent checklist PDFs found in ${inDir}`);
  process.exit(2);
}

console.log(`reading ${candidateFiles.length} candidate file(s):`);
const sources = candidateFiles.map((f) => {
  const { pages } = readPdf(f);
  const lang = detectLang(path.basename(f), path.basename(path.dirname(f)));
  console.log(`  ${path.basename(f)}  pages=${pages.length}  lang=${lang}${path.dirname(f) !== inDir ? `  (${path.basename(path.dirname(f))}/)` : ''}`);
  return { file: f, name: path.basename(f), lang, pages, size: fs.statSync(f).size };
});

// ------------------------------------------------------------------ assemble groups
const groups = { en: [], ms: [], zh: [] };
const totalPages = sources.reduce((a, s) => a + s.pages.length, 0);

if (totalPages === 15 && sources.length === 1) {
  // one export containing every frame, in canvas order
  const all = sources[0];
  const order = ['en', 'ms', 'zh'];
  order.forEach((lang, gi) => {
    for (let i = 0; i < 5; i++) groups[lang].push({ src: all.file, page: gi * 5 + i });
  });
  console.log('\nlayout: single 15-page export -> EN 1-5, BM 1-5, CN 1-5');
} else {
  for (const s of sources) {
    if (s.pages.length === 1) {
      const idx = pageIndex(s.name);
      if (!idx) {
        console.error(`! cannot tell which checklist page ${s.name} is`);
        process.exit(2);
      }
      groups[s.lang].push({ src: s.file, page: 0, idx });
    } else {
      s.pages.forEach((_, i) => groups[s.lang].push({ src: s.file, page: i, idx: i + 1 }));
    }
  }
  for (const lang of Object.keys(groups)) groups[lang].sort((a, b) => a.idx - b.idx);
}

let ok = true;
for (const [lang, list] of Object.entries(groups)) {
  const idx = list.map((e) => e.idx).join(',');
  console.log(`${LABEL[lang].padEnd(16)} ${list.length} page(s) -> [${idx}]`);
  if (list.length !== 5) ok = false;
}
if (!ok) {
  console.error('\n!! expected 5 pages for every language — nothing written.');
  console.error('   Export the 5 frames of each language (checklist-page-1..4 + defect-examples,');
  console.error('   checklist-bm-1..4 + checklist-bm-defect-examples, checklist-cn-1..4 + checklist-cn-defect-examples).');
  process.exit(1);
}

// ------------------------------------------------------------------ merge
const expected = {};
for (const [lang, list] of Object.entries(groups)) {
  expected[lang] = await Promise.all(
    list.map(async (e) => {
      const { pages } = readPdf(e.src);
      return pages[e.page];
    })
  );
}

for (const lang of ['en', 'ms', 'zh']) {
  const out = await PDFDocument.create();
  out.setTitle('The Ultimate New Condo Defect Check Guide');
  out.setAuthor('IdealHub');
  out.setSubject('Free DIY property defect checklist');
  for (const e of groups[lang]) {
    const src = await PDFDocument.load(fs.readFileSync(e.src), { ignoreEncryption: true });
    const [copied] = await out.copyPages(src, [e.page]);
    if (!keepSize) {
      const { width, height } = copied.getSize();
      const scale = Math.min(A4.w / width, A4.h / height);
      if (Math.abs(scale - 1) > 0.001) {
        copied.scaleContent(scale, scale);
        copied.setSize(width * scale, height * scale);
      }
    }
    out.addPage(copied);
  }
  // keep classic (non-object-stream) layout: matches the Figma exports and keeps
  // the page objects inspectable by simple tooling
  const bytes = await out.save({ useObjectStreams: false });
  const target = path.join(DOC, `defect-check-guide-${SUFFIX[lang]}.pdf`);
  if (!dryRun) fs.writeFileSync(target, bytes);
  const check = readPdf(bytes);
  const good =
    check.pages.length === 5 &&
    check.pages.every((p, i) => p.fingerprint === expected[lang][i].fingerprint);
  console.log(
    `${LABEL[lang].padEnd(16)}: ${dryRun ? 'would write' : 'wrote'} ${path.basename(target)}  ${(bytes.length / 1024).toFixed(0)} KB  ` +
      `pages=${check.pages.length}  size=${check.pages[0].size.w.toFixed(1)}x${check.pages[0].size.h.toFixed(1)}pt  ` +
      `content-order ${good ? 'verified ✓' : 'MISMATCH ✗'}` +
      (check.pages.length && check.pages[0].fingerprint !== expected[lang][0].fingerprint && !good
        ? `\n    page0 src=${expected[lang][0].fingerprint} out=${check.pages[0].fingerprint}`
        : '')
  );
  if (!good) process.exitCode = 1;
}
