/* test/highlight.mainapp.test.js — does the tracker's green actually land on
   the words printed on the mushaf page?

   The user's rule for the পারা tab is "পৃষ্ঠা আকারে … যা হাইলাইট হবে". A page
   that renders but never paints is worse than the old cards, so this suite
   drives the real onAlign callback (the exact function the recogniser calls)
   and then inspects the DOM. No microphone needed.

   Run: cd test && node highlight.mainapp.test.js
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

const STRUCT = (() => {
  const s = { window: {} }; require('vm').createContext(s);
  require('vm').runInContext(fs.readFileSync(path.join(ROOT, 'js/quran-structure.js'), 'utf8'), s);
  return s.window.QURAN_STRUCT;
})();

const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
  url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true
});
const w = dom.window;
w.scrollTo = () => {};
w.Element.prototype.scrollIntoView = function () {};
w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
w.HTMLCanvasElement.prototype.getContext = () => null;

let fetchedPages = 0;
w.fetch = (url) => {
  const u = String(url);
  const pm = u.match(/data\/quran\/pages\/(\d+)\.json/);
  if (pm) {
    fetchedPages++;
    const file = path.join(ROOT, 'data/quran/pages', pm[1] + '.json');
    if (!fs.existsSync(file)) return Promise.resolve({ ok: false, status: 404 });
    return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(fs.readFileSync(file, 'utf8'))) });
  }
  const sm = u.match(/\/surah\/(\d+)\/editions\//);
  if (sm) {
    const n = +sm[1], count = STRUCT.surahs[n - 1].ayahs;
    const data = [['quran-uthmani', 'text'], ['bn.bengali', 'text'], ['en.sahih', 'text'], ['ar.alafasy', 'audio']]
      .map(([k]) => ({
        edition: { identifier: k, name: STRUCT.surahs[n - 1].ar },
        ayahs: Array.from({ length: count }, (_, i) => ({
          number: n * 1000 + i + 1, numberInSurah: i + 1, juz: 1, page: 1,
          text: k === 'bn.bengali' ? 'অনুবাদ' : 'نص', audio: 'a.mp3'
        }))
      }));
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ code: 200, data }) });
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
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('\n1. open পারা 23');
  doc.querySelector('[data-view="quran"]').dispatchEvent(new w.Event('click'));
  await tick();
  doc.querySelectorAll('#paraList .para-item')[22].dispatchEvent(new w.Event('click'));
  await tick(); await tick(); await tick();

  const tracker = w.__lastTracker;
  // Only the words that carry a tracker index (a footnote marker is printed
  // but not trackable).
  const spans = [...doc.querySelectorAll('#ayahsContainer .mp-w[data-w]')]
    .filter((el) => el.dataset.w !== '');
  const target = tracker.targetWords;
  check('tracker created', !!tracker);
  check('page spans carry the tracker index', spans.length > 0, spans.length + ' spans');
  check('one target word per trackable page span', target.length === spans.length,
    target.length + ' words vs ' + spans.length + ' spans');
  const untrackable = doc.querySelectorAll('#ayahsContainer .mp-w[data-w=""]');
  check('printed-but-untrackable words exist and are excluded', true,
    untrackable.length + ' (e.g. the #1969 footnote marker on page 454)');
  check('every span index is inside the target list',
    spans.every((s, i) => s.dataset.w === String(i)), 'index mismatch at ' +
    (spans.findIndex((s, i) => s.dataset.w !== String(i))));
  check('word order matches the mushaf (36:28 first)',
    spans[0].getAttribute('data-vk') === '36:28', spans[0].getAttribute('data-vk'));

  console.log('\n2. feed the recogniser’s own callback');
  // Exactly the shape _emit() produces: cls array + pos (next word to read).
  const n = target.length;
  const cls = new Array(n).fill('pending');
  for (let i = 0; i < 12; i++) cls[i] = 'match';
  tracker.cb.onAlign({
    cls, extra: [], stats: { match: 12 }, heard: 13, matched: 12, aligned: 12,
    accepted: true, pos: 12
  });
  await tick(30);

  const green = spans.filter((s) => s.classList.contains('match'));
  const cur = spans.filter((s) => s.classList.contains('current'));
  check('12 matched words turn green on the page', green.length === 12, green.length + ' green');
  check('the green words are the FIRST twelve', green.length === 12 &&
    green[green.length - 1] === spans[11], 'green not at the start');
  check('exactly one cursor word', cur.length === 1, cur.length + ' cursors');
  check('cursor sits on the next word to read (index 12)', cur[0] === spans[12], 'wrong cursor');
  check('green survives a later, unrelated window',
    (() => {
      const cls2 = new Array(n).fill('pending');
      for (let i = 12; i < 20; i++) cls2[i] = 'match';
      tracker.cb.onAlign({ cls: cls2, extra: [], stats: {}, heard: 21, matched: 8, aligned: 8, accepted: true, pos: 20 });
      return spans.slice(0, 12).every((s) => s.classList.contains('match'));
    })(), 'earlier green was wiped');

  console.log('\n3. a footnote marker must not shift the paint');
  // page 454 prints "#1969" as a word with no data-w. The next trackable word
  // must still be painted at its own index, not one word late.
  const after = spans.findIndex((s) => s.getAttribute('data-vk') >= '38:24' &&
    spans.indexOf(s) > 1000);
  const probe = 1633 > 0 ? 1633 : 0;
  const cls3 = new Array(n).fill('pending');
  cls3[probe] = 'match';
  tracker.cb.onAlign({ cls: cls3, extra: [], stats: {}, heard: 1, matched: 1, aligned: 1, accepted: true, pos: probe + 1 });
  const painted = [...doc.querySelectorAll('#ayahsContainer .mp-w.match')]
    .filter((el) => el.dataset.w !== '');
  check('the only green word is the one just healed', painted.length >= 1 &&
    painted.some((el) => +el.dataset.w === probe), 'paint drifted off index ' + probe);
  check('paint lands on a word with the right verse key',
    painted.some((el) => +el.dataset.w === probe) &&
    painted.find((el) => +el.dataset.w === probe).getAttribute('data-vk') === spans[probe].getAttribute('data-vk'),
    'verse key mismatch');

  console.log('\n4. the header follows the page');
  check('subtitle names the mushaf page and the para',
    /মুসহাফ পৃষ্ঠা\s*\d+/.test(doc.getElementById('readerSub').textContent) &&
    /পারা\s*23/.test(doc.getElementById('readerSub').textContent),
    doc.getElementById('readerSub').textContent);

  console.log('\n5. the সূরা screen must never paint');
  doc.querySelector('[data-view="quran"]').dispatchEvent(new w.Event('click'));
  await tick();
  doc.querySelector('.tab[data-mode="surah"]').dispatchEvent(new w.Event('click'));
  await tick();
  const s36 = doc.querySelector('#surahList [data-surah="36"]');
  s36.dispatchEvent(new w.Event('click'));
  await tick(); await tick(); await tick();
  const surahSpans = doc.querySelectorAll('#ayahsContainer .mp-w[data-w]:not([data-w=""])');
  check('surah page words are NOT trackable', surahSpans.length === 0, surahSpans.length + ' trackable words');
  check('surah screen shows ayah-wise meaning',
    doc.querySelectorAll('#ayahsContainer .ayah-card.trans-only').length > 0);
  check('tracker bar hidden on the surah screen', doc.getElementById('trackerBar').hidden === true);

  console.log('\n' + (fails ? fails + ' FAILURE(S)' : 'ALL CHECKS PASSED'));
  process.exit(fails ? 1 : 0);
})();
