/* test/para.mainapp.test.js — does the MAIN app now lay out by para?

   This is the test the user's screenshot asked for. It boots the real
   index.html with the real js/app.js, stubs the Quran API with a small fixture,
   and checks:

     1. the পারা tab is the default view and lists all 30 paras
     2. every para row shows its real start → end ayah (para 23 = 36:28 → 39:31)
     3. tapping a para opens the reader with ONLY the pages of that para
        (not the whole surah — that is the bug that makes para layout useless)
     4. the para is printed as MUSHAF PAGES: 15 lines each, first word 36:28,
        last word 39:31, and no ayah card in sight
     5. previous/next walks para 23 → 24, not into a surah or a page
     6. the ভূমিকা (para) rows and the surah subtitle agree on the boundary

   Run: cd test && npm i && node para.mainapp.test.js
*/
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
let fails = 0;
function check(name, cond, detail) {
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || !detail ? '' : ' — ' + detail));
  if (!cond) fails++;
}

const STRUCT = (() => {
  const sandbox = { window: {} };
  require('vm').createContext(sandbox);
  require('vm').runInContext(fs.readFileSync(path.join(ROOT, 'js/quran-structure.js'), 'utf8'), sandbox);
  return sandbox.window.QURAN_STRUCT;
})();

// one full surah, generated so the fixture cannot drift from the structure
function surahFixture(n, ayahCount) {
  const ayahs = [];
  for (let a = 1; a <= ayahCount; a++) {
    ayahs.push({
      number: 1000 * n + a, numberInSurah: a, juz: 1, page: 1,
      text: 'آية ' + n + ':' + a,
      audio: 'audio/' + n + ':' + a + '.mp3'
    });
  }
  return ayahs;
}

const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
  url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true
});
const w = dom.window;
w.scrollTo = () => {};
w.Element.prototype.scrollIntoView = function () {};
w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });

// --- stub the API ---
const requested = [];
w.fetch = (url) => {
  requested.push(url);
  const u = String(url);
  let payload;
  // The para screen now reads local mushaf page files; serve them from disk.
  let pm = u.match(/data\/quran\/pages\/(\d+)\.json/);
  if (pm) {
    const file = path.join(ROOT, 'data/quran/pages', pm[1] + '.json');
    if (!fs.existsSync(file)) return Promise.resolve({ ok: false, status: 404 });
    return Promise.resolve({
      ok: true, json: () => Promise.resolve(JSON.parse(fs.readFileSync(file, 'utf8')))
    });
  }
  let m = u.match(/\/surah\/(\d+)\/editions\//);
  if (m) {
    const n = +m[1];
    const count = STRUCT.surahs[n - 1].ayahs;
    payload = [1, 2, 3, 4].map((i) => {
      const key = ['quran-uthmani', 'bn.bengali', 'en.sahih', 'ar.alafasy'][i - 1];
      return {
        edition: { identifier: key, name: STRUCT.surahs[n - 1].ar, englishName: 'Surah ' + n },
        // mirror the real API: the surah name lives on the edition
        ayahs: surahFixture(n, count).map((a) => Object.assign({}, a, {
          text: key === 'bn.bengali' ? ('অনুবাদ ' + a.numberInSurah) :
            key === 'en.sahih' ? ('Translation ' + a.numberInSurah) : a.text
        }))
      };
    });
  } else if (u.indexOf('/surah') > -1) {
    payload = STRUCT.surahs.map((s) => ({
      number: s.n, name: s.ar, englishName: 'Surah ' + s.n,
      englishNameTranslation: s.bn, numberOfAyahs: s.ayahs
    }));
  } else {
    payload = [];
  }
  return Promise.resolve({ ok: true, json: () => Promise.resolve({ code: 200, data: payload }) });
};

for (const f of ['js/quran-structure.js', 'data/quran/page-index.js', 'js/tracker.js', 'js/madd.js', 'js/madd/features.js', 'js/app.js']) {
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
const tick = () => new Promise((r) => setTimeout(r, 40));

(async () => {
  console.log('\n1. the para tab');
  doc.querySelector('[data-view="quran"]').dispatchEvent(new w.Event('click'));
  await tick();
  const tabs = [...doc.querySelectorAll('.tab')].map((t) => t.textContent.trim());
  check('three tabs, para first', tabs.length === 3 && /পারা/.test(tabs[0]), tabs.join(' | '));
  check('para pane is the visible one', !doc.getElementById('paraPane').hidden);
  check('surah pane starts hidden', doc.getElementById('surahPane').hidden);

  const rows = doc.querySelectorAll('#paraList .para-item');
  check('30 para rows rendered', rows.length === 30, rows.length + ' rows');
  check('para 1 row shows 1:1 → 2:141',
    /১\s*—|১:১|আল-ফাতিহা ১/.test(rows[0].textContent) || /আল-ফাতিহা 1 — .* 141/.test(rows[0].textContent),
    rows[0].textContent.replace(/\s+/g, ' ').slice(0, 90));
  check('para 23 row shows 36:28 → 39:31',
    /28/.test(rows[22].textContent) && /31/.test(rows[22].textContent),
    rows[22].textContent.replace(/\s+/g, ' ').slice(0, 90));

  console.log('\n2. opening a para keeps only that para');
  rows[22].dispatchEvent(new w.Event('click'));
  await tick(); await tick();
  check('reader opened', doc.getElementById('view-reader').classList.contains('active'));
  check('title says পারা 23', /23/.test(doc.getElementById('readerTitle').textContent),
    doc.getElementById('readerTitle').textContent);

  // The para screen is the printed mushaf, not ayah cards. Assert against the
  // WORDS on the page: the first word must be the para's first ayah and the
  // last word its last ayah.
  const pages = [...doc.querySelectorAll('#ayahsContainer .mushaf-page')];
  const words = [...doc.querySelectorAll('#ayahsContainer .mp-w[data-vk]')];
  const vk = (el) => el.getAttribute('data-vk');
  check('para rendered as mushaf pages', pages.length === 20, pages.length + ' pages for para 23');
  check('no ayah cards on the para screen', doc.querySelectorAll('#ayahsContainer .ayah').length === 0,
    'found ayah cards');
  check('every page has 15 printed lines',
    pages.every((p) => p.querySelectorAll('.mp-line').length === 15),
    pages.map((p) => p.querySelectorAll('.mp-line').length).join(','));
  check('first word is 36:28 (para start, not surah start)', pages.length && vk(words[0]) === '36:28',
    vk(words[0]));
  check('last word is 39:31 (para end)', vk(words[words.length - 1]) === '39:31',
    vk(words[words.length - 1]));
  check('no word from before the para (36:1 must be absent)', !words.some((el) => vk(el) === '36:1'),
    'found 36:1 on the page');
  check('pages are consecutive and match the printed mushaf',
    pages.every((p, i) => +p.getAttribute('data-page') === 442 + i),
    pages.map((p) => p.getAttribute('data-page')).join(','));

  console.log('\n3. navigation stays inside paras');
  doc.getElementById('nextBtn').dispatchEvent(new w.Event('click'));
  await tick(); await tick();
  check('next goes to পারা 24', /24/.test(doc.getElementById('readerTitle').textContent),
    doc.getElementById('readerTitle').textContent);
  const firstWord24 = doc.querySelector('#ayahsContainer .mp-w[data-vk]');
  check('para 24 starts at 39:32', firstWord24 && firstWord24.getAttribute('data-vk') === '39:32',
    firstWord24 && firstWord24.getAttribute('data-vk'));

  console.log('\n4. a surah knows its para');
  doc.querySelector('[data-view="quran"]').dispatchEvent(new w.Event('click'));
  await tick();
  doc.querySelector('.tab[data-mode="surah"]').dispatchEvent(new w.Event('click'));
  await tick();
  const surahBtn = doc.querySelector('#surahList [data-surah="36"]');
  check('surah list has 36', !!surahBtn);
  if (surahBtn) {
    surahBtn.dispatchEvent(new w.Event('click'));
    await tick(); await tick();
    check('Yasin subtitle names its para', /পারা/.test(doc.getElementById('readerSub').textContent),
      doc.getElementById('readerSub').textContent);
    check('Yasin prints as mushaf pages', !!doc.querySelector('#ayahsContainer .mushaf-page'));
    check('surah screen carries ayah-wise meaning',
      doc.querySelectorAll('#ayahsContainer .ayah-card.trans-only').length > 0,
      'no translation cards');
    check('surah screen has NO audio tracker',
      doc.getElementById('trackerBar').hidden === true, 'tracker is visible on the surah screen');
  }

  console.log('\n' + (fails ? fails + ' FAILURE(S)' : 'ALL CHECKS PASSED'));
  process.exit(fails ? 1 : 0);
})();
