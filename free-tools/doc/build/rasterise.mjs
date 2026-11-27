/**
 * Rasterises the merged PDFs so the final files can be eyeballed page by page.
 * Usage: node rasterise.mjs [scale]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pdf } from 'pdf-to-img';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOC = path.resolve(HERE, '..');
const OUT = path.join(HERE, 'out', 'pdf-pages');
const scale = Number(process.argv[2] || 1.5);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const [code, suffix] of [['en', 'en'], ['ms', 'my'], ['zh', 'cn']]) {
  const file = path.join(DOC, `defect-check-guide-${suffix}.pdf`);
  const doc = await pdf(fs.readFileSync(file), { scale });
  let i = 0;
  for await (const page of doc) {
    i++;
    fs.writeFileSync(path.join(OUT, `${code}-p${i}.png`), page);
  }
  console.log(`${code}: ${i} pages rasterised at ${scale}x`);
}
console.log(`-> ${path.relative(process.cwd(), OUT)}`);
