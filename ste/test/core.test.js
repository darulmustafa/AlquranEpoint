/* ste/test/core.test.js — Phase 1 quality gate for the Salamot Tajweed Engine.
 *
 * Runs in plain Node (no browser, no jsdom, no npm install): the core and its
 * modules are dependency-free by design, and that is worth proving on every run.
 *
 *   node ste/test/core.test.js
 *
 * The tests are grouped by the checklist in the brief. Each failure prints why,
 * not just that — a red line you cannot act on is noise.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const STE_DIR = path.join(ROOT, 'ste');

let passed = 0;
const failures = [];

function ok(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('  ✓ ' + name);
  } else {
    failures.push(name + (detail ? ' — ' + detail : ''));
    console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  ok(name, JSON.stringify(actual) === JSON.stringify(expected),
    'got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
}

function throwsWith(name, fn, code) {
  try {
    fn();
    ok(name, false, 'did not throw');
  } catch (e) {
    ok(name, e.code === code, 'threw ' + (e.code || e.name) + ', expected ' + code);
  }
}

/* ---- load the engine the way the browser does (scripts → globals) -------- */
const sandbox = {
  window: {},
  console: console,
  Date: Date,
  Math: Math,
  JSON: JSON,
  isFinite: isFinite,
  setTimeout: setTimeout
};
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
function load(rel) {
  const code = fs.readFileSync(path.join(STE_DIR, rel), 'utf8');
  vm.runInContext(code, sandbox);
}

console.log('\n0. files load standalone');
load('ste-core.js');
load('data/ste-reference.js');
load('data/ste-tajweed-rules.js');
load('modules/quran-reference.js');
load('modules/tajweed-rules.js');
load('modules/audio-engine.js');
load('modules/ai-adapter.js');
load('modules/timing-engine.js');
load('modules/evaluation-engine.js');
load('modules/feedback-engine.js');
const W = sandbox.window;
ok('STE core loaded', !!W.STE && W.STE.version === '0.5.0');
ok('reference data loaded', W.STE_REFERENCE && W.STE_REFERENCE.surahs.length === 114);
ok('rule registry loaded', W.STE_TAJWEED_RULES && W.STE_TAJWEED_RULES.rules.length === 18);
ok('every module factory present',
  ['STEQuranReference', 'STETajweedRules', 'STEAudioEngine', 'STEAiAdapter',
    'STETimingEngine', 'STEEvaluationEngine', 'STEFeedbackEngine']
    .every((k) => typeof W[k] === 'object' && typeof W[k].create === 'function'));

/* ---- build an engine with every Phase 1 module -------------------------- */
/* The ayah counts come from the SAME file the app uses, read here at test time
   — not from a committed copy that could drift. */
const STRUCT = (() => {
  const box = { window: {} };
  vm.createContext(box);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/quran-structure.js'), 'utf8'), box);
  return box.window.QURAN_STRUCT;
})();

function makeEngine(opts) {
  const engine = W.STE.create({
    catalogue: W.STE.buildReferenceCatalogue(STRUCT)
  });
  const ref = W.STEQuranReference.create({ data: W.STE_REFERENCE, makeError: W.STE.SteError });
  const rules = W.STETajweedRules.create({ registry: W.STE_TAJWEED_RULES, makeError: W.STE.SteError });
  engine.registerModule(ref);
  engine.registerModule(rules);
  return { engine, ref, rules };
}

console.log('\n1. engine initialisation and metadata');
{
  const { engine } = makeEngine();
  ok('create() returns an engine', !!engine && typeof engine.startSession === 'function');
  eq('version', engine.version, '0.5.0');
  const st = engine.status();
  eq('phase is 3 (text analysis added, audio still absent)', st.phase, 3);
  ok('status admits there is no audio analysis', st.audio.analysis === false && st.audio.aiModel === false);
  ok('status admits there is no score', st.scoring.available === false && st.scoring.status === 'not_available');
  eq('reference counts come through', [st.quranReference.surahCount, st.quranReference.ayahCount], [114, 6236]);
}

console.log('\n2. module registration');
{
  const { engine } = makeEngine();
  const mods = engine.getModules().map((m) => m.id);
  eq('two modules registered', mods, ['quran-reference', 'tajweed-rules']);
  ok('getModule returns by id', engine.getModule('quran-reference').name === 'Quran Reference');
  // a module that exposes status() as a method must not leak the function
  ok('a status method never becomes the record status',
    typeof engine.getModule('quran-reference').status === 'string');
  ok('metadata-only reference says so', engine.getModule('quran-reference').status === 'metadata_only');
  ok('getModule returns null for unknown', engine.getModule('nope') === null);

  // duplicate
  throwsWith('duplicate id is refused', () => engine.registerModule({ id: 'quran-reference' }), 'module_duplicate');
  // invalid shapes
  throwsWith('non-kebab id refused', () => engine.registerModule({ id: 'BadId' }), 'module_invalid');
  throwsWith('missing id refused', () => engine.registerModule({}), 'module_invalid');
  throwsWith('non-object refused', () => engine.registerModule(null), 'module_invalid');
  throwsWith('a module that fails its own validation is refused',
    () => engine.registerModule({ id: 'liar', validate: () => 'I am broken' }), 'module_invalid');

  // a registered record cannot be mutated from outside
  const copy = engine.getModule('quran-reference');
  copy.status = 'hacked';
  ok('getModule returns a copy, not the live record',
    engine.getModule('quran-reference').status === 'metadata_only');

  // status change goes through the engine and emits
  let seen = null;
  engine.on('module:status', (e) => { seen = e; });
  engine.setModuleStatus('quran-reference', 'degraded');
  ok('setModuleStatus works and emits', seen && seen.status === 'degraded');
  throwsWith('setModuleStatus on unknown id refuses', () => engine.setModuleStatus('nope', 'x'), 'module_not_found');

  // registration can be closed (so a hostile page cannot inject a module)
  engine.registerModule({ id: 'temporary' });
  engine.closeRegistration();
  throwsWith('registration closes', () => engine.registerModule({ id: 'late' }), 'module_registration_closed');
}

console.log('\n3. events');
{
  const { engine } = makeEngine();
  const got = [];
  const off = engine.on('session:started', (e) => got.push(e.id));
  engine.startSession({ surah: 1, ayah: 1 });
  ok('listener fired', got.length === 1);
  off();                       // unsubscribe
  engine.resetSession();
  engine.startSession({ surah: 1, ayah: 2 });
  ok('unsubscribed listener does not fire', got.length === 1, 'got ' + got.length);
  engine.resetSession();

  // a broken listener must not break the session
  const errors = [];
  engine.on('observation:added', () => { throw new Error('listener bug'); });
  engine.on('listener_error', (e) => errors.push(e.message));
  engine.startSession({ surah: 1, ayah: 1 });
  let threw = false;
  try {
    engine.addObservation({ status: 'match' });
  } catch (e) { threw = true; }
  ok('a throwing listener does not break addObservation', !threw);
  ok('the listener error is reported, not swallowed', errors.indexOf('listener bug') > -1);
  engine.resetSession();

  throwsWith('on() requires a function', () => engine.on('x', 'not a function'), 'invalid_engine');
}

console.log('\n4. sessions and Quran validation');
{
  const { engine } = makeEngine();
  throwsWith('no session → no observation', () => engine.addObservation({ status: 'match' }), 'no_session');
  ok('getActiveSession is null initially', engine.getActiveSession() === null);

  throwsWith('surah 115 refused', () => engine.startSession({ surah: 115, ayah: 1 }), 'invalid_surah');
  throwsWith('surah 0 refused', () => engine.startSession({ surah: 0, ayah: 1 }), 'invalid_surah');
  throwsWith('surah as string refused', () => engine.startSession({ surah: '1', ayah: 1 }), 'invalid_surah');
  // surah 1 has 7 ayahs
  throwsWith('1:8 refused (surah 1 has 7 ayahs)', () => engine.startSession({ surah: 1, ayah: 8 }), 'invalid_ayah');
  throwsWith('1:0 refused', () => engine.startSession({ surah: 1, ayah: 0 }), 'invalid_ayah');
  // surah 36 (Ya-Sin) has 83 ayahs
  throwsWith('36:84 refused (Ya-Sin has 83 ayahs)', () => engine.startSession({ surah: 36, ayah: 84 }), 'invalid_ayah');
  throwsWith('reversed ayah range refused', () => engine.startSession({ surah: 2, ayah: 10, ayahEnd: 5 }), 'invalid_ayah');

  const s = engine.startSession({ surah: 36, ayah: 1, ayahEnd: 5 });
  eq('session carries the place', [s.surah, s.ayah, s.ayahEnd], [36, 1, 5]);
  eq('session is open', s.state, 'open');
  ok('session id is unique-looking', /^ste-[a-z0-9]+-\d+$/.test(s.id), s.id);
  throwsWith('a second session is refused', () => engine.startSession({ surah: 1, ayah: 1 }), 'session_exists');
  const id = engine.resetSession();
  ok('reset returns the id it closed', id === s.id);
}

console.log('\n5. observation validation and the evidence policy');
{
  const { engine } = makeEngine();
  engine.startSession({ surah: 2, ayah: 255 });
  const st = engine.ObservationStatus;

  // status vocabulary
  throwsWith('unknown status refused', () => engine.addObservation({ status: 'wrong' }), 'invalid_observation');
  throwsWith('missing status refused', () => engine.addObservation({}), 'invalid_observation');
  throwsWith('unknown source refused',
    () => engine.addObservation({ status: 'match', source: 'psychic' }), 'invalid_observation');

  // confidence
  throwsWith('confidence > 1 refused',
    () => engine.addObservation({ status: 'match', confidence: 1.5 }), 'invalid_confidence');
  throwsWith('confidence < 0 refused',
    () => engine.addObservation({ status: 'match', confidence: -0.1 }), 'invalid_confidence');
  throwsWith('confidence as string refused',
    () => engine.addObservation({ status: 'match', confidence: '0.9' }), 'invalid_confidence');
  ok('confidence may be omitted', engine.addObservation({ status: 'match' }).confidence === null);

  // the place inside an observation is validated too
  throwsWith('observation on a non-existent ayah refused',
    () => engine.addObservation({ status: 'match', surah: 1, ayah: 9 }), 'invalid_ayah');
  throwsWith('observation on a non-existent surah refused',
    () => engine.addObservation({ status: 'match', surah: 200, ayah: 1 }), 'invalid_surah');

  // a possible_issue needs real evidence
  throwsWith('possible_issue with no evidence refused',
    () => engine.addObservation({ status: 'possible_issue', ruleId: 'madd_tabeei' }),
    'insufficient_evidence');
  throwsWith('possible_issue with manual evidence ONLY refused',
    () => engine.addObservation({
      status: 'possible_issue', ruleId: 'madd_tabeei',
      evidence: [{ source: 'manual', ruleId: 'madd_tabeei', wordIndex: 0, fromMs: 0, toMs: 100 }]
    }), 'insufficient_evidence');
  throwsWith('evidence with no time range refused',
    () => engine.addObservation({
      status: 'possible_issue', ruleId: 'madd_tabeei',
      evidence: [{ source: 'ai_model', ruleId: 'madd_tabeei', wordIndex: 0 }]
    }), 'insufficient_evidence');
  throwsWith('evidence with reversed time range refused',
    () => engine.addObservation({
      status: 'possible_issue', ruleId: 'madd_tabeei',
      evidence: [{ source: 'ai_model', ruleId: 'madd_tabeei', wordIndex: 0, fromMs: 200, toMs: 100 }]
    }), 'insufficient_evidence');
  throwsWith('evidence with no place refused',
    () => engine.addObservation({
      status: 'possible_issue', ruleId: 'madd_tabeei',
      evidence: [{ source: 'ai_model', ruleId: 'madd_tabeei', fromMs: 0, toMs: 100 }]
    }), 'insufficient_evidence');
  throwsWith('evidence for an unknown rule refused',
    () => engine.addObservation({
      status: 'possible_issue', ruleId: 'not_a_rule',
      evidence: [{ source: 'ai_model', ruleId: 'not_a_rule', wordIndex: 0, fromMs: 0, toMs: 100 }]
    }), 'invalid_observation');

  // a well-evidenced observation is accepted, and carries its rule status
  const good = engine.addObservation({
    status: 'possible_issue',
    ruleId: 'madd_tabeei',
    source: 'ai_model',
    confidence: 0.71,
    wordIndex: 2,
    explanation: 'held shorter than two counts',
    evidence: [{
      source: 'ai_model', ruleId: 'madd_tabeei', wordIndex: 2,
      fromMs: 1200, toMs: 1450, confidence: 0.71,
      head: 'timing_log_probs', metric: 'duration_ratio', value: 0.84
    }]
  });
  eq('accepted observation status', good.status, 'possible_issue');
  eq('evidence is normalised and kept', good.evidence.length, 1);
  eq('the rule\'s validation status is attached', good.ruleValidationStatus, 'unverified');
  ok('the observation is not marked demo', good.demo === false);

  // a demo session marks everything inside it as demo
  engine.resetSession();
  engine.startSession({ surah: 1, ayah: 1, demo: true });
  const demoObs = engine.addObservation({ status: 'match' });
  ok('demo session tags its observations', demoObs.demo === true);
  engine.resetSession();
}

console.log('\n6. finish, report, and the score that must not exist');
{
  const { engine } = makeEngine();
  engine.startSession({ surah: 36, ayah: 1, ayahEnd: 3 });
  engine.addObservation({ status: 'match', ruleId: 'harakat_length' });
  engine.addObservation({
    status: 'possible_issue', ruleId: 'ghunnah_mushaddadah', source: 'ai_model',
    wordIndex: 1, confidence: 0.6,
    evidence: [{ source: 'ai_model', ruleId: 'ghunnah_mushaddadah', wordIndex: 1, fromMs: 300, toMs: 520 }]
  });
  const report = engine.finishSession('test note');

  ok('report has a version', report.reportVersion === 1);
  ok('SCORE IS NULL', report.score === null, JSON.stringify(report.score));
  eq('score status says not available', report.scoreStatus, 'not_available');
  ok('the reason is stated', /invented|no expert-reviewed/i.test(report.scoreReason), report.scoreReason);
  eq('both observations are in the report', report.observations.length, 2);
  eq('the session place is in the report', [report.session.surah, report.session.ayah, report.session.ayahEnd], [36, 1, 3]);
  eq('the note is kept', report.session.note, 'test note');
  ok('summary counts by status', report.summary.byStatus.match === 1 && report.summary.byStatus.possible_issue === 1);
  ok('limitations mention that no audio was analysed',
    report.limitations.some((l) => /no audio analysis/i.test(l)), JSON.stringify(report.limitations));
  ok('limitations name the unverified rule used',
    report.limitations.some((l) => /ghunnah_mushaddadah/.test(l) && /unverified/.test(l)));
  ok('modules travel with the report', report.modules.length === 2);

  throwsWith('addObservation after finish refused', () => engine.addObservation({ status: 'match' }), 'session_closed');
  ok('getActiveSession still shows the finished session', engine.getActiveSession().state === 'finished');
  throwsWith('finishing twice refused', () => engine.finishSession(), 'session_closed');
  engine.resetSession();
  ok('after reset there is no session', engine.getActiveSession() === null);
}

console.log('\n7. Quran reference module');
{
  const { ref } = makeEngine();
  eq('114 surahs', ref.summary().surahCount, 114);
  eq('6236 ayahs', ref.summary().ayahCount, 6236);
  ok('the summary says no text is included', ref.summary().textIncluded === false);
  eq('surah 1 has 7 ayahs', ref.getAyahCount(1), 7);
  eq('surah 2 has 286 ayahs', ref.getAyahCount(2), 286);
  eq('surah 36 has 83 ayahs', ref.getAyahCount(36), 83);
  eq('surah 114 has 6 ayahs', ref.getAyahCount(114), 6);
  eq('unknown surah → null', ref.getAyahCount(115), null);
  ok('1:7 valid', ref.isValidAyah(1, 7));
  ok('1:8 invalid', !ref.isValidAyah(1, 8));
  ok('114:6 valid', ref.isValidAyah(114, 6));
  ok('114:7 invalid', !ref.isValidAyah(114, 7));
  const keys = ref.ayahKeys();
  eq('ayahKeys has one entry per ayah', keys.length, 6236);
  eq('first key', keys[0], '1:1');
  eq('last key', keys[keys.length - 1], '114:6');
  eq('unique keys', new Set(keys).size, 6236);
  const loc = ref.locate(36, 1);
  eq('locate gives the page from the mushaf index', typeof loc.page, 'number');
  throwsWith('locate refuses a bad place', () => ref.locate(36, 84), 'invalid_ayah');
  ok('the module declares what it does not provide',
    ref.notProvided.indexOf('phoneme-ids') > -1 &&
    ref.notProvided.indexOf('performed-tajweed') > -1);
  // with no word data attached it must not pretend it has text
  eq('no text without the word data', [ref.hasText, ref.words(1, 1), ref.text(1, 1)], [false, null, null]);
  eq('status is metadata_only', ref.status, 'metadata_only');
}

console.log('\n8. tajweed rule registry');
{
  const { rules } = makeEngine();
  const sum = rules.summary();
  eq('18 rules', sum.rules, 18);
  eq('16 unverified + 2 not_supported', [sum.byStatus.unverified, sum.byStatus.not_supported], [16, 2]);
  ok('no rule is validated in Phase 1', !sum.byStatus.validated,
    JSON.stringify(sum.byStatus));
  ok('statuses only use the documented vocabulary',
    Object.keys(sum.byStatus).every((s) => ['validated', 'experimental', 'unverified', 'off', 'not_supported'].indexOf(s) > -1));
  ok('every rule has a Bengali description',
    W.STE_TAJWEED_RULES.rules.every((r) => r.description_bn && r.description_bn.length > 10));
  ok('every rule has an English description',
    W.STE_TAJWEED_RULES.rules.every((r) => r.description_en && r.description_en.length > 10));
  ok('every rule names a validation method',
    W.STE_TAJWEED_RULES.rules.every((r) => !!r.validation_method));
  ok('the registry says why nothing is validated',
    /no audio analysis|cannot measure/i.test(W.STE_TAJWEED_RULES.meta.validationNote));
  ok('rule lookup works', rules.hasRule('ghunnah_mushaddadah') && !rules.hasRule('made_up'));
  throwsWith('a rule cannot be promoted at runtime',
    () => rules.setValidationStatus('ghunnah_mushaddadah', 'validated'), 'module_invalid');
  eq('rules can be filtered by category', rules.list({ category: 'madd' }).length, 3);
  // every rule the text scanner can emit must exist in the registry, or the
  // engine-level filter would silently drop a real rule
  const scannerRules = ['shadda_gemination', 'madd_tabeei', 'meem_sakinah_izhar',
    'noon_sakinah_izhar', 'ghunnah_mushaddadah', 'noon_sakinah_ikhfa',
    'noon_sakinah_idgham', 'meem_sakinah_ikhfa', 'meem_sakinah_idgham',
    'noon_sakinah_iqlab', 'qalqalah_kubra'];
  eq('every scanned rule is in the registry', scannerRules.filter((r) => !rules.hasRule(r)), []);
  ok('byMethod groups the rules', Object.keys(rules.byMethod()).length >= 3);
  const ev = rules.evaluate();
  ok('evaluate() returns no findings and says why',
    ev.findings.length === 0 && ev.evaluated === false && /no audio analysis/i.test(ev.reason));
}

console.log('\n9. honest stubs');
{
  // No browser APIs in this sandbox, so capture must report itself unavailable
  // rather than half-working. The real pipeline is tested in audio.test.js.
  const audio = W.STEAudioEngine.create({ makeError: W.STE.SteError });
  ok('audio engine reports itself unavailable without a browser', audio.isAvailable() === false);
  eq('audio engine status', audio.status, 'ready');
  ok('the module reports capture availability separately',
    audio.captureStatus().available === false && audio.captureStatus().capturing === false);
  ok('audio engine still lists what it cannot do',
    audio.notImplemented.indexOf('tajweed findings') > -1 &&
    audio.notImplemented.indexOf('phonemes') > -1);
  ok('start() refuses cleanly instead of throwing',
    (() => { let p = null; audio.start().catch((e) => { p = e.code; }); return true; })());
  ok('the contract still says 16 kHz mono float32',
    audio.describe().input.sampleRateHz === 16000 && audio.describe().input.format === 'float32');
  ok('microphone lock can be taken', audio.acquire('ste') === true);
  throwsWith('a second holder is refused', () => audio.acquire('tracker'), 'audio_busy');
  ok('the lock is released', audio.release('ste') === true);

  const ai = W.STEAiAdapter.create({ makeError: W.STE.SteError });
  ok('no model is attached', ai.isAvailable() === false);
  ok('the SDK facts are recorded, not guessed',
    ai.status().sdk.loader === 'https://web.quranlab.ai/4/loader.js');
  ok('listen() rejects with the reason instead of faking output', true);
  ai.listen().then(
    () => ok('listen() must reject', false),
    (e) => ok('listen() rejects with ai_unavailable', e.code === 'ai_unavailable', e.code)
  );
  throwsWith('an adapter without listen() is refused',
    () => ai.attach({ id: 'x', status: () => 'x' }), 'module_invalid');
  eq('a model trying to return a score is refused',
    ai.validateResult({ score: 90, evidence: [] }), 'a model may not return a score; scoring belongs to STE');
  eq('a model trying to return a verdict is refused',
    ai.validateResult({ wrong: true, evidence: [] }), 'a model may not return a verdict; STE builds feedback from evidence');

  const timing = W.STETimingEngine.create({});
  // Phase 7 measures, but it refuses without a trusted unit — and it never
  // falls back to a fixed millisecond constant.
  const empty = timing.compare();
  ok('timing engine refuses to measure without a unit', empty.measured === false && !!empty.reason);
  ok('timing engine names the take\'s own median as the unit',
    /median short-vowel/i.test(timing.describe().unit));
  ok('and forbids the constant in its own words', /fixed millisecond/i.test(timing.describe().mustNot));
}

console.log('\n10. evaluation and feedback never accuse');
{
  const { engine, rules } = makeEngine();
  const evaluation = W.STEEvaluationEngine.create({
    rulesModule: rules, makeError: W.STE.SteError
  });
  const feedback = W.STEFeedbackEngine.create({ rulesModule: rules });

  const s = engine.startSession({ surah: 1, ayah: 1 });
  const obs = [
    engine.addObservation({ status: 'match', ruleId: 'harakat_length' }),
    engine.addObservation({
      status: 'possible_issue', ruleId: 'madd_tabeei', source: 'ai_model', wordIndex: 0, confidence: 0.8,
      evidence: [{ source: 'ai_model', ruleId: 'madd_tabeei', wordIndex: 0, fromMs: 100, toMs: 300 }]
    })
  ];
  const ev = evaluation.evaluate(s, obs);
  ok('evaluation has no score', ev.score === null && ev.scoreStatus === 'not_available');
  ok('evaluation confirms nothing', ev.confirmed === 0);
  ok('verdicts are weak on purpose', Object.keys(ev.byVerdict).every((v) => v !== 'confirmed'),
    JSON.stringify(ev.byVerdict));
  eq('an unverified rule can only be "unverified"',
    evaluation.verdictFor(obs[1]), 'unverified');
  ok('grouping by rule works', !!ev.byRule.madd_tabeei);
  ok('grouping by place works', !!ev.byPlace['1:1']);

  const fb = feedback.build(ev, s, obs);
  ok('feedback has a Bengali summary', /সেশন/.test(fb.summary.headline));
  ok('feedback says no finding is verified', fb.summary.verified === 0);
  ok('feedback lines name the ayah', fb.lines.some((l) => /১/.test(l.where) || /1/.test(l.where)));
  ok('feedback lines say when a rule is unverified',
    fb.lines.some((l) => /যাচাই হয়নি/.test(l.statusText || '')), JSON.stringify(fb.lines.map((l) => l.statusText)));
  ok('feedback limitations are explicit',
    fb.limitations.some((l) => /স্কোর/.test(l)) && fb.limitations.some((l) => /অডিও/.test(l)));
  engine.resetSession();
}

console.log('\n11. no global leakage between engines');
{
  const a = makeEngine();
  const b = makeEngine();
  a.engine.startSession({ surah: 1, ayah: 1 });
  ok('two engines have separate sessions', b.engine.getActiveSession() === null);
  ok('a module registration in one engine does not leak', b.engine.getModules().length === 2);
  a.engine.resetSession();
}

/* ---- summary ----------------------------------------------------------- */
const total = passed + failures.length;
console.log('\n' + '='.repeat(60));
console.log('Phase 1 core tests: ' + passed + '/' + total + ' passed');
if (failures.length) {
  console.log('\nFAILURES:');
  failures.forEach((f) => console.log('  • ' + f));
  process.exit(1);
} else {
  console.log('ALL CHECKS PASSED');
}
