/**
 * ste/modules/ctc-forward.js — Phase 6: CTC forward log-probability, and the
 * fusion step that turns two heads into one number.
 *
 * WHY THIS MODULE EXISTS
 *   The model does not tell you "this vowel is wrong". It gives, for every 40 ms
 *   frame, log-probabilities over 38 tokens (10 kinds of sound plus blank and
 *   the word boundary). The only honest question you can ask of that is:
 *
 *       how much less likely is the sequence I EXPECTED than some specific
 *       single-unit alternative of it?
 *
 *   That is a log-likelihood ratio: log P(best alternative) − log P(expected).
 *   Positive means the audio fits the alternative better than the expectation.
 *   The calibration file says how large that number has to be before it is worth
 *   mentioning, and for which classes it has ever been measured.
 *
 * This file computes ONLY that arithmetic. It contains:
 *   logSumExp           numerically stable log-sum-exp
 *   logProb(seq, lps)   the CTC forward algorithm: P(sequence | frames)
 *   logLikelihoodRatio  expected vs a set of alternatives
 *   fuse                a·llr(log_probs) + (1−a)·llr(inter1), then clip
 *   decide              compare a fused llr with a calibration threshold
 *
 * It never says "wrong". Even a large ratio is a NUMBER; whether it may be shown
 * to a learner depends on the calibration's status for that class, which lives
 * in the evidence engine, not here.
 *
 * HOW IT IS TESTED
 *   Against brute force: for short sequences every alignment can be enumerated,
 *   so the forward algorithm's answer is checked against the sum over all paths,
 *   not against a remembered number. See ste/test/ctc.test.js.
 */
(function (root) {
  'use strict';

  var NEG_INF = -Infinity;

  /** log(Σ exp(x_i)), stable: subtract the max first. */
  function logSumExp(values) {
    var max = NEG_INF;
    var i;
    for (i = 0; i < values.length; i++) {
      if (values[i] > max) max = values[i];
    }
    if (max === NEG_INF) return NEG_INF;
    var sum = 0;
    for (i = 0; i < values.length; i++) {
      if (values[i] !== NEG_INF) sum += Math.exp(values[i] - max);
    }
    return max + Math.log(sum);
  }

  /**
   * CTC forward algorithm.
   *
   * @param {Array<Float64Array|Array<number>>} frameLogProbs
   *        T frames, each an array of log-probabilities over the vocabulary.
   * @param {number[]} sequence   the label sequence (token ids), no blanks.
   * @param {object} [opts]
   *        opts.blank  index of the blank token (default 0)
   * @returns {number} log P(sequence | frames), or -Infinity when impossible.
   *
   * The extended sequence is blank, l1, blank, l2, …, lU, blank (2U+1 states).
   * A state may come from the same state, the one before it, or the one two
   * before it — the last only when it does not skip into a repeat of the same
   * label (CTC requires a blank between two identical labels).
   */
  function logProb(frameLogProbs, sequence, opts) {
    opts = opts || {};
    var blank = opts.blank === undefined ? 0 : opts.blank;
    var T = frameLogProbs.length;
    var U = sequence.length;
    // The blank is not a label. Passing it as one is a caller error, and the
    // old behaviour — silently treating it as a label — produced a plausible
    // number for a meaningless question. Refuse it instead.
    for (var c = 0; c < U; c++) {
      if (sequence[c] === blank) {
        throw new Error('a CTC label sequence cannot contain the blank token (' + blank + ')');
      }
    }
    if (T === 0) return U === 0 ? 0 : NEG_INF;
    if (U === 0) {
      // Only the all-blank path can produce the empty label sequence.
      var acc = 0;
      for (var t = 0; t < T; t++) acc += frameLogProbs[t][blank];
      return acc;
    }

    var S = 2 * U + 1;
    // labelAt(s) = -1 for a blank state, else the token id
    function labelAt(s) {
      return s % 2 === 0 ? -1 : sequence[(s - 1) / 2];
    }
    function tokenProb(frame, s) {
      var label = labelAt(s);
      return frame[label === -1 ? blank : label];
    }

    var prev = new Float64Array(S).fill(NEG_INF);
    var cur = new Float64Array(S).fill(NEG_INF);
    var s;

    // t = 0: only the leading blank and the first label state can be occupied.
    prev[0] = frameLogProbs[0][blank];
    if (S > 1) prev[1] = frameLogProbs[0][sequence[0]];

    for (var t = 1; t < T; t++) {
      var frame = frameLogProbs[t];
      for (s = 0; s < S; s++) {
        var terms = [prev[s]];
        if (s >= 1) terms.push(prev[s - 1]);
        if (s >= 2) {
          // Skipping two states is only legal into a label state whose label is
          // not the same as the one two states back: two identical labels need a
          // blank between them.
          var labelOf = s % 2 === 0 ? -1 : sequence[(s - 1) / 2];
          var prevLabelOf = (s - 2) % 2 === 0 ? -1 : sequence[(s - 3) / 2];
          if (labelOf !== -1 && labelOf !== prevLabelOf) terms.push(prev[s - 2]);
        }
        var lse = logSumExp(terms);
        var label = s % 2 === 0 ? -1 : sequence[(s - 1) / 2];
        var p = frame[label === -1 ? blank : label];
        cur[s] = (lse === NEG_INF || p === NEG_INF) ? NEG_INF : lse + p;
      }
      // The arrays are swapped, so `cur` must be cleared before it is reused as
      // the next iteration's output buffer.
      var tmp = prev; prev = cur; cur = tmp;
      cur.fill(NEG_INF);
    }

    return logSumExp(S > 1 ? [prev[S - 1], prev[S - 2]] : [prev[0]]);
  }

  /**
   * Best alternative minus expected, in nats.
   * @returns {{ expected: number, best: number|null, bestSequence: number[]|null, llr: number|null }}
   *          llr is null when no alternative is even possible.
   */
  function logLikelihoodRatio(frameLogProbs, expected, alternatives, opts) {
    var expLog = logProb(frameLogProbs, expected, opts);
    var best = null;
    var bestSeq = null;
    var bestLog = NEG_INF;
    for (var i = 0; i < (alternatives || []).length; i++) {
      var alt = alternatives[i];
      var lp = logProb(frameLogProbs, alt, opts);
      if (lp > bestLog) { bestLog = lp; best = alt; }
    }
    if (best === null || bestLog === NEG_INF) {
      return { expected: expLog, best: null, bestSequence: null, llr: null };
    }
    if (expLog === NEG_INF) {
      // The expected sequence is impossible under this head: the ratio is
      // unbounded. Reported as null rather than as a huge number, because a
      // huge number here would look like measurement.
      return { expected: expLog, best: bestLog, bestSequence: best, llr: null };
    }
    return { expected: expLog, best: bestLog, bestSequence: best, llr: bestLog - expLog };
  }

  /**
   * Fuse the two heads exactly as the calibration describes:
   *   fused = clip(a · llr(log_probs) + (1 − a) · llr(inter1_log_probs))
   *
   * @param {number} llrMain   ratio from log_probs
   * @param {number} llrEarly  ratio from inter1_log_probs
   * @param {object} fusion    { a, clip } from the calibration's `fusion` block
   * @returns {number|null}    null when either ratio is missing or the weight is
   *                           absent — a fusion without its weight is a guess.
   */
  function fuse(llrMain, llrEarly, fusion) {
    if (!fusion || typeof fusion.a !== 'number') return null;
    if (typeof llrMain !== 'number' || typeof llrEarly !== 'number') return null;
    if (!isFinite(llrMain) || !isFinite(llrEarly)) return null;
    var a = fusion.a;
    var v = a * llrMain + (1 - a) * llrEarly;
    if (typeof fusion.clip === 'number') {
      v = Math.max(-fusion.clip, Math.min(fusion.clip, v));
    }
    return v;
  }

  /**
   * Compare a fused ratio with a calibration threshold.
   *
   * The sign convention: a LARGER ratio means the alternative fits better. A
   * threshold is the size at which the calibration says "worth mentioning at
   * this false-alarm rate". `exceeds` is true when fused > threshold.
   *
   * @returns {{ fused, threshold, exceeds, margin, status, measured: boolean, reason? }}
   */
  function decide(fused, threshold, status) {
    var out = {
      fused: typeof fused === 'number' ? fused : null,
      threshold: typeof threshold === 'number' ? threshold : null,
      exceeds: false,
      margin: null,
      status: status || 'unverified',
      measured: false
    };
    if (status === 'off') {
      out.reason = 'the calibration marks this check off for this build';
      return out;
    }
    if (typeof fused !== 'number' || typeof threshold !== 'number') {
      out.reason = 'no fused ratio or no threshold for this context and class';
      return out;
    }
    out.exceeds = fused > threshold;
    out.margin = fused - threshold;
    out.measured = status === 'validated' || status === 'experimental';
    if (status === 'unverified') {
      out.reason = 'thresholds were fitted on development data and never read on held-out data';
    }
    return out;
  }

  var API = {
    NEG_INF: NEG_INF,
    logSumExp: logSumExp,
    logProb: logProb,
    logLikelihoodRatio: logLikelihoodRatio,
    fuse: fuse,
    decide: decide
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.STECtc = API;
})(typeof window !== 'undefined' ? window : this);
