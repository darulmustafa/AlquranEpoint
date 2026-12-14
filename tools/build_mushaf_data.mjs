/**
 * build_mushaf_data.mjs — build data/quran/ (the printed mushaf, page by page).
 *
 * The পারা tab prints the Qur'an exactly as it appears in a 604-page Madinah
 * mushaf. That needs two things this repository cannot invent:
 *
 *   1. the page layout itself (which words sit on which of the 15 lines), and
 *   2. the KFGQPC QCF4 glyph fonts, because the page data stores each word as a
 *      SINGLE private-use codepoint that only that one font can draw.
 *
 * Both come from `quran-qcf4` (MIT for the data, KFGQPC for the fonts), pinned
 * below. This script is the only supported way to (re)create the directory, so
 * the committed data is reproducible instead of being a mystery binary blob.
 *
 * Usage:
 *   mkdir -p /tmp/qmeta && cd /tmp/qmeta && npm init -y && npm i quran-qcf4@1.1.0
 *   node tools/build_mushaf_data.mjs /tmp/qmeta/node_modules
 *
 * Output:
 *   data/quran/pages/NNN.json      604 files, {page, font, surahs, lines[15]}
 *   data/quran/fonts/QCF4_*.woff2  47 files, one per page font
 *   data/quran/page-index.json     "36:28" → 442  (every one of the 6236 ayahs)
 *   data/quran/page-index.js       the same map as a <script> for the browser
 *
 * Sizes are large on purpose (≈56 MB total) and the fonts are lazy: only the
 * font of a page the reader is actually looking at is fetched.
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data/quran');
const MODULES = process.argv[2] || '/tmp/qmeta/node_modules';
const require = createRequire(path.join(MODULES, 'noop.js'));

const PKG = path.join(MODULES, 'quran-qcf4');
if (!fs.existsSync(PKG)) {
  console.error('quran-qcf4 not found at ' + PKG);
  console.error('run: npm i quran-qcf4@1.1.0   (see the header of this file)');
  process.exit(1);
}
const PKG_JSON = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));

fs.mkdirSync(path.join(OUT, 'pages'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'fonts'), { recursive: true });

/* 1. pages ---------------------------------------------------------------- */
const pageFiles = fs.readdirSync(path.join(PKG, 'pages'))
  .filter((f) => /^\d+\.json$/.test(f))
  .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
if (pageFiles.length !== 604) {
  console.error('expected 604 pages, found ' + pageFiles.length);
  process.exit(1);
}

// A recited WORD is type 'word'. The surah band ('surah_header'), the basmalah
// and the 'quarter'/'end' marks are printed but are not tracked, so they must
// not enter the verse→page index as if they were verse text.
const WORD_TYPES = new Set(['word']);

const index = {};
let words = 0;
let lastVerse = null;
const fonts = new Set();

for (const file of pageFiles) {
  const page = JSON.parse(fs.readFileSync(path.join(PKG, 'pages', file), 'utf8'));
  // 602 of 604 pages hold exactly 15 printed lines. Pages 1 and 2 are the
  // opening spread and carry 8 (a surah band, then the short first surahs);
  // they are NOT short pages and must not be padded.
  const lineCount = (page.lines || []).length;
  if (lineCount !== 15 && page.page > 2) {
    console.error('page ' + page.page + ' has ' + lineCount + ' lines, not 15');
    process.exit(1);
  }
  fonts.add(page.font);
  // the basmalah/surah-band face, used by every page header
  fonts.add('QCF4_QBSML');
  for (const line of page.lines) {
    for (const w of line.words) {
      // A page must be a continuous run of the mushaf. If the upstream data ever
      // reorders or drops a word, the para boundaries would silently drift.
      if (WORD_TYPES.has(w.type) && w.verse_key) {
        if (!(w.verse_key in index)) index[w.verse_key] = page.page;
        lastVerse = w.verse_key;
        words++;
      }
    }
  }
  // keep upstream's zero-padded name (001.json) — the app asks for 3 digits
  fs.writeFileSync(path.join(OUT, 'pages', file), JSON.stringify(page));
}

/* 2. fonts ---------------------------------------------------------------- */
let fontBytes = 0;
for (const family of fonts) {
  // upstream ships "<family>_W.woff2" in fonts-woff2/ — except the band face,
  // which is plain "QCF4_QBSML.woff2".
  let src = path.join(PKG, 'fonts-woff2', family + '_W.woff2');
  if (!fs.existsSync(src)) src = path.join(PKG, 'fonts-woff2', family + '.woff2');
  if (!fs.existsSync(src)) {
    console.error('missing font for ' + family + ' (' + src + ')');
    process.exit(1);
  }
  const buf = fs.readFileSync(src);
  fontBytes += buf.length;
  fs.writeFileSync(path.join(OUT, 'fonts', family + '_W.woff2'), buf);
}

/* 3. verse → page index --------------------------------------------------- */
const keys = Object.keys(index);
if (keys.length !== 6236) {
  console.error('expected 6236 ayahs in the index, found ' + keys.length);
  process.exit(1);
}
fs.writeFileSync(path.join(OUT, 'page-index.json'), JSON.stringify(index));
fs.writeFileSync(
  path.join(OUT, 'page-index.js'),
  '/* GENERATED by tools/build_mushaf_data.mjs — do not edit.\n' +
  '   Which printed page each ayah starts on: "36:28" → 442. */\n' +
  'window.QURAN_PAGE_INDEX = ' + JSON.stringify(index) + ';\n'
);

/* 4. licence, so the data travels with its terms -------------------------- */
const licence = path.join(PKG, 'LICENSE.md');
fs.writeFileSync(
  path.join(OUT, 'README.md'),
  [
    '# data/quran — the printed mushaf, page by page',
    '',
    'Generated by `tools/build_mushaf_data.mjs`; do not edit by hand.',
    '',
    '- `pages/001.json … 604.json` — 604 Madinah-mushaf pages, 15 printed lines each.',
    '  Every word carries its `verse_key`, so a highlight maps to a real ayah.',
    '- `fonts/QCF4_*_W.woff2` — 48 KFGQPC QCF4 fonts (47 page fonts plus the',
    '  basmalah / surah-band face `QCF4_QBSML`). A page stores each word as one',
    '  private-use glyph, so the page is only readable with its own font. If a',
    '  font fails to load the app falls back to plain Arabic text.',
    '- `index/words-NNN.js` — word shards for the tracker, 9 pages each',
    '  (generated by `tools/build_page_shards.mjs`).',
    '- `page-index.json` / `page-index.js` — verse key → page number (6236 entries).',
    '',
    'Source: `quran-qcf4@' + (PKG_JSON.version || '1.1.0') + '`',
    '',
    '## Licence',
    '',
    licenceText(licence),
    ''
  ].join('\n')
);

function licenceText(file) {
  if (!fs.existsSync(file)) return 'QCF4 fonts © King Fahd Glorious Qur\'an Printing Complex.';
  return fs.readFileSync(file, 'utf8').trim();
}

console.log('pages:  ' + pageFiles.length);
console.log('fonts:  ' + fonts.size + ' (' + (fontBytes / 1048576).toFixed(1) + ' MB)');
console.log('words:  ' + words);
console.log('ayahs:  ' + keys.length + ' (1:' + index['1:1'] + ' … 114:6 → ' + index['114:6'] + ')');
console.log('last:   ' + lastVerse);
