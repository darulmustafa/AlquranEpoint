/**
 * ste/modules/timing-engine.js — Phase 7: measuring how long a sound is held.
 *
 * THE ONE RULE THIS FILE EXISTS TO KEEP
 *   A lengthening is counted against the reciter's OWN median short-vowel span,
 *   never against a fixed number of milliseconds. A child reciting slowly and an
 *   adult reciting quickly both hold a "two-count" madd for about twice their own
 *   short vowel — and for very different numbers of milliseconds. A constant
 *   would call one of them wrong every time.
 *
 * WHAT IT DOES
 *   median(values)            the reference unit, robust to one long outlier
 *   fromVowelSpans(spans)     short/long spans in ms → { shortMedianMs, longMedianMs,
 *                                                    counts, confident }
 *   countsFor(ms, unitMs)     how many harakat a span is, as a real number
 *   classify(ms, ref, opts)   two / four / six counts, or "unclear"
 *   compare({ vowelSpans })   the Phase 7 entry point: a measurement or a refusal
 *
 * WHAT IT REFUSES
 *   - fewer than `minShortVowels` short vowels: there is no median worth trusting;
 *   - a median that is absurdly small or large for speech (a recording glitch);
 *   - any attempt to pass a fixed millisecond constant as the unit.
 *
 * The result says `measured: false` with a reason in every one of those cases.
 * A ratio is only ever produced from a take's own vowel spans.
 */
(function (root) {
  'use strict';

  /* A short vowel is normally 60–200 ms in Quran recitation, and a madd is two
     of them. These bounds exist to catch a broken recording, not to judge a
     reciter: a median outside them means the segmentation failed. */
  var PLAUSIBLE_SHORT_MS = { min: 30, max: 400 };
  var MIN_SHORT_VOWELS = 6;

  function median(values) {
    if (!values || !values.length) return null;
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid];
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function create(options) {
    options = options || {};
    var minShort = options.minShortVowels || MIN_SHORT_VOWELS;

    function describe() {
      return {
        phase: 7,
        implemented: true,
        unit: 'count (harakah), relative to the take\'s median short-vowel span',
        inputs: ['short-vowel spans (ms)', 'long-vowel spans (ms)'],
        outputs: ['median short-vowel span', 'per-span count', 'spans that are unclear'],
        mustNot: 'compare against a fixed millisecond constant — a child and an adult recite at different speeds',
        minimums: { shortVowels: minShort, plausibleShortMs: PLAUSIBLE_SHORT_MS }
      };
    }

    /** Build the reference unit from a take's own vowel spans. */
    function fromVowelSpans(spans) {
      spans = spans || {};
      var shorts = (spans.short || []).filter(function (v) {
        return typeof v === 'number' && isFinite(v) && v > 0;
      });
      var longs = (spans.long || []).filter(function (v) {
        return typeof v === 'number' && isFinite(v) && v > 0;
      });
      var shortMedian = median(shorts);
      var result = {
        shortCount: shorts.length,
        longCount: longs.length,
        shortMedianMs: shortMedian,
        longMedianMs: median(longs),
        confident: false,
        reason: null
      };
      if (shorts.length < minShort) {
        result.reason = 'only ' + shorts.length + ' short vowels: a median needs at least ' +
          minShort + ' to mean anything';
        return result;
      }
      if (shortMedian < PLAUSIBLE_SHORT_MS.min || shortMedian > PLAUSIBLE_SHORT_MS.max) {
        result.reason = 'the median short vowel is ' + Math.round(shortMedian) +
          ' ms, outside the plausible range for speech; the segmentation probably failed';
        return result;
      }
      result.confident = true;
      return result;
    }

    /* A calibration's cuts, or null. Both must be numbers: a half-read cut would
       be a number nobody fitted. */
    function validCuts(cuts) {
      if (!cuts || typeof cuts !== 'object') return null;
      var c2 = cuts['2|4'];
      var c4 = cuts['4|6'];
      if (typeof c2 !== 'number' || !isFinite(c2)) return null;
      if (typeof c4 !== 'number' || !isFinite(c4)) return null;
      return { twoFour: c2, fourSix: c4, a2: typeof cuts.a2 === 'number' ? cuts.a2 : null };
    }

    /** How many harakat a span is, as a real number. */
    function countsFor(ms, unitMs) {
      if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) return null;
      if (typeof unitMs !== 'number' || !isFinite(unitMs) || unitMs <= 0) return null;
      return ms / unitMs;
    }

    /**
     * Classify one span against the take's own unit.
     * @returns {{ counts, label, confident, reason }}
     *   label: 'one' | 'two' | 'four' | 'six' | 'unclear'
     */
    function classify(ms, reference, opts) {
      opts = opts || {};
      var out = { counts: null, label: 'unclear', confident: false, reason: null };
      if (!reference || !reference.confident) {
        out.reason = (reference && reference.reason) || 'no trusted reference unit';
        return out;
      }
      var counts = countsFor(ms, reference.shortMedianMs);
      if (counts === null) {
        out.reason = 'the span is missing or not a positive duration';
        return out;
      }
      out.counts = counts;
      /* When the model's calibration gives its own cuts (2|4 and 4|6, in counts),
         use them: they are fitted data for this model, and a cut of our own
         would be a number nobody measured. The order they arrive in is the
         calibration's own. */
      var cuts = validCuts(opts.cuts);
      if (cuts) {
        out.cutSource = 'calibration';
        /* The calibration's own verdict rule, quoted from it:
             "count = 2 if r < 2|4, 4 if r < 4|6, else 6"
           Its cuts are RATIOS of the span to the clip's median short vowel, not
           counts of 2/4/6 — which is why 4.7 is a cut and not a count. A span
           below the A2 rung of its display ladder is not a lengthening at all,
           and that rung is the model's number too. */
        if (typeof cuts.a2 === 'number' && counts < cuts.a2) {
          out.reason = counts.toFixed(2) + ' is below the calibration\'s A2 rung (' +
            cuts.a2 + '): not a lengthening';
          return out;
        }
        out.label = counts < cuts.twoFour ? 'two' : (counts < cuts.fourSix ? 'four' : 'six');
        out.confident = true;
        return out;
      }
      // A quarter-count of tolerance: real recitation is not a metronome, and a
      // 2.1-count madd is a two-count madd.
      var labels = [
        { target: 1, label: 'one' },
        { target: 2, label: 'two' },
        { target: 4, label: 'four' },
        { target: 6, label: 'six' }
      ];
      var best = null;
      for (var i = 0; i < labels.length; i++) {
        var d = Math.abs(counts - labels[i].target);
        if (d <= (opts.tolerance || 0.5) && (best === null || d < best.d)) {
          best = { d: d, label: labels[i].label, target: labels[i].target };
        }
      }
      if (best) {
        out.label = best.label;
        out.confident = true;
        return out;
      }
      out.reason = counts.toFixed(2) + ' counts matches no lengthening class';
      return out;
    }

    /* How a phone is written in the model's own vocabulary (model.tokens, 38
       entries: blank, the word boundary, the 28 consonants, the ikhfa nasal, the
       short vowels a/i/u, the long vowels aa/ii/uu, and one foreign token).
       A long vowel is written by doubling its short one, which is the only rule
       needed here and is visible in the vocabulary itself. */
    function isShortVowel(name) {
      return name === 'a' || name === 'i' || name === 'u';
    }
    function isLongVowel(name) {
      return name === 'aa' || name === 'ii' || name === 'uu';
    }

    /**
     * The spans a take actually produced, from the model's own token times.
     * Nothing is estimated: a span needs a firstMs and a lastMs from the model,
     * and a token that carries none is skipped and counted, never guessed.
     *
     * @param {object} chunk  a result from the AI adapter: { tokens, phones }
     * @returns {{ short: number[], long: number[], skipped: number, phones: number }}
     */
    function spansFromChunk(chunk) {
      var out = { short: [], long: [], skipped: 0, phones: 0 };
      var tokens = chunk && Array.isArray(chunk.tokens) ? chunk.tokens : [];
      tokens.forEach(function (tk) {
        var name = tk && tk.name;
        if (!isShortVowel(name) && !isLongVowel(name)) return;
        out.phones++;
        var first = tk.firstMs;
        var last = tk.lastMs;
        if (typeof first !== 'number' || typeof last !== 'number' ||
            !isFinite(first) || !isFinite(last) || last <= first) {
          out.skipped++;
          return;
        }
        (isLongVowel(name) ? out.long : out.short).push(last - first);
      });
      return out;
    }

    /**
     * The Phase 7 entry point.
     * @param {object} input  { vowelSpans: { short: [ms], long: [ms] } }
     * @returns {{ measured, unitMs, counts, spans, unclear, reason }}
     */
    function compare(input) {
      input = input || {};
      var engineForMin = input.minShortVowels
        ? create({ minShortVowels: input.minShortVowels })
        : null;
      var ref = (engineForMin || { fromVowelSpans: fromVowelSpans }).fromVowelSpans(input.vowelSpans || {});
      if (!ref.confident) {
        return {
          measured: false,
          unitMs: null,
          counts: [],
          unclear: 0,
          reason: ref.reason,
          reference: ref
        };
      }
      var opts = {};
      if (input.tolerance) opts.tolerance = input.tolerance;
      var usableCuts = validCuts(input.cuts);
      if (usableCuts) opts.cuts = input.cuts;
      var spans = (input.vowelSpans.long || []).map(function (ms, i) {
        var c = classify(ms, ref, opts);
        return {
          index: i,
          ms: ms,
          counts: c.counts,
          label: c.label,
          confident: c.confident,
          cutSource: c.cutSource || null,
          reason: c.reason
        };
      });
      return {
        measured: true,
        unitMs: ref.shortMedianMs,
        // The unit is the take's OWN median short vowel. Nothing here is a
        // constant, and that is the whole point of the module.
        unitSource: 'this take\'s median short vowel',
        counts: spans,
        cutSource: usableCuts ? 'calibration' : 'ste-defaults',
        unclear: spans.filter(function (s) { return !s.confident; }).length,
        reference: ref
      };
    }

    return {
      id: 'timing-engine',
      name: 'Timing Engine',
      version: '0.2.0',
      phase: 7,
      status: 'ready',
      capabilities: ['median-short-vowel', 'counts', 'lengthening-class'],
      // The spans themselves must come from the model's token times; this module
      // does the arithmetic, not the segmentation.
      notImplemented: ['vowel-segmentation-without-model-times'],
      describe: describe,
      median: median,
      fromVowelSpans: fromVowelSpans,
      countsFor: countsFor,
      spansFromChunk: spansFromChunk,
      isShortVowel: isShortVowel,
      isLongVowel: isLongVowel,
      classify: classify,
      compare: compare,
      validate: function () {
        if (median([1, 2, 3]) !== 2) return 'median is broken';
        if (median([4, 1, 3, 2]) !== 2.5) return 'even median is broken';
        if (compare() !== null && !compare().measured && !compare().reason) {
          return 'compare() must refuse with a reason';
        }
        return true;
      }
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.STETimingEngine = { create: create };
})(typeof window !== 'undefined' ? window : this);
