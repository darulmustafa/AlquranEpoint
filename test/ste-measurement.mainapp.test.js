/* End-to-end jsdom smoke of the main-app measurement UI with a fake SDK.
   No browser microphone, web key, or network is used. The fake SDK records the
   recited reference and returns heads only from session.finish(). */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
let failures = 0;
function check(name, condition, detail) {
  console.log((condition ? '  ✓ ' : '  ✗ ') + name + (condition || !detail ? '' : ' — ' + detail));
  if (!condition) failures++;
}
const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
  url: 'https://darulmustafa.github.io/AlquranEpoint/', runScripts: 'outside-only', pretendToBeVisual: true
});
const w = dom.window, doc = w.document;
w.scrollTo = () => {};
w.Element.prototype.scrollIntoView = function () {};
w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
Object.defineProperty(w, 'isSecureContext', { configurable: true, value: true });
w.confirm = () => true;
const structSandbox = { window: {} };
vm.createContext(structSandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/quran-structure.js'), 'utf8'), structSandbox);
const STRUCT = structSandbox.window.QURAN_STRUCT;
const ayahs = Array.from({ length: STRUCT.surahs[0].ayahs }, (_, i) => ({
  number: 1000 + i + 1, numberInSurah: i + 1, page: 1, juz: 1,
  text: i === 0 ? 'بِسْمِ اللَّهِ' : 'نَصٌّ', audio: ''
}));
w.fetch = (url) => {
  const text = String(url);
  const pageMatch = text.match(/data\/quran\/pages\/(\d+)\.json/);
  if (pageMatch) {
    const pagePath = path.join(ROOT, 'data/quran/pages', pageMatch[1] + '.json');
    return Promise.resolve(fs.existsSync(pagePath)
      ? { ok: true, json: () => Promise.resolve(JSON.parse(fs.readFileSync(pagePath, 'utf8'))) }
      : { ok: false, status: 404 });
  }
  if (text.endsWith('/surah')) return Promise.resolve({ ok: true, json: () => Promise.resolve({
    code: 200, data: STRUCT.surahs.map(s => ({ number: s.n, name: s.ar, englishName: 'Surah ' + s.n,
      englishNameTranslation: s.bn, numberOfAyahs: s.ayahs }))
  }) });
  if (text.includes('/surah/1/editions/')) {
    const payload = ['quran-uthmani', 'bn.bengali', 'en.sahih', 'ar.alafasy'].map((id) => ({
      number: 1, name: STRUCT.surahs[0].ar, edition: { identifier: id },
      ayahs: ayahs.map(a => Object.assign({}, a, { text: id === 'bn.bengali' ? 'অর্থ' : a.text }))
    }));
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ code: 200, data: payload }) });
  }
  return Promise.resolve({ ok: false, status: 404 });
};

const classes = ['cons_sub', 'cons_del', 'vowel_sub', 'vowel_del', 'vowel_ins',
  'short_to_long', 'long_to_short', 'insertion'];
const sites = {};
classes.forEach(k => { sites[k] = { status: 'unverified', thresholds: { balanced: 100 } }; });
const liveCalibration = {
  model_id: 'test-live-model', default_context: 'ctx_live', default_preset: 'balanced', classes,
  contexts: { ctx_live: { fusion: { heads: ['log_probs', 'inter1_log_probs'], a: { default: 0.5 },
    clip: [-30, 30] }, sites } }
};
const flat = new Float32Array(4 * 38);
for (let i = 0; i < flat.length; i++) flat[i] = -Math.log(38);
const takeHeads = {
  names: ['log_probs', 'inter1_log_probs'],
  get(name) { return { name, kind: 'ctc', frameMs: 40, frames: 4, classes: 38, values: flat }; }
};
let reportRecited = null, createdKey = null, listenCalls = 0;
const reference = {
  isDownloaded: false,
  fetch: async function () { this.isDownloaded = true; },
  units: async (s, a) => s === 1 && a === 1 ? { units: [3], words: [0], wordCount: 1 } : null,
  words: async () => [], crossAyah: async () => false, names: async () => []
};
const model = {
  defaultContext: 'ctx_live',
  calibration: { format: 'fixture-wrapper', json: liveCalibration },
  tokens: { count: 38, blank: 0, wordBar: 1, name: (id) => 'token-' + id, id: () => null },
  reference,
  listen: async function (params) {
    listenCalls++;
    check('SDK gets the automatic silence cutoff', params.endOnSilenceMs === 2500);
    return {
      chunks: { async *[Symbol.asyncIterator]() {
        yield { decoded: { text: 'test recitation', tokens: [], words: [], settled: 0, isFinal: true }, heads: takeHeads };
      } },
      reportRecited(s, a, end) { reportRecited = [s, a, end]; return true; },
      finish: async () => takeHeads
    };
  }
};
w.QuranLab = { TajweedClient: { create: async ({ key }) => {
  createdKey = key;
  return { model: async () => model };
} } };

for (const file of ['js/quran-structure.js', 'data/quran/page-index.js', 'js/tracker.js',
  'js/madd/features.js', 'js/madd/runtime.js', 'js/recitation-analysis.js',
  'ste/modules/ctc-forward.js', 'ste/modules/evidence-engine.js', 'ste/modules/ai-adapter.js',
  'ste/modules/take-measurement.js', 'js/app.js']) {
  w.eval(fs.readFileSync(path.join(ROOT, file), 'utf8'));
}
const tick = ms => new Promise(resolve => setTimeout(resolve, ms || 15));
(async () => {
  doc.querySelector('[data-view="quran"]').click();
  await tick();
  doc.querySelector('.tab[data-mode="surah"]').click();
  await tick();
  const surah = doc.querySelector('#surahList [data-surah="1"]');
  check('surah list loaded', !!surah);
  surah.click();
  await tick(80);
  check('main measurement picker is populated from the open Quran text', doc.getElementById('steMeasureAyah').value === '1:1');
  doc.getElementById('steMeasureKey').value = 'ephemeral-test-key';
  doc.getElementById('steLoadModelBtn').click();
  for (let i = 0; i < 30 && doc.getElementById('steStartMeasureBtn').disabled; i++) await tick();
  check('model and reference load only after explicit button', !doc.getElementById('steStartMeasureBtn').disabled);
  check('runtime key is passed to client and cleared from the input', createdKey === 'ephemeral-test-key' && doc.getElementById('steMeasureKey').value === '');
  doc.getElementById('steMeasureAyah').value = '3:1';
  doc.getElementById('steStartMeasureBtn').click();
  check('ayah outside the open reading is rejected before model listen', listenCalls === 0 && /বর্তমান খোলা পাঠে নেই/.test(doc.getElementById('steMeasureStatus').textContent));
  doc.getElementById('steMeasureAyah').value = '1:1';
  doc.getElementById('steStartMeasureBtn').click();
  for (let i = 0; i < 60 && doc.getElementById('steMeasureResult').hidden; i++) await tick();
  check('selected ayah is reported to the SDK', JSON.stringify(reportRecited) === JSON.stringify([1, 1, 1]));
  check('whole-take measurement is displayed', !doc.getElementById('steMeasureResult').hidden && /মডেল–reference তুলনা সম্পন্ন/.test(doc.getElementById('steMeasureResult').textContent));
  check('site detail and a safe diagnostic JSON are available', !doc.getElementById('steMeasureDetails').hidden && doc.getElementById('steMeasureJson').textContent.includes('ste-main-measurement/1'));
  check('diagnostic JSON excludes the supplied key and audio', !doc.getElementById('steMeasureJson').textContent.includes('ephemeral-test-key') && !/audioData|pcm|Float32Array/.test(doc.getElementById('steMeasureJson').textContent));
  check('the result contains no learner accusation', !/আপনি ভুল|আপনার ভুল|ভুল করেছেন/.test(doc.getElementById('steMeasureResult').textContent));
  check('default preset comes from the live model calibration', /balanced preset/.test(doc.getElementById('steMeasureResult').textContent));
  console.log(failures ? failures + ' FAILURE(S)' : 'Main-app live-flow smoke: ALL CHECKS PASSED');
  process.exit(failures ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
