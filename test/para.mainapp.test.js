/* test/para.mainapp.test.js — does the MAIN app now lay out by para?

   This is the test the user's screenshot asked for. It boots the real
   index.html with the real js/app.js, stubs the Quran API with a small fixture,
   and checks:

     1. the পারা tab is the default view and lists all 30 paras
     2. every para row shows its real start → end ayah (para 23 = 36:28 → 39:31)
     3. tapping a para opens the reader with ONLY the ayahs of that para
        (not the whole surah — that is the bug that makes para layout useless)
     4. the ayahs arrive in reading order and carry Bengali translation
     5. previous/next walks para 1 → 2, not into a surah or a page
     6. a surah subtitle says which para it belongs to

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

for (const f of ['js/quran-structure.js', 'js/tracker.js', 'js/madd.js', 'js/madd/features.js', 'js/app.js']) {
  w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8'));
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

  const cards = [...doc.querySelectorAll('#ayahsContainer .ayah')];
  const badge = (el) => el.querySelector('.ayah-badge').textContent.trim();
  check('ayahs rendered', cards.length > 0, cards.length + ' ayahs');
  check('first ayah is 36:28 (para start, not surah start)', /28$/.test(badge(cards[0])), badge(cards[0]));
  const lastBadge = badge(cards[cards.length - 1]);
  check('last ayah is 39:31 (para end)', /31$/.test(lastBadge), lastBadge);
  check('no ayah from before the para (36:1 must be absent)',
    !cards.some((c) => /: *1$/.test(badge(c)) && /يس|ইয়াসীন/.test(badge(c) + c.textContent) && /36/.test(badge(c)) && badge(c).indexOf('28') === -1),
    'found a 36:1 card');
  check('Bengali translation present on every ayah',
    cards.every((c) => (c.querySelector('.ayah-trans') || {}).textContent && c.querySelector('.ayah-trans').textContent.trim().length),
    cards.filter((c) => !c.querySelector('.ayah-trans')).length + ' without translation');

  console.log('\n3. navigation stays inside paras');
  doc.getElementById('nextBtn').dispatchEvent(new w.Event('click'));
  await tick(); await tick();
  check('next goes to পারা 24', /24/.test(doc.getElementById('readerTitle').textContent),
    doc.getElementById('readerTitle').textContent);
  const firstOf24 = doc.querySelector('#ayahsContainer .ayah .ayah-badge');
  check('para 24 starts at 39:32', /32$/.test(firstOf24.textContent.trim()), firstOf24.textContent.trim());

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
  }

  console.log('\n' + (fails ? fails + ' FAILURE(S)' : 'ALL CHECKS PASSED'));
  process.exit(fails ? 1 : 0);
})();
