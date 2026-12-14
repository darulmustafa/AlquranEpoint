/**
 * ste/modules/evaluation-engine.js — turns observations into a report, WITHOUT
 * inventing a score.
 *
 * This is the module that most wants to lie. It is easy to write
 * "score = matched / total" and it looks like progress, but that number would
 * mix a measured match with an unmeasured guess, weight every rule equally, and
 * imply an accuracy nobody has validated. So Phase 1 computes NO SCORE. What it
 * does instead is genuinely useful and fully honest:
 *
 *   - it groups observations by rule and by place, so a teacher sees where the
 *     learner stood, not a meaningless percentage;
 *   - it separates what was MEASURED from what was ASSUMED, using the rule
 *     registry's validation status;
 *   - it refuses to call anything a confirmed error (see verdicts below).
 *
 * VERDICT VOCABULARY (deliberately weak)
 *   'confirmed'   never returned in Phase 1. Reserved for a rule that is
 *                 'validated' AND whose evidence came from the audio.
 *   'likely'      rule is validated/experimental and evidence is audio-derived.
 *   'unverified'  rule is unverified/off, or evidence is not audio-derived.
 *   'note'        no rule attached; a human or system remark.
 */
(function (root) {
  'use strict';

  var CONFIRMED_ALLOWED = false;   // flipped only by a reviewed Phase 8 change

  function create(options) {
    options = options || {};
    var makeError = options.makeError || function (c, m) {
      var e = new Error(m); e.code = c; return e;
    };
    var rules = options.rulesModule || null;
    var reference = options.referenceModule || null;

    function verdictFor(obs) {
      if (!obs.ruleId) return 'note';
      var status = obs.ruleValidationStatus ||
        (rules ? rules.statusOf(obs.ruleId) : null);
      var audioEvidence = (obs.evidence || []).some(function (e) {
        return e.source === 'ai_model' || e.source === 'rule_engine';
      });
      if (!audioEvidence) return 'unverified';
      if (status === 'validated') return 'likely';   // 'confirmed' needs Phase 8
      if (status === 'experimental') return 'likely';
      return 'unverified';
    }

    function evaluate(session, observations) {
      if (!session) {
        throw makeError('no_session', 'evaluate() needs a session');
      }
      observations = observations || [];
      var byRule = {};
      var byPlace = {};
      var byVerdict = {};

      observations.forEach(function (o) {
        var v = verdictFor(o);
        byVerdict[v] = (byVerdict[v] || 0) + 1;
        if (o.ruleId) {
          var r = byRule[o.ruleId] = byRule[o.ruleId] || {
            ruleId: o.ruleId,
            validationStatus: o.ruleValidationStatus || (rules ? rules.statusOf(o.ruleId) : null),
            possibleIssue: 0, uncertain: 0, match: 0
          };
          if (o.status === 'possible_issue') r.possibleIssue++;
          else if (o.status === 'uncertain') r.uncertain++;
          else r.match++;
        }
        var key = o.surah + ':' + o.ayah;
        var p = byPlace[key] = byPlace[key] || { place: key, observations: 0, possibleIssue: 0 };
        p.observations++;
        if (o.status === 'possible_issue') p.possibleIssue++;
      });

      return {
        evaluated: true,
        score: null,
        scoreStatus: 'not_available',
        scoreReason: CONFIRMED_ALLOWED
          ? 'scoring model still under expert review'
          : 'no expert-reviewed scoring model exists; a score would be invented',
        byRule: byRule,
        byPlace: byPlace,
        byVerdict: byVerdict,
        confirmed: 0,
        confirmedReason: 'nothing may be called a confirmed error until Phase 8 (expert validation)',
        place: session.surah + ':' + session.ayah +
          (session.ayahEnd !== session.ayah ? '–' + session.ayahEnd : '')
      };
    }

    return {
      id: 'evaluation-engine',
      name: 'Evaluation Engine',
      version: '0.1.0',
      phase: 8,
      status: 'partial',
      capabilities: ['grouping', 'verdict-classification'],
      notImplemented: ['scoring', 'confirmed-verdicts'],
      evaluate: evaluate,
      verdictFor: verdictFor
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.STEEvaluationEngine = { create: create };
})(typeof window !== 'undefined' ? window : this);
