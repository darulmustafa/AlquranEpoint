/**
 * ste/modules/feedback-engine.js — learner-facing words, in Bengali, honest.
 *
 * THE HARD RULE
 *   A learner reading Bengali feedback cannot audit the numbers behind it. So
 *   the text never says "you made a mistake" unless STE is sure, and STE is not
 *   sure about any rule yet: all 18 are `unverified` or `not_supported`. Every
 *   message is phrased as what was OBSERVED, with an explicit "যাচাই হয়নি" where
 *   that applies, and every message that mentions a rule states that rule's own
 *   status.
 *
 * WHAT IT BUILDS
 *   - a short summary of the session, separating measured from unverified;
 *   - one line per place, naming the ayah and the rule in plain Bengali, with
 *     the measurement where there is one;
 *   - the next practice step, written so a beginner can act on it;
 *   - a limitations block that the UI must show, not hide.
 *
 * THE PHRASING IS TESTED, not trusted: ste/test/feedback.test.js asserts that
 * no line says a learner was wrong, that every finding names its status, and
 * that the summary counts a validated measurement differently from an
 * unverified one.
 */
(function (root) {
  'use strict';

  var VERDICT_TEXT_BN = {
    confirmed: 'নিশ্চিত পার্থক্য',
    likely: 'সম্ভাব্য পার্থক্য (মডেল শুনেছে, এখনো বিশেষজ্ঞ-যাচাই হয়নি)',
    unverified: 'শুধু লক্ষণ — যাচাই হয়নি',
    note: 'নোট'
  };

  var STATUS_TEXT_BN = {
    validated: 'এই নিয়মটি যাচাই করা',
    experimental: 'এই নিয়মটি পরীক্ষামূলক (ভুল ধরার হার জানা যায়নি)',
    unverified: 'এই নিয়মটি এখনো যাচাই হয়নি',
    off: 'এই নিয়মটি এই সংস্করণে বন্ধ',
    not_supported: 'এই নিয়মটি এখনকার ইঞ্জিন যাচাই করতে পারে না'
  };

  function create(options) {
    options = options || {};
    var rules = options.rulesModule || null;

    function ruleText(ruleId) {
      if (!rules || !ruleId) return null;
      return rules.getRule(ruleId);
    }

    function build(evaluation, session, observations) {
      evaluation = evaluation || {};
      observations = observations || [];
      var lines = [];

      observations.forEach(function (o) {
        var rule = ruleText(o.ruleId);
        var verdict = evaluation.byVerdict ? 'note' : 'note';
        var where = 'সূরা ' + o.surah + ' • আয়াত ' + o.ayah;
        if (o.wordIndex !== null && o.wordIndex !== undefined) {
          where += ' • শব্দ ' + (o.wordIndex + 1);
        }
        var ruleName = rule ? rule.description_bn : (o.ruleId || 'সাধারণ নোট');
        // A measured ratio is worth showing, because it is what the number
        // means; but it is always shown WITH its status, never instead of it.
        var measured = (o.evidence || []).filter(function (e) {
          return typeof e.value === 'number' || typeof e.confidence === 'number';
        });
        var measurementText = null;
        if (measured.length) {
          var ev = measured[0];
          var bits = [];
          if (typeof ev.value === 'number') bits.push('মাপা মান ' + ev.value.toFixed(2));
          if (typeof ev.head === 'string') bits.push('হেড: ' + ev.head);
          if (typeof ev.fromMs === 'number' && typeof ev.toMs === 'number') {
            bits.push('সময় ' + ev.fromMs + '–' + ev.toMs + ' ms');
          }
          measurementText = bits.join(' • ');
        }
        var ruleStatus = o.ruleValidationStatus ||
          (rules && o.ruleId ? rules.statusOf(o.ruleId) : null);
        var statusText = ruleStatus ? (STATUS_TEXT_BN[ruleStatus] || ruleStatus) : null;
        lines.push({
          where: where,
          ruleId: o.ruleId,
          ruleName: ruleName,
          status: o.status,
          statusText: STATUS_TEXT_BN[ruleStatus] || null,
          status: o.status,
          statusText: statusText,
          measurement: measurementText,
          text: (o.status === 'possible_issue'
            ? 'এখানে প্রত্যাশার সঙ্গে একটি পার্থক্য পাওয়া গেছে — ' + ruleName + '।'
            : o.status === 'match'
              ? 'এখানে প্রত্যাশিত পাঠের সঙ্গে মিল পাওয়া গেছে।'
              : 'এখানকার পাঠ নিশ্চিতভাবে বলা যাচ্ছে না।') +
            (statusText ? ' (' + statusText + '।)' : '') +
            (measurementText ? ' ' + measurementText + '।' : ''),
          explanation: o.explanation || null
        });
      });

      var measuredValidated = 0;
      var measuredUnverified = 0;
      observations.forEach(function (o) {
        if (o.status !== 'possible_issue') return;
        var ev = o.evidence || [];
        var timed = ev.some(function (e) {
          return typeof e.fromMs === 'number' && typeof e.toMs === 'number';
        });
        if (!timed) return;
        if (o.ruleValidationStatus === 'validated') measuredValidated++;
        else measuredUnverified++;
      });

      var summary = {
        observations: observations.length,
        // NOT "verified": nothing is. Kept as a zero field on purpose so a UI
        // that reads it cannot show a non-zero number by accident.
        verified: 0,
        measuredOnValidatedRules: measuredValidated,
        measuredOnUnverifiedRules: measuredUnverified,
        headline: observations.length
          ? 'এই সেশনে ' + observations.length + 'টি পর্যবেক্ষণ আছে; এর মধ্যে বিশেষজ্ঞ-যাচাই করা কোনো ফল নেই' +
            (measuredUnverified ? ' — ' + measuredUnverified + 'টি মাপা পার্থক্য এমন নিয়মে পাওয়া গেছে যা এখনো যাচাই হয়নি' : '') + '।'
          : 'এই সেশনে কোনো পর্যবেক্ষণ নেই।'
      };

      var nextStep = observations.length
        ? 'চিহ্নিত জায়গাটি শিক্ষকের সামনে একবার পড়ে দেখুন; অ্যাপের ফল এখনো "যাচাই হয়নি" অবস্থায় আছে, তাই এটি চূড়ান্ত বিচার নয়।'
        : 'প্রথমে শেখা আয়াতটি ধীরে পড়ুন; এই সেশনে কোনো পর্যবেক্ষণ জমা হয়নি।';

      return {
        summary: summary,
        lines: lines,
        nextStep: nextStep,
        limitations: [
          'সব ১৮টি নিয়ম এখনো unverified: কোনো নিয়ম রেকর্ড করা সঠিক তিলাওয়াতে মাপা হয়নি, তাই ভুল ধরার হার জানা নেই।',
          'অডিও বিশ্লেষণের আগে কোনো রায় স্থায়ী নয়; শুধু অডিও থেকে পাওয়া প্রমাণই ফল হিসেবে দেখা হয়।',
          'কোনো স্কোর দেওয়া হয়নি — বিশেষজ্ঞ-যাচাই করা স্কোরিং মডেল এখনো তৈরি হয়নি।',
          'কোনো কিছুকে "নিশ্চিত ভুল" বলা হয়নি, এবং নিয়মগুলো মাপা না হওয়া পর্যন্ত বলা হবে না।',
          'যে জায়গাগুলো চিহ্নিত হয়েছে সেগুলো সম্ভাব্য পার্থক্য; একজন শিক্ষকই চূড়ান্ত কথা বলবেন।'
        ],
        verdictText: VERDICT_TEXT_BN,
        statusText: STATUS_TEXT_BN
      };
    }

    return {
      id: 'feedback-engine',
      name: 'Teacher Feedback Engine',
      version: '0.1.0',
      phase: 9,
      status: 'partial',
      capabilities: ['bengali-text', 'limitations', 'measurement-with-status'],
      build: build,
      validate: function () {
        var out = build({}, { surah: 1, ayah: 1, ayahEnd: 1 }, []);
        if (!out.limitations || out.limitations.length < 3) return 'limitations must be present';
        if (!out.summary || out.summary.verified !== 0) return 'nothing is verified yet';
        return true;
      }
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.STEFeedbackEngine = { create: create };
})(typeof window !== 'undefined' ? window : this);
