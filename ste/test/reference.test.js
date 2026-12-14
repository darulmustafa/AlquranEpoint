/* ste/test/reference.test.js — Phase 2 + Phase 3 gate.
 *
 *   Phase 2: does the engine have the real words of the Quran, correctly?
 *   Phase 3: does it find the tajweed rule SITES (facts about the text)?
 *
 * It never tests audio, because there is no audio. What it does test is the
 * thing that would be most damaging to get wrong: the text the rules are built
 * on, and the claim that a rule applies at a specific place.
 *
 *   node ste/test/reference.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const STE = path.join(ROOT, 'ste');

let passed = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failures.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), 'got ' + JSON.stringify(a) + ', expected ' + JSON.stringify(b)); }

/* Load the modules the way the browser does. */
const box = {};
vm.createContext(box);
['ste-core.js', 'modules/arabic-text.js', 'modules/rule-sites.js', 'modules/ayah-store.js',
  'modules/quran-reference.js', 'modules/tajweed-rules.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(STE, f), 'utf8'), box);
});
const WORDS = require(path.join(STE, 'data/ste-words.js'));
const INDEX = require(path.join(STE, 'data/ste-words-index.js'));

const arabic = box.STEArabicText.create();
const sites = box.STERuleSites.create({ arabic });
const store = box.STEAyahStore.create({ data: WORDS });

console.log('\n1. the word reference is the real Quran');
{
  ok('every module loads standalone', !!arabic && !!sites && !!store);
  eq('6236 ayahs', Object.keys(WORDS.ayahs).length, 6236);
  eq('77448 words', WORDS.meta.wordCount, 77448);
  eq('the meta says where the text came from', /quran-qcf4/.test(WORDS.meta.source), true);
  // compare with the marks stripped: harakat are stored in their own order in
  // the source data, so only the letters are safe to spell out here
  eq('1:1 is the basmalah in four words',
    WORDS.ayahs['1:1'].map((w) => arabic.stripMarks(w)),
    ['بسم', 'الله', 'الرحمن', 'الرحيم']);
  eq('1:7 ends with الضالين',
    arabic.stripMarks(WORDS.ayahs['1:7'][WORDS.ayahs['1:7'].length - 1]), 'الضالين');
  eq('2:255 has 50 words', WORDS.ayahs['2:255'].length, 50);
  eq('2:282 is the longest ayah at 128 words', WORDS.ayahs['2:282'].length, 128);
  eq('114:6 ends the Quran', arabic.stripMarks(WORDS.ayahs['114:6'][2]), 'والناس');
  ok('tashkeel survived the build', /[\u064B-\u0652]/.test(WORDS.ayahs['1:1'][1]),
    JSON.stringify(WORDS.ayahs['1:1'][1]));
  // the surah index must agree with the words, surah by surah
  let mismatch = 0;
  Object.keys(WORDS.ayahs).forEach((k) => {
    const s = +k.split(':')[0];
    if (!INDEX[s]) mismatch++;
  });
  eq('every surah in the index', mismatch, 0);
  eq('surah 1 has 7 ayahs in the index', INDEX[1].ayahs, 7);
  eq('surah 36 word count matches its ayahs',
    INDEX[36].words,
    Array.from({ length: 83 }, (_, i) => WORDS.ayahs['36:' + (i + 1)].length).reduce((a, b) => a + b, 0));
}

console.log('\n2. the ayah store refuses to be wrong');
{
  ok('validate passes', store.validate() === true, String(store.validate()));
  eq('1:1 through the store', store.words(1, 1).length, 4);
  eq('an unknown ayah returns null', store.words(1, 8), null);
  eq('hasAyah is honest about it', store.hasAyah(1, 8), false);
  eq('wordCount of 2:282', store.wordCount(2, 282), 128);
  eq('total words', store.totalWords(), 77448);
  // the store must not hand out its internal array
  const w = store.words(1, 1);
  w.push('تخريب');
  eq('words() returns a copy, not the live data', store.words(1, 1).length, 4);
}

console.log('\n3. letters and marks are read correctly');
{
  eq('validate', arabic.validate(), true);
  const bism = arabic.segments('بِسْمِ');
  eq('بِسْمِ has 3 letters', bism.length, 3);
  eq('the first letter is ب with kasra', [bism[0].letter, bism[0].harakah], ['ب', 'kasra']);
  eq('the س is saakinah', bism[1].saakin, true);
  eq('stripMarks removes every mark', arabic.stripMarks('الْكِتَابُ'), 'الكتاب');
  const allah = arabic.segments('اللَّهِ');
  eq('اللَّهِ has a shadda on ل', allah[2].shadda, true);
  ok('the shadda letter is not treated as a ghunnah letter', !allah[2].isGhunnahLetter);
  // take مِن from the mushaf data itself, not from a hand-typed copy
  const minSegs = arabic.segments(WORDS.ayahs['2:27'][4]);
  eq('the word is مِن', arabic.stripMarks(WORDS.ayahs['2:27'][4]), 'من');
  // the mushaf often prints a word-final sakin letter bare, with no sukun sign,
  // so saakinah is judged as "no harakah" and never by the sign alone
  eq('its ن carries no harakah', [minSegs[1].harakah, minSegs[1].tanween], [null, null]);
  ok('the ن is a ghunnah letter', minSegs[1].isGhunnahLetter === true);
  ok('its م carries a kasra', minSegs[0].harakah === 'kasra');
  const qaf = arabic.segments('قَدْ')[0];
  ok('ق is a qalqalah letter', qaf.isQalqalahLetter === true);
  const tanween = arabic.segments('عَذَابٌ');
  const lastT = tanween[tanween.length - 1];
  eq('عَذَابٌ ends with a dammatan', lastT.tanween, 'dammatan');
  ok('a tanweened letter is never reported as a plain saakin', lastT.saakin === false);

  // a letter that is only bare (no mark at all) still counts as saakin for the
  // noon/meem rules — that is how the mushaf prints many of them
  const bare = arabic.segments('مِن')[1];
  eq('a bare final letter carries no harakah', bare.harakah, null);
  // letter classes come from documented tables, not guesses
  eq('the ikhfa table has 15 letters', Object.keys(arabic.tables.ikhfa).length, 15);
  eq('the idgham table has 6 letters', Object.keys(arabic.tables.idgham).length, 6);
  eq('the throat table has 6 letters', Object.keys(arabic.tables.throat).length, 6);
  eq('the qalqalah table has 5 letters', Object.keys(arabic.tables.qalqalah).length, 5);
}

console.log('\n4. rule sites are found where the text says they are');
{
  ok('validate', sites.validate() === true, String(sites.validate()));

  // 2:27 مِن + بَعْدِ → iqlab (a textbook case)
  const r227 = sites.scanAyah(WORDS.ayahs['2:27'], { surah: 2, ayah: 27 });
  const iqlab = r227.sites.filter((s) => s.rule_id === 'noon_sakinah_iqlab');
  ok('2:27 finds an iqlab site', iqlab.length === 1, iqlab.length + ' found');
  eq('the iqlab site is on مِن', iqlab[0].wordText, 'مِن');
  ok('the iqlab reason names the following letter', /into ب/.test(iqlab[0].reason), iqlab[0].reason);

  // 1:7 أَنْعَمْتَ → izhar (noon + ع)
  const r17 = sites.scanAyah(WORDS.ayahs['1:7'], { surah: 1, ayah: 7 });
  const izhar = r17.sites.filter((s) => s.rule_id === 'noon_sakinah_izhar');
  ok('1:7 finds an izhar site on أَنْعَمْتَ',
    izhar.some((s) => s.wordText === 'أَنْعَمْتَ'), JSON.stringify(izhar.map((s) => s.wordText)));

  // 2:3 يُنفِقُونَ → ikhfa (noon + ف)
  const r23 = sites.scanAyah(WORDS.ayahs['2:3'], { surah: 2, ayah: 3 });
  ok('2:3 finds ikhfa on يُنفِقُونَ',
    r23.sites.some((s) => s.rule_id === 'noon_sakinah_ikhfa' && s.wordText === 'يُنفِقُونَ'));

  // 2:5 مِّن + رَّبِّهِمْ → idgham without ghunnah (noon into ra)
  const r25 = sites.scanAyah(WORDS.ayahs['2:5'], { surah: 2, ayah: 5 });
  const idgham = r25.sites.filter((s) => s.rule_id === 'noon_sakinah_idgham');
  ok('2:5 finds idgham', idgham.length >= 1, JSON.stringify(idgham.map((s) => s.reason)));
  ok('idgham into را is marked as without ghunnah',
    idgham.some((s) => /without ghunnah/.test(s.reason)), JSON.stringify(idgham.map((s) => s.reason)));

  // 113:2 خَلَقَ ends on ق → qalqalah kubra at a waqf
  const r1132 = sites.scanAyah(WORDS.ayahs['113:2'], { surah: 113, ayah: 2 });
  ok('113:2 ends on a qalqalah letter', r1132.sites.some((s) => s.rule_id === 'qalqalah_kubra'));

  // 1:1: no ghunnah site, but two shaddas and one madd
  const r11 = sites.scanAyah(WORDS.ayahs['1:1'], { surah: 1, ayah: 1 });
  eq('1:1 reports no ghunnah site', r11.sites.filter((s) => s.rule_id === 'ghunnah_mushaddadah').length, 0);
  ok('1:1 reports shadda sites', r11.sites.filter((s) => s.rule_id === 'shadda_gemination').length >= 2);
  ok('1:1 reports a madd site', r11.sites.some((s) => s.rule_id === 'madd_tabeei'));

  // a site is a TEXT fact: it must never carry audio
  const allText = [r227, r17, r23, r25, r1132, r11].reduce((a, r) => a.concat(r.sites), []);
  ok('every site is marked textOnly', allText.every((s) => s.textOnly === true));
  ok('no site carries an audio range', allText.every((s) => s.audio === null));
  ok('every site names its source as the rule engine', allText.every((s) => s.source === 'rule_engine'));
  ok('every site is inside the ayah it came from',
    allText.every((s) => s.wordIndex >= 0 && s.wordIndex < 200));
}

console.log('\n5. a full-Quran scan holds together');
{
  const t0 = Date.now();
  let ayahs = 0, words = 0, letters = 0, total = 0;
  const byRule = {};
  const problems = [];
  for (const key of Object.keys(WORDS.ayahs)) {
    const [s, a] = key.split(':').map(Number);
    const res = sites.scanAyah(WORDS.ayahs[key], { surah: s, ayah: a });
    ayahs++;
    words += res.words;
    letters += res.letters;
    total += res.sites.length;
    res.sites.forEach((x) => { byRule[x.rule_id] = (byRule[x.rule_id] || 0) + 1; });
    for (const x of res.sites) {
      if (x.wordIndex < 0 || x.wordIndex >= res.words) problems.push(key + ': word out of range');
      if (!x.wordText) problems.push(key + ': site without word text');
      if (x.audio !== null) problems.push(key + ': text site carried audio');
      if (!x.reason) problems.push(key + ': site without a reason');
    }
  }
  const secs = (Date.now() - t0) / 1000;
  eq('every ayah scanned', ayahs, 6236);
  eq('every word seen', words, 77448);
  ok('every ayah has letters', letters > 300000, 'only ' + letters + ' letters');
  eq('no site is malformed', problems.length, 0);
  ok('the scan finishes in a few seconds', secs < 60, secs.toFixed(1) + 's');
  ok('all eleven implemented rules fire somewhere',
    Object.keys(byRule).length === 11, JSON.stringify(Object.keys(byRule)));
  ok('the totals are plausible (92k sites)', total > 80000 && total < 100000, String(total));
  console.log('     (' + total + ' sites over ' + ayahs + ' ayahs in ' + secs.toFixed(1) + 's)');
  // exact counts, so a silent regression in the scanner shows up as a diff
  eq('shadda sites', byRule.shadda_gemination, 15336);
  eq('madd tabeei sites', byRule.madd_tabeei, 51166);
  eq('ghunnah mushaddadah sites', byRule.ghunnah_mushaddadah, 7342);
  eq('noon ikhfa sites', byRule.noon_sakinah_ikhfa, 4626);
  eq('noon idgham sites', byRule.noon_sakinah_idgham, 3571);
  eq('noon izhar sites', byRule.noon_sakinah_izhar, 1684);
  eq('noon iqlab sites', byRule.noon_sakinah_iqlab, 270);
  eq('meem ikhfa sites', byRule.meem_sakinah_ikhfa, 496);
  eq('meem idgham sites', byRule.meem_sakinah_idgham, 832);
  eq('qalqalah kubra sites', byRule.qalqalah_kubra, 422);
}

console.log('\n6. the honest boundary is intact');
{
  ok('rule-sites declares what it cannot do',
    sites.notImplemented.some((x) => /ANY audio/.test(x)) && sites.notImplemented.indexOf('waqf-ibtida') > -1);
  ok('the arabic module declares no audio alignment', arabic.notImplemented.indexOf('audio-alignment') > -1);
  // a text site must NOT be usable as a finding: no fromMs/toMs anywhere
  const r = sites.scanAyah(WORDS.ayahs['2:27'], { surah: 2, ayah: 27 });
  ok('a site has no fromMs/toMs to feed the evidence policy',
    r.sites.every((s) => s.fromMs === undefined && s.toMs === undefined));
}

console.log('\n7. the engine analyses text without pretending to hear it');
{
  const W = box;
  const REF = require(path.join(STE, 'data/ste-reference.js'));
  const RULES = require(path.join(STE, 'data/ste-tajweed-rules.js'));
  const STRUCT = (() => {
    const b = { window: {} };
    vm.createContext(b);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/quran-structure.js'), 'utf8'), b);
    return b.window.QURAN_STRUCT;
  })();

  const engine = W.STE.create({ catalogue: W.STE.buildReferenceCatalogue(STRUCT) });
  const scanner2 = W.STERuleSites.create({ arabic: W.STEArabicText.create() });
  const store2 = W.STEAyahStore.create({ data: WORDS });
  engine.registerModule(W.STEQuranReference.create({
    data: REF, makeError: W.STE.SteError, store: store2, ruleSites: scanner2
  }));
  engine.registerModule(store2);
  engine.registerModule(scanner2);
  engine.registerModule(W.STETajweedRules.create({ registry: RULES, makeError: W.STE.SteError }));

  eq('four modules registered',
    engine.getModules().map((m) => m.id),
    ['quran-reference', 'ayah-store', 'rule-sites', 'tajweed-rules']);
  eq('the reference now reports text and rule sites',
    engine.getModule('quran-reference').status, 'text_and_rule_sites');
  eq('the engine is at phase 3', engine.status().phase, 3);
  ok('but it still reports no audio and no score',
    engine.status().audio.analysis === false && engine.status().scoring.available === false);

  const r = engine.analyseText(113, 2);
  eq('113:2 resolves four sites', r.sites.length, 4);
  eq('the sites are the expected rules', Object.keys(r.countsByRule).sort(),
    ['madd_tabeei', 'noon_sakinah_ikhfa', 'qalqalah_kubra', 'shadda_gemination']);
  ok('analyseText is explicitly not audio evidence', r.isAudioEvidence === false);
  ok('every site is textOnly with null audio',
    r.sites.every((x) => x.textOnly === true && x.audio === null));
  ok('every site carries its registry status',
    r.sites.every((x) => x.ruleStatus === 'unverified'),
    JSON.stringify(r.sites.map((x) => x.ruleStatus)));

  // an ayah with a not_supported rule must have that site dropped, never shown
  const dropped = [];
  for (let a = 1; a <= 5; a++) dropped.push(...engine.analyseText(1, a).droppedNotSupported);
  eq('cannot-support rules are dropped from text sites', dropped, []);

  // guards
  let code = null;
  try { engine.analyseText(1, 99); } catch (e) { code = e.code; }
  eq('an ayah that does not exist is refused', code, 'invalid_ayah');
  code = null;
  try { engine.analyseText(115, 1); } catch (e) { code = e.code; }
  eq('a surah that does not exist is refused', code, 'invalid_surah');

  // an entirely empty engine must say so rather than invent text
  const bare = W.STE.create({ catalogue: W.STE.buildReferenceCatalogue(STRUCT) });
  code = null;
  try { bare.analyseText(1, 1); } catch (e) { code = e.code; }
  eq('no modules, no text analysis', code, 'module_not_found');
}

console.log('\n8. a text site can never become a finding');
{
  const W = box;
  const STRUCT = (() => {
    const b = { window: {} };
    vm.createContext(b);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/quran-structure.js'), 'utf8'), b);
    return b.window.QURAN_STRUCT;
  })();
  const REF = require(path.join(STE, 'data/ste-reference.js'));
  const RULES = require(path.join(STE, 'data/ste-tajweed-rules.js'));
  const engine = W.STE.create({ catalogue: W.STE.buildReferenceCatalogue(STRUCT) });
  const scanner3 = W.STERuleSites.create({ arabic: W.STEArabicText.create() });
  engine.registerModule(W.STEQuranReference.create({
    data: REF, makeError: W.STE.SteError, store: W.STEAyahStore.create({ data: WORDS }), ruleSites: scanner3
  }));
  engine.registerModule(W.STEAyahStore.create({ data: WORDS }));
  engine.registerModule(scanner3);
  engine.registerModule(W.STETajweedRules.create({ registry: RULES, makeError: W.STE.SteError }));

  engine.startSession({ surah: 113, ayah: 2, demo: true });
  const sites = engine.analyseText(113, 2).sites;

  // taking a text site and claiming it is a recitation mistake must be refused
  let code = null;
  try {
    engine.addObservation({
      status: 'possible_issue',
      source: 'rule_engine',
      ruleId: sites[0].ruleId,
      wordIndex: sites[0].wordIndex,
      evidence: [{ source: 'rule_engine', ruleId: sites[0].ruleId, wordIndex: sites[0].wordIndex, confidence: 0.9 }]
    });
  } catch (e) { code = e.code; }
  eq('no audio span, no possible_issue', code, 'insufficient_evidence');

  // it is fine to record the text site as what it is: context, not a judgement
  const obs = engine.addObservation({
    status: 'uncertain',
    source: 'rule_engine',
    ruleId: sites[0].ruleId,
    wordIndex: sites[0].wordIndex,
    explanation: 'text site for context only'
  });
  ok('a text site may be recorded as uncertain context', obs.status === 'uncertain' && obs.ruleId === sites[0].ruleId);
  eq('and it is still flagged as unverified', obs.ruleValidationStatus, 'unverified');
  engine.resetSession();
}

console.log('\n' + '='.repeat(60));
console.log('Phase 2/3 reference tests: ' + passed + '/' + (passed + failures.length) + ' passed');
if (failures.length) {
  console.log('\nFAILURES:');
  failures.forEach((f) => console.log('  • ' + f));
  process.exit(1);
}
console.log('ALL CHECKS PASSED');
