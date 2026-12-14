/* recitation.test.js — does a simulated recitation land on the right ayah?

   The tracker is driven exactly as the browser drives it (QuranTracker with a
   fake SpeechRecognition), but every target word comes from the REAL data file.
   If this passes, the microphone path on the listen screen is wired correctly;
   if it fails, the platform would highlight the wrong ayah even though the mic
   "works".

   Run: node recitation.test.js
*/
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
let fails = 0;
const check = (n, c, d) => { console.log((c ? '  ✓ ' : '  ✗ ') + n + (c || !d ? '' : ' — ' + d)); if (!c) fails++; };

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const dom = new JSDOM(html, { url: 'https://example.test/quran/?debug=1', runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;
w.scrollTo = () => {};
w.Element.prototype.scrollIntoView = function () {};

// --- fake SpeechRecognition, same shape the tracker expects ---
const sessions = [];
class FakeSR {
  constructor() { this.lang = ''; this.continuous = false; sessions.push(this); }
  start() { this.onstart && this.onstart(); }
  stop() { this.onend && this.onend(); }
  abort() { this.onend && this.onend(); }
}
FakeSR.prototype.onresult = null;
w.SpeechRecognition = FakeSR;
w.webkitSpeechRecognition = FakeSR;

for (const f of ['js/quran-data.js', 'js/tracker.js', 'js/madd.js', 'js/madd/features.js']) {
  w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8'));
}
w.eval(fs.readFileSync(path.join(ROOT, 'js/platform.js'), 'utf8'));

const Q = w.QURAN;

// the tracker's own spoken form, so the test speaks what a recogniser would
const spoken = (t) => w.QuranText.tokenizeSpoken(t);

function feed(rec, text, final) {
  const ev = {
    resultIndex: 0,
    results: Object.assign([], {
      length: 1,
      0: Object.assign([{ transcript: text }], { isFinal: !!final, length: 1 })
    })
  };
  rec.onresult(ev);
}

// Open surah 36 (Yasin) and jump into the listen screen AT AYAH 1.
// Note: para 23 begins at 36:28 — Yasin 1 belongs to para 22. Opening by surah
// is the only way to reach the start of the surah, so that is what we test.
w.location.hash = '#/surah/36';
w.dispatchEvent(new w.Event('hashchange'));
const firstListen = w.document.querySelector('#view-read [data-listen-this]');
check('read screen offers "listen to this ayah"', !!firstListen);
firstListen.dispatchEvent(new w.Event('click'));

const lines = w.document.querySelectorAll('#listenLines .l-line');
console.log('\nlisten screen for Yasin from ayah 1');
check('lines rendered', lines.length > 0, lines.length + ' lines');
check('first line is Yasin 1', /يس/.test(lines[0].textContent), lines[0].textContent.slice(0, 20));
check('listen window stays inside surah 36',
  w.document.getElementById('listenTitle').textContent.indexOf('৩৬') > -1 ||
  /ইয়াসীন/.test(w.document.getElementById('listenTitle').textContent),
  w.document.getElementById('listenTitle').textContent);

// --- start the microphone through the real UI button ---
w.confirm = () => true;
w.document.getElementById('listenMic').dispatchEvent(new w.Event('click'));
const rec = sessions[sessions.length - 1];
check('recogniser started', !!rec, 'no SpeechRecognition session');
check('mic button switched to stop', w.document.getElementById('listenMic').textContent === '⏹');

// speak Yasin 1-2 as the mushaf writes them
const yasin1 = Q.chapters[35].v[0][0];
const yasin2 = Q.chapters[35].v[1][0];
const said = spoken(yasin1 + ' ' + yasin2).join(' ');
console.log('  speaking: ' + said);
if (rec) feed(rec, said, true);

// surface the tracker's own position for the assertions below
w.addEventListener('qp-pos', (e) => { w.__lastPos = e.detail; });
// the tracker aligns on a timer; give it a tick
setTimeout(() => {
  const currentIdx = [...lines].findIndex((el) => el.classList.contains('current'));
  console.log('  debug: pos =', JSON.stringify(w.__lastPos), '| matchFlags =', [...lines].slice(0,4).map(e=>e.className).join(' / '));
  const matched = [...lines].filter((el) => el.classList.contains('match')).length;
  console.log('\nalignment result');
  check('Yasin 1 marked as matched', lines[0].classList.contains('match'), 'line 0 class = ' + lines[0].className);
  check('at least one line matched', matched >= 1, matched + ' lines matched');
  // pos points at the NEXT word to read. Work out from the real data which ayah
  // that is instead of hard-coding a number: 36:1 is one word ("يس"), 36:2 is
  // two, so after three spoken words the next one belongs to ayah 3.
  const wordsOf = (s, a) => w.QuranText.tokenizeSpoken(Q.chapters[s - 1].v[a - 1][0]).length;
  let spokenWords = spoken(yasin1).length + spoken(yasin2).length;
  let expectedAyah = 1, acc = 0;
  while (acc + wordsOf(36, expectedAyah) <= spokenWords) { acc += wordsOf(36, expectedAyah); expectedAyah++; }
  check('expected cursor = ayah ' + expectedAyah + ' (from the data)',
    currentIdx === expectedAyah - 1, 'cursor on line ' + currentIdx);
  check('cursor did not run ahead of the recitation', currentIdx <= expectedAyah - 1,
    'cursor on line ' + currentIdx);
  const nowAr = w.document.getElementById('listenNowAr').textContent;
  const nextAyahText = Q.chapters[35].v[expectedAyah - 1][0];
  check('"now reading" follows the cursor',
    nowAr.replace(/\s/g, '').indexOf(nextAyahText.replace(/\s/g, '').slice(0, 8)) > -1,
    nowAr.slice(0, 24));
  check('no translation leaked into the listen screen',
    w.document.querySelectorAll('#view-listen .ayah-bn').length === 0);

  console.log('\n' + (fails ? fails + ' FAILURE(S)' : 'ALL CHECKS PASSED'));
  process.exit(fails ? 1 : 0);
}, 400);
