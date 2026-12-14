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

  /* ---- forward–backward tables and one-window alternatives ------------- */

  /** The label of extended CTC state s (-1 is a blank state). */
  function stateLabel(sequence, s) {
    return s % 2 === 0 ? -1 : sequence[(s - 1) / 2];
  }

  /**
   * Forward and backward tables of one label sequence on one set of frames.
   *
   * Why: measuring one place needs the likelihood of P with its window
   * replaced by an alternative. A full forward per alternative is exact but
   * costs frames × states every time, and a long ayah has hundreds of sites
   * and dozens of alternatives each. These tables let `altLogProb` join the
   * forward of the unchanged prefix, a short forward over the changed window,
   * and the backward of the unchanged suffix — the same arithmetic, exact.
   *
   * betaNoEmit[t][s] is the log weight of frames t+1 … T-1 given the path is
   * in state s at frame t. State s's own emission at frame t is NOT in it.
   *
   * @param {Array<Float64Array|Array<number>>} frameLogProbs
   * @param {number[]} sequence  label ids, no blank
   * @param {object} [opts]      opts.blank (default 0)
   * @returns {{ T, S, U, blank, sequence, alpha, betaNoEmit, ll }}
   */
  function forwardBackward(frameLogProbs, sequence, opts) {
    opts = opts || {};
    var blank = opts.blank === undefined ? 0 : opts.blank;
    var T = frameLogProbs.length;
    var U = sequence.length;
    var i;
    for (i = 0; i < U; i++) {
      if (sequence[i] === blank) {
        throw new Error('a CTC label sequence cannot contain the blank token (' + blank + ')');
      }
    }
    var S = 2 * U + 1;
    function lab(s) { return stateLabel(sequence, s); }
    function emit(s, t) {
      var l = lab(s);
      return frameLogProbs[t][l === -1 ? blank : l];
    }
    var alpha = new Array(T);
    var t, s;
    for (t = 0; t < T; t++) {
      var a = new Float64Array(S).fill(NEG_INF);
      if (t === 0) {
        a[0] = emit(0, 0);
        if (S > 1) a[1] = emit(1, 0);
      } else {
        for (s = 0; s < S; s++) {
          var terms = [alpha[t - 1][s]];
          if (s >= 1) terms.push(alpha[t - 1][s - 1]);
          if (s >= 2 && lab(s) !== -1 && lab(s) !== lab(s - 2)) terms.push(alpha[t - 1][s - 2]);
          var lse = logSumExp(terms);
          var p = emit(s, t);
          a[s] = (lse === NEG_INF || p === NEG_INF) ? NEG_INF : lse + p;
        }
      }
      alpha[t] = a;
    }
    var ll;
    if (T === 0) ll = U === 0 ? 0 : NEG_INF;
    else ll = logSumExp(S > 1 ? [alpha[T - 1][S - 1], alpha[T - 1][S - 2]] : [alpha[T - 1][0]]);

    var betaNoEmit = new Array(T);
    if (T > 0) {
      var last = new Float64Array(S).fill(NEG_INF);
      last[S - 1] = 0;
      if (S > 1) last[S - 2] = 0;
      betaNoEmit[T - 1] = last;
      for (t = T - 2; t >= 0; t--) {
        var b = new Float64Array(S).fill(NEG_INF);
        for (s = 0; s < S; s++) {
          var next = [];
          var e1 = emit(s, t + 1);
          if (e1 !== NEG_INF && betaNoEmit[t + 1][s] !== NEG_INF) next.push(e1 + betaNoEmit[t + 1][s]);
          if (s + 1 < S) {
            var e2 = emit(s + 1, t + 1);
            if (e2 !== NEG_INF && betaNoEmit[t + 1][s + 1] !== NEG_INF) next.push(e2 + betaNoEmit[t + 1][s + 1]);
          }
          if (s + 2 < S && lab(s + 2) !== -1 && lab(s + 2) !== lab(s)) {
            var e3 = emit(s + 2, t + 1);
            if (e3 !== NEG_INF && betaNoEmit[t + 1][s + 2] !== NEG_INF) next.push(e3 + betaNoEmit[t + 1][s + 2]);
          }
          b[s] = logSumExp(next);
        }
        betaNoEmit[t] = b;
      }
    }
    return { T: T, S: S, U: U, blank: blank, sequence: sequence.slice(),
      alpha: alpha, betaNoEmit: betaNoEmit, ll: ll };
  }

  /**
   * The CTC log-likelihood of `fb.sequence` with units
   * [startUnit, startUnit + oldCount) replaced by `newUnits`, reusing the
   * tables of the unchanged sequence. Exact: every path has a unique first
   * frame in the first unit after the window, and the unchanged suffix's
   * backward table is the same for both sequences.
   *
   * @param {Array} frameLogProbs
   * @param {object} fb            from forwardBackward(unchanged sequence)
   * @param {number} startUnit
   * @param {number} oldCount
   * @param {number[]} newUnits    replacement (may be empty: a deletion)
   * @param {object} [opts]        opts.blank
   * @returns {number} log P(alternative | frames), or -Infinity when impossible
   */
  function altLogProb(frameLogProbs, fb, startUnit, oldCount, newUnits, opts) {
    opts = opts || {};
    var blank = opts.blank === undefined ? fb.blank : opts.blank;
    var p = startUnit, k = oldCount, U = fb.U, T = fb.T, seq = fb.sequence;
    newUnits = newUnits || [];
    if (typeof p !== 'number' || typeof k !== 'number' ||
        Math.floor(p) !== p || Math.floor(k) !== k || p < 0 || k < 0 || p + k > U) {
      throw new Error('the window [' + startUnit + ', +' + oldCount + ') is outside the sequence of ' + U + ' units');
    }
    if (!fb || !Array.isArray(fb.alpha) || !Array.isArray(fb.betaNoEmit)) {
      throw new Error('altLogProb needs the tables from forwardBackward()');
    }
    var kp = newUnits.length;
    var Ualt = U - k + kp;
    if (T === 0) return Ualt === 0 ? 0 : NEG_INF;
    function emit(l, t) { return frameLogProbs[t][l === -1 ? blank : l]; }
    function midAt(mid, m, t) { return t < 0 ? NEG_INF : mid[m][t]; }
    function prefixAt(t, s) {
      if (s < 0) return NEG_INF;
      if (t < 0) return s === 0 ? 0 : NEG_INF;
      return fb.alpha[t][s];
    }
    var hasSuffix = p + k < U;
    var sCut = 2 * (p + k) + 1;      // original state of the first unit after the window
    var t, m;

    if (kp >= 1) {
      // local states: m even = unit newUnits[m/2], m odd = blank; the last one
      // (m = 2kp-1) is the blank before the first unit after the window.
      var M = 2 * kp;
      var mid = new Array(M);
      for (m = 0; m < M; m++) mid[m] = new Float64Array(T).fill(NEG_INF);
      for (t = 0; t < T; t++) {
        for (m = 0; m < M; m++) {
          var lab = m % 2 === 0 ? newUnits[m / 2] : -1;
          var terms = [];
          if (t > 0) terms.push(mid[m][t - 1]);            // stay
          if (m === 0) terms.push(prefixAt(t - 1, 2 * p));  // move from the blank before the window
          else terms.push(midAt(mid, m - 1, t - 1));        // move from the previous local state
          if (m % 2 === 0) {                                // skip a blank into a unit whose label differs
            if (m === 0) {
              if (p > 0 && seq[p - 1] !== lab) terms.push(prefixAt(t - 1, 2 * p - 1));
            } else if (newUnits[(m - 2) / 2] !== lab) {
              terms.push(midAt(mid, m - 2, t - 1));
            }
          }
          var lse = logSumExp(terms);
          var e = emit(lab, t);
          mid[m][t] = (lse === NEG_INF || e === NEG_INF) ? NEG_INF : lse + e;
        }
      }
      if (!hasSuffix) {
        // the alternative ends with the window: end in the last unit or the final blank
        return logSumExp([mid[M - 1][T - 1], mid[M - 2][T - 1]]);
      }
      var cutLab = seq[p + k];
      var totals = [];
      for (t = 0; t < T; t++) {
        var inc = [];
        var vExit = midAt(mid, M - 1, t - 1);
        if (vExit !== NEG_INF) inc.push(vExit);
        if (newUnits[kp - 1] !== cutLab) {
          var vLast = midAt(mid, M - 2, t - 1);
          if (vLast !== NEG_INF) inc.push(vLast);
        }
        var incLse = logSumExp(inc);
        if (incLse === NEG_INF) continue;
        var eCut = emit(cutLab, t);
        var bCut = fb.betaNoEmit[t][sCut];
        if (eCut === NEG_INF || bCut === NEG_INF) continue;
        totals.push(incLse + eCut + bCut);
      }
      return logSumExp(totals);
    }

    // kp === 0: the window is deleted
    if (hasSuffix) {
      var cutLab2 = seq[p + k];
      var totals2 = [];
      for (t = 0; t < T; t++) {
        var inc2 = [];
        var b0 = prefixAt(t - 1, 2 * p);
        if (b0 !== NEG_INF) inc2.push(b0);
        if (p > 0 && seq[p - 1] !== cutLab2) {
          var b1 = prefixAt(t - 1, 2 * p - 1);
          if (b1 !== NEG_INF) inc2.push(b1);
        }
        var lse2 = logSumExp(inc2);
        if (lse2 === NEG_INF) continue;
        var eCut2 = emit(cutLab2, t);
        var bCut2 = fb.betaNoEmit[t][sCut];
        if (eCut2 === NEG_INF || bCut2 === NEG_INF) continue;
        totals2.push(lse2 + eCut2 + bCut2);
      }
      return logSumExp(totals2);
    }
    // the window reaches the end and is deleted
    if (Ualt === 0) {
      var all = 0;
      for (t = 0; t < T; t++) all += frameLogProbs[t][blank];
      return all;
    }
    // ends in the prefix's last unit or the final blank
    return logSumExp([fb.alpha[T - 1][2 * p - 1], fb.alpha[T - 1][2 * p]]);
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
    forwardBackward: forwardBackward,
    altLogProb: altLogProb,
    logLikelihoodRatio: logLikelihoodRatio,
    fuse: fuse,
    decide: decide
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.STECtc = API;
})(typeof window !== 'undefined' ? window : this);
