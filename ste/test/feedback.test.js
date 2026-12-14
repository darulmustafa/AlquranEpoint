/* ste/test/feedback.test.js — Phases 8–9 gate: what a learner is allowed to read.
 *
 * A learner cannot audit the numbers behind a sentence. So the sentences
 * themselves are tested: no line may say they were wrong, every line about a
 * rule must carry that rule's validation status, and the summary must count a
 * measurement on a validated rule differently from one on an unvalidated rule.
 *
 *   node ste/test/feedback.test.js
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

const sandbox = { window: {}, console };
vm.createContext(sandbox);
['ste-core.js', 'modules/tajweed-rules.js', 'modules/evaluation-engine.js',
  'modules/feedback-engine.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(STE, f), 'utf8'), sandbox);
});
vm.runInContext(fs.readFileSync(path.join(STE, 'data/ste-tajweed-rules.js'), 'utf8'), sandbox);
const W = sandbox.window;

/* Words that would be an accusation, in Bengali and English. None of them may
   appear in learner-facing text. */
const ACCUSING = ['ভুল করেছেন', 'ভুল হয়েছে', 'আপনি ভুল', 'মিস করেছেন', 'you are wrong',
  'you made a mistake', 'incorrect'];

function assertNotAccusing(label, text) {
  const hit = ACCUSING.filter((w) => text.indexOf(w) > -1);
  ok(label, hit.length === 0, 'contains: ' + hit.join(', ') + ' → ' + text.slice(0, 120));
}

console.log('\n1. evaluation still invents no score');
{
  const engine = W.STE.create({});
  const rules = W.STETajweedRules.create({ registry: W.STE_TAJWEED_RULES, makeError: W.STE.SteError });
  const evaluation = W.STEEvaluationEngine.create({ rulesModule: rules, makeError: W.STE.SteError });
  engine.registerModule(rules);
  engine.registerModule(evaluation);
  eq('validate', evaluation.validate(), true);

  const ev = evaluation.evaluate({ surah: 2, ayah: 255, ayahEnd: 255 }, []);
  eq('score is null', ev.score, null);
  eq('score status says so', ev.scoreStatus, 'not_available');
  eq('nothing is confirmed', ev.confirmed, 0);
  ok('and the reason is a sentence, not a number', ev.scoreReason.length > 20);
}

console.log('\n2. evidence strength is classified, not guessed');
{
  const evaluation = W.STEEvaluationEngine.create({});
  eq('no evidence', evaluation.evidenceStrength({ evidence: [] }), 'none');
  eq('a place with no time', evaluation.evidenceStrength({
    evidence: [{ wordIndex: 2 }]
  }), 'placed');
  eq('a place with a time span', evaluation.evidenceStrength({
    evidence: [{ wordIndex: 2, fromMs: 100, toMs: 400 }]
  }), 'timed');
  eq('a time span with a measured value', evaluation.evidenceStrength({
    evidence: [{ wordIndex: 2, fromMs: 100, toMs: 400, value: 1.7 }]
  }), 'timed-and-measured');
  // a span with from == to is not a span
  eq('a zero-length span is not timed', evaluation.evidenceStrength({
    evidence: [{ fromMs: 100, toMs: 100 }]
  }), 'placed');
}

console.log('\n3. a validated measurement and an unvalidated one are counted apart');
{
  const rules = W.STETajweedRules.create({ registry: W.STE_TAJWEED_RULES, makeError: W.STE.SteError });
  const evaluation = W.STEEvaluationEngine.create({ rulesModule: rules });
  const fb = W.STEFeedbackEngine.create({ rulesModule: rules });

  const obs = [
    // measured, on a rule the registry marks validated (none are, so we fake the
    // field to prove the counting logic distinguishes it)
    { surah: 1, ayah: 2, wordIndex: 0, ruleId: 'madd_tabeei', status: 'possible_issue',
      ruleValidationStatus: 'validated', evidence: [{ fromMs: 100, toMs: 400, value: 1.9 }] },
    // measured, on an unverified rule
    { surah: 1, ayah: 2, wordIndex: 1, ruleId: 'ghunnah_mushaddadah', status: 'possible_issue',
      ruleValidationStatus: 'unverified', evidence: [{ fromMs: 500, toMs: 700, value: 2.4 }] },
    // a note with no evidence at all
    { surah: 1, ayah: 2, wordIndex: null, ruleId: null, status: 'uncertain', evidence: [] }
  ];
  const ev = evaluation.evaluate({ surah: 1, ayah: 2, ayahEnd: 2 }, obs);
  eq('one measured on a validated rule', ev.measuredOnValidated, 1);
  eq('one measured on an unverified rule', ev.measuredOnUnverified, 1);
  eq('still no score', ev.score, null);

  const out = fb.build(ev, { surah: 1, ayah: 2, ayahEnd: 2 }, obs);
  eq('the summary counts the unverified measurement', out.summary.measuredOnUnverifiedRules, 1);
  eq('and nothing is called verified', out.summary.verified, 0);
  ok('the headline mentions the unverified measurement',
    /যাচাই হয়নি/.test(out.summary.headline), out.summary.headline);

  // The measured value is shown, WITH the status.
  const line = out.lines.find((l) => l.ruleId === 'madd_tabeei');
  ok('the measurement is shown', /মাপা মান/.test(line.text), line.text);
  ok('and the status is shown beside it', /যাচাই করা/.test(line.text), line.text);
}

console.log('\n4. no learner-facing sentence accuses');
{
  const rules = W.STETajweedRules.create({ registry: W.STE_TAJWEED_RULES, makeError: W.STE.SteError });
  const evaluation = W.STEEvaluationEngine.create({ rulesModule: rules });
  const fb = W.STEFeedbackEngine.create({ rulesModule: rules });

  const cases = [
    [{ surah: 36, ayah: 1, wordIndex: 0, ruleId: 'madd_tabeei', status: 'possible_issue',
      evidence: [{ fromMs: 0, toMs: 300, value: 2.5 }] }],
    [{ surah: 2, ayah: 6, wordIndex: 2, ruleId: 'ghunnah_mushaddadah', status: 'possible_issue',
      evidence: [{ fromMs: 10, toMs: 200, value: 1.1 }] }],
    [{ surah: 1, ayah: 1, wordIndex: 1, ruleId: null, status: 'uncertain', evidence: [] }],
    [{ surah: 1, ayah: 7, wordIndex: 3, ruleId: 'noon_sakinah_izhar', status: 'match',
      evidence: [] }]
  ];
  cases.forEach((obs, i) => {
    const out = fb.build(evaluation.evaluate({ surah: 1, ayah: 1, ayahEnd: 1 }, obs),
      { surah: 1, ayah: 1, ayahEnd: 1 }, obs);
    assertNotAccusing('case ' + i + ' lines do not accuse',
      out.lines.map((l) => l.text).join(' '));
    assertNotAccusing('case ' + i + ' summary does not accuse', out.summary.headline);
    assertNotAccusing('case ' + i + ' next step does not accuse', out.nextStep);
  });

  // Also check the SOURCE of the feedback strings, so a new sentence is caught
  // the moment it is added rather than only when a case happens to hit it.
  //
  // Comments are stripped first: the file's own header quotes the forbidden
  // phrasing in order to forbid it, and an earlier version of this test flagged
  // that comment — a test that reads comments cannot tell a rule from its
  // statement.
  const raw = fs.readFileSync(path.join(STE, 'modules/feedback-engine.js'), 'utf8');
  const src = raw
    .replace(/\/\*[\s\S]*?\*\//g, ' ')     // block comments
    .replace(/(^|[^:])\/\/[^\n]*/g, ' '); // line comments
  ACCUSING.forEach((w) => {
    ok('the feedback strings never contain "' + w + '"', src.indexOf(w) === -1,
      'found in code, not in a comment');
  });
}

console.log('\n5. every finding names its rule status');
{
  const rules = W.STETajweedRules.create({ registry: W.STE_TAJWEED_RULES, makeError: W.STE.SteError });
  const fb = W.STEFeedbackEngine.create({ rulesModule: rules });
  // every rule in the registry, one observation each
  const obs = W.STE_TAJWEED_RULES.rules.map((r, i) => ({
    surah: 1, ayah: 1, wordIndex: i, ruleId: r.rule_id, status: 'possible_issue',
    ruleValidationStatus: r.validation_status,
    evidence: [{ fromMs: 0, toMs: 100, value: 0.1 }]
  }));
  const out = fb.build({ byVerdict: {} }, { surah: 1, ayah: 1, ayahEnd: 1 }, obs);
  const missing = out.lines.filter((l) => l.ruleId && !l.statusText);
  eq('every line carries a status text', missing.length, 0);
  const badText = out.lines.filter((l) => /নিশ্চিত পার্থক্য/.test(l.text));
  eq('no line claims a confirmed difference', badText.length, 0);
  ok('the limitations block is long enough to be honest', out.limitations.length >= 4,
    out.limitations.length + ' lines');
}

console.log('\n6. an empty session says nothing rather than something reassuring');
{
  const fb = W.STEFeedbackEngine.create({});
  const out = fb.build({}, { surah: 1, ayah: 1, ayahEnd: 1 }, []);
  eq('no observations, no lines', out.lines.length, 0);
  ok('the summary says the session is empty', /কোনো পর্যবেক্ষণ নেই/.test(out.summary.headline),
    out.summary.headline);
  ok('the next step asks for a recitation, not a verdict',
    /ধীরে পড়ুন/.test(out.nextStep), out.nextStep);
  eq('validate', fb.validate(), true);
}

console.log('\n' + '='.repeat(60));
console.log('Phases 8-9 feedback tests: ' + passed + '/' + (passed + failures.length) + ' passed');
if (failures.length) {
  console.log('\nFAILURES:');
  failures.forEach((f) => console.log('  • ' + f));
  process.exit(1);
}
console.log('ALL CHECKS PASSED');
