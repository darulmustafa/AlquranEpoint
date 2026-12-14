/* Feature parity check: ml/features.py (numpy) vs js/madd/features.js
   Run:  node ml/check_parity.js
   Fails loudly if the two implementations drift — a model trained on Python
   features must receive the same numbers in the browser. */
const fs = require('fs');
const path = require('path');

eval(fs.readFileSync(path.join(__dirname, '..', 'js', 'madd', 'features.js'), 'utf8'));
const F = globalThis.MaddFeatures;

const flat = (v) => Array.isArray(v) ? v.reduce((a, b) => a.concat(flat(b)), []) : [v];

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'parity_vectors.json'), 'utf8'));
let worstSpec = 0, worstStats = 0;
vectors.samples.forEach((s, i) => {
  const out = F.extract(new Float32Array(s.audio), { refMs: 110 });
  const refSpec = flat(s.spec);
  if (refSpec.length !== out.spec.length) {
    console.error(`sample ${i}: length mismatch py=${refSpec.length} js=${out.spec.length}`);
    process.exit(1);
  }
  for (let k = 0; k < refSpec.length; k++) {
    const d = Math.abs(out.spec[k] - refSpec[k]);
    if (!isFinite(d)) { console.error(`sample ${i}: non-finite at ${k}`); process.exit(1); }
    worstSpec = Math.max(worstSpec, d);
  }
  for (let k = 0; k < out.stats.length; k++) {
    worstStats = Math.max(worstStats, Math.abs(out.stats[k] - s.stats[k]));
  }
});

console.log(`spec  max |python - js| = ${worstSpec.toFixed(4)}  (float32 FFT tolerance)`);
console.log(`stats max |python - js| = ${worstStats.toFixed(6)}`);
// Both sides now use a 512-point FFT, so features agree to float precision.
// Remaining error: float32 rounding on the JS side. Measured: spec 0.00002,
// stats 0.0007. A tolerance of 0.01 still catches any real divergence.
const ok = worstSpec < 0.01 && worstStats < 0.01;
console.log(ok ? 'PARITY OK' : 'PARITY FAILED');
process.exit(ok ? 0 : 1);
