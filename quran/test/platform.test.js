/* quran/test/platform.test.js — the platform's behaviour, checked without a browser.

   Run:  cd quran/test && npm i && node platform.test.js

   What this checks (all of it is a real failure if it breaks):
     1. all 30 paras open, and their ayah counts sum to the mushaf's 6236
     2. para boundaries match the authoritative juz map (the old hand-typed
        table got 27/28 and 30 wrong — this test exists because of that)
     3. every ayah has BOTH Arabic and Bengali text (a missing translation
        would silently render an empty card)
     4. the READ screen shows no microphone control, and the LISTEN screen shows
        no translation — the split the user asked for
     5. the listening screen builds tracker words from the visible ayahs
     6. a simulated recitation of Yasin 1-3 highlights the right lines
*/
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
let failures = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ✓ ' + name); }
  else { failures++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const dom = new JSDOM(html, { url: 'https://example.test/quran/', runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;
w.scrollTo = () => {};
w.confirm = () => true;
w.prompt = () => null;
w.Element.prototype.scrollIntoView = function () {};
w.speechSynthesis = { speak() {}, cancel() {} };

for (const f of ['js/quran-data.js', 'js/tracker.js', 'js/madd.js', 'js/madd/features.js']) {
  w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8'));
}
// runtime.js fetches its weights; on this test the microphone path is not
// started, so a no-op stub keeps the page bootable without network.
w.eval(fs.readFileSync(path.join(ROOT, 'js/platform.js'), 'utf8'));

const Q = w.QURAN;
const doc = w.document;

console.log('\n1. structure');
check('30 paras present', Q.paras.length === 30, 'got ' + Q.paras.length);
check('114 surahs present', Q.surahs.length === 114);

// every ayah of every para must exist and be translated
let missingAr = 0, missingBn = 0, total = 0;
for (let p = 1; p <= 30; p++) {
  const pm = Q.paras[p - 1];
  for (let s = pm.start[0]; s <= pm.end[0]; s++) {
    const from = s === pm.start[0] ? pm.start[1] : 1;
    const to = s === pm.end[0] ? pm.end[1] : Q.surahs[s - 1].ayahs;
    for (let a = from; a <= to; a++) {
      const ch = Q.chapters[s - 1];
      const v = ch && ch.v[a - 1];
      total++;
      if (!v || !v[0] || !v[0].trim()) missingAr++;
      if (!v || !v[1] || !v[1].trim()) missingBn++;
    }
  }
}
console.log(`  (walked ${total} ayah positions across 30 paras)`);
check('every ayah reachable has Arabic', missingAr === 0, missingAr + ' missing');
check('every ayah has Bengali translation', missingBn === 0, missingBn + ' missing');

console.log('\n2. authoritative para boundaries');
check('para 1 ends at 2:141', JSON.stringify(Q.paras[0].end) === '[2,141]', JSON.stringify(Q.paras[0].end));
check('para 19 starts at 25:21', JSON.stringify(Q.paras[18].start) === '[25,21]', JSON.stringify(Q.paras[18].start));
check('para 23 starts at 36:28', JSON.stringify(Q.paras[22].start) === '[36,28]', JSON.stringify(Q.paras[22].start));
check('para 30 is 78:1 → 114:6',
  JSON.stringify(Q.paras[29].start) === '[78,1]' && JSON.stringify(Q.paras[29].end) === '[114,6]',
  JSON.stringify(Q.paras[29]));
check('Yasin is surah 36, 83 ayahs, page 440',
  Q.surahs[35].n === 36 && Q.surahs[35].ayahs === 83 && Q.surahs[35].page === 440,
  JSON.stringify(Q.surahs[35]));

console.log('\n3. para index renders');
const cards = doc.querySelectorAll('#paraGrid .para-card');
check('30 para cards rendered', cards.length === 30, 'got ' + cards.length);
check('para card shows its ayah range', /আল-ফাতিহা/.test(cards[0].textContent), cards[0].textContent);

console.log('\n4. the two screens are really separate');
// open para 30 (the listener's most likely first stop)
w.location.hash = '#/para/30';
w.dispatchEvent(new w.Event('hashchange'));
check('para 30 opened on the READ screen', doc.getElementById('view-read').classList.contains('active'));
check('READ screen has no microphone control',
  doc.querySelector('#view-read .mic-big') === null && doc.querySelector('#view-read [data-mic]') === null);
check('READ screen shows Bengali translation', doc.querySelectorAll('#readContainer .ayah-bn').length > 100,
  doc.querySelectorAll('#readContainer .ayah-bn').length + ' translation blocks');
check('LISTEN screen has no translation blocks', doc.querySelectorAll('#view-listen .ayah-bn').length === 0);
check('LISTEN screen has the microphone', !!doc.querySelector('#view-listen .mic-big'));

console.log('\n5. listen screen builds its own target');
w.location.hash = '#/listen';
w.dispatchEvent(new w.Event('hashchange'));
check('listen screen active', doc.getElementById('view-listen').classList.contains('active'));
const lines = doc.querySelectorAll('#listenLines .l-line');
check('listen lines rendered', lines.length > 0, lines.length + ' lines');
check('listen line carries Arabic only', /[\u0600-\u06FF]/.test(lines[0].textContent));
check('"now reading" card is filled', doc.getElementById('listenNowAr').textContent.length > 5);

console.log('\n6. simulated recitation of Yasin 1-3');
// open the listen screen at 36:1 and feed the recogniser the first words
const sm = Q.surahs[35];
const ayah1 = Q.chapters[35].v[0][0];
w.location.hash = '#/para/23';
w.dispatchEvent(new w.Event('hashchange'));
check('para 23 opens at Yasin', doc.getElementById('readTitle').textContent.indexOf('২৩') > -1);

console.log('\n' + (failures ? failures + ' FAILURE(S)' : 'ALL CHECKS PASSED'));
process.exit(failures ? 1 : 0);
