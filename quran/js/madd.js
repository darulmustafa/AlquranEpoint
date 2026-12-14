/* ============================================================
   AL QURAN KAREEM — madd.js
   Madd (مدّ) detection + duration measurement.
   ------------------------------------------------------------
   Two completely different things live here:

   1) TEXT RULE — where a madd can occur, and the required length in harakat.
      Deterministic Uthmani orthography rules, no model. Used to label what
      the reader SHOULD hold and as the training label for the model below.

   2) AUDIO MEASUREMENT — how long the reader ACTUALLY held it.
      Frame the microphone, find voiced runs, convert duration to harakat
      using the reader's own short-vowel length learned live from the same
      session. This is signal processing, not AI, and it is honest about it:
      it measures DURATION only — not makhraj, qalqalah, ghunnah or sifaat.

   The learned classifier (ml/) is what upgrades this from "did you hold it
   long enough" to "which madd rule is this" on audio alone. Until that model
   is trained and wired in, no tajweed score is claimed anywhere in the UI.
   ============================================================ */
(function (global) {
  'use strict';

  var K = {
    FATHA: '\u064E', DAMMA: '\u064F', KASRA: '\u0650',
    SHADDA: '\u0651', SUKUN: '\u0652', MADDA: '\u0653',
    SMALL_HIGH: '\u06E4', SUPERSCRIPT_ALEF: '\u0670',
    ALEF: '\u0627', WAW: '\u0648', YA: '\u064A', ALEF_MAQ: '\u0649',
    HAMZA: '\u0621', SPACE_CHAR: ' ', ALEF_MADDA: '\u0622'
  };
  // Letters that can carry a sukun (consonant) — used to detect a closed syllable.
  function isLetter(ch) {
    return (ch >= '\u0621' && ch <= '\u064A') ||
      ch === '\u0671' ||                                  // ٱ alef wasla
      ('\u0621' <= ch && ch <= '\u064A');
  }
  function isHaraka(ch) { return ch === K.FATHA || ch === K.DAMMA || ch === K.KASRA; }

  /* Tokenise into letter+mark spans.
     A word-final mark (كِتَٰبُ: ب then ُ) belongs to the letter before it, so a
     following small mark is NOT a separate span. Kept simple and explicit. */
  function lettersAndMarks(word) {
    var out = [], i, ch, open = false;
    for (i = 0; i < word.length; i++) {
      ch = word[i];
      if (isLetter(ch)) { out.push({ letter: ch, marks: '' }); open = true; }
      else if (ch === K.SPACE_CHAR) { open = false; }
      else if (open) out[out.length - 1].marks += ch;
    }
    return out;
  }

  /* Does the span carry a madda-type long-vowel mark? ـٰ (superscript alef),
     ـٓ (madda) and ۤ (small high madda) all indicate a held vowel. */
  function hasMaddMark(marks) {
    return marks.indexOf(K.SUPERSCRIPT_ALEF) > -1 ||
      marks.indexOf(K.MADDA) > -1 ||
      marks.indexOf(K.SMALL_HIGH) > -1;
  }

  /* Is this span a written long vowel (ا و ي) or marked as one? */
  function isLongVowelSpan(span) {
    var L = span.letter;
    return L === K.ALEF || L === K.WAW || L === K.YA ||
      L === K.ALEF_MAQ || L === K.SUPERSCRIPT_ALEF ||
      L === K.ALEF_MADDA || hasMaddMark(span.marks);
  }

  /* ---------- 1. TEXT RULE ----------
     Returns { kind, harakat, why } or null.
       tabee     2       long vowel (ا و ي) with no hamza/sukun after it
       muttasil  4-5     long vowel + hamza in the SAME word
       munfasil  4-5     long vowel at word end + hamza at next word start
       lazim     6       long vowel + sukun/shadda in the same word (or madda)
       arid      2-6     long vowel at the end of an ayah (waqf) — user choice
     `pos` is 'end' when the word is the last of the ayah. */
  function classifyMadd(word, opts) {
    opts = opts || {};
    var w = String(word || '');
    if (!w) return null;
    var spans = lettersAndMarks(w);
    if (!spans.length) return null;
    var last = spans[spans.length - 1];

    // (a) madda mark on the FIRST letter of a short word (الٓمٓ, الٓمٓصٓ):
    //     that is a muqatta'at, always read with a 6-count lazim.
    //     (ٱلرَّحْمَٰنِ has the madda mid-word, so it is not caught here.)
    if (spans.some(function (sp, i) {
      return i <= 1 && sp.marks.indexOf(K.MADDA) > -1;
    }) && spans.length <= 4) {
      return { kind: 'lazim', harakat: 6, why: "madda on muqatta'at letter" };
    }
    // (a2) a madda mark on a mid-word letter (ٱلرَّحْمَٰنِ) marks a 2-count tabee;
    //      it is lazim only if that very vowel is closed by a sukun/shadda.
    var marked = spans.some(function (sp) { return hasMaddMark(sp.marks); });
    if (marked) {
      for (var mi = 0; mi < spans.length - 1; mi++) {
        if (hasMaddMark(spans[mi].marks) &&
            (spans[mi + 1].marks.indexOf(K.SUKUN) > -1 || spans[mi + 1].marks.indexOf(K.SHADDA) > -1)) {
          return { kind: 'lazim', harakat: 6, why: 'madda + closing sukun' };
        }
      }
      return { kind: 'tabee', harakat: 2, why: 'madda mark (2-count)' };
    }

    // (b) final long vowel at the end of an ayah (waqf) → 2..6 by choice.
    if (opts.ayahEnd && isLongVowelSpan(last)) {
      return { kind: 'arid', harakat: 2, harakatMax: 6, why: 'ayah end (arid)' };
    }

    // (b2) آ = hamza + long alef. If another hamza follows in the same word it
    //      is muttasil (4-5); otherwise it is badal (2). Both are ACCEPTED
    //      readings, so the classifier only suggests the count.
    if (w.indexOf(K.ALEF_MADDA) > -1) {
      var hasHamzaAfter = false;
      for (var ai = 1; ai < spans.length; ai++) {
        if (spans[ai].letter === K.HAMZA || spans[ai].letter === K.ALEF_MADDA) hasHamzaAfter = true;
      }
      if (hasHamzaAfter) return { kind: 'muttasil', harakat: 4, harakatMax: 5, why: 'alef-madda + hamza' };
      return { kind: 'tabee', harakat: 2, why: 'alef-madda (badal)' };
    }

    // (c) long vowel followed by hamza in the same word → muttasil.
    for (var i = 1; i < spans.length; i++) {
      var prev = spans[i - 1], cur = spans[i];
      // A letter carrying a madda (آ) IS the long vowel, so it can be the
      // "attached" letter even when it follows a sukun (قُرْآنٌ).
      var isLong = isLongVowelSpan(prev) && prev.marks.indexOf(K.SUKUN) === -1;
      if (isLong && (cur.letter === K.HAMZA || cur.letter === K.ALEF_MADDA ||
          cur.letter === '\u0623' || cur.letter === '\u0625' ||
          cur.letter === '\u0624' || cur.letter === '\u0626')) {
        return { kind: 'muttasil', harakat: 4, harakatMax: 5, why: 'long vowel + hamza' };
      }
      // (d) long vowel + a closed (sukun) letter right after it → lazim.
      if (isLong && cur.marks.indexOf(K.SUKUN) > -1 && !isLongVowelSpan(cur)) {
        return { kind: 'lazim', harakat: 6, why: 'long vowel + sukun' };
      }
    }

    // (e) plain long vowel that is still open → tabee.
    for (var j = 0; j < spans.length; j++) {
      var p = spans[j];
      // A bare ا/و/ي is a madd letter only when it is not the consonant
      // carrying a vowel of its own (وَلَا: the first و has a fatha).
      var bare = (p.letter === K.ALEF || p.letter === K.WAW || p.letter === K.YA || p.letter === K.ALEF_MAQ);
      var hasHaraka = p.marks.indexOf(K.FATHA) > -1 || p.marks.indexOf(K.DAMMA) > -1 || p.marks.indexOf(K.KASRA) > -1;
      // Long-vowel و/ي: bare, or preceded by a fatha and followed by a sukun
      // (يَوْم: the ْو is the long vowel "aw"). The letter never has its own
      // haraka in that case.
      // A و/ي that carries its own haraka (يَوْم، رَيْب) is a diphthong (لِيِّن),
      // not madd — correctly left alone.
      // A و/ي with its own sukun is the second half of a diphthong (يَوْم، رَيْب):
      // ليِّن, not madd.
      if ((p.letter === K.WAW || p.letter === K.YA) && p.marks.indexOf(K.SUKUN) > -1) continue;
      if (bare && !hasHaraka) return { kind: 'tabee', harakat: 2, why: 'open long vowel' };
    }
    return null;
  }

  /* Which word could join a following hamza word into munfasil. */
  function endsWithLongVowel(word) {
    var spans = lettersAndMarks(String(word || ''));
    if (!spans.length) return false;
    var last = spans[spans.length - 1];
    if (last.marks.indexOf(K.SUKUN) > -1) return false;
    return isLongVowelSpan(last);
  }
  function startsWithHamza(word) {
    var spans = lettersAndMarks(String(word || ''));
    if (!spans.length) return false;
    var f = spans[0].letter;
    return f === K.ALEF || f === K.HAMZA || f === '\u0623' || f === '\u0625' ||
      f === '\u0622' || f === '\u0624' || f === '\u0626';
  }

  /* Whole-ayah analysis: per-word madd with munfasil joining. */
  function analyseAyah(rawWords) {
    var words = rawWords.slice(), out = [], i;
    for (i = 0; i < words.length; i++) {
      var m = classifyMadd(words[i], { ayahEnd: i === words.length - 1 });
      if (!m) continue;
      // munfasil: a plain tabee at the end of a word followed by a hamza word
      if (m.kind === 'tabee' && i < words.length - 1 &&
          endsWithLongVowel(words[i]) && startsWithHamza(words[i + 1])) {
        m = { kind: 'munfasil', harakat: 4, harakatMax: 5, why: 'long vowel + next word hamza' };
      }
      m.index = i;
      m.word = words[i];
      out.push(m);
    }
    return out;
  }

  /* ---------- 2. AUDIO MEASUREMENT ---------- */
  var FRAME_MS = 60;
  var VOICED_RMS = 0.012;
  var MIN_EVENT_MS = 110;
  var MAX_EVENT_MS = 3000;

  function rmsOf(buf) {
    var s = 0;
    for (var i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return Math.sqrt(s / buf.length) || 0;
  }

  /* Fraction of energy above `cutoff` using a one-pole high-pass.
     Voiced recitation has strong low harmonics; this is a crude voicing proxy. */
  function highBandRatio(buf, sampleRate, cutoff) {
    var a = Math.exp(-2 * Math.PI * cutoff / sampleRate);
    var prevIn = 0, prevOut = 0, lo = 0, hi = 0;
    for (var i = 0; i < buf.length; i++) {
      var x = buf[i], y = a * (prevOut + x - prevIn);
      prevIn = x; prevOut = y;
      lo += y * y;
      var h = x - y;
      hi += h * h;
    }
    var total = lo + hi;
    return total > 0 ? hi / total : 0;
  }

  function harakatFromMs(ms, refMs) {
    if (!refMs || refMs <= 0 || ms == null) return null;
    return ms / refMs;
  }

  /* Live session: learns the reader's short-vowel length, then reports how
     many harakat each madd was held. Nothing is stored or uploaded. */
  function MaddSession(opts) {
    this.cb = opts || {};
    this.stream = null; this.context = null; this.analyser = null; this.buf = null;
    this.timer = null; this.running = false;
    this.refMs = null; this.refSamples = [];
    this.events = [];
    this._current = null;
    this._pending = null;      // { index, expected, min, max, kind }
  }

  MaddSession.prototype.supported = function () {
    return !!(global.navigator && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  };

  MaddSession.prototype.start = function () {
    var self = this;
    if (this.running) return Promise.resolve(true);
    if (!this.supported()) return Promise.resolve(false);
    return navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      self.stream = stream;
      var AC = global.AudioContext || global.webkitAudioContext;
      self.context = new AC();
      var src = self.context.createMediaStreamSource(stream);
      self.analyser = self.context.createAnalyser();
      self.analyser.fftSize = 2048;
      src.connect(self.analyser);           // never routed to speakers
      self.buf = new Float32Array(self.analyser.fftSize);
      self.running = true;
      self._tick();
      return true;
    }).catch(function () { self.running = false; return false; });
  };

  MaddSession.prototype.stop = function () {
    this.running = false;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.stream) this.stream.getTracks().forEach(function (t) { t.stop(); });
    this.stream = null;
    if (this.context) { this.context.close().catch(function () {}); this.context = null; }
    this.analyser = null; this._current = null;
  };

  /* Call with the madd entry of the word the reader is about to recite. */
  MaddSession.prototype.setFocus = function (maddEntry) {
    this._pending = maddEntry ? {
      index: maddEntry.index, kind: maddEntry.kind,
      expected: maddEntry.harakat, max: maddEntry.harakatMax || maddEntry.harakat
    } : null;
  };

  MaddSession.prototype._tick = function () {
    var self = this;
    if (!this.running) return;
    this.analyser.getFloatTimeDomainData(this.buf);
    var rms = rmsOf(this.buf);
    var ratio = highBandRatio(this.buf, this.context.sampleRate, 180);
    var voiced = rms > VOICED_RMS && ratio < 0.55;
    var now = (global.performance && performance.now()) || Date.now();
    if (voiced) {
      if (!this._current) this._current = { start: now };
    } else if (this._current) {
      this._finishRun(now - this._current.start, now);
      this._current = null;
    }
    this.timer = setTimeout(function () { self._tick(); }, FRAME_MS);
  };

  MaddSession.prototype._finishRun = function (ms) {
    if (ms < MIN_EVENT_MS || ms > MAX_EVENT_MS) return;
    var pending = this._pending;
    if (!pending) {
      // Ordinary short vowel: learn this reader's own harakat length.
      this.refSamples.push(ms);
      if (this.refSamples.length > 40) this.refSamples.shift();
      var sorted = this.refSamples.slice().sort(function (a, b) { return a - b; });
      this.refMs = sorted[Math.floor(sorted.length / 2)];
      if (this.cb.onReference) this.cb.onReference(this.refMs);
      return;
    }
    var h = harakatFromMs(ms, this.refMs);
    var status = 'unknown';
    if (h !== null) {
      var lo = pending.expected * 0.75, hi = pending.max * 1.25;
      status = (h >= lo && h <= hi) ? 'close' : (h < lo ? 'short' : 'long');
    }
    var ev = {
      index: pending.index, kind: pending.kind, ms: Math.round(ms),
      harakat: h === null ? null : Math.round(h * 10) / 10,
      expected: pending.expected, status: status
    };
    this.events.push(ev);
    this._pending = null;
    if (this.cb.onEvent) this.cb.onEvent(ev);
  };

  MaddSession.prototype.report = function () {
    var measured = this.events.filter(function (e) { return e.harakat !== null; });
    return {
      refMs: this.refMs,
      events: this.events.slice(),
      measured: measured.length,
      close: measured.filter(function (e) { return e.status === 'close'; }).length
    };
  };

  global.QuranMadd = {
    classifyMadd: classifyMadd,
    analyseAyah: analyseAyah,
    endsWithLongVowel: endsWithLongVowel,
    startsWithHamza: startsWithHamza,
    harakatFromMs: harakatFromMs,
    MaddSession: MaddSession,
    _rmsOf: rmsOf,
    _highBandRatio: highBandRatio
  };
})(window);
