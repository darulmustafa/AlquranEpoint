/**
 * ste/modules/evidence-engine.js — Phase 6: from "what the model heard" to
 * evidence ITEMS, and never to a verdict.
 *
 * THE CHAIN, as the Quran Lab docs describe it (sdk.quranlab.ai/docs/engine,
 * read 2026-12-14: "The steps", 01–14)
 *   1. the path: the ayah's expected units without the word bars, with the
 *      word of each unit;
 *   2. the two heads: A is `log_probs` as it comes; B is `inter1_log_probs`
 *      prepared as the calibration's `fusion.inter1_prep` says — the word bar
 *      (id 1) merged into blank (id 0), then the bar −infinity;
 *   3. the likelihood: the full-sequence CTC forward log-likelihood of a
 *      sequence on a head (ctc-forward.js, forward–backward tables);
 *   4. the sites: a site starts at each unit of P that is one of the 28
 *      consonants (2..29); its window is that consonant and the vowel after
 *      it when one follows (31..36), else the consonant alone;
 *   5. the alternatives: for each position of the window, in order — every
 *      substitution by each other id in the same group in ascending order,
 *      then the deletion of that unit, then (a consonant or ikhfa nasal with
 *      no vowel after it inside the window) the insertion right after it of
 *      each vowel 31..36 in order;
 *   6. the class of an alternative: same vowel, other length → short_to_long
 *      from a short vowel / long_to_short from a long one; other vowel for a
 *      vowel → vowel_sub; other substitution → cons_sub; deleted vowel →
 *      vowel_del; other deletion → cons_del; insertion → vowel_ins. The class
 *      `insertion` never comes from this list;
 *   7. the evidence: llr_A = LL(A,S) − LL(A,P), llr_B the same on B;
 *      a = fusion.a.<class>, else fusion.a.default; fused = a·llr_A +
 *      (1−a)·llr_B; a result that is not a number becomes −30; then clip to
 *      fusion.clip. Clip after fusing, never each head before;
 *   8. the best per class: at each site and for each class keep the
 *      alternative with the largest fused value; on a tie, the first in the
 *      order of step 5;
 *   9. the flags: a class is flagged at a site when its status lets it show
 *      and its fused value is GREATER than the context's
 *      sites.<class>.thresholds.<set> (strictly greater: equal is not
 *      flagged). The site's class is the flagged class with the largest
 *      fused value; on a tie, the one that comes first in the calibration's
 *      `classes`.
 *
 * WHAT THIS MODULE WILL AND WILL NOT SAY
 *   It returns a MEASUREMENT of the model's own output at each place: the
 *   alternative the model heard, its ratio on each head, the fused value, the
 *   calibration's threshold and the class's status. It never creates an
 *   observation, never says "wrong", and never scores. Whether a measured,
 *   status-bearing difference may be shown to a learner is the caller's
 *   decision under ste-core's evidence policy.
 *
 * WHAT IT REFUSES
 *   - a take that is still running (a ratio over half a take is not a ratio);
 *   - a class the calibration does not describe, or with status `off`;
 *   - a class with no threshold in this context (never invents one);
 *   - a fusion with no weight `a` (a fusion without its weight is a guess);
 *   - a head the calibration does not fuse, or a missing head;
 *   - an `inter1_prep` it does not recognise (preparing a head by guesswork
 *     would move every number);
 *   - a reference without units, or a word bar at the end (nothing follows it).
 *
 * The `spans`, `madd`, `qalqalah` and `gemination` steps (10–14) are NOT in
 * this module: they need data the reference lookup does not give (the dataset
 * join). Nothing here pretends to measure them.
 */
(function (root) {
  'use strict';

  var CLASSES = [
    'vowel_sub', 'vowel_del', 'vowel_ins', 'short_to_long',
    'long_to_short', 'cons_sub', 'cons_del', 'insertion'
  ];

  /* The vocabulary of the 38-token model (docs/engine, "The steps"): blank 0,
     word bar 1, the 28 consonants 2..29, the ikhfa nasal 30, short vowels
     a/i/u 31..33, long vowels aa/ii/uu 34..36, a foreign sound 37. A model
     that gives its own ids (tokens.blank / tokens.wordBar) overrides 0 and 1;
     the groups and the vowel pairs are the calibration's. */
  var WORD_BAR = 1;
  var CONSONANT_FIRST = 2, CONSONANT_LAST = 29;
  var NASAL = 30, GROUP_CONSONANT_LAST = 30;
  var VOWEL_FIRST = 31, VOWEL_LAST = 36;
  var FOREIGN = 37;
  var VOCAB_SIZE = 38;
  var SHORT_LONG = { 31: 34, 32: 35, 33: 36, 34: 31, 35: 32, 36: 33 };

  function isConsonant(id) { return id >= CONSONANT_FIRST && id <= CONSONANT_LAST; }
  function isNasal(id) { return id === NASAL; }
  function isVowel(id) { return id >= VOWEL_FIRST && id <= VOWEL_LAST; }
  function isShortVowel(id) { return id >= 31 && id <= 33; }
  function isLongVowel(id) { return id >= 34 && id <= 36; }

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

    /* The calibration as data. The live model's `model.calibration` is a
       wrapper { format, sha256, text, json, contexts, classes, presets, ... }
       whose `.json` is the calibration itself; a caller may also pass the
       calibration object directly. Both are read here — never copied. */
    function calibrationJson(cal) {
      if (!cal) return null;
      if (cal.json && typeof cal.json === 'object') return cal.json;
      return cal;
    }

    function classesOrder(cal) {
      var j = calibrationJson(cal);
      if (!j) return [];
      if (Array.isArray(j.classes)) return j.classes.slice();
      if (j.classes && typeof j.classes === 'object') return Object.keys(j.classes);
      return [];
    }

    /** The context's block of the calibration, or null. */
    function contextBlock(context, cal) {
      var j = calibrationJson(cal || calibration);
      if (!j || !j.contexts || typeof j.contexts !== 'object') return null;
      var name = context || j.default_context || null;
      // An unnamed context on a calibration that describes exactly one is not
      // ambiguous; more than one requires a name (never pick one by guess).
      if (!name) {
        var keys = Object.keys(j.contexts);
        if (keys.length === 1) name = keys[0];
        else return null;
      }
      var block = j.contexts[name];
      if (!block || typeof block !== 'object') return null;
      return { name: name, block: block };
    }

    /**
     * The threshold and status of a site class in a context.
     *
     * Documented shape (calibration.json, read from the live model 2026-12-14):
     *   contexts[ctx].sites[cls] = { status, thresholds: { strict, balanced,
     *                                sensitive, very_sensitive }, evidence }
     * The earlier test-double shape (`contexts[ctx][cls]` and
     * `contexts[ctx].classes[cls]`) is still read, so nothing that spoke to
     * the old shape breaks. Anything else returns null — a missing threshold
     * is never replaced by a default.
     */
    function thresholdFor(context, klass, setName, cal) {
      var found = contextBlock(context, cal);
      if (!found) return null;
      var block = found.block;
      var set = setName || 'strict';
      var entry = null;
      if (block.sites && block.sites[klass]) entry = block.sites[klass];
      else if (block.classes && block.classes[klass]) entry = block.classes[klass];
      else if (block[klass] && typeof block[klass] === 'object') entry = block[klass];
      if (!entry) return null;
      var th = entry.thresholds && typeof entry.thresholds === 'object'
        ? entry.thresholds[set]
        : entry[set];
      if (typeof th !== 'number') return null;
      return {
        threshold: th,
        status: typeof entry.status === 'string' ? entry.status : 'unverified',
        context: found.name,
        class: klass,
        set: set
      };
    }

    /** The fusion block of a context: the two heads, the weights, the prep, the clip. */
    function fusionFor(context, cal) {
      var found = contextBlock(context, cal);
      if (!found) return null;
      var f = found.block.fusion;
      if (!f || typeof f !== 'object') return null;
      return f;
    }

    /** The weight `a` for one class: fusion.a.<class>, else fusion.a.default. */
    function weightFor(fusion, klass) {
      if (!fusion) return null;
      var a = fusion.a;
      if (typeof a === 'number') return a;
      if (!a || typeof a !== 'object') return null;
      if (typeof a[klass] === 'number') return a[klass];
      if (typeof a['default'] === 'number') return a['default'];
      return null;
    }

    function clipOf(fusion) {
      if (!fusion) return null;
      var c = fusion.clip;
      if (typeof c === 'number') return [-c, c];
      if (Array.isArray(c) && c.length === 2 &&
          typeof c[0] === 'number' && typeof c[1] === 'number') return [c[0], c[1]];
      return null;
    }

    /**
     * fused = a·llr_A + (1−a)·llr_B; a result that is not a number becomes −30;
     * then clip to fusion.clip. (Docs step 7: clip AFTER fusing, never each
     * head before.)
     */
    function fusedValue(llrA, llrB, a, clip) {
      if (typeof a !== 'number') return null;
      var v = a * llrA + (1 - a) * llrB;
      if (typeof v !== 'number' || !isFinite(v)) v = -30;
      if (clip) {
        if (v < clip[0]) v = clip[0];
        if (v > clip[1]) v = clip[1];
      }
      return v;
    }

    /* ---- step 2: the two heads ----------------------------------------- */

    /**
     * Prepare the inter1 head as the calibration says. The live calibration's
     * `fusion.inter1_prep` is:
     *   "'|' (id 1) merged into blank (logaddexp), then -inf"
     * Returns { B } (per-frame arrays), or { refused: reason }.
     */
    function prepareInter1(frames, prep, blank, wordBar) {
      if (!Array.isArray(frames)) return { refused: 'no inter1 frames' };
      var title = "'|' (id 1) merged into blank (logaddexp), then -inf";
      var known = typeof prep === 'string' && /merged into blank/i.test(prep);
      if (!prep) {
        // No prep described: the head is used as it comes. That is not a guess
        // about a prep — it is the absence of one.
        return { B: frames.map(function (r) { return Float64Array.from(r); }), note: 'no inter1_prep in the calibration: head used as it comes' };
      }
      if (!known) return { refused: 'unrecognised fusion.inter1_prep: ' + JSON.stringify(prep) +
        ' — the documented one is ' + JSON.stringify(title) };
      var B = frames.map(function (r) {
        var out = Float64Array.from(r);
        if (out[wordBar] === undefined || out[blank] === undefined) return out;
        out[blank] = ctc.logSumExp([out[blank], out[wordBar]]);
        out[wordBar] = -Infinity;
        return out;
      });
      return { B: B };
    }

    /* ---- steps 1 and 4–6: path, sites, alternatives -------------------- */

    /** P and the word of each unit, from the reference's own { units, words }. */
    function pathOf(ref, wordBar) {
      if (!ref || !Array.isArray(ref.units) || !ref.units.length) return null;
      var bar = typeof wordBar === 'number' ? wordBar : WORD_BAR;
      var aligned = Array.isArray(ref.words) && ref.words.length === ref.units.length;
      var path = [], word = [];
      var w = 0;
      for (var i = 0; i < ref.units.length; i++) {
        if (ref.units[i] === bar) { w++; continue; }   // a word bar ends a word and is dropped
        path.push(ref.units[i]);
        word.push(aligned ? ref.words[i] : w);
      }
      return path.length ? { path: path, word: word } : null;
    }

    /** The window of a site at position i of P: [i, i+1) or [i, i+2). */
    function windowOf(path, i) {
      var next = path[i + 1];
      var end = (typeof next === 'number' && isVowel(next)) ? i + 2 : i + 1;
      return { unitIndex: i, start: i, end: end, units: path.slice(i, end) };
    }

    /** Every alternative of a window, in the documented order (step 5). */
    function alternativesOf(path, start, end) {
      var win = path.slice(start, end);
      var out = [];
      function push(changed, cls, label) {
        var full = path.slice(0, start).concat(changed).concat(path.slice(end));
        out.push({
          window: changed,
          sequence: full,
          class: cls,
          label: label
        });
      }
      for (var j = 0; j < win.length; j++) {
        var u = win[j];
        // 1. every substitution by each other id in the same group, ascending
        var lo = null, hi = null;
        if (isConsonant(u) || isNasal(u)) { lo = CONSONANT_FIRST; hi = GROUP_CONSONANT_LAST; }
        else if (isVowel(u)) { lo = VOWEL_FIRST; hi = VOWEL_LAST; }
        if (lo !== null) {
          for (var v = lo; v <= hi; v++) {
            if (v === u) continue;
            var changed = win.slice();
            changed[j] = v;
            var cls;
            if (isVowel(u) && isVowel(v)) {
              if (SHORT_LONG[u] === v) cls = isShortVowel(u) ? 'short_to_long' : 'long_to_short';
              else cls = 'vowel_sub';
            } else {
              cls = 'cons_sub';
            }
            push(changed, cls, 'sub' + j + ':' + v);
          }
        }
        // 2. the deletion of that unit
        var deleted = win.slice(0, j).concat(win.slice(j + 1));
        push(deleted, isVowel(u) ? 'vowel_del' : 'cons_del', 'del' + j);
        // 3. insertion right after a consonant/nasal with no vowel after it in the window
        if ((isConsonant(u) || isNasal(u)) && !win.slice(j + 1).some(isVowel)) {
          for (var vv = VOWEL_FIRST; vv <= VOWEL_LAST; vv++) {
            var ins = win.slice(0, j + 1).concat([vv]).concat(win.slice(j + 1));
            push(ins, 'vowel_ins', 'ins' + j + ':' + vv);
          }
        }
      }
      return out;
    }

    /** A readable label: the token by its name in the vocabulary, when known. */
    function nameOf(vocab) {
      if (Array.isArray(vocab)) return function (id) { return (id >= 0 && id < vocab.length && typeof vocab[id] === 'string') ? vocab[id] : String(id); };
      if (vocab && typeof vocab.name === 'function') return function (id) { var n = vocab.name(id); return typeof n === 'string' ? n : String(id); };
      return function (id) { return String(id); };
    }

    function labelWithName(alt, name) {
      var m = /^(sub|ins)(\d+):(\d+)$/.exec(alt.label);
      if (!m) return alt.label;
      return m[1] + m[2] + ':' + name(Number(m[3]));
    }

    /* ---- steps 3, 7–9: the measurement -------------------------------- */

    /**
     * Measure every site of an ayah's expected path on the take's two heads.
     *
     * @param {object} input
     *   reference       { units, words, wordCount } as model.reference gives it
     *   heads           { log_probs: Float32Array, inter1_log_probs: Float32Array }
     *   frames          the 40 ms frame count (from the head's own `frames`)
     *   classes         the head's own `classes` (38)
     *   blank, wordBar  token ids from the model (default 0 and 1)
     *   vocab           token names by id (model.tokens), for labels only
     *   context         calibration context the take ran in (default: the
     *                   calibration's default_context)
     *   thresholdSet    explicit set, otherwise calibration.default_preset (v4.0: balanced)
     *   optIn           class names (or 'madd' etc.) the learner chose beyond
     *                   `validated`; by default only `validated` may flag
     *   finished        boolean — a running take is refused
     * @returns a measurement, or { skipped: reason }
     */
    function measureSites(input) {
      input = input || {};
      if (input.finished === false) {
        return { skipped: 'the take has not ended; a ratio over half a take is not a ratio' };
      }
      var cal = calibrationJson(input.calibration || calibration);
      if (!cal) return { skipped: 'no calibration loaded' };
      var found = contextBlock(input.context, cal);
      if (!found) return { skipped: 'the calibration has no context ' + JSON.stringify(input.context || null) };
      var context = found.name;
      var set = input.thresholdSet || cal.default_preset || 'strict';
      var blank = typeof input.blank === 'number' ? input.blank : 0;
      var wordBar = typeof input.wordBar === 'number' ? input.wordBar : WORD_BAR;
      var frames = input.frames;
      var classesCount = input.classes || VOCAB_SIZE;

      var heads = input.heads || {};
      var rawA = heads.log_probs, rawB = heads.inter1_log_probs;
      if (!rawA || !rawB) return { skipped: 'both fused heads are required' };
      if (typeof frames !== 'number' || frames <= 0) return { skipped: 'no frames' };
      if (rawA.length !== frames * classesCount || rawB.length !== frames * classesCount) {
        return { skipped: 'head values are not ' + frames + ' x ' + classesCount + ' (got ' +
          rawA.length + ' and ' + rawB.length + ')' };
      }

      var fusion = fusionFor(context, cal);
      if (!fusion) return { skipped: 'the calibration names no fusion for ' + context };
      var fusedHeads = Array.isArray(fusion.heads) ? fusion.heads : ['log_probs', 'inter1_log_probs'];
      if (fusedHeads.length !== 2 || fusedHeads[0] !== 'log_probs' || fusedHeads[1] !== 'inter1_log_probs') {
        return { skipped: 'this module fuses log_probs and inter1_log_probs; the calibration names ' + fusedHeads.join(', ') };
      }
      var clip = clipOf(fusion);
      if (!clip) return { skipped: 'the calibration names no fusion.clip' };
      // A is log_probs as it comes; B is inter1 prepared as the calibration says.
      var A = rowsOf(rawA, frames, classesCount);
      var prep = prepareInter1(rowsOf(rawB, frames, classesCount), fusion.inter1_prep, blank, wordBar);
      if (prep.refused) return { skipped: prep.refused };
      var B = prep.B;

      var p = pathOf(input.reference, wordBar);
      if (!p) return { skipped: 'no expected sequence' };
      var path = p.path, wordOfUnit = p.word;
      var vocabNames = nameOf(input.vocab);
      var order = classesOrder(cal);
      var optIn = Array.isArray(input.optIn) ? input.optIn : [];
      function shows(cls) {
        var th = thresholdFor(context, cls, set, cal);
        if (!th) return false;
        if (th.status === 'validated') return true;
        if (th.status === 'off') return false;
        // experimental / unverified: only where the learner or the app chose it
        return optIn.indexOf(cls) > -1;
      }

      var fbA = ctc.forwardBackward(A, path, { blank: blank });
      var fbB = ctc.forwardBackward(B, path, { blank: blank });
      var llA = fbA.ll, llB = fbB.ll;

      var sites = [];
      var siteIndex = 0;
      for (var i = 0; i < path.length; i++) {
        if (!isConsonant(path[i])) continue;
        var win = windowOf(path, i);
        var alts = alternativesOf(path, win.start, win.end);
        var bestByClass = {};
        for (var k = 0; k < alts.length; k++) {
          var alt = alts[k];
          var a = weightFor(fusion, alt.class);
          if (a === null) continue;              // a class with no weight is not measured
          var llAltA = ctc.altLogProb(A, fbA, win.start, win.end - win.start, alt.window, { blank: blank });
          var llAltB = ctc.altLogProb(B, fbB, win.start, win.end - win.start, alt.window, { blank: blank });
          var llrA = (isFinite(llAltA) && isFinite(llA)) ? llAltA - llA : NaN;
          var llrB = (isFinite(llAltB) && isFinite(llB)) ? llAltB - llB : NaN;
          var fused = fusedValue(llrA, llrB, a, clip);
          if (fused === null) continue;
          var prev = bestByClass[alt.class];
          if (!prev || fused > prev.fused) {
            bestByClass[alt.class] = {
              class: alt.class,
              alternative: alt.window,
              label: labelWithName(alt, vocabNames),
              llr_log_probs: isFinite(llrA) ? round(llrA, 6) : null,
              llr_inter1: isFinite(llrB) ? round(llrB, 6) : null,
              fused: round(fused, 6),
              _fused: fused
            };
          }
        }
        // Per-class thresholds and flags, in the calibration's class order.
        var classRows = [];
        var flaggedNow = null;
        for (var c = 0; c < order.length; c++) {
          var cls = order[c];
          var best = bestByClass[cls];
          if (!best) continue;
          var th = thresholdFor(context, cls, set, cal);
          var flagged = !!(th && th.threshold !== null && best._fused > th.threshold && shows(cls));
          var row = {
            class: cls,
            alternative: best.alternative,
            label: best.label,
            llr_log_probs: best.llr_log_probs,
            llr_inter1: best.llr_inter1,
            fused: best.fused,
            threshold: th ? th.threshold : null,
            status: th ? th.status : null,
            flagged: flagged
          };
          classRows.push(row);
          if (flagged && (!flaggedNow || best._fused > flaggedNow._fused)) flaggedNow = best;
        }
        sites.push({
          i: win.unitIndex,
          window: [win.start, win.end],
          word: wordOfUnit[win.start],
          units: win.units,
          classes: classRows,
          siteClass: flaggedNow ? flaggedNow.class : null
        });
        siteIndex++;
      }

      var mustFlag = [];
      for (var s = 0; s < sites.length; s++) {
        if (sites[s].siteClass) mustFlag.push([sites[s].i, sites[s].siteClass]);
      }

      return {
        measured: true,
        context: context,
        thresholdSet: set,
        heads: ['log_probs', 'inter1_log_probs'],
        frames: frames,
        vocab: classesCount,
        stateMs: 40,
        path: path.slice(),
        word: wordOfUnit.slice(),
        siteCount: sites.length,
        sites: sites,
        mustFlag: mustFlag,
        llLogProbs: round(llA, 6),
        llInter1: round(llB, 6),
        inter1Note: prep.note || (fusion.inter1_prep || null),
        statuses: (function () {
          var o = {};
          for (var c2 = 0; c2 < order.length; c2++) {
            var t = thresholdFor(context, order[c2], set, cal);
            o[order[c2]] = t ? t.status : null;
          }
          return o;
        })(),
        note: 'A measurement of what the model heard at each place, against what the ayah has. Not a verdict, not a score, and not a rule on the learner.'
      };
    }

    function rowsOf(flat, frames, classes) {
      var rows = new Array(frames);
      for (var t = 0; t < frames; t++) {
        var off = t * classes;
        var row = new Float64Array(classes);
        for (var c = 0; c < classes; c++) row[c] = flat[off + c];
        rows[t] = row;
      }
      return rows;
    }

    function round(x, n) {
      if (typeof x !== 'number' || !isFinite(x)) return null;
      var m = Math.pow(10, n || 0);
      return Math.round(x * m) / m;
    }

    /* ---- the old single-place entry, kept for callers that pass their own
       expected/alternatives/heads as per-frame arrays --------------------- */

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

      /* The old single-place entry: a caller may pass a context (the live
         shape) or a calibration whose context is itself a class block (the
         test double). Resolve both from the context if it exists, else use the
         calibration's first context, else the calibration root — never guess a
         threshold, but do not require the caller to name what is unambiguous. */
      var calArg = input.calibration || calibration;
      var context = input.context || null;
      var fusion = null, a = null, th = null;
      if (context) {
        fusion = fusionFor(context, calArg);
        a = weightFor(fusion, input.class);
        th = thresholdFor(context, input.class, input.thresholdSet, calArg);
      } else {
        fusion = fusionFor(null, calArg);
        a = weightFor(fusion, input.class);
        th = thresholdFor(null, input.class, input.thresholdSet, calArg);
      }
      var fused = a === null ? null : fusedValue(main.llr, early.llr, a, clipOf(fusion));

      var decision = ctc.decide(fused, th ? th.threshold : null, th ? th.status : 'unverified');

      return {
        ruleId: input.ruleId || null,
        surah: input.surah || null,
        ayah: input.ayah || null,
        wordIndex: input.wordIndex === undefined ? null : input.wordIndex,
        unitIndex: input.unitIndex === undefined ? null : input.unitIndex,
        class: input.class,
        thresholdSet: input.thresholdSet || (calibrationJson(input.calibration || calibration) || {}).default_preset || 'strict',
        headLogProb: expectedMain,
        headEarlyLogProb: expectedEarly,
        llrMain: main.llr,
        llrEarly: early.llr,
        // the raw calibration block, as it is written: a scalar clip stays one
        fusion: fusion ? { a: a, clip: fusion.clip === undefined ? null : fusion.clip } : null,
        fused: decision.fused,
        threshold: decision.threshold,
        exceeds: decision.exceeds,
        margin: decision.margin,
        status: decision.status,
        measured: decision.measured,
        reason: decision.reason || null,
        source: 'ai_model',
        fromMs: typeof input.fromMs === 'number' ? input.fromMs : null,
        toMs: typeof input.toMs === 'number' ? input.toMs : null
      };
    }

    /** Which classes this calibration can measure at all, and how well. */
    function summary() {
      var cal = calibrationJson(calibration);
      if (!cal) {
        return { available: false, reason: 'no calibration loaded' };
      }
      var order = classesOrder(cal);
      var classes = {};
      for (var i = 0; i < order.length; i++) {
        var k = order[i];
        var st = null;
        if (cal.contexts && cal.default_context && cal.contexts[cal.default_context] &&
            cal.contexts[cal.default_context].sites && cal.contexts[cal.default_context].sites[k]) {
          st = cal.contexts[cal.default_context].sites[k].status;
        }
        classes[k] = st || (typeof cal.classes === 'object' && !Array.isArray(cal.classes)
          ? cal.classes[k] : 'unverified');
      }
      return {
        available: true,
        modelId: cal.model_id || null,
        tokensHash: cal.tokens_sha256 || null,
        defaultContext: cal.default_context || null,
        thresholdSets: ['strict', 'balanced', 'sensitive', 'very_sensitive'],
        classes: classes,
        note: 'A threshold without its class status is not a measurement. Read the status too.'
      };
    }

    function classesFor(context, cal) {
      var order = classesOrder(cal || calibration);
      var out = [];
      for (var i = 0; i < order.length; i++) {
        if (thresholdFor(context, order[i], 'strict', cal || calibration)) out.push(order[i]);
      }
      return out;
    }

    return {
      id: 'evidence-engine',
      name: 'Evidence Engine (CTC forward)',
      version: '0.2.0',
      phase: 6,
      status: calibration ? 'ready' : 'no_calibration',
      capabilities: calibration
        ? ['ctc-forward', 'window-alternatives', 'head-fusion', 'threshold-compare']
        : ['ctc-forward', 'window-alternatives'],
      notImplemented: ['spans', 'madd', 'qalqalah', 'gemination', 'word-readout'],
      classes: CLASSES.slice(),
      setCalibration: setCalibration,
      setReference: setReference,
      calibrationJson: calibrationJson,
      contextBlock: contextBlock,
      thresholdFor: thresholdFor,
      fusionFor: fusionFor,
      weightFor: weightFor,
      clipOf: clipOf,
      fusedValue: fusedValue,
      prepareInter1: prepareInter1,
      pathOf: pathOf,
      windowOf: windowOf,
      alternativesOf: alternativesOf,
      measureSites: measureSites,
      measurePlace: measurePlace,
      classesFor: classesFor,
      summary: summary,
      validate: function () {
        if (!ctc) return 'ctc-forward is missing';
        // A self-check that depends on no calibration: one frame, one label,
        // probability 0.5 — the answer must be log(0.5).
        var l = Math.log;
        var frames = [Float64Array.from([l(0.5), l(0.5)])];
        var p = ctc.logProb(frames, [1]);
        if (Math.abs(p - Math.log(0.5)) > 1e-9) return 'ctc forward self-check failed';
        if (typeof ctc.forwardBackward !== 'function' || typeof ctc.altLogProb !== 'function') {
          return 'ctc-forward has no forward–backward tables';
        }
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
