/* ============================================================
   AL QURAN KAREEM — tracker.js
   Microphone "where am I reading" tracker (experimental)
   ------------------------------------------------------------
   ENGINE 1 (this file) — word tracking
     Speech Recognition (ar-SA) → normalize → sequential local alignment
     → green highlight on the words the recogniser matched, so the reader
       can follow along on screen.

     WHAT IT DOES NOT DO: it cannot judge tajweed, makhraj, madd, gunna or
     pronunciation quality. The browser only returns unvocalised text, and a
     text match proves nothing about how a letter was articulated. Any
     "accuracy" number would be invented, so none is reported.

   ENGINE 2 (not implemented) — tajweed / makhraj / madd analysis
     Needs a phoneme + sifaat model trained on recitation, expert-labelled
     data and a fixed riwayah. See docs/RECITATION_ANALYSIS.md.
   ============================================================ */
(function (global) {
  'use strict';

  /* ---------- Arabic normalization ---------- */
  // cleanToken()  → letters only, tashkeel removed, letter forms unified.
  //                 Display / indexing form. Not for judging recitation.
  // spokenToken() → tashkeel removed, long vowels kept as letters
  //                 (قَالَ → قال), hamza carriers unified. This is the form
  //                 compared with speech-engine output, which never contains
  //                 short vowels.
  var DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED\u0640]/g;
  var TANWEEN = /[\u064B\u064C\u064D]/g;

  function cleanToken(t) {
    return String(t || '')
      .replace(DIACRITICS, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[^\u0621-\u064A]/g, '');
  }

  function spokenToken(t) {
    return String(t || '')
      .replace(TANWEEN, '')                     // tanwin = case ending, not heard
      .replace(/[\u064E\u064F\u0650]/g, '')     // short vowels: ASR never returns them
      .replace(/[\u0651\u0652\u0653-\u0655\u0640]/g, '') // shadda, sukun, madda, tatweel
      .replace(/[أإآٱ]/g, 'ا')                  // hamza carriers → one alif
      .replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '')
      .replace(/[^\u0621-\u064A]/g, '');
  }

  /* ---------- Muqattaat (الم، يس، طه …) ----------
     The recogniser spells the disjoint letters as letter NAMES ("الف لام ميم")
     instead of the mushaf's "الٓمٓ", and long surah-initial letters are spoken
     as their names ("ياسين", "حاميم", "نون"). Collapse a run of letter names
     only when it forms a real muqattaat, so ordinary words that merely sound
     like a letter name (أَلْف = thousand) are left alone. */
  var LETTER_NAMES = {
    'الف': 'ا', 'ألف': 'ا', 'لام': 'ل', 'ميم': 'م', 'صاد': 'ص', 'كاف': 'ك',
    'ها': 'ه', 'هاء': 'ه', 'يا': 'ي', 'ياء': 'ي', 'عين': 'ع', 'طا': 'ط',
    'سين': 'س', 'قاف': 'ق', 'نون': 'ن', 'حا': 'ح', 'راء': 'ر', 'را': 'ر'
  };
  var MUQATTAAT_SPELLING = {
    'الم': 1, 'المص': 1, 'المر': 1, 'كهيعص': 1, 'طه': 1, 'طسم': 1, 'طس': 1,
    'يس': 1, 'ص': 1, 'حم': 1, 'عسق': 1, 'ق': 1, 'ن': 1
  };
  // Canonical short form ↔ how it may arrive from the recogniser.
  var MUQATTAAT_ALIAS = {
    'ياسين': 'يس', 'حاميم': 'حم', 'نون': 'ن', 'صاد': 'ص', 'قاف': 'ق',
    'طاها': 'طه', 'طاسين': 'طس', 'الفلامميم': 'الم', 'كافهاياعينصاد': 'كهيعص',
    'الفلامميمصاد': 'المص', 'الفلامميمراء': 'المر', 'عينسينقاف': 'عسق'
  };
  function canonicalMuqattaat(t) { return MUQATTAAT_ALIAS[t] || t; }
  // "طه" / "طس" are also ordinary words; treat them as muqattaat only when
  // they are the whole utterance.
  var BARE_MUQATTAAT = { 'طه': 1, 'طس': 1 };

  function collapseMuqattaat(words) {
    var out = [], i = 0;
    while (i < words.length) {
      var alt = null, acc = '', j;
      for (j = i; j < words.length && j < i + 6; j++) {
        var letter = LETTER_NAMES[words[j]];
        if (!letter) break;
        acc += letter;
        if (MUQATTAAT_SPELLING[acc]) { alt = { len: j - i + 1, text: acc }; break; }
      }
      if (alt) { out.push(alt.text); i += alt.len; }
      else {
        var only = words[i];
        if (BARE_MUQATTAAT[only] && words.length > 1) out.push(only === 'طه' ? 'ط ه' : 'ط س');
        else out.push(only);
        i++;
      }
    }
    return out;
  }

  function tokenizeArabic(text) {
    return String(text || '').split(/\s+/).map(cleanToken).filter(function (w) { return w.length > 0; });
  }
  function tokenizeSpoken(text) {
    return String(text || '').split(/\s+/).map(spokenToken).filter(function (w) { return w.length > 0; });
  }

  /* ---------- Word comparison ----------
     Speech engines spell Quranic words slightly differently from the Uthmani
     text (العالمين vs العلمين, مالك vs ملك, الرحمن vs الرحمان). Exact equality
     alone would leave correctly recited words unmatched, so a match allows a
     tiny edit distance between the same word. Still word-level only. */
  function editDistance(a, b, limit) {
    var n = a.length, m = b.length;
    if (Math.abs(n - m) > limit) return limit + 1;
    var prev = [], cur = [], i, j, t;
    for (j = 0; j <= m; j++) prev[j] = j;
    for (i = 1; i <= n; i++) {
      cur[0] = i;
      var rowMin = cur[0];
      for (j = 1; j <= m; j++) {
        var cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > limit) return limit + 1;
      t = prev; prev = cur; cur = t;
    }
    return prev[m];
  }

  function wordsSimilar(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    if (a.charCodeAt(0) !== b.charCodeAt(0)) return false;   // different first letter
    var A = a.replace(/^ال/, ''), B = b.replace(/^ال/, '');
    if (A === B) return true;
    var L = Math.max(A.length, B.length);
    // Both sides must be real words: a 2-letter word (لا, ما) may not be
    // "similar" to a 3-letter one (لام) — that produced false matches.
    if (L < 4 || Math.min(A.length, B.length) < 3) return false;
    if (Math.abs(A.length - B.length) > 1) return false;
    var allowed = L <= 5 ? 1 : 2;
    return editDistance(A, B, allowed) <= allowed;
  }

  // Mushaf muqattaat are written with madda/letter look-alikes that reduce to a
  // different string than the spelled-out letters ("الٓمٓ" → "الم", which reads
  // elif-lam-mim). Map the known ones to their letter-name spelling.
  var MUQATTAAT_KEY = {
    'الم': 'الفلامميم', 'المص': 'الفلامميمصاد', 'المر': 'الفلامميمراء',
    'كهيعص': 'كافهاياعينصاد', 'طه': 'طاها', 'طسم': 'طاسينميم', 'طس': 'طاسين',
    'يس': 'ياسين', 'ص': 'صاد', 'حم': 'حاميم', 'عسق': 'عينسينقاف',
    'ق': 'قاف', 'ن': 'نون'
  };

  function sameWord(a, b) {
    if (a === b) return true;
    if (canonicalMuqattaat(a) === canonicalMuqattaat(b) && a !== b) return true;
    return wordsSimilar(a, b);
  }

  /* ---------- Needleman–Wunsch on a small window ----------
     target[from..to) vs recognised words.
     Returns per-target-word class ('match' | 'uncertain' | 'pending') plus the
     index of the last word the recogniser connected to. Unmatched words are
     'uncertain', never 'error': recogniser polarity is not reliable enough to
     call a mistake. */
  // A missing word (gap) must cost LESS than a wrong pairing, otherwise the
  // aligner pads the tail with junk "mismatches" and drags the cursor forward.
  var HIT = 1.0, MISS = -1.2, GAP = -1.0;

  function alignWindow(target, from, to, rec) {
    var T = target.slice(from, to);
    var n = T.length, m = rec.length;
    var i, j;
    if (!n || !m) return { cls: new Array(n).fill('pending'), extra: rec.slice(), matched: 0, mismatched: 0, score: 0, lastAligned: -1 };
    var dp = [], bt = [];
    for (i = 0; i <= n; i++) { dp.push(new Float64Array(m + 1)); bt.push(new Uint8Array(m + 1)); }
    for (i = 1; i <= n; i++) { dp[i][0] = dp[i - 1][0] + GAP; bt[i][0] = 1; }
    for (j = 1; j <= m; j++) { dp[0][j] = dp[0][j - 1] + GAP; bt[0][j] = 2; }
    // TIE = tiny decay per target index: when two places explain the same
    // words equally well (e.g. الرحمن الرحيم appears twice), the earlier one
    // wins instead of an arbitrary later duplicate.
    var TIE = 1e-4;
    for (i = 1; i <= n; i++) {
      var ti = T[i - 1], rowPrev = dp[i - 1], row = dp[i], btRow = bt[i];
      var hitHere = HIT - i * TIE;
      for (j = 1; j <= m; j++) {
        var s = sameWord(ti, rec[j - 1]) ? hitHere : MISS;
        var d = rowPrev[j - 1] + s, u = rowPrev[j] + GAP, l = row[j - 1] + GAP;
        if (d >= u && d >= l) { row[j] = d; btRow[j] = 0; }
        else if (u >= l) { row[j] = u; btRow[j] = 1; }
        else { row[j] = l; btRow[j] = 2; }
      }
    }
    var cls = new Array(n);
    for (i = 0; i < n; i++) cls[i] = 'pending';
    var extra = [], matched = 0, mismatched = 0, lastAligned = -1;
    i = n; j = m;
    while (i > 0 || j > 0) {
      var b = (i > 0 && j > 0) ? bt[i][j] : (i > 0 ? 1 : 2);
      if (b === 0 && i > 0 && j > 0) {
        if (sameWord(T[i - 1], rec[j - 1])) {
          cls[i - 1] = 'match'; matched++;
          // A mismatch must NOT move the cursor: the unmatched word can be
          // padded anywhere (this is what threw the reader to the last ayah).
          if (i - 1 > lastAligned) lastAligned = i - 1;
        } else { cls[i - 1] = 'uncertain'; mismatched++; }
        i--; j--;
      } else if (b === 1 && i > 0) {
        i--;                      // skipped Quran word stays 'pending'
      } else if (j > 0) {
        extra.push(rec[j - 1]); j--;
      } else { break; }
    }
    extra.reverse();
    return { cls: cls, extra: extra, matched: matched, mismatched: mismatched, score: dp[n][m], lastAligned: lastAligned };
  }

  /* ---------- One-shot alignment around a known position ----------
     Kept for tests/tools. The live tracker uses small sequential windows. */
  function alignRecitation(target, rec, opts) {
    opts = opts || {};
    var n = target.length, m = rec.length;
    var out = {
      cls: new Array(n).fill('pending'),
      extra: [], heard: m, matched: 0, aligned: 0, accepted: false,
      pos: (typeof opts.pos === 'number' ? opts.pos : null),
      stats: { match: 0, error: 0, uncertain: 0, pending: n, accuracy: null }
    };
    if (!n || !m) return out;
    var from = (typeof opts.pos === 'number' && opts.pos !== null) ? Math.max(0, opts.pos - 4) : 0;
    var to = Math.min(n, from + m + 30);
    var win = alignWindow(target, from, to, rec);
    var covered = win.matched + win.mismatched;
    out.accepted = m > 0 && win.matched >= Math.ceil(m * 0.4) && covered >= Math.ceil(m * 0.5);
    out.extra = win.extra;
    if (out.accepted) {
      for (var k = 0; k < win.cls.length; k++) out.cls[from + k] = win.cls[k];
      out.matched = win.matched;
      out.pos = from + win.lastAligned + 1;
    }
    var st = { match: 0, error: 0, uncertain: 0, pending: 0 };
    for (var q = 0; q < n; q++) st[out.cls[q]]++;
    out.stats = st;
    out.aligned = st.match + st.uncertain;
    return out;
  }

  /* ---------- Tracker (Speech Recognition wrapper) ----------
     Sequential design: each recogniser update is aligned against a SMALL
     window around the cursor, never against the whole page. Re-aligning a
     growing transcript against a 6000-word page made the cursor jump to
     distant look-alike phrases; that bug is what made highlighting appear
     broken. */
  var CHUNK_MAX = 40;        // spoken words per alignment step
  var LOOKBACK = 4;          // words before the cursor kept in the window
  var LOOKAHEAD_MIN = 24;    // window size when little is spoken
  var RELOCATE_MIN = 14;     // words needed before we search the whole page
  var TRANSCRIPT_KEEP = 60;  // words shown in the transcript panel

  function QuranTracker(callbacks) {
    this.cb = callbacks || {};
    var SR = global.SpeechRecognition || global.webkitSpeechRecognition;
    this.supported = typeof SR === 'function';
    this.recognition = null;
    this.listening = false;

    this.targetWords = [];
    this._pos = null;            // cursor: index of the next word to read
    this._cls = [];              // sticky per-word class, survives ticks
    this._pending = [];          // final words not yet consumed
    this._interim = [];          // provisional words of the current result
    this._sessionFinals = [];    // finals of the current recognition session
    this._baseFinals = [];       // finals heard before an auto-restart
    this.heardTotal = 0;         // words the recogniser produced (session)

    this._missStreak = 0;
    this._alignTimer = null;
    this._restartTimer = null;
    this._silenceTimer = null;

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
    this._cls = new Array(this.targetWords.length).fill('pending');
    this._pending = [];
    this._interim = [];
    this.heardTotal = 0;
    this._pos = null;
    this._consumedInSession = 0;
    this._missStreak = 0;
    this._pending = [];
    this._emit();
  };

  // Remember the reader's place (e.g. after a bookmark jump).
  QuranTracker.prototype.setPosition = function (pos) {
    if (typeof pos === 'number' && pos >= 0) {
      this._pos = pos;
      this._pending = [];
      this._interim = [];
      this._emit();
    }
  };

  QuranTracker.prototype.start = function () {
    if (!this.supported) {
      this._status('error', 'আপনার ব্রাউজার Speech Recognition সমর্থন করে না। Chrome Android ব্যবহার করুন।');
      return false;
    }
    if (this.listening) return true;
    this.listening = true;
    this._pos = null;
    this._pending = [];
    this._interim = [];
    this._sessionFinals = [];
    this._baseFinals = [];
    this.heardTotal = 0;
    this._consumedInSession = 0;
    this._missStreak = 0;
    this._cls = new Array(this.targetWords.length).fill('pending');
    this._watchSilence(true);
    try { this.recognition.start(); } catch (e) { /* already started */ }
    this._status('listening', 'শুনছি… তিলাওয়াত শুরু করুন');
    return true;
  };

  QuranTracker.prototype.stop = function () {
    this.listening = false;
    this._watchSilence(false);
    if (this._restartTimer) { clearTimeout(this._restartTimer); this._restartTimer = null; }
    if (this.recognition) { try { this.recognition.stop(); } catch (e) {} }
    this._status('idle', 'ট্র্যাকার বন্ধ — মাইক্রোফোন চাপুন');
  };

  /* If the recogniser is on but returns nothing, say so plainly — otherwise the
     reader sees an idle page and assumes the app is broken. */
  QuranTracker.prototype._watchSilence = function (on) {
    var self = this;
    if (this._silenceTimer) { clearTimeout(this._silenceTimer); this._silenceTimer = null; }
    if (!on) return;
    this._silenceTimer = setTimeout(function () {
      if (!self.listening) return;
      if (self.heardTotal === 0 && self._interim.length === 0 && self.cb.onStatus) {
        self.cb.onStatus('listening',
          'শব্দ শনাক্ত হচ্ছে না — ফোনের Speech Recognition (Google) আরবি চিনছে কি না দেখুন; ' +
          'মাইক মুখের কাছে ধরে স্পষ্ট করে পড়ুন।');
      }
    }, 9000);
  };

  /* Chrome re-sends the whole result list on every event (already-final items
     stay final and are included again). Appending only ev.resultIndex therefore
     duplicated every final phrase — 14 recited words were counted as 29, which
     broke tracking. Both lists are rebuilt from the event instead. */
  QuranTracker.prototype._onResult = function (ev) {
    var finals = [], interim = [];
    for (var i = 0; i < ev.results.length; i++) {
      var res = ev.results[i];
      if (!res || !res[0]) continue;
      var words = collapseMuqattaat(tokenizeSpoken(res[0].transcript));
      if (res.isFinal) finals = finals.concat(words);
      else interim = interim.concat(words);
    }
    var before = this._sessionFinals.length;
    this._sessionFinals = this._baseFinals.concat(finals);
    // Only the *new* finals count, and the silent-status probe counts what has
    // actually been produced (so "no speech detected" stays truthful).
    var fresh = this._sessionFinals.length - before;
    if (fresh > 0) this.heardTotal += fresh;
    this._interim = interim;
    if (this.cb.onProgress) this.cb.onProgress({ heard: this.heardTotal, interim: interim.length });
    this._scheduleAlign();
    if (this.cb.onTranscript) {
      var shown = this._sessionFinals.slice(-TRANSCRIPT_KEEP).concat(this._interim);
      this.cb.onTranscript(shown.join(' '));
    }
  };

  QuranTracker.prototype._onError = function (ev) {
    if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
      this.listening = false;
      this._watchSilence(false);
      this._status('error', 'মাইক্রোফোন অনুমতি দেওয়া হয়নি। ব্রাউজার সেটিংসে অনুমতি দিন।');
    } else if (ev.error === 'network') {
      this._status('error', 'নেটওয়ার্ক সমস্যা — Speech Recognition-এর জন্য ইন্টারনেট লাগবে।');
    } else if (ev.error === 'no-speech') {
      this._status('listening', 'কোনো কণ্ঠ শোনা যাচ্ছে না…');
    } else if (ev.error === 'language-not-supported' || ev.error === 'bad-grammar') {
      this.listening = false;
      this._watchSilence(false);
      this._status('error', 'এই ব্রাউজার/ডিভাইসে আরবি (ar-SA) স্পিচ চালু নেই।');
    }
    // 'aborted' / others: onend restarts if we are still listening.
  };

  QuranTracker.prototype._onEnd = function () {
    // This recognition session is over; its result list starts empty next time.
    if (this._sessionFinals.length) {
      this._baseFinals = this._sessionFinals.slice(-TRANSCRIPT_KEEP);
      this._consumedInSession = this._baseFinals.length;
      this._sessionFinals = [];
    }
    this._interim = [];
    if (this.listening) this._scheduleAlign();
    if (!this.listening) return;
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
      self._step();
    }, 120);
  };

  /* One alignment step: only the words heard since the last step. */
  QuranTracker.prototype._step = function () {
    var target = this.targetWords, n = target.length;
    if (!n) return this._emit();

    // Only words not yet placed are aligned; consumed finals are remembered.
    var newFinals = this._sessionFinals.slice(this._consumedInSession || 0);
    this._consumedInSession = this._sessionFinals.length;

    var chunk = this._pending.concat(newFinals, this._interim);
    if (chunk.length > CHUNK_MAX) chunk = chunk.slice(-CHUNK_MAX);
    if (!chunk.length) return this._emit();

    // The interim transcript is a GUESS and Chrome repeats it while the reader
    // is still on the same phrase. Advancing the cursor on it made the page
    // walk forward on its own; only a final result may move the cursor. An
    // interim is still used for a one-off jump when the reader is clearly lost.
    var hasFinals = newFinals.length > 0;
    var isLost = (this._pos === null || this._pos === undefined) || this._missStreak >= 3;
    var mayAdvance = hasFinals || isLost;

    var cursor = (this._pos === null || this._pos === undefined)
      ? 0
      : Math.max(0, Math.min(this._pos, n - 1));
    var from = Math.max(0, cursor - LOOKBACK);
    var lookahead = Math.max(LOOKAHEAD_MIN, chunk.length * 2 + 8);
    var to = Math.min(n, Math.max(cursor, from) + lookahead);
    var win = alignWindow(target, from, to, chunk);

    var need = Math.max(1, Math.ceil(chunk.length * 0.4));
    var accepted = win.matched >= need;

    if (!accepted && chunk.length >= RELOCATE_MIN) {
      // The reader may have jumped (bookmark, another page area, a long pause).
      // Only relocate on strong evidence, and never far from the cursor when
      // the local window already explains most of what was heard.
      var loc = this._locate(target, chunk, cursor);
      if (loc) { win = loc.win; from = loc.from; accepted = true; this._jumped = true; }
    }

    if (accepted) {
      this._pending = [];
      for (var k = 0; k < win.cls.length; k++) {
        var gi = from + k, c = win.cls[k];
        if (gi >= n) break;
        if (c === 'match' || (c === 'uncertain' && this._cls[gi] !== 'match')) this._cls[gi] = c;
      }
      if (win.lastAligned >= 0 && mayAdvance) {
        var next = from + win.lastAligned + 1;
        // Sanity guard: in one step the reader cannot have read much more than
        // what was just heard. Without this a padded alignment can teleport
        // the cursor to the end of the page.
        var ceiling = (this._pos === null ? chunk.length : this._pos + chunk.length + 2);
        this._pos = Math.max(0, Math.min(n, Math.min(next, ceiling)));
      }
      this._lastExtra = win.extra;
      this._missStreak = 0;
    } else {
      this._missStreak = (this._missStreak || 0) + 1;
      // Keep only FINAL words we could not place: the interim will be re-sent
      // anyway, and keeping it would duplicate it on the next event.
      this._pending = this._pending.concat(newFinals);
      if (this._pending.length > CHUNK_MAX) this._pending = this._pending.slice(-CHUNK_MAX);
    }
    this._emit(accepted);
  };

  /* Search the whole page for the place whose words best explain the chunk.
     Bounded: only positions where the first word occurs are tried. */
  QuranTracker.prototype._locate = function (target, chunk, cursor) {
    var n = target.length, m = chunk.length;
    if (!m) return null;
    var winLen = m + 12, seeds = [], i;
    for (i = 0; i < n; i++) if (sameWord(target[i], chunk[0])) seeds.push(i);
    if (!seeds.length) return null;
    var step = Math.max(1, Math.floor(seeds.length / 24));
    var best = null;
    for (i = 0; i < seeds.length; i += step) {
      var from = seeds[i], to = Math.min(n, from + winLen);
      var win = alignWindow(target, from, to, chunk);
      var ratio = win.matched / m;
      if (!best || ratio > best.ratio + 0.15 ||
          (Math.abs(ratio - best.ratio) <= 0.15 && win.matched > best.win.matched)) {
        best = { win: win, from: from, ratio: ratio };
      }
    }
    if (!best || best.ratio < 0.6) return null;      // need strong evidence
    // Do not jump far when the current area already fits reasonably.
    if (best.from > cursor + 40 && best.ratio < 0.8) return null;
    return best;
  };

  QuranTracker.prototype._emit = function (accepted) {
    if (!this.cb.onAlign) return;
    var cls = this._cls;
    var st = { match: 0, error: 0, uncertain: 0, pending: 0 };
    for (var i = 0; i < cls.length; i++) st[cls[i]] = (st[cls[i]] || 0) + 1;
    st.accuracy = null;   // never claim a verified score
    this.cb.onAlign({
      cls: cls,
      extra: this._lastExtra || [],
      stats: st,
      heard: this.heardTotal,
      matched: st.match,
      aligned: st.match + st.uncertain,
      accepted: accepted !== false,
      pos: this._pos
    });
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
    wordsSimilar: wordsSimilar,
    alignWindow: alignWindow,
    alignRecitation: alignRecitation,
    // Legacy name used by older code/tests: one-shot, position unknown.
    alignWords: function (target, rec) { return alignRecitation(target, rec, { pos: null }); }
  };
})(window);
