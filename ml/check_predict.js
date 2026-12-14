/* check_predict.js — end-to-end check of the browser prediction path.

   Run:  /tmp/venv/bin/python ml/make_predict_vectors.py && node ml/check_predict.js

   This is the test that matters for the user: take labelled clips the model has
   NEVER seen, push them through exactly the code the phone runs
   (MaddFeatures.extract → MaddRuntime.predict), and report accuracy. If this
   prints a good number the browser path works; if it prints a bad one, the
   pipeline is broken regardless of what the training log said.

   Remember what the number means: the clips are synthetic tones. It measures
   the plumbing, not your recitation.
*/
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
global.window = global;
global.fetch = function (url) {
  const file = path.join(ROOT, url.replace(/^\.?\//, ''));
  return Promise.resolve({ json: () => Promise.resolve(JSON.parse(fs.readFileSync(file, 'utf8'))) });
};
eval(fs.readFileSync(path.join(ROOT, 'js/madd/features.js'), 'utf8'));
eval(fs.readFileSync(path.join(ROOT, 'js/madd/runtime.js'), 'utf8'));

const vectors = JSON.parse(fs.readFileSync(path.join(ROOT, 'ml/predict_vectors.json'), 'utf8'));

(async () => {
  await window.MaddRuntime.load();
  let right = 0, confident = 0, correctWhenConfident = 0;
  const confusion = {};
  const probsByLabel = {};
  const t0 = Date.now();

  for (const s of vectors.samples) {
    const audio = Float32Array.from(s.audio);
    const res = await window.MaddRuntime.predict(audio, { refMs: s.ref_ms });
    const ok = res.label === s.truth || (res.label === null && res.top === s.truth);
    if (res.label !== null) { confident++; if (res.label === s.truth) correctWhenConfident++; }
    if (res.label === s.truth) right++;
    const key = `${s.truth} → ${res.label || '(uncertain: ' + res.top + ')'}`;
    confusion[key] = (confusion[key] || 0) + 1;
    (probsByLabel[s.truth] = probsByLabel[s.truth] || []).push(res.confidence);
  }

  const ms = Date.now() - t0;
  const n = vectors.samples.length;
  console.log(`clips: ${n}  (${vectors.note || 'unlabelled'})`);
  console.log(`answered correctly: ${right}/${n} = ${(right / n).toFixed(3)}`);
  console.log(`not-uncertain: ${confident}/${n}; correct among those = ${correctWhenConfident}/${confident}`);
  console.log(`mean time per clip (feature + forward pass): ${(ms / n).toFixed(0)} ms`);
  console.log('confusion:');
  Object.keys(confusion).sort().forEach((k) => console.log(`   ${k}  ${confusion[k]}`));

  const expected = vectors.min_accuracy;
  const ok = right / n >= expected;
  console.log(ok
    ? `OK — browser path reproduces the trained model (>= ${expected} expected on these clips)`
    : `FAILED — browser path is ${(right / n).toFixed(3)}, below ${expected}`);
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
