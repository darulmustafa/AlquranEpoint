/* ============================================================
   AL QURAN KAREEM — tracker.js
   Microphone Quran Tracker
   ------------------------------------------------------------
   ENGINE 1 (implemented): Text Matching Engine
     Speech Recognition (ar-SA) → Normalization → Needleman–Wunsch
     word alignment → green/red/yellow highlighting.
   ENGINE 2 (roadmap): Recitation Analysis (tajweed/makhraj)
     — NOT claimed as working; needs a trained audio model.
   ============================================================ */
(function (global) {
  'use strict';

  /* ---------- Arabic normalization ---------- */
  // Two forms are kept per word:
  //   cleanToken()  → letters only, tashkeel removed, letter forms unified.
  //                   Used for display/indexing, NOT for judging recitation.
  //   spokenToken() → tashkeel removed but harakat-aware: every vowel moves
  //                   would first be converted to a base letter, so a wrong
  //                   vowel survives as a different letter.
  //
  // The speech engine returns unvocalised text. You cannot compare a vocalised
  // word with an unvocalised one, so we compare a *broad phonetic* form:
  //   - short vowels (fatha/damma/kasra) are dropped, because the speech
  //     engine never returns them; long vowels keep their letter (قَالَ → قال),
  //   - shadda/sukun/madda and tanwin are dropped (no extra consonant),
  //   - hamza carriers (أ إ آ ٱ ؤ ئ) are unified to one alif so a plain ا
  //     is not counted as a mistake,
  //   - ة → ه and ى → ي as usual.
  // Consequence: the comparison is a *word-following / gross-order* check.
  // Glottal-stop and vowel-length errors are deliberately NOT judged.
  var DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED\u0640]/g;
  var TANWEEN = /[\u064B\u064C\u064D]/g;

  function cleanToken(t) {
    return String(t || '')
      .replace(DIACRITICS, '')
      .replace(/[أإآٱ]/g, 'ا')   // alef forms → ا
      .replace(/ة/g, 'ه')         // ta marbuta → ha
      .replace(/ى/g, 'ي')         // alef maksura → ya
      .replace(/ؤ/g, 'و')         // hamza on waw → waw
      .replace(/ئ/g, 'ي')         // hamza on ya → ya
      .replace(/[^\u0621-\u064A]/g, ''); // keep Arabic letters only
  }

  function spokenToken(t) {
    return String(t || '')
      .replace(TANWEEN, '')                   // tanwin = case ending
      .replace(/[\u064E\u064F\u0650]/g, '')  // short vowels: not in ASR output
      .replace(/[\u0651\u0652\u0653-\u0655\u0640]/g, '') // shadda, sukun, madda, tatweel
      .replace(/[أإآٱ]/g, 'ا')                // hamza carriers → one alif
      .replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '')
      .replace(/[^\u0621-\u064A]/g, '');
  }

  function tokenizeSpoken(text) {
    return String(text || '').split(/\s+/).map(spokenToken).filter(function (w) { return w.length > 0; });
  }

  // Legacy helper kept for backwards compatibility (display/index form only).
  // Recitation comparison must use tokenizeSpoken().
  function tokenizeArabic(text) {
    return String(text || '')
      .split(/\s+/)
      .map(cleanToken)
      .filter(function (w) { return w.length > 0; });
  }

  /* ---------- Needleman–Wunsch word alignment ----------
     target: normalized Quran words (screen)
     rec:    normalized recognized words (speech)
     Returns per-target-word class: 'match' | 'error' | 'uncertain' | 'pending'
     plus 'extra' recognized words that have no counterpart.          */
  function alignWords(target, rec) {
    var n = target.length, m = rec.length;
    var MATCH = 2, MISMATCH = -1, GAP = -2;
    var dp = [], bt = [], i, j;
    for (i = 0; i <= n; i++) { dp.push(new Array(m + 1).fill(0)); bt.push(new Array(m + 1).fill('')); }
    for (i = 1; i <= n; i++) { dp[i][0] = dp[i - 1][0] + GAP; bt[i][0] = 'U'; }
    for (j = 1; j <= m; j++) { dp[0][j] = dp[0][j - 1] + GAP; bt[0][j] = 'L'; }
    for (i = 1; i <= n; i++) {
      for (j = 1; j <= m; j++) {
        var s = (target[i - 1] === rec[j - 1]) ? MATCH : MISMATCH;
        var d = dp[i - 1][j - 1] + s, u = dp[i - 1][j] + GAP, l = dp[i][j - 1] + GAP;
        if (d >= u && d >= l) { dp[i][j] = d; bt[i][j] = 'D'; }
        else if (u >= l)      { dp[i][j] = u; bt[i][j] = 'U'; }
        else                  { dp[i][j] = l; bt[i][j] = 'L'; }
      }
    }
    var cls = new Array(n).fill('pending');
    var extra = [];
    i = n; j = m;
    while (i > 0 || j > 0) {
      var b = bt[i][j];
      if (i > 0 && j > 0 && b === 'D') {
        cls[i - 1] = (target[i - 1] === rec[j - 1]) ? 'match' : 'error';
        i--; j--;
      } else if (i > 0 && (j === 0 || b === 'U')) {
        cls[i - 1] = 'uncertain'; // skipped / not yet reached — NOT an error
        i--;
      } else if (j > 0) {
        extra.push(rec[j - 1]);   // recognized word with no counterpart
        j--;
      } else { break; }
    }
    extra.reverse();
    var stats = { match: 0, error: 0, uncertain: 0, pending: 0 };
    cls.forEach(function (c) { stats[c]++; });
    // NOTE: stats.accuracy is an internal alignment ratio, NOT an accuracy
    // claim. The UI must not display it as verified correctness.
    stats.accuracy = null;
    return { cls: cls, extra: extra, stats: stats };
  }

  /* ---------- Tracker (Speech Recognition wrapper) ---------- */
  function QuranTracker(callbacks) {
    this.cb = callbacks || {};
    var SR = global.SpeechRecognition || global.webkitSpeechRecognition;
    this.supported = typeof SR === 'function';
    this.recognition = null;
    this.listening = false;
    this.targetWords = [];
    this.committedWords = [];   // final results (persist across auto-restarts)
    this.interimWords = [];     // current interim result
    this._alignTimer = null;
    this._restartTimer = null;
    if (this.supported) {
      var rec = new SR();
      rec.lang = 'ar-SA';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      var self = this;
      rec.onresult = function (ev) { self._onResult(ev); };
      rec.onerror = function (ev) { self._onError(ev); };
      rec.onend = function () { self._onEnd(); };
      this.recognition = rec;
    }
  }

  // words must already be in spokenToken() form (see QuranText.spokenToken).
  QuranTracker.prototype.setTarget = function (words) {
    this.targetWords = words || [];
    this.committedWords = [];
    this.interimWords = [];
    this._scheduleAlign();
  };

  QuranTracker.prototype.start = function () {
    if (!this.supported) {
      this._status('error', 'আপনার ব্রাউজার Speech Recognition সমর্থন করে না। Chrome Android ব্যবহার করুন।');
      return false;
    }
    if (this.listening) return true;
    this.listening = true;
    try { this.recognition.start(); }
    catch (e) { /* already started */ }
    this._status('listening', 'শুনছি… তিলাওয়াত শুরু করুন');
    return true;
  };

  QuranTracker.prototype.stop = function () {
    this.listening = false;
    if (this._restartTimer) { clearTimeout(this._restartTimer); this._restartTimer = null; }
    if (this.recognition) { try { this.recognition.stop(); } catch (e) {} }
    this._status('idle', 'ট্র্যাকার বন্ধ — মাইক্রোফোন চাপুন');
  };

  QuranTracker.prototype._onResult = function (ev) {
    var interim = [];
    for (var i = ev.resultIndex; i < ev.results.length; i++) {
      var res = ev.results[i];
      var words = tokenizeSpoken(res[0].transcript);   // same form as the target
      if (res.isFinal) { this.committedWords = this.committedWords.concat(words); }
      else { interim = interim.concat(words); }
    }
    this.interimWords = interim;
    this._scheduleAlign();
    if (this.cb.onTranscript) {
      this.cb.onTranscript(
        this.committedWords.concat(this.interimWords).join(' '),
        this.committedWords.join(' ')
      );
    }
  };

  QuranTracker.prototype._onError = function (ev) {
    if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
      this.listening = false;
      this._status('error', 'মাইক্রোফোন অনুমতি দেওয়া হয়নি। ব্রাউজার সেটিংসে অনুমতি দিন।');
    } else if (ev.error === 'network') {
      this._status('error', 'নেটওয়ার্ক সমস্যা — Speech Recognition-এর জন্য ইন্টারনেট লাগবে।');
    } else if (ev.error === 'no-speech') {
      this._status('listening', 'কোনো কণ্ঠ শোনা যাচ্ছে না…');
    }
    // 'aborted' / others: onend will handle restart if still listening
  };

  QuranTracker.prototype._onEnd = function () {
    if (!this.listening) return;
    // Chrome stops after silence — auto-restart to keep tracking.
    var self = this;
    this._restartTimer = setTimeout(function () {
      if (self.listening) { try { self.recognition.start(); } catch (e) {} }
    }, 300);
  };

  QuranTracker.prototype._scheduleAlign = function () {
    var self = this;
    if (this._alignTimer) return;
    this._alignTimer = setTimeout(function () {
      self._alignTimer = null;
      var rec = self.committedWords.concat(self.interimWords);
      var result = alignWords(self.targetWords, rec);
      // How many words we have actually heard (recognizer output), and how many
      // of them landed on a matching Quran word. This is the only signal that
      // the tracker may report as a number.
      result.heard = rec.length;
      result.aligned = result.stats.match + result.stats.error;
      if (self.cb.onAlign) self.cb.onAlign(result);
    }, 120);
  };

  QuranTracker.prototype._status = function (state, msg) {
    if (this.cb.onStatus) this.cb.onStatus(state, msg);
  };

  /* ---------- Public API ---------- */
  global.QuranTracker = QuranTracker;
  global.QuranText = {
    cleanToken: cleanToken,
    tokenizeArabic: tokenizeArabic,
    spokenToken: spokenToken,
    tokenizeSpoken: tokenizeSpoken,
    alignWords: alignWords
  };
})(window);
