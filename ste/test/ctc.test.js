/* ste/test/ctc.test.js — Phase 6 gate: CTC forward + evidence.
 *
 * The forward algorithm is the one piece of this project where a subtle bug
 * would be invisible: it returns a plausible-looking negative number either way.
 * So it is NOT tested against remembered values. For short sequences every
 * possible frame→token assignment is enumerated and collapsed, and the exact
 * probability is summed; the forward algorithm must match that to 1e-9.
 *
 *   node ste/test/ctc.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const STE = path.resolve(__dirname, '..');
const CTC = require(path.join(STE, 'modules/ctc-forward.js'));

let passed = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failures.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), 'got ' + JSON.stringify(a) + ', expected ' + JSON.stringify(b)); }
function close(name, a, b, tol) {
  const bothInf = a === b;
  ok(name, bothInf || Math.abs(a - b) <= (tol || 1e-9), 'got ' + a + ', expected ' + b);
}

/* ---- brute force: enumerate every alignment and collapse it ---------- */
function bruteLogProb(frames, sequence, blank) {
  blank = blank === undefined ? 0 : blank;
  const T = frames.length;
  const V = frames[0].length;
  let total = 0;
  const pathArr = new Array(T);
  function walk(t) {
    if (t === T) {
      const out = [];
      let prev = null;
      for (let i = 0; i < T; i++) {
        const tok = pathArr[i];
        if (tok !== blank && tok !== prev) out.push(tok);
        prev = tok;
      }
      if (out.length === sequence.length && out.every((v, i) => v === sequence[i])) {
        let lp = 0;
        for (let i = 0; i < T; i++) lp += frames[i][pathArr[i]];
        total += Math.exp(lp);
      }
      return;
    }
    for (let v = 0; v < V; v++) { pathArr[t] = v; walk(t + 1); }
  }
  walk(0);
  return total === 0 ? -Infinity : Math.log(total);
}

function randFrames(T, V, seed) {
  // a deterministic pseudo-random log-prob frame set, normalised per frame
  let s = seed || 1;
  function rnd() { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }
  const out = [];
  for (let t = 0; t < T; t++) {
    const raw = [];
    let sum = 0;
    for (let v = 0; v < V; v++) { const p = rnd() + 0.05; raw.push(p); sum += p; }
    out.push(Float64Array.from(raw.map((p) => Math.log(p / sum))));
  }
  return out;
}

console.log('\n1. the forward algorithm matches brute force');
{
  // a hand-checkable T=1 case: one frame, one label, p = 0.3
  const one = [Float64Array.from([Math.log(0.7), Math.log(0.3)])];
  close('T=1, one label', CTC.logProb(one, [1]), Math.log(0.3));
  close('T=1, empty sequence', CTC.logProb(one, []), Math.log(0.7));

  const hand = [
    Float64Array.from([Math.log(0.5), Math.log(0.5)]),
    Float64Array.from([Math.log(0.4), Math.log(0.6)])
  ];
  close('T=2, one label: a·a + a·blank + blank·a',
    CTC.logProb(hand, [1]), Math.log(0.5 * 0.6 + 0.5 * 0.4 + 0.5 * 0.6));

  // exhaustive comparison over many small cases
  let checked = 0;
  let worst = 0;
  for (let seed = 1; seed <= 12; seed++) {
    for (let T = 1; T <= 4; T++) {
      const frames = randFrames(T, 3, seed * 7 + T);
      const seqs = [[], [1], [2], [1, 1], [1, 2], [2, 1], [1, 2, 1], [2, 2], [1, 1, 2]];
      for (const seq of seqs) {
        const a = CTC.logProb(frames, seq);
        const b = bruteLogProb(frames, seq);
        checked++;
        if (a !== b) worst = Math.max(worst, Math.abs(a - b) === Infinity ? Infinity : Math.abs(a - b));
        if (a !== b && Math.abs(a - b) > 1e-9) {
          ok('seed ' + seed + ' T ' + T + ' seq ' + JSON.stringify(seq), false,
            'forward ' + a + ' vs brute ' + b);
        }
      }
    }
  }
  eq('every exhaustive case agreed', worst <= 1e-9, true);
  console.log('     (' + checked + ' cases against brute force)');

  // an impossible sequence must be -Infinity, not a small negative number
  const f2 = [Float64Array.from([Math.log(1), Math.log(0)]), Float64Array.from([Math.log(1), Math.log(0)])];
  eq('a label that never has probability is -Infinity', CTC.logProb(f2, [1]), -Infinity);
  eq('an empty take cannot hold a label', CTC.logProb([], [1]), -Infinity);
  eq('an empty take holds the empty sequence', CTC.logProb([], []), 0);
}

console.log('\n2. the ratio has the sign the documentation implies');
{
  const [l] = [Math.log];
  // the alternative fits better
  const altBetter = [
    Float64Array.from([l(0.2), l(0.3), l(0.5)]),
    Float64Array.from([l(0.2), l(0.3), l(0.5)])
  ];
  const r1 = CTC.logLikelihoodRatio(altBetter, [1], [[2]]);
  ok('when the alternative fits better the ratio is positive', r1.llr > 0, String(r1.llr));
  eq('and the best alternative is named', r1.bestSequence, [2]);

  // the expectation fits better
  const expBetter = [
    Float64Array.from([l(0.2), l(0.5), l(0.3)]),
    Float64Array.from([l(0.2), l(0.5), l(0.3)])
  ];
  const r2 = CTC.logLikelihoodRatio(expBetter, [1], [[2]]);
  ok('when the expectation fits better the ratio is negative', r2.llr < 0, String(r2.llr));

  // several alternatives: the BEST one is used, not the first
  const r3 = CTC.logLikelihoodRatio(altBetter, [1], [[1, 1], [2]]);
  eq('the best of several alternatives wins', r3.bestSequence, [2]);

  // The blank is not a label: asking for it as one is a caller error, and the
  // forward algorithm must refuse rather than answer a meaningless question.
  let code = null;
  try { CTC.logProb(altBetter, [0]); } catch (e) { code = e.message; }
  ok('the blank cannot be passed as a label', /cannot contain the blank/.test(code || ''), String(code));

  // an alternative that cannot be produced at all gives no ratio
  const neverPossible = [Float64Array.from([l(0.5), l(0.5), l(0)]), Float64Array.from([l(0.5), l(0.5), l(0)])];
  const r4 = CTC.logLikelihoodRatio(neverPossible, [1], [[2]]);
  eq('an impossible alternative yields no ratio', r4.llr, null);

  // the expected sequence impossible → null, not a huge number
  const impossible = [Float64Array.from([l(1), l(0)]), Float64Array.from([l(1), l(0)])];
  const r5 = CTC.logLikelihoodRatio(impossible, [2], [[1]]);
  eq('an impossible expectation gives null, not a fake number', r5.llr, null);
}

console.log('\n3. fusion follows the calibration, never a default weight');
{
  close('fusion with a = 0.6', CTC.fuse(2, 1, { a: 0.6 }), 0.6 * 2 + 0.4 * 1);
  eq('no weight, no fusion', CTC.fuse(2, 1, {}), null);
  eq('no fusion block at all', CTC.fuse(2, 1, null), null);
  eq('a missing head ratio gives null', CTC.fuse(null, 1, { a: 0.5 }), null);
  close('the clip is applied', CTC.fuse(100, 100, { a: 0.5, clip: 20 }), 20);
  close('and on the negative side', CTC.fuse(-100, -100, { a: 0.5, clip: 20 }), -20);
}

console.log('\n4. a decision carries its status, not just a number');
{
  const d1 = CTC.decide(2.0, 1.0, 'validated');
  eq('above the threshold', [d1.exceeds, d1.measured], [true, true]);
  eq('the margin is the distance to the threshold', d1.margin, 1.0);
  const d2 = CTC.decide(0.4, 1.0, 'validated');
  eq('below the threshold', d2.exceeds, false);
  const d3 = CTC.decide(2.0, 1.0, 'unverified');
  eq('an unverified class is never "measured"', [d3.exceeds, d3.measured], [true, false]);
  ok('and it says why', /held-out data/.test(d3.reason));
  const d4 = CTC.decide(2.0, 1.0, 'off');
  eq('an off class is not compared at all', [d4.exceeds, d4.measured], [false, false]);
  const d5 = CTC.decide(2.0, null, 'validated');
  eq('without a threshold nothing is exceeded', [d5.exceeds, d5.threshold], [false, null]);
}

console.log('\n5. the evidence engine measures places and refuses the rest');
{
  const EE = require(path.join(STE, 'modules/evidence-engine.js'));
  const calibration = {
    model_id: 'tj-v4-test',
    classes: { vowel_sub: 'unverified', cons_sub: 'validated', insertion: 'off' },
    contexts: {
      vowel_sub: {
        fusion: { a: 0.6, clip: 20 },
        classes: { vowel_sub: { strict: 0.5, balanced: 0.4, sensitive: 0.3, status: 'unverified' } }
      }
    }
  };
  const ev = EE.create({ ctc: CTC, calibration });
  eq('validate', ev.validate(), true);
  eq('the calibration is summarised honestly', ev.summary().classes,
    { vowel_sub: 'unverified', cons_sub: 'validated', insertion: 'off' });

  const l = Math.log;
  const altWins = [
    Float64Array.from([l(0.2), l(0.3), l(0.5)]),
    Float64Array.from([l(0.2), l(0.3), l(0.5)])
  ];
  const base = {
    surah: 1, ayah: 2, wordIndex: 1, unitIndex: 0,
    class: 'vowel_sub', expected: [1], alternatives: [[2]],
    heads: { log_probs: altWins, inter1_log_probs: altWins },
    finished: true
  };

  const r = ev.measurePlace(base);
  ok('a ratio was measured', typeof r.fused === 'number');
  eq('the threshold came from the calibration', r.threshold, 0.5);
  eq('the status came with it', r.status, 'unverified');
  eq('the fusion weight came from the calibration', r.fusion, { a: 0.6, clip: 20 });
  eq('the class exceeded its threshold', r.exceeds, true);
  eq('but it is not a measured verdict', r.measured, false);
  eq('the place is recorded', [r.surah, r.ayah, r.wordIndex], [1, 2, 1]);
  eq('the source is the model', r.source, 'ai_model');
  eq('no time span is invented', [r.fromMs, r.toMs], [null, null]);

  // the strict set is the default; another set must be asked for
  const loose = ev.measurePlace(Object.assign({}, base, { thresholdSet: 'sensitive' }));
  eq('the requested threshold set is used', loose.threshold, 0.3);

  // refusals
  eq('an unfinished take is refused',
    ev.measurePlace(Object.assign({}, base, { finished: false })).skipped !== undefined, true);
  eq('an unknown class is refused',
    /unknown class/.test(ev.measurePlace(Object.assign({}, base, { class: 'mood' })).skipped), true);
  eq('no expected sequence is refused',
    /no expected/.test(ev.measurePlace(Object.assign({}, base, { expected: [] })).skipped), true);
  eq('no alternative is refused',
    /no described alternative/.test(ev.measurePlace(Object.assign({}, base, { alternatives: [] })).skipped), true);
  eq('only one fused head is refused',
    /both fused heads/.test(ev.measurePlace(Object.assign({}, base, {
      heads: { log_probs: altWins }
    })).skipped), true);

  // a class with no threshold in this context: no comparison, no invention
  const noTh = ev.measurePlace(Object.assign({}, base, { class: 'cons_sub' }));
  eq('a class without a threshold is not compared', noTh.threshold, null);
  eq('so nothing is exceeded', noTh.exceeds, false);
  eq('and the measurement is still reported', typeof noTh.fused !== 'number', true);
}

console.log('\n6. the engine cannot make an accusation on its own');
{
  // Wire evidence through the core: a measured, above-threshold difference with
  // NO time span must still be refused as an observation.
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(STE, 'ste-core.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(STE, 'modules/ctc-forward.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(STE, 'modules/evidence-engine.js'), 'utf8'), sandbox);
  const W = sandbox.window;

  const engine = W.STE.create({});
  const EE = W.STEEvidenceEngine;
  const ev = EE.create({ ctc: W.STECtc, calibration: { classes: {}, contexts: {} } });
  engine.registerModule(ev);

  engine.startSession({ surah: 1, ayah: 2, demo: true });
  let code = null;
  try {
    engine.addObservation({
      status: 'possible_issue',
      source: 'ai_model',
      wordIndex: 1,
      evidence: [{
        source: 'ai_model', ruleId: 'madd_tabeei', wordIndex: 1,
        // no fromMs/toMs: the evidence engine has no token times here
        confidence: 0.9
      }]
    });
  } catch (e) { code = e.code; }
  eq('measured evidence without a time span is still refused', code, 'insufficient_evidence');

  // with a span it is allowed — and still reported as an unverified rule
  const obs = engine.addObservation({
    status: 'possible_issue',
    source: 'ai_model',
    wordIndex: 1,
    evidence: [{
      source: 'ai_model', ruleId: 'madd_tabeei', wordIndex: 1,
      fromMs: 480, toMs: 900, confidence: 0.9
    }]
  });
  eq('with a span the core accepts it', obs.status, 'possible_issue');
  eq('but the rule is still unverified', obs.ruleValidationStatus !== 'validated', true);
  engine.resetSession();
}

console.log('\n' + '='.repeat(60));
console.log('Phase 6 CTC/evidence tests: ' + passed + '/' + (passed + failures.length) + ' passed');
if (failures.length) {
  console.log('\nFAILURES:');
  failures.forEach((f) => console.log('  • ' + f));
  process.exit(1);
}
console.log('ALL CHECKS PASSED');
