/**
 * ste/modules/evidence-engine.js — Phase 6: from "what the model heard" to
 * evidence ITEMS, and never to a verdict.
 *
 * THE CHAIN, as the Quran Lab docs describe it
 *   1. the expected units of the ayah come from model.reference (fetched once,
 *      outside the first download);
 *   2. for each position and each single-unit alternative of a class, compute
 *      the full-sequence CTC forward log-probability of the expected sequence and
 *      of the alternative, on log_probs and again on inter1_log_probs;
 *   3. the log-likelihood ratio of a head is log P(best alternative) −
 *      log P(expected); fuse the two heads with the class's weight `a`;
 *   4. compare the fused value with the calibration's threshold for that
 *      context and class, and read that class's `status`.
 *
 * WHAT THIS MODULE WILL AND WILL NOT SAY
 *   It returns EVIDENCE: rule id, word index, the ratio, the threshold, the
 *   status, and whether the ratio exceeded the threshold. That is a measurement
 *   attached to a place, which is exactly what ste-core's evidence policy asks
 *   for before a `possible_issue` may be recorded.
 *
 *   It does NOT create observations. A caller decides whether a measured,
 *   status-bearing difference is worth telling a learner about, and the core
 *   then applies its own policy. Keeping those apart is what stops a number from
 *   quietly becoming an accusation.
 *
 * WHAT IT REFUSES
 *   - a class whose calibration status is `off` (this build does not measure it);
 *   - a class with no threshold in this context (never invents one);
 *   - a fusion with no weight `a` (a fusion without its weight is a guess);
 *   - a head that is not one the calibration fuses (never applies a threshold
 *     fitted for another head);
 *   - a take that is still running (a ratio over half a take is not a ratio).
 *
 * FIDELITY NOTE
 *   The alternatives themselves (which single-unit edits of which class are
 *   legal at a given place) belong to the reference dataset's join and to the
 *   calibration's class list. This module takes them as input; it never invents
 *   an alternative that the reference did not describe.
 */
(function (root) {
  'use strict';

  var CLASSES = [
    'vowel_sub', 'vowel_del', 'vowel_ins', 'short_to_long',
    'long_to_short', 'cons_sub', 'cons_del', 'insertion'
  ];

  function create(options) {
    options = options || {};
    var ctc = options.ctc || (root && root.STECtc) || null;
    if (!ctc) throw new Error('evidence-engine needs ctc-forward');

    var calibration = options.calibration || null;
    var reference = options.reference || null;
    var makeError = options.makeError || function (c, m) {
      var e = new Error(m); e.code = c; return e;
    };

    function setCalibration(cal) { calibration = cal; }
    function setReference(ref) { reference = ref; }

    /** The classes the calibration actually describes for a context. */
    function classesFor(context) {
      if (!calibration || !calibration.classes) return [];
      var out = [];
      for (var i = 0; i < CLASSES.length; i++) {
        if (calibration.classes[CLASSES[i]] !== undefined) out.push(CLASSES[i]);
      }
      return out;
    }

    /**
     * Read the threshold and status for one context + class + threshold set.
     *
     * Documented shape (sdk.quranlab.ai/docs/feedback): "per context and class,
     * a threshold in nats for each named set, and a `status`". Two spellings of
     * that are accepted here, because the file is data and its exact nesting is
     * not ours to invent:
     *
     *   calibration.contexts[ctx].classes[k] = { strict: 1.2, balanced: 0.9, status: 'validated' }
     *   calibration.contexts[ctx][k]         = { strict: 1.2, balanced: 0.9, status: 'validated' }
     *
     * Anything else returns null. A missing threshold is never replaced by a
     * default: that would turn "unknown" into "measured".
     */
    function thresholdFor(context, klass, setName) {
      if (!calibration) return null;
      var set = setName || 'strict';
      var roots = [];
      if (calibration.contexts) roots.push(calibration.contexts);
      if (calibration.thresholds) roots.push(calibration.thresholds);
      roots.push(calibration);

      for (var r = 0; r < roots.length; r++) {
        var byCtx = roots[r][context];
        if (!byCtx) continue;
        var entry = null;
        if (byCtx.classes && byCtx.classes[klass]) entry = byCtx.classes[klass];
        else if (byCtx[klass] && typeof byCtx[klass] === 'object') entry = byCtx[klass];
        if (!entry) continue;
        if (entry[set] === undefined) continue;
        if (typeof entry[set] !== 'number') continue;
        return {
          threshold: entry[set],
          status: entry.status || 'unverified',
          context: context,
          class: klass,
          set: set
        };
      }
      return null;
    }

    function fusionFor(context) {
      if (!calibration) return null;
      var roots = [];
      if (calibration.contexts) roots.push(calibration.contexts);
      if (calibration.fusion && !calibration.contexts) roots.push({ fusion: calibration.fusion });
      for (var r = 0; r < roots.length; r++) {
        var byCtx = roots[r][context];
        if (byCtx && byCtx.fusion) return byCtx.fusion;
      }
      if (calibration.fusion && calibration.fusion[context]) return calibration.fusion[context];
      if (calibration.fusion && typeof calibration.fusion.a === 'number') return calibration.fusion;
      return null;
    }

    /**
     * Measure one place in one ayah.
     *
     * @param {object} input
     *   surah, ayah, wordIndex, unitIndex
     *   class           one of CLASSES
     *   expected        number[]  the expected token sequence of the whole ayah
     *   alternatives    number[][] single-unit alternatives of `expected`
     *   heads           { log_probs: Float64Array[], inter1_log_probs: Float64Array[] }
     *   finished        boolean — a take that is still running is refused
     *   thresholdSet    'strict' (default) | 'balanced' | 'sensitive' | 'very_sensitive'
     * @returns an evidence item, or { skipped: reason }
     */
    function measurePlace(input) {
      input = input || {};
      if (input.finished === false) {
        return { skipped: 'the take has not ended; a ratio over half a take is not a ratio' };
      }
      if (CLASSES.indexOf(input.class) === -1) {
        return { skipped: 'unknown class "' + input.class + '"' };
      }
      if (!Array.isArray(input.expected) || !input.expected.length) {
        return { skipped: 'no expected sequence' };
      }
      if (!Array.isArray(input.alternatives) || !input.alternatives.length) {
        return { skipped: 'no described alternative at this place' };
      }
      var heads = input.heads || {};
      if (!heads.log_probs || !heads.inter1_log_probs) {
        return { skipped: 'both fused heads are required' };
      }

      var expectedMain = ctc.logProb(heads.log_probs, input.expected);
      var expectedEarly = ctc.logProb(heads.inter1_log_probs, input.expected);
      var main = ctc.logLikelihoodRatio(heads.log_probs, input.expected, input.alternatives);
      var early = ctc.logLikelihoodRatio(heads.inter1_log_probs, input.expected, input.alternatives);

      var fusion = fusionFor(input.class) || fusionFor('default') || null;
      var fused = ctc.fuse(main.llr, early.llr, fusion);
      var th = thresholdFor(input.class, input.class, input.thresholdSet);
      if (!th) th = thresholdFor('default', input.class, input.thresholdSet);

      var decision = ctc.decide(fused, th ? th.threshold : null, th ? th.status : 'unverified');

      return {
        ruleId: input.ruleId || null,
        surah: input.surah || null,
        ayah: input.ayah || null,
        wordIndex: input.wordIndex === undefined ? null : input.wordIndex,
        unitIndex: input.unitIndex === undefined ? null : input.unitIndex,
        class: input.class,
        thresholdSet: input.thresholdSet || 'strict',
        headLogProb: expectedMain,
        headEarlyLogProb: expectedEarly,
        llrMain: main.llr,
        llrEarly: early.llr,
        fusion: fusion ? { a: fusion.a, clip: fusion.clip } : null,
        fused: decision.fused,
        threshold: decision.threshold,
        exceeds: decision.exceeds,
        margin: decision.margin,
        status: decision.status,
        measured: decision.measured,
        reason: decision.reason || null,
        source: 'ai_model',
        // The evidence policy in ste-core requires a time span for a
        // possible_issue. This engine can only supply a span when the caller
        // gives the token times, so it never pretends to have one.
        fromMs: typeof input.fromMs === 'number' ? input.fromMs : null,
        toMs: typeof input.toMs === 'number' ? input.toMs : null
      };
    }

    /** Which classes this calibration can measure at all, and how well. */
    function summary() {
      if (!calibration) {
        return { available: false, reason: 'no calibration loaded' };
      }
      var classes = {};
      CLASSES.forEach(function (k) {
        if (calibration.classes && calibration.classes[k] !== undefined) {
          classes[k] = typeof calibration.classes[k] === 'string'
            ? calibration.classes[k] : 'unverified';
        }
      });
      return {
        available: true,
        modelId: calibration.model_id || null,
        tokensHash: calibration.tokens_sha256 || null,
        thresholdSets: ['strict', 'balanced', 'sensitive', 'very_sensitive'],
        classes: classes,
        note: 'A threshold without its class status is not a measurement. Read the status too.'
      };
    }

    return {
      id: 'evidence-engine',
      name: 'Evidence Engine (CTC forward)',
      version: '0.1.0',
      phase: 6,
      status: calibration ? 'ready' : 'no_calibration',
      capabilities: calibration
        ? ['ctc-forward', 'llr', 'head-fusion', 'threshold-compare']
        : ['ctc-forward', 'llr'],
      notImplemented: reference ? [] : ['reference-join'],
      classes: CLASSES.slice(),
      setCalibration: setCalibration,
      setReference: setReference,
      thresholdFor: thresholdFor,
      fusionFor: fusionFor,
      classesFor: classesFor,
      measurePlace: measurePlace,
      summary: summary,
      validate: function () {
        if (!ctc) return 'ctc-forward is missing';
        // A self-check that depends on no calibration: one frame, one label,
        // probability 0.5 — the answer must be log(0.5).
        var l = Math.log;
        var frames = [Float64Array.from([l(0.5), l(0.5)])];
        var p = ctc.logProb(frames, [1]);
        if (Math.abs(p - Math.log(0.5)) > 1e-9) return 'ctc forward self-check failed';
        return true;
      }
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create: create, CLASSES: CLASSES };
  } else {
    root.STEEvidenceEngine = { create: create, CLASSES: CLASSES };
  }
})(typeof window !== 'undefined' ? window : this);
