/**
 * ste/modules/feedback-engine.js — learner-facing words, in Bengali, honest.
 *
 * THE HARD RULE
 *   A learner reading Bengali feedback cannot audit the numbers behind it. So
 *   the text must never say "you made a mistake" unless STE is sure, and in
 *   Phase 1 STE is never sure. Every message below is therefore phrased as what
 *   was OBSERVED, with an explicit "not verified" where that applies, and every
 *   message that mentions a rule also says whether that rule has been validated.
 *
 * WHAT IT BUILDS
 *   - a short summary of the session (how much was observed, how much is
 *     verified — today: none);
 *   - one line per place, naming the ayah and the rule in plain Bengali;
 *   - the next practice step, written so a beginner can act on it;
 *   - a limitations block that the UI must show, not hide.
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
        var ruleStatus = o.ruleValidationStatus ||
          (rules && o.ruleId ? rules.statusOf(o.ruleId) : null);
        var statusText = ruleStatus ? (STATUS_TEXT_BN[ruleStatus] || ruleStatus) : null;
        lines.push({
          where: where,
          ruleId: o.ruleId,
          ruleName: ruleName,
          status: o.status,
          statusText: STATUS_TEXT_BN[ruleStatus] || null,
          text: (o.status === 'possible_issue'
            ? 'এখানে একটি পার্থক্য লক্ষ্য করা হয়েছে — ' + ruleName + '।'
            : o.status === 'match'
              ? 'এখানে প্রত্যাশিত পাঠ পাওয়া গেছে।'
              : 'এখানকার পাঠ নিশ্চিতভাবে বলা যাচ্ছে না।') +
            (statusText ? ' (' + statusText + ')' : ''),
          explanation: o.explanation || null
        });
      });

      var summary = {
        observations: observations.length,
        verified: 0,
        headline: observations.length
          ? 'এই সেশনে ' + observations.length + 'টি পর্যবেক্ষণ আছে; এর মধ্যে বিশেষজ্ঞ-যাচাই করা কোনো ফল নেই।'
          : 'এই সেশনে কোনো পর্যবেক্ষণ নেই।'
      };

      var nextStep = observations.length
        ? 'নিয়মটি শিক্ষকের সামনে একবার পড়ে দেখুন; অ্যাপের ফল এখনো "যাচাই হয়নি" অবস্থায় আছে।'
        : 'প্রথমে শেখা আয়াতটি ধীরে পড়ুন; ইঞ্জিনের অডিও বিশ্লেষণ এখনো চালু হয়নি।';

      return {
        summary: summary,
        lines: lines,
        nextStep: nextStep,
        limitations: [
          'Phase 1-এ কোনো অডিও বিশ্লেষণ নেই: এই রিপোর্ট আপনার কণ্ঠ থেকে আসেনি।',
          'কোনো স্কোর দেওয়া হয়নি — বিশেষজ্ঞ-যাচাই করা স্কোরিং মডেল এখনো তৈরি হয়নি।',
          'কোনো কিছুকে "নিশ্চিত ভুল" বলা হয়নি, এবং Phase 8-এর আগে বলা হবে না।'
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
      capabilities: ['bengali-text', 'limitations'],
      build: build
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.STEFeedbackEngine = { create: create };
})(typeof window !== 'undefined' ? window : this);
