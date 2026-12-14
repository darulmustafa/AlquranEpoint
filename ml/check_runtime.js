/* check_runtime.js — does the browser forward pass match ONNX Runtime?

   Run:  node ml/check_runtime.js

   The browser runs madd_weights.json through js/madd/runtime.js; the exporter
   verified madd_model.onnx against PyTorch. If those two agree on the same
   inputs, the whole chain Python → ONNX → JS is consistent. This test is what
   makes the "runs on the phone" claim checkable rather than hopeful.

   Needs `python -m onnxruntime` via the repo venv; set PYTHON=/path/to/python
   if your interpreter lives somewhere unusual.
*/
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const PY = process.env.PYTHON || '/tmp/venv/bin/python';

// runtime.js talks to window/MaddFeatures; give it the minimum it needs
global.window = global;
global.fetch = function (url) {
  const file = path.join(ROOT, url.replace(/^\.?\//, ''));
  return Promise.resolve({
    json: () => Promise.resolve(JSON.parse(fs.readFileSync(file, 'utf8')))
  });
};
eval(fs.readFileSync(path.join(ROOT, 'js/madd/features.js'), 'utf8'));
eval(fs.readFileSync(path.join(ROOT, 'js/madd/runtime.js'), 'utf8'));

const vectors = JSON.parse(fs.readFileSync(path.join(ROOT, 'ml/runtime_vectors.json'), 'utf8'));

// spec comes out of python as (3, 64, 24) nested lists — flatten fully, not
// one level deep (a one-level flatten silently produced 192 numbers instead
// of 4608 and looked like a model bug).
const flat = (x) => Array.isArray(x[0]) ? x.reduce((a, b) => a.concat(flat(b)), []) : x;

(async () => {
  await window.MaddRuntime.load();

  // Both sides must receive the SAME standardised stats. Raw stats are what
  // features.extract() returns; the model consumes (x - mu) / sd.
  const meta = vectors.meta;
  const normStats = (raw) => {
    const out = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = (raw[i] - meta.stats_mu[i]) / (meta.stats_sd[i] || 1e-6);
    return out;
  };

  // 1) the JS logits
  const jsOut = [];
  const pySamples = [];
  for (const v of vectors.samples) {
    const spec = Float32Array.from(flat(v.spec));
    if (spec.length !== 3 * 64 * 24) throw new Error(`bad spec length ${spec.length}`);
    const stats = normStats(v.stats);
    jsOut.push(await window.MaddRuntime.rawLogits(spec, stats));
    pySamples.push({ spec: v.spec, stats: Array.from(stats) });
  }

  // 2) the ONNX Runtime logits, computed by python in one batch
  const input = path.join(require('os').tmpdir(), 'madd_runtime_in.json');
  fs.writeFileSync(input, JSON.stringify(pySamples));
  const py = `
import json, sys, numpy as np, onnxruntime as ort
items = json.load(open(sys.argv[1]))
spec = np.array([np.array(i["spec"], dtype=np.float32).reshape(3, 64, 24) for i in items])
stats = np.array([i["stats"] for i in items], dtype=np.float32)
sess = ort.InferenceSession(sys.argv[2], providers=["CPUExecutionProvider"])
print(json.dumps(sess.run(None, {"spec": spec, "stats": stats})[0].tolist()))
`;
  const out = execFileSync(PY, ['-c', py, input, path.join(ROOT, 'js/madd/model/madd_model.onnx')], {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024
  });
  const onnxOut = JSON.parse(out);

  let worst = 0, worstAt = '';
  for (let i = 0; i < onnxOut.length; i++) {
    for (let k = 0; k < onnxOut[i].length; k++) {
      const d = Math.abs(onnxOut[i][k] - jsOut[i][k]);
      if (d > worst) { worst = d; worstAt = `sample ${i}, logit ${k}`; }
    }
  }
  console.log(`logits compared: ${onnxOut.length} samples x ${onnxOut[0].length}`);
  console.log(`max |onnxruntime - js| = ${worst.toExponential(2)}  (${worstAt})`);

  // 3) agreement on the predicted class matters more than the logit values
  let agree = 0;
  for (let i = 0; i < onnxOut.length; i++) {
    const a = onnxOut[i].indexOf(Math.max(...onnxOut[i]));
    const b = jsOut[i].indexOf(Math.max(...jsOut[i]));
    if (a === b) agree++;
  }
  console.log(`argmax agreement: ${agree}/${onnxOut.length}`);

  const ok = worst < 1e-3 && agree === onnxOut.length;
  console.log(ok ? 'RUNTIME PARITY OK' : 'RUNTIME PARITY FAILED');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
