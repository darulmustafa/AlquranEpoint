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

  // a class with no threshold in this context: no comparison, no invention.
  // The fused value is still a measurement (docs step 9: every value is
  // computed whatever the status; only a threshold lets it flag).
  const noTh = ev.measurePlace(Object.assign({}, base, { class: 'cons_sub' }));
  eq('a class without a threshold is not compared', noTh.threshold, null);
  eq('so nothing is exceeded', noTh.exceeds, false);
  eq('and the measurement is still reported', typeof noTh.fused === 'number', true);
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

console.log('\n7. the window reuse is exact: tables equal the full forward');
{
  // Every window of several sequences, replaced by several alternatives, must
  // equal the full forward log-likelihood of the complete alternative — the
  // reuse is an optimisation only, never a different number.
  let checked = 0, worst = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const frames = randFrames(1 + (seed % 6), 5, seed);
    for (const seq of [[1], [2, 1], [1, 1], [2, 1, 2, 1], [4, 4, 4], [1, 2, 3, 2]]) {
      const fb = CTC.forwardBackward(frames, seq);
      if (Math.abs(fb.ll - CTC.logProb(frames, seq)) > 1e-9) worst = 9;
      for (let p = 0; p <= seq.length; p++) {
        for (let k = 0; k <= seq.length - p; k++) {
          const orig = seq.slice(p, p + k);
          const id = CTC.altLogProb(frames, fb, p, k, orig);
          if (!(id === fb.ll || Math.abs(id - fb.ll) < 1e-9)) { worst = 9; }
          for (const nw of [[], [1], [2], [3], [4], [2, 2], [1, 4], [1, 2, 3]]) {
            const full = seq.slice(0, p).concat(nw).concat(seq.slice(p + k));
            const want = CTC.logProb(frames, full);
            const got = CTC.altLogProb(frames, fb, p, k, nw);
            checked++;
            if (want === -Infinity) { if (got !== -Infinity) worst = 9; continue; }
            worst = Math.max(worst, Math.abs(want - got));
          }
        }
      }
    }
  }
  ok('every window alternative equals the full forward (' + checked + ' cases)',
    worst < 1e-8, 'worst difference ' + worst);
  ok('the identity alternative is the expected likelihood', worst < 1e-8);

  // the empty sequence as the base: only an insertion is possible
  const fr = randFrames(3, 5, 99);
  const fb0 = CTC.forwardBackward(fr, []);
  close('inserting into nothing equals the full forward', CTC.altLogProb(fr, fb0, 0, 0, [2]), CTC.logProb(fr, [2]));
  close('deleting nothing equals the full forward', CTC.altLogProb(fr, fb0, 0, 0, []), CTC.logProb(fr, []));
  // a window outside the sequence is refused, never clamped
  let threw = false;
  try { CTC.altLogProb(fr, fb0, 1, 1, [2]); } catch (e) { threw = true; }
  ok('a window outside the sequence is refused', threw);
  threw = false;
  try { CTC.altLogProb(fr, null, 0, 0, [2]); } catch (e) { threw = true; }
  ok('altLogProb without its tables is refused', threw);
}

console.log('\n8. the documented check: sites, alternatives, classes, flags');
{
  const EE = require(path.join(STE, 'modules/evidence-engine.js'));
  // A calibration shaped exactly like the live model's (sdk.quranlab.ai/engine-vectors,
  // calibration 747b7b4c…, read 2026-12-14): the class list is an array, the
  // thresholds sit under contexts.<ctx>.sites.<class>.thresholds.<set>, the
  // fusion names its heads, the weights are per class with a default, the clip
  // is a pair and the inter1 preparation is stated in words.
  const calibration = {
    format: 'quranlab.tajweed-calibration/1', model_id: 'v4.0', default_context: 'c16_l64', default_preset: 'balanced',
    classes: ['vowel_sub', 'vowel_del', 'vowel_ins', 'short_to_long', 'long_to_short', 'cons_sub', 'cons_del', 'insertion'],
    contexts: {
      c16_l64: {
        fusion: {
          heads: ['log_probs', 'inter1_log_probs'],
          a: { cons_sub: 0.5, cons_del: 0.5, default: 0.8 },
          inter1_prep: "'|' (id 1) merged into blank (logaddexp), then -inf",
          clip: [-30, 30]
        },
        sites: {
          vowel_sub: { status: 'validated', thresholds: { strict: 1.0, balanced: 0.5, sensitive: 0.3, very_sensitive: 0.1 } },
          vowel_del: { status: 'validated', thresholds: { strict: 2.0, balanced: 1.0, sensitive: 0.5, very_sensitive: 0.1 } },
          vowel_ins: { status: 'experimental', thresholds: { strict: 1.5, balanced: 0.5, sensitive: 0.3, very_sensitive: 0.1 } },
          short_to_long: { status: 'validated', thresholds: { strict: 2.5, balanced: 1.5, sensitive: 1.0, very_sensitive: 0.5 } },
          long_to_short: { status: 'validated', thresholds: { strict: 2.5, balanced: 1.5, sensitive: 1.0, very_sensitive: 0.5 } },
          cons_sub: { status: 'validated', thresholds: { strict: 2.0, balanced: 1.0, sensitive: 0.5, very_sensitive: 0.1 } },
          cons_del: { status: 'off', thresholds: { strict: 2.0, balanced: 1.0, sensitive: 0.5, very_sensitive: 0.1 } },
          insertion: { status: 'off', thresholds: { strict: 2.0, balanced: 1.0, sensitive: 0.5, very_sensitive: 0.1 } }
        }
      }
    }
  };
  // The wrapper the live model hands out: { format, json, contexts, classes, … }
  const wrapper = { format: calibration.format, json: calibration, contexts: ['c16_l64'],
    classes: calibration.classes, sha256: 'test' };
  const ev = EE.create({ ctc: CTC, calibration: wrapper });
  eq('validate holds with the window tables', ev.validate(), true);
  eq('the summarised statuses come from the live site shape',
    ev.summary().classes.cons_del, 'off');
  eq('the calibration is read through its .json wrapper',
    ev.thresholdFor('c16_l64', 'vowel_sub', 'strict').threshold, 1.0);
  eq('a threshold is never invented for a missing set',
    ev.thresholdFor('c16_l64', 'vowel_sub', 'nope'), null);
  eq('a context that is not in the calibration has no threshold',
    ev.thresholdFor('c99', 'vowel_sub', 'strict'), null);
  eq('the fusion is the one the calibration names',
    ev.fusionFor('c16_l64').heads, ['log_probs', 'inter1_log_probs']);
  eq('an omitted threshold set uses calibration.default_preset',
    ev.measurePlace({
      class: 'vowel_sub', expected: [1], alternatives: [[2]],
      heads: { log_probs: [Float64Array.from([Math.log(0.2), Math.log(0.3), Math.log(0.5)])],
        inter1_log_probs: [Float64Array.from([Math.log(0.2), Math.log(0.3), Math.log(0.5)])] },
      calibration: wrapper, context: 'c16_l64', finished: true
    }).thresholdSet, 'balanced');

  // Step 1: the word bar ends a word and is dropped; word index kept.
  const ref = { units: [3, 32, 13, 25, 32, 1, 24, 34, 27, 32],
    words: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1], wordCount: 2 };
  const p = ev.pathOf(ref);
  eq('the path drops the word bar', p.path, [3, 32, 13, 25, 32, 24, 34, 27, 32]);
  eq('each unit keeps its word', p.word, [0, 0, 0, 0, 0, 1, 1, 1, 1]);

  // Steps 4–6: window, alternatives in order, and their classes.
  eq('a consonant with a vowel takes the vowel into its window',
    ev.windowOf(p.path, 0), { unitIndex: 0, start: 0, end: 2, units: [3, 32] });
  eq('a consonant followed by a consonant is its own window',
    ev.windowOf(p.path, 2), { unitIndex: 2, start: 2, end: 3, units: [13] });
  eq('a consonant followed by a long vowel takes the vowel into its window',
    ev.windowOf(p.path, 5), { unitIndex: 5, start: 5, end: 7, units: [24, 34] });
  const win = ev.alternativesOf(p.path, 0, 2);
  eq('the first alternative of a site is the first consonant substitution (by id, ascending)',
    [win[0].class, win[0].window], ['cons_sub', [2, 32]]);
  eq('a substitution of a consonant with the ikhfa nasal is cons_sub',
    win.some((a) => a.class === 'cons_sub' && a.window[0] === 30), true);
  eq('a vowel replaced by another vowel of the same length is vowel_sub',
    win.some((a) => a.class === 'vowel_sub' && a.window[1] === 31), true);
  eq('a short vowel replaced by its long partner is short_to_long',
    win.some((a) => a.class === 'short_to_long' && a.window[1] === 35), true);
  eq('a long vowel replaced by its short partner is long_to_short',
    ev.alternativesOf([24, 34], 0, 2).some((a) => a.class === 'long_to_short' && a.window[1] === 31), true);
  eq('deleting a vowel is vowel_del', win.some((a) => a.class === 'vowel_del' && a.window.length === 1), true);
  eq('deleting the consonant is cons_del', win.some((a) => a.class === 'cons_del' && a.window.length === 1), true);
  eq('no insertion comes from a window that already holds a vowel',
    win.some((a) => a.class === 'vowel_ins'), false);
  const consOnly = ev.alternativesOf(p.path, 2, 3);
  eq('a consonant alone gets the six vowel insertions (vowel_ins)',
    consOnly.filter((a) => a.class === 'vowel_ins').map((a) => a.window[1]), [31, 32, 33, 34, 35, 36]);
  eq('the class "insertion" never comes from this list',
    win.concat(consOnly).some((a) => a.class === 'insertion'), false);
  eq('the weight is per class, with the default from the calibration',
    [ev.weightFor(calibration.contexts.c16_l64.fusion, 'cons_sub'),
     ev.weightFor(calibration.contexts.c16_l64.fusion, 'vowel_sub')], [0.5, 0.8]);
  eq('the clip is read as its pair', ev.clipOf(calibration.contexts.c16_l64.fusion), [-30, 30]);
  close('an impossible ratio becomes -30 before the clip', ev.fusedValue(-Infinity, -Infinity, 0.8, [-30, 30]), -30);
  close('and a huge one is clipped after fusing', ev.fusedValue(100, 100, 0.8, [-30, 30]), 30);

  // Step 2: inter1 preparation — the word bar folded into blank, then -inf.
  const l = Math.log;
  const row = Float64Array.from([l(0.5), l(0.2), l(0.3), 0, 0]);
  const prepared = ev.prepareInter1([row], calibration.contexts.c16_l64.fusion.inter1_prep, 0, 1);
  close('the word bar is merged into the blank (logaddexp)', Math.exp(prepared.B[0][0]), 0.7);
  eq('and the word bar becomes -infinity', prepared.B[0][1], -Infinity);
  eq('a preparation it does not recognise is refused, never guessed',
    /unrecognised fusion.inter1_prep/.test(ev.prepareInter1([row], 'something else', 0, 1).refused), true);

  /* Steps 3 and 7–9 on frames built so the answer is known by construction:
     the model strongly heard vowel 31 after consonant 3 at the first site, while
     the ayah's path has vowel 32 there. On every other frame the path's own
     label is the peak. */
  const T = 18, V = 38;   // two frames per unit of the 9-unit path: not one unit is cut off
  const seqPath = p.path;            // [3,32,13,25,32,24,34,27,32]
  function framesFor(heard) {
    const rows = [];
    for (let t = 0; t < T; t++) {
      const r = new Float64Array(V).fill(-12);
      // one token per frame, one blank between units as the path needs
      const j = Math.floor(t / 2);
      r[0] = -12;
      if (t % 2 === 1) r[heard[j]] = Math.log(0.98);
      else r[0] = Math.log(0.5);
      rows.push(r);
    }
    return rows;
  }
  function flat(rows) {
    const a = new Float32Array(T * V);
    rows.forEach((r, t) => { for (let c = 0; c < V; c++) a[t * V + c] = r[c]; });
    return a;
  }
  const heard = seqPath.slice(); heard[1] = 31;   // the vowel at site 0: 31 instead of 32
  const lp = flat(framesFor(heard));
  const res = ev.measureSites({
    reference: ref, heads: { log_probs: lp, inter1_log_probs: lp },
    frames: T, classes: V, blank: 0, wordBar: 1,
    vocab: null, calibration: wrapper, context: 'c16_l64',
    thresholdSet: 'strict', finished: true
  });
  ok('the take is measured', res.measured === true);
  eq('every consonant is a site and nothing else is', res.siteCount, 5);
  eq('the first site is unit 0, window [0,2), word 0',
    [res.sites[0].i, res.sites[0].window, res.sites[0].word, res.sites[0].units], [0, [0, 2], 0, [3, 32]]);
  const site0 = res.sites[0];
  const vs = site0.classes.find((c) => c.class === 'vowel_sub');
  ok('the vowel the model heard (31) is the alternative of vowel_sub', vs && vs.alternative[1] === 31);
  ok('its fused ratio is positive and well above the threshold', vs && vs.fused > vs.threshold);
  eq('so vowel_sub is flagged at that site', vs.flagged, true);
  eq('and it is the site class', site0.siteClass, 'vowel_sub');
  eq('the strict threshold came from the calibration', vs.threshold, 1.0);
  eq('the threshold set was named, not defaulted', res.thresholdSet, 'strict');
  ok('the site is in mustFlag as [unit, class]', res.mustFlag.some((f) => f[0] === 0 && f[1] === 'vowel_sub'));
  ok('the ratio on both heads is reported', typeof vs.llr_log_probs === 'number' && typeof vs.llr_inter1 === 'number');
  ok('the fused value is the weighted head ratio',
    Math.abs(vs.fused - (0.8 * vs.llr_log_probs + 0.2 * vs.llr_inter1)) < 1e-5);
  ok('no score, verdict or wrong is returned',
    !('score' in res) && !('verdict' in res) && !('wrong' in res));

  // a class whose status is `off` never flags, even far above its threshold
  const offRow = site0.classes.find((c) => c.class === 'cons_del');
  if (offRow) eq('an off class never flags', offRow.flagged, false);

  // a class that is not `validated` is measured, but flags only on opt-in — and
  // an `off` class never flags, even when opted into. The same frames and the
  // same threshold, only the class's status in the calibration differs.
  function withStatus(cls, status) {
    const c2 = JSON.parse(JSON.stringify(calibration));
    c2.contexts.c16_l64.sites[cls].status = status;
    return { format: c2.format, json: c2, contexts: ['c16_l64'], classes: c2.classes };
  }
  const run = (calW, extra) => ev.measureSites(Object.assign({
    reference: ref, heads: { log_probs: lp, inter1_log_probs: lp },
    frames: T, classes: V, blank: 0, wordBar: 1, calibration: calW,
    context: 'c16_l64', thresholdSet: 'strict', finished: true
  }, extra || {}));
  const asExp = run(withStatus('vowel_sub', 'experimental'));
  const vsExp = asExp.sites[0].classes.find((c) => c.class === 'vowel_sub');
  ok('an experimental class is still measured above its threshold',
    vsExp && vsExp.fused > vsExp.threshold, vsExp && (vsExp.fused + ' vs ' + vsExp.threshold));
  eq('but it does not flag by default', vsExp.flagged, false);
  const asExpOptIn = run(withStatus('vowel_sub', 'experimental'), { optIn: ['vowel_sub'] });
  eq('it flags when the learner opted into that class',
    asExpOptIn.sites[0].classes.find((c) => c.class === 'vowel_sub').flagged, true);
  eq('an unverified class also waits for opt-in',
    run(withStatus('vowel_sub', 'unverified')).sites[0].classes.find((c) => c.class === 'vowel_sub').flagged, false);
  const asOff = run(withStatus('vowel_sub', 'off'), { optIn: ['vowel_sub'] });
  eq('an off class never flags, even opted into',
    asOff.sites[0].classes.find((c) => c.class === 'vowel_sub').flagged, false);
  eq('nor is it the site class', asOff.sites[0].siteClass, null);

  // when the model heard the path itself, nothing is flagged
  const clean = ev.measureSites({
    reference: ref, heads: { log_probs: flat(framesFor(seqPath)), inter1_log_probs: flat(framesFor(seqPath)) },
    frames: T, classes: V, blank: 0, wordBar: 1, calibration: wrapper, context: 'c16_l64', finished: true
  });
  eq('a correct take has no flag at strict', clean.mustFlag, []);

  // threshold is strictly greater: equal is not flagged
  eq('a fused value equal to the threshold is not flagged',
    CTC.decide(1.0, 1.0, 'validated').exceeds, false);

  // refusals
  eq('a running take is refused', /not ended|has not ended/.test(
    ev.measureSites({ finished: false }).skipped || ''), true);
  eq('a missing head is refused', /both fused heads/.test(
    ev.measureSites({ reference: ref, heads: { log_probs: lp }, frames: T, classes: V, finished: true }).skipped), true);
  eq('a frame count that does not match the head is refused', /not 8 x 38/.test(
    ev.measureSites({ reference: ref, heads: { log_probs: lp, inter1_log_probs: lp }, frames: 8, classes: V, finished: true }).skipped), true);
  eq('no reference is refused', /no expected sequence/.test(
    ev.measureSites({ reference: null, heads: { log_probs: lp, inter1_log_probs: lp }, frames: T, classes: V, finished: true }).skipped), true);
  eq('the module says which steps it does not implement',
    ev.notImplemented.indexOf('madd') > -1 && ev.notImplemented.indexOf('spans') > -1, true);
  // the word bar at the end of a reference is dropped, never measured as a unit
  eq('a trailing word bar leaves the same path',
    ev.pathOf({ units: [3, 32, 1], words: [0, 0, 0] }).path, [3, 32]);
}

console.log('\n' + '='.repeat(60));
console.log('Phase 6 CTC/evidence tests: ' + passed + '/' + (passed + failures.length) + ' passed');
if (failures.length) {
  console.log('\nFAILURES:');
  failures.forEach((f) => console.log('  • ' + f));
  process.exit(1);
}
console.log('ALL CHECKS PASSED');
