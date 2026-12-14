/**
 * build_page_shards.mjs — split every mushaf page into WORD SHARDS.
 *
 * Why this exists. A page is printed as 15 lines of fixed glyphs; the page JSON
 * is what draws it. But the tracker needs the *words* of a whole para before
 * the reader starts, and that is 519–2522 words. Downloading 20 pages just to
 * start listening costs seconds on a classroom phone.
 *
 * A shard is 9 pages of words only — no font metadata, no line numbers:
 *
 *   data/quran/index/words-NNN.js   window.QURAN_WORDS_NNN =
 *     { pages:[[ [text, verseKey, page], … ], …] }
 *
 * That is ~40 KB gzipped per 9 pages, and it is a plain <script>, so it loads
 * from file:// too (no fetch, no CORS). The page JSONs stay exactly as they
 * were; the reader paints from them and takes the spoken text from the shard.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IN = path.join(ROOT, 'data/quran/pages');
const OUT = path.join(ROOT, 'data/quran/index');
const PER_SHARD = 9;

fs.mkdirSync(OUT, { recursive: true });
const files = fs.readdirSync(IN).filter((f) => /^\d+\.json$/.test(f)).sort();
if (files.length !== 604) {
  console.error('expected 604 pages, found ' + files.length);
  process.exit(1);
}

let shard = null;
let shardNo = 0;
let shardPages = [];
const manifest = {};
let totalWords = 0;

function flush() {
  if (!shardPages.length) return;
  const name = String(shardNo).padStart(3, '0');
  const body = 'window.QURAN_WORDS_' + name + '=' + JSON.stringify({ pages: shardPages }) + ';\n';
  fs.writeFileSync(path.join(OUT, 'words-' + name + '.js'), body);
  manifest[name] = shardPages.length;
  shardPages = [];
  shardNo++;
}

for (const file of files) {
  const page = JSON.parse(fs.readFileSync(path.join(IN, file), 'utf8'));
  const words = [];
  for (const line of page.lines) {
    for (const w of line.words) {
      /* Only a printed WORD is painted as a trackable span. The surah band and
         the basmalah are drawn as headings (.mp-surah-band / .mp-bismillah),
         and `end`/`quarter` marks are ornaments — none of them can be
         highlighted, so including them here would shift every index after them. */
      if (w.type !== 'word') continue;
      if (!w.text) continue;
      words.push([w.text, w.verse_key || '', page.page]);
      totalWords++;
    }
  }
  shardPages.push(words);
  if (shardPages.length === PER_SHARD) flush();
}
flush();

const index = path.join(ROOT, 'data/quran/page-shards.json');
fs.writeFileSync(index, JSON.stringify({ perShard: PER_SHARD, pages: manifest }));
let bytes = 0;
for (const f of fs.readdirSync(OUT)) bytes += fs.statSync(path.join(OUT, f)).size;
console.log('shards: ' + Object.keys(manifest).length +
  ' | words: ' + totalWords +
  ' | size: ' + (bytes / 1048576).toFixed(2) + ' MB');
