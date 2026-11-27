# Defect-check PDF build

Merges the Figma frame exports for the *New Condo Defect Check* lead magnet into
the three published files:

| output | source frames (Figma page "Renovation Page") |
| --- | --- |
| `../defect-check-guide-en.pdf` | `checklist-page-1..4`, `checklist-page-defect-examples` |
| `../defect-check-guide-my.pdf` | `checklist-bm-1..4`, `checklist-bm-defect-examples` |
| `../defect-check-guide-cn.pdf` | `checklist-cn-1..4`, `checklist-cn-defect-examples` |

Figma has a native **Export → PDF** for a frame selection, which is what these
files come from: real vector PDFs, fonts embedded, text kept searchable through
`/ToUnicode` maps. Each frame exports as one single-page PDF at `794 x 1123 pt`
(the Figma frame size, which is what the live site has always served).

## Regenerating after a Figma change

1. In Figma select the 5 frames of one language and export them as PDF, then the
   next language, then the last one — 15 files in total, e.g. into `Downloads`.
2. Merge them:

   ```sh
   npm install                 # pdf-lib
   node merge-figma.mjs --in "C:/Users/William/Downloads"
   ```

The script groups the files by language (`-bm-` / `-cn-` / no marker = English),
orders them by frame number (`*-defect-examples` = page 5), merges with pdf-lib
and then **verifies** the result: it re-reads each written PDF, decodes every
page's content stream and checks it is byte-identical to the source frame it was
copied from. It refuses to write anything unless all three languages have
exactly 5 pages.

Useful flags:

| flag | effect |
| --- | --- |
| `--dry-run` | report and verify without writing |
| `--files a.pdf b.pdf …` | use explicit files instead of scanning a folder |
| `--a4` | rescale pages to true A4 (`595.28 x 841.89 pt`) instead of the native `794 x 1123 pt` |

The merge also accepts a single PDF holding all 15 frames (canvas order
EN 1-5, BM 1-5, CN 1-5) or three 5-page PDFs, one per language.

## Checking the result

```sh
node rasterise.mjs 1.4          # -> out/pdf-pages/{en,ms,zh}-p{1..5}.png
```

Renders each page of the three published PDFs to PNG so they can be compared
against the Figma frames page by page.

## Known content issues in the source frames

These are reproduced faithfully because the PDFs are a straight merge of the
Figma export — they need fixing in Figma, then re-export:

- **BM page 2** — "Kemasan Cat" and "Kesan Air" are each listed twice in a row
  (rows 6-9); the EN set also has a "Levelness" check that BM does not.
- **ZH page 3** — "玃璃" should be "玻璃" (in the Bedrooms section).
- **Copyright years** — BM p1 and BM p5, and ZH p1 and ZH p5, still read
  "© 2025", while the other pages read "© 2026". BM p1 is also still in English
  ("All rights reserved. For personal use only.").
- **Cross-language parity** — EN has 6 bathroom checks and 4 balcony checks, BM
  has 4 and 3, ZH has 6 and 3; the Chinese p4 puts the Golden Rule and Notes
  before the "how to report" section, EN/BM put it after.
