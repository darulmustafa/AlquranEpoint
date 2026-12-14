/**
 * build_quran_data.mjs — generate quran/js/quran-data.js (text + structure).
 *
 * Everything the platform reads is written into ONE local file, so the app works
 * in a madrasah with no wifi. Two upstream sources, both pinned:
 *
 *   quran-json@3.1.2   Arabic (Uthmani, Noble Qur'an Encyclopedia) + Bengali
 *                      translation. CC-BY-SA-4.0 → attribution + share-alike.
 *   quran-meta@7.1.0   juz / page / surah structure for Hafs, cross-checked by
 *                      its authors against KFGQPC, Tanzil and AlQuran Cloud.
 *                      MIT.
 *
 * Why not keep resolving pages from api.alquran.cloud at runtime (what the old
 * app did): the network is exactly what fails in a classroom, and a para index
 * that silently disagrees with a printed mushaf is worse than no index.
 *
 * Usage:
 *   mkdir -p /tmp/qmeta && cd /tmp/qmeta && npm init -y && \
 *     npm i quran-json@3.1.2 quran-meta@7.1.0
 *   node tools/build_quran_data.mjs /tmp/qmeta/node_modules
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const MODULES = process.argv[2] || '/tmp/qmeta/node_modules';
const require = createRequire(path.join(MODULES, 'noop.js'));
const { getSurahMeta, getAyahMeta } = await import(
  'file://' + path.join(MODULES, 'quran-meta/dist/hafs.js')
).catch(async () => await import('quran-meta/hafs'));

/* Bengali surah NAMES (display table, curated by hand).
   Upstream gives a translation of the name ("সূচনা", "বকনা-বাছুর") or a Latin
   transliteration — not the name readers use. Arabic names and the verse text
   stay authoritative (quran-meta / quran-json); this is presentation only. */
const BN_NAMES = [ "আল-ফাতিহা", "আল-বাকারা", "আল-ইমরান", "আন-নিসা", "আল-মায়িদা", "আল-আনআম", "আল-আরাফ", "আল-আনফাল", "আত-তাওবা", "ইউনুস", "হুদ", "ইউসুফ", "আর-রাদ", "ইবরাহিম", "আল-হিজর", "আন-নাহল", "আল-ইসরা", "আল-কাহফ", "মারইয়াম", "ত্বাহা", "আল-আম্বিয়া", "আল-হজ্জ", "আল-মুমিনুন", "আন-নূর", "আল-ফুরকান", "আশ-শুআরা", "আন-নমল", "আল-কাসাস", "আল-আনকাবুত", "আর-রূম", "লুকমান", "আস-সিজদা", "আল-আহজাব", "সাবা", "ফাতির", "ইয়াসীন", "আস-সাফফাত", "সাদ", "আজ-জুমার", "গাফির", "ফুসসিলাত", "আশ-শূরা", "আজ-জুখরুফ", "আদ-দুখান", "আল-জাসিয়া", "আল-আহকাফ", "মুহাম্মাদ", "আল-ফাতহ", "আল-হুজুরাত", "কাফ", "আজ-জারিয়াত", "আত-তূর", "আন-নাজম", "আল-কামার", "আর-রাহমান", "আল-ওয়াকিয়া", "আল-হাদিদ", "আল-মুজাদালা", "আল-হাশর", "আল-মুমতাহিনা", "আস-সাফ", "আল-জুমা", "আল-মুনাফিকুন", "আত-তাগাবুন", "আত-তালাক", "আত-তাহরিম", "আল-মুলক", "আল-কালাম", "আল-হাক্কা", "আল-মাআরিজ", "নূহ", "আল-জিন", "আল-মুজাম্মিল", "আল-মুদ্দাসসির", "আল-কিয়ামা", "আল-ইনসান", "আল-মুরসালাত", "আন-নাবা", "আন-নাজিয়াত", "আবাসা", "আত-তাকভীর", "আল-ইনফিতার", "আল-মুতাফফিফিন", "আল-ইনশিকাক", "আল-বুরুজ", "আত-তারিক", "আল-আলা", "আল-গাশিয়া", "আল-ফাজর", "আল-বালাদ", "আশ-শামস", "আল-লাইল", "আদ-দুহা", "আশ-শারহ", "আত-তীন", "আল-আলাক", "আল-কদর", "আল-বাইয়িনা", "আজ-জালজালা", "আল-আদিয়াত", "আল-কারিআ", "আত-তাকাসুর", "আল-আসর", "আল-হুমাযা", "আল-ফীল", "কুরাইশ", "আল-মাঊন", "আল-কাউসার", "আল-কাফিরুন", "আন-নাসর", "আল-মাসাদ", "আল-ইখলাস", "আল-ফালাক", "আন-নাস" ];

const full = JSON.parse(
  fs.readFileSync(path.join(MODULES, 'quran-json/dist/quran_bn.json'), 'utf8')
);

// ---- para boundaries straight from the authoritative ayah→juz map ----
const paras = [];
let cur = null;
for (let id = 1; id <= 6236; id++) {
  const m = getAyahMeta(id);
  if (!cur || cur.juz !== m.juz) {
    cur = { juz: m.juz, start: [m.surah, m.ayah], end: [m.surah, m.ayah] };
    paras.push(cur);
  }
  cur.end = [m.surah, m.ayah];
}

// ---- surah meta: page of the first ayah, taken from the same source ----
const surahs = [];
for (let s = 1; s <= 114; s++) {
  const sm = getSurahMeta(s);
  const first = getAyahMeta(sm.firstAyahId);
  surahs.push({
    n: s, ar: sm.name, bn: BN_NAMES[s - 1],
    ayahs: sm.ayahCount, page: first.page, juz: first.juz,
    meccan: !!sm.isMeccan
  });
}

const payload = {
  meta: {
    source_arabic: 'quran-json@3.1.2 — Uthmani text from The Noble Qur’an Encyclopedia (quranenc.com)',
    source_bengali: 'quran-json@3.1.2 — Bengali translation',
    source_structure: 'quran-meta@7.1.0 (MIT) Hafs juz/page/surah mapping',
    license: 'CC-BY-SA-4.0 (text + translation) — credit the sources, share alike',
    surahs: 114, ayahs: 6236, paras: 30
  },
  surahs,
  paras: paras.map((p) => ({ n: p.juz, start: p.start, end: p.end })),
  chapters: full.map((c) => ({
    n: c.id, ar: c.name, bn: c.translation, type: c.type,
    v: c.verses.map((v) => [v.text, v.translation])
  }))
};

const out = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'quran/js/quran-data.js');
fs.writeFileSync(out,
  '/* GENERATED FILE — do not edit. Regenerate: node tools/build_quran_data.mjs\n' +
  '   Arabic + Bengali: quran-json@3.1.2 (CC-BY-SA-4.0), Noble Qur’an Encyclopedia.\n' +
  '   Structure: quran-meta@7.1.0 (MIT), Hafs.\n*/\n' +
  'window.QURAN = ' + JSON.stringify(payload) + ';\n');
console.log('wrote', out, (fs.statSync(out).size / 1048576).toFixed(2), 'MB');
console.log('paras', payload.paras.length, '| surahs', payload.surahs.length);
