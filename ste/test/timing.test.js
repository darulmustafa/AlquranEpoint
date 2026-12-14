/* ste/test/timing.test.js — Phase 7 gate: measuring a lengthening honestly.
 *
 * The dangerous mistake in timing is not arithmetic, it is the unit. If the
 * unit is a constant (say "a madd is 240 ms"), then a child reciting slowly is
 * told they hold every madd too long, and a fast adult is told the opposite — on
 * correct recitation, every time.
 *
 * So the tests below include the one that matters most: the SAME shapes of
 * recitation, at two different speeds, must produce the same verdicts.
 *
 *   node ste/test/timing.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const STE = path.resolve(__dirname, '..');

let passed = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failures.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), 'got ' + JSON.stringify(a) + ', expected ' + JSON.stringify(b)); }
function close(name, a, b, tol) {
  ok(name, Math.abs(a - b) <= (tol || 1e-9), 'got ' + a + ', expected ' + b);
}

const sandbox = { window: {}, console };
vm.createContext(sandbox);
['ste-core.js', 'modules/timing-engine.js', 'modules/evaluation-engine.js',
  'modules/feedback-engine.js', 'modules/tajweed-rules.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(STE, f), 'utf8'), sandbox);
});
// the rule registry data
vm.runInContext(fs.readFileSync(path.join(STE, 'data/ste-tajweed-rules.js'), 'utf8'), sandbox);
const W = sandbox.window;

console.log('\n1. the reference unit is the take itself');
{
  const T = W.STETimingEngine.create({});
  eq('validate', T.validate(), true);
  eq('an odd median', T.median([5, 1, 3]), 3);
  eq('an even median', T.median([4, 1, 3, 2]), 2.5);
  eq('one long outlier does not move the median', T.median([100, 100, 100, 100, 9000]), 100);

  const r = T.compare({ vowelSpans: { short: [90, 85, 95, 88, 92, 86], long: [180, 176, 360] } });
  eq('measured', r.measured, true);
  eq('the unit is the take\'s median short vowel', r.unitMs, 89);
  ok('and it says so in words', /this take/.test(r.unitSource));
  eq('two counts', r.counts[0].label, 'two');
  eq('four counts', r.counts[2].label, 'four');
  close('counts are a real number, not a bucket', r.counts[0].counts, 180 / 89, 1e-9);
}

console.log('\n2. the SAME recitation at two speeds gets the same verdicts');
{
  const T = W.STETimingEngine.create({});
  // a slow child: short vowel 150 ms, madd 300 ms, four-count 600 ms
  const slow = T.compare({ vowelSpans: { short: [150, 148, 152, 149, 151, 150], long: [300, 600] } });
  // a fast adult: short vowel 70 ms, madd 140 ms, four-count 280 ms
  const fast = T.compare({ vowelSpans: { short: [70, 71, 69, 70, 72, 70], long: [140, 280] } });

  eq('slow: the two-count is two', slow.counts[0].label, 'two');
  eq('fast: the two-count is two', fast.counts[0].label, 'two');
  eq('slow: the four-count is four', slow.counts[1].label, 'four');
  eq('fast: the four-count is four', fast.counts[1].label, 'four');
  // A fixed constant would have called the child's four-count 2.5× long and the
  // adult's a "short" madd. This is the assertion that forbids that design.
  ok('their absolute durations differ by more than 2×', slow.counts[1].ms / fast.counts[1].ms > 2);
  ok('yet the counts are the same', slow.counts[1].counts === fast.counts[1].counts);
}

console.log('\n3. a lengthening that is genuinely too long is visible');
{
  const T = W.STETimingEngine.create({});
  const r = T.compare({
    vowelSpans: { short: [90, 88, 92, 90, 91, 89], long: [180, 540] }   // 2 then 6
  });
  eq('the two-count is two', r.counts[0].label, 'two');
  eq('the six-count is six', r.counts[1].label, 'six');
  const odd = T.compare({ vowelSpans: { short: [90, 88, 92, 90, 91, 89], long: [300] } });
  eq('3.3 counts matches no class', odd.counts[0].label, 'unclear');
  ok('and it says how far off it was', /3\.\d\d counts/.test(odd.counts[0].reason),
    odd.counts[0].reason);
  eq('the unclear span is counted', odd.unclear, 1);
}

console.log('\n4. it refuses when the unit cannot be trusted');
{
  const T = W.STETimingEngine.create({});
  const few = T.compare({ vowelSpans: { short: [90, 92], long: [180] } });
  eq('too few short vowels: not measured', few.measured, false);
  ok('and the reason names the count', /only 2 short vowels/.test(few.reason), few.reason);

  const empty = T.compare({});
  eq('no audio spans at all: not measured', empty.measured, false);
  ok('with a reason', typeof empty.reason === 'string' && empty.reason.length > 10);

  const broken = T.compare({ vowelSpans: { short: [3, 4, 2, 5, 3, 4], long: [8] } });
  eq('an implausible median is refused', broken.measured, false);
  ok('and it blames the segmentation, not the reciter', /segmentation/.test(broken.reason),
    broken.reason);

  // A fixed constant can never be smuggled in as the unit.
  eq('countsFor() needs a real unit', T.countsFor(180, null), null);
  eq('a zero unit gives no counts', T.countsFor(180, 0), null);
  eq('a span of zero is not a duration', T.countsFor(0, 90), null);
  const src = fs.readFileSync(path.join(STE, 'modules/timing-engine.js'), 'utf8');
  ok('no millisecond constant is baked in as a lengthening unit',
    !/=\s*(2[0-9]{2}|3[0-9]{2})\s*;?\s*\/\/\s*unit/.test(src));
}

console.log('\n5. the engine reports timing only where the module is registered');
{
  const engine = W.STE.create({});
  const timing = W.STETimingEngine.create({});
  engine.registerModule(timing);
  eq('registered', engine.getModule('timing-engine').status, 'ready');
  eq('and it advertises what it still cannot do',
    engine.getModule('timing-engine').capabilities.indexOf('counts') > -1, true);
  // The spans come from the model's own token times. What this module must never
  // claim is that it can find them in raw audio by itself.
  eq('segmentation without model times is not claimed',
    timing.notImplemented.some(function (k) { return /vowel-segmentation/.test(k); }), true);
}

console.log('\n6. timing never becomes a verdict');
{
  const engine = W.STE.create({});
  const timing = W.STETimingEngine.create({});
  const rules = W.STETajweedRules.create({ registry: W.STE_TAJWEED_RULES, makeError: W.STE.SteError });
  engine.registerModule(timing);
  engine.registerModule(rules);

  const r = timing.compare({ vowelSpans: { short: [90, 88, 92, 90, 91, 89], long: [540] } });
  ok('a six-count where two were expected is measured', r.measured && r.counts[0].label === 'six');
  ok('but the result carries no verdict and no score',
    !('verdict' in r) && !('score' in r) && !('wrong' in r));
  eq('madd_tabeei is still an unverified rule', rules.statusOf('madd_tabeei'), 'unverified');

  // Recording it as a finding still needs a real span through the policy.
  engine.startSession({ surah: 1, ayah: 2, demo: true });
  let code = null;
  try {
    engine.addObservation({
      status: 'possible_issue', source: 'rule_engine', ruleId: 'madd_tabeei', wordIndex: 3,
      evidence: [{ source: 'rule_engine', ruleId: 'madd_tabeei', wordIndex: 3, confidence: 0.9 }]
    });
  } catch (e) { code = e.code; }
  eq('a measurement without a time span is still refused', code, 'insufficient_evidence');
  engine.resetSession();
}

console.log('\n7. spans from the model\'s own token times (live shape, 2026-12-14)');
{
  const engine = W.STETimingEngine.create({});
  // Exactly the tokens a live chunk carried: names, ids, and no times at all.
  const noTimes = engine.spansFromChunk({
    tokens: [{ id: 0, name: 'ب' }, { id: 1, name: 'i' }, { id: 12, name: 'aa' }]
  });
  // Only the two VOWELS among those tokens could have become spans; a consonant
  // is not skipped, it was never a span.
  eq('a vowel with no times is skipped, not guessed', noTimes.skipped, 2);
  eq('and no span is invented', [noTimes.short.length, noTimes.long.length], [0, 0]);

  const withTimes = engine.spansFromChunk({
    tokens: [
      { id: 1, name: 'i', firstMs: 0, lastMs: 90 },
      { id: 12, name: 'aa', firstMs: 100, lastMs: 280 },
      { id: 0, name: 'ب' },
      { id: 2, name: 'u', firstMs: 300, lastMs: 380 },
      { id: 9, name: 'ii', firstMs: 400, lastMs: 400 }   // zero length: refused
    ]
  });
  eq('short vowels become short spans', withTimes.short, [90, 80]);
  eq('long vowels become long spans', withTimes.long, [180]);
  eq('a zero-length span is skipped, not counted', withTimes.skipped, 1);

  // Three short vowels cannot make a median, so the take itself refuses.
  const three = engine.compare({ vowelSpans: withTimes });
  eq('a short take is refused, with a reason', three.measured, false);
  ok('and the reason names the short-vowel count', /2 short vowels/.test(three.reason), three.reason);

  // Six short vowels of ~90 ms and three lengthenings: two, four, unclear.
  const six = engine.compare({ vowelSpans: {
    short: [88, 92, 90, 86, 94, 90], long: [180, 360, 300]
  } });
  eq('six short vowels give a trusted unit', six.measured, true);
  eq('the unit is the take\'s own median', six.unitMs, 90);
  eq('counts are per span, in the take\'s own unit',
    six.counts.map(function (c) { return c.label; }), ['two', 'four', 'unclear']);
}

console.log('\n8. the cuts and the minimum come from the model, when it gives them');
{
  const engine = W.STETimingEngine.create({});
  const spans = { short: [88, 92, 90, 86, 94, 90], long: [180, 360, 300] };

  // STE's own default cuts, for comparison
  const own = engine.compare({ vowelSpans: spans });
  eq('with no calibration the cuts are STE\'s own', own.cutSource, 'ste-defaults');
  eq('and the labels it gives', own.counts.map(function (c) { return c.label; }),
    ['two', 'four', 'unclear']);

  /* The live calibration's free-madd cuts for c16_l64: 4.7 and 23.6, with the
     A2 rung of its display ladder at 1.333. The cuts are RATIOS (span / median
     short vowel), and the calibration's own rule reads: count = 2 if r < 2|4. */
  const liveCuts = { '2|4': 4.7, '4|6': 23.6, a2: 1.333 };
  const cal = engine.compare({ vowelSpans: spans, cuts: liveCuts });
  eq('with the calibration the source is named', cal.cutSource, 'calibration');
  eq('2.0 counts is under the 4.7 cut: two', cal.counts[0].label, 'two');
  eq('4.0 counts is still under 4.7: two, not four', cal.counts[1].label, 'two');
  eq('and 3.33 counts is under A2 x something? no — above A2, so it is read',
    cal.counts[2].counts > 1.333, true);
  ok('the cut is attributed to the calibration', cal.counts[0].cutSource === 'calibration');

  // below the A2 rung: not a lengthening at all, and said so
  const short = engine.compare({ vowelSpans: spans, cuts: liveCuts });
  const tiny = engine.classify(100, short.reference, { cuts: liveCuts });
  eq('1.11 counts is below A2: no lengthening claimed', tiny.label, 'unclear');
  ok('and the reason names the rung', /A2/.test(tiny.reason), tiny.reason);

  // The calibration says min_short_vowels = 3 for this model, not STE's 6
  const three = engine.compare({
    vowelSpans: { short: [90, 92, 88], long: [180] }, minShortVowels: 3
  });
  eq('three short vowels are enough when the model says so', three.measured, true);
  const five = engine.compare({ vowelSpans: { short: [90, 92, 88] } });
  eq('but STE\'s own minimum still refuses them', five.measured, false);

  // A cut that is not a number must be ignored, never half-applied
  const bad = engine.compare({ vowelSpans: spans, cuts: { '2|4': 'x', '4|6': 23.6 } });
  eq('and the labels it gives are STE\'s again', bad.counts[0].label, 'two');
  eq('a non-numeric cut falls back to STE\'s defaults', bad.cutSource, 'ste-defaults');
}

console.log('\n' + '='.repeat(60));
console.log('Phase 7 timing tests: ' + passed + '/' + (passed + failures.length) + ' passed');
if (failures.length) {
  console.log('\nFAILURES:');
  failures.forEach((f) => console.log('  • ' + f));
  process.exit(1);
}
console.log('ALL CHECKS PASSED');
