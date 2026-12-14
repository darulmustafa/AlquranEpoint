/**
 * ste/modules/timing-engine.js — Phase 1 STUB (interfaces, no measurement).
 *
 * Timing is where a tajweed engine can be most objective: whether a long vowel
 * was held for two counts or for six is a duration, not an opinion. But it is
 * only objective if the reference unit is sound — and the reference unit is the
 * reciter's OWN median short vowel, which means a take must be segmented into
 * vowels before any ratio means anything.
 *
 * Phase 1 therefore defines the measurement and computes nothing:
 *   describe()   the contract Phase 7 must satisfy
 *   compare()    returns { measured: false, reason } instead of a made-up ratio
 *
 * The rule this protects (straight from the Quran Lab calibration docs): a
 * lengthening is counted by holding a long vowel against the MEDIAN SHORT-VOWEL
 * SPAN OF THE TAKE. Comparing against a fixed millisecond constant is wrong for
 * a slow reciter and for a child, so the stub refuses that shortcut explicitly.
 */
(function (root) {
  'use strict';

  function create(options) {
    options = options || {};

    function describe() {
      return {
        phase: 7,
        implemented: false,
        unit: 'count (harakah), relative to the take\'s median short-vowel span',
        inputs: ['token spans with firstMs/peakMs/lastMs', 'timing_log_probs frames (20 ms)'],
        outputs: ['vowel durations', 'median short-vowel span', 'per-vowel ratio'],
        mustNot: 'compare against a fixed millisecond constant — a child and an adult recite at different speeds'
      };
    }

    function compare() {
      return {
        measured: false,
        ratio: null,
        reason: 'no audio in Phase 1 and no vowel segmentation yet; a ratio here would be fiction'
      };
    }

    return {
      id: 'timing-engine',
      name: 'Timing Engine (stub)',
      version: '0.1.0',
      phase: 7,
      status: 'not_implemented',
      capabilities: [],
      notImplemented: ['vowel-segmentation', 'median-short-vowel', 'ratio'],
      describe: describe,
      compare: compare
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.STETimingEngine = { create: create };
})(typeof window !== 'undefined' ? window : this);
