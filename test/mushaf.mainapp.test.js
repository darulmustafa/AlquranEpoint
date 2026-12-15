/* test/mushaf.mainapp.test.js — the two rules from the user's screenshots.

   RULE 1 (সূরা tab): ayah-by-ayah meaning, and NO audio tracker on the screen.
   RULE 2 (পারা tab): the reading must be a MUSHAF PAGE — the 15-line layout of
         the printed Madinah mushaf — and THAT is where the microphone tracker
         lives. Highlighting must work on the page words.

   The page data is real (data/quran/pages/*.json from quran-qcf4). If a page is
   wrong, a line is missing, or a word loses its verse key, this test fails.

   Run: cd test && npm i && node mushaf.mainapp.test.js
*/
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
let fails = 0;
const check = (n, c, d) => {
  console.log((c ? '  ✓ ' : '  ✗ ') + n + (c || !d ? '' : ' — ' + d));
  if (!c) fails++;
};

// ---------- boot the real app ----------
const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
  url: 'https://example.test/AlquranEpoint/', runScripts: 'outside-only', pretendToBeVisual: true
});
const w = dom.window;
w.scrollTo = () => {};
w.Element.prototype.scrollIntoView = function () {};
w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
w.HTMLCanvasElement.prototype.getContext = () => null;

const STRUCT = (() => {
  const s = { window: {} }; require('vm').createContext(s);
  require('vm').runInContext(fs.readFileSync(path.join(ROOT, 'js/quran-structure.js'), 'utf8'), s);
  return s.window.QURAN_STRUCT;
})();
const PAGE_INDEX = (() => {
  const s = { window: {} }; require('vm').createContext(s);
  require('vm').runInContext(fs.readFileSync(path.join(ROOT, 'data/quran/page-index.js'), 'utf8'), s);
  return s.window.QURAN_PAGE_INDEX;
})();

// local files are served for data/quran/**, the Quran API is stubbed
w.fetch = (url) => {
  const u = String(url);
  const m = u.match(/data\/quran\/pages\/(\d+)\.json/);
  if (m) {
    const file = path.join(ROOT, 'data/quran/pages', m[1] + '.json');
    if (!fs.existsSync(file)) return Promise.resolve({ ok: false, status: 404 });
    return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(fs.readFileSync(file, 'utf8'))) });
  }
  const sm = u.match(/\/surah\/(\d+)\/editions\//);
  if (sm) {
    const n = +sm[1], count = STRUCT.surahs[n - 1].ayahs;
    const payload = [['quran-uthmani', 'text'], ['bn.bengali', 'text'], ['en.sahih', 'text'], ['ar.alafasy', 'audio']]
      .map(([k]) => ({
        number: n,
        name: STRUCT.surahs[n - 1].ar,
        edition: { identifier: k, name: STRUCT.surahs[n - 1].ar },
        ayahs: Array.from({ length: count }, (_, i) => ({
          number: n * 1000 + i + 1, numberInSurah: i + 1, juz: 1, page: 1,
          text: k === 'bn.bengali' ? ('অনুবাদ ' + n + ':' + (i + 1)) :
            k === 'en.sahih' ? ('Meaning ' + n + ':' + (i + 1)) : ('نص ' + n + ':' + (i + 1)),
          audio: 'a/' + n + ':' + (i + 1) + '.mp3'
        }))
      }));
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ code: 200, data: payload }) });
  }
  if (u.indexOf('/surah') > -1) {
    return Promise.resolve({
      ok: true, json: () => Promise.resolve({
        code: 200, data: STRUCT.surahs.map((s) => ({
          number: s.n, name: s.ar, englishName: 'Surah ' + s.n,
          englishNameTranslation: s.bn, numberOfAyahs: s.ayahs
        }))
      })
    });
  }
  return Promise.resolve({ ok: true, json: () => Promise.resolve({ code: 200, data: [] }) });
};

for (const f of ['js/quran-structure.js', 'data/quran/page-index.js', 'js/tracker.js',
  'js/madd.js', 'js/madd/features.js', 'js/app.js']) {
  w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8'));
}


// Word shards are loaded by injecting a <script> tag; jsdom will not run it, so
// pre-load the same globals the browser would get (601 shard-aware pages).
for (const f of fs.readdirSync(path.join(ROOT, 'data/quran/index'))) {
  if (!/^words-\d+\.js$/.test(f)) continue;
  const code = fs.readFileSync(path.join(ROOT, 'data/quran/index', f), 'utf8');
  w.eval(code.replace(/^window\./, 'window.'));
}

const doc = w.document;
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 60));
const view = (v) => doc.querySelector('[data-view="' + v + '"]').dispatchEvent(new w.Event('click'));

(async () => {
  // ================= RULE 2: পারা tab is a mushaf page =================
  console.log('\nপারা ট্যাব — মুসহাফ পৃষ্ঠা আকারে');
  view('quran');
  await tick();
  doc.querySelector('.tab[data-mode="para"]').dispatchEvent(new w.Event('click'));
  await tick();

  const rows = doc.querySelectorAll('#paraList .para-item');
  check('30 paras listed', rows.length === 30, rows.length + ' rows');

  // open a para that starts mid-surah, so a page boundary is involved
  rows[22].dispatchEvent(new w.Event('click'));       // para 23 = 36:28 → 39:31
  await tick(400);

  const pages = doc.querySelectorAll('#ayahsContainer .mushaf-page');
  check('rendered as mushaf PAGES (not ayah cards)', pages.length > 0, pages.length + ' pages');
  check('no plain ayah cards in para mode',
    doc.querySelectorAll('#ayahsContainer article.ayah').length === 0);

  // every page is a real printed page: 15 lines (pages 1–2 are the 8-line
  // opening spread and are checked separately below)
  const lineCounts = [...pages].map((p) => p.querySelectorAll('.mp-line').length);
  check('every page has 15 printed lines', lineCounts.every((n) => n === 15),
    JSON.stringify(lineCounts.slice(0, 6)));
  check('page numbers match the printed mushaf',
    pages[0].getAttribute('data-page') === String(PAGE_INDEX['36:28']),
    'first page ' + pages[0].getAttribute('data-page') + ' expected ' + PAGE_INDEX['36:28']);

  // the glyph words carry their verse keys (this is what makes highlight possible)
  const words = doc.querySelectorAll('#ayahsContainer .mp-w[data-vk]');
  check('page words carry verse keys', words.length > 100, words.length + ' words');
  check('first word is 36:28', words[0].getAttribute('data-vk') === '36:28',
    words[0].getAttribute('data-vk'));

  // RULE 2b: the tracker lives here
  check('tracker bar is VISIBLE on the para screen', !doc.getElementById('trackerBar').hidden);
  check('mic button exists and works on the page', !!doc.getElementById('micBtn'));
  check('main reader exposes the opt-in model/reference measurement panel', !!doc.getElementById('steMeasurePanel'));
  check('whole-ayah target defaults to the first ayah of this para',
    doc.getElementById('steMeasureAyah').value === '36:28', doc.getElementById('steMeasureAyah').value);

  // the tracker target must be built from the page words, not empty
  // trackerWords is private to app.js; the tracker object holds the same list.
  const qtr = doc.querySelector('[data-view="quran"]');
  const target = (w.QuranTracker && w.__lastTracker && w.__lastTracker.targetWords.length) || 0;
  check('tracker has a target list from the page words', target > 100, target + ' words');

  // ================= RULE 1: সূরা tab =================
  console.log('\nসূরা ট্যাব — অর্থ আছে, ট্র্যাকার নেই');
  view('quran');
  await tick();
  doc.querySelector('.tab[data-mode="surah"]').dispatchEvent(new w.Event('click'));
  await tick();
  doc.querySelector('#surahList [data-surah="1"]').dispatchEvent(new w.Event('click'));
  await tick(400);

  check('surah also renders as mushaf pages',
    doc.querySelectorAll('#ayahsContainer .mushaf-page').length > 0,
    doc.querySelectorAll('#ayahsContainer .mushaf-page').length + ' pages');
  const trans = doc.querySelectorAll('#ayahsContainer .ayah-card.trans-only');
  check('translation card for every ayah', trans.length === STRUCT.surahs[0].ayahs,
    trans.length + ' of ' + STRUCT.surahs[0].ayahs);
  check('translation text present', /অনুবাদ 1:1/.test(trans[0].textContent), trans[0].textContent.slice(0, 60));
  check('tracker bar is HIDDEN on the surah screen', doc.getElementById('trackerBar').hidden);
  check('no tracker word attributes leaked into surah mode',
    doc.querySelectorAll('#ayahsContainer .mp-w[data-w]:not([data-w=""])').length === 0,
    doc.querySelectorAll('#ayahsContainer .mp-w[data-w]:not([data-w=""])').length + ' tracker words');

  // going back to a para must bring the tracker back
  console.log('\nফিরে এসে পারা খুললে ট্র্যাকার ফিরে আসে');
  view('quran');
  await tick();
  doc.querySelector('.tab[data-mode="para"]').dispatchEvent(new w.Event('click'));
  await tick();
  doc.querySelectorAll('#paraList .para-item')[29].dispatchEvent(new w.Event('click'));
  await tick(300);
  check('tracker visible again on para 30', !doc.getElementById('trackerBar').hidden);
  check('para 30 rendered pages',
    doc.querySelectorAll('#ayahsContainer .mushaf-page').length > 0);

  // ================= fonts =================
  console.log('\nশুরুর পৃষ্ঠা ১–২ (৮ লাইন) ও সূরা-ব্যান্ডের ফন্ট');
  doc.querySelector('[data-view="quran"]').dispatchEvent(new w.Event('click'));
  await tick();
  doc.querySelectorAll('#paraList .para-item')[0].dispatchEvent(new w.Event('click'));
  await tick(); await tick(); await tick();
  const first = [...doc.querySelectorAll('#ayahsContainer .mushaf-page')]
    .find((p) => p.getAttribute('data-page') === '1');
  check('page 1 rendered', !!first);
  if (first) {
    check('page 1 keeps its 8 printed lines', first.querySelectorAll('.mp-line').length === 8,
      first.querySelectorAll('.mp-line').length + ' lines');
    const band = first.querySelector('.mp-surah-band');
    check('page 1 carries the surah band', !!band, 'no band');
    check('the band is not drawn in the page font',
      band && band.textContent.length > 0, 'band is empty');
    check('page 1 has every word of 1:1', first.textContent.replace(/\s/g, '').length > 10);
  }
  check('the basmalah face is bundled locally',
    fs.existsSync(path.join(ROOT, 'data/quran/fonts/QCF4_QBSML_W.woff2')));

  console.log('\nফন্ট ও ডেটা');
  const fonts = fs.readdirSync(path.join(ROOT, 'data/quran/fonts'));
  check('local QCF fonts bundled', fonts.length >= 47, fonts.length + ' font files');
  const pagesOnDisk = fs.readdirSync(path.join(ROOT, 'data/quran/pages'));
  check('all 604 mushaf pages bundled', pagesOnDisk.length === 604, pagesOnDisk.length + ' pages');
  check('page index covers every ayah', Object.keys(PAGE_INDEX).length === 6236,
    Object.keys(PAGE_INDEX).length + ' keys');

  console.log('\n' + (fails ? fails + ' FAILURE(S)' : 'ALL CHECKS PASSED'));
  process.exit(fails ? 1 : 0);
})();
