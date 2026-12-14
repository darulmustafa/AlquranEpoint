/**
 * build_structure.mjs — derive js/quran-structure.js for the MAIN app.
 *
 * The main app needs para boundaries and a surah list, not 3.4 MB of verse text
 * (a phone on mobile data should not download the whole Quran to open a para,
 * and it already fetches verse text per surah from api.alquran.cloud).
 *
 * Reads the generated platform data and emits the small structure file, so both
 * apps agree on para boundaries — the hand-typed table was wrong twice.
 *
 * Usage: node tools/build_structure.mjs
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'quran/js/quran-data.js'), 'utf8'), sandbox);
const Q = sandbox.window.QURAN;

const payload = {
  meta: {
    source: 'derived from quran/js/quran-data.js',
    structure: 'quran-meta@7.1.0 (MIT), Hafs',
    paras: 30, surahs: 114, ayahs: 6236
  },
  paras: Q.paras.map((p) => ({ n: p.n, start: p.start, end: p.end })),
  surahs: Q.surahs.map((s) => ({ n: s.n, ar: s.ar, bn: s.bn, ayahs: s.ayahs, page: s.page, juz: s.juz }))
};

const out = path.join(ROOT, 'js/quran-structure.js');
fs.writeFileSync(out,
  '/* GENERATED FILE — do not edit by hand. Regenerate: node tools/build_structure.mjs\n' +
  '   Para/surah structure only (no verse text) for the main app.\n*/\n' +
  'window.QURAN_STRUCT = ' + JSON.stringify(payload) + ';\n');
console.log('wrote', out, (fs.statSync(out).size / 1024).toFixed(1), 'KB');
