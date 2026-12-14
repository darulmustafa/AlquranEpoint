/**
 * ste/modules/arabic-text.js — reading Arabic letters without a model.
 *
 * This module is the foundation of every text-locatable tajweed rule. It does
 * one thing: take a Quran word as the mushaf prints it and answer factual
 * questions about its letters —
 *
 *   • what are the base letters, in order, with their harakah?
 *   • is this letter a madd letter, a ghunnah letter, a qalqalah letter?
 *   • is it saakinah (no vowel), or mushaddadah (shadda)?
 *   • does the word end in a tanween?
 *
 * NO tajweed JUDGEMENT happens here. "The noon is saakinah and the next letter
 * is ب" is a fact about the text. Whether the reciter performed iqlab is an
 * audio question that Phase 6+ cannot answer yet. Keeping the two apart is what
 * stops a text rule from being reported as an audio finding.
 *
 * THE CODEPOINTS (from the Uthmani text in data/quran/pages)
 *   harakat      FATHATAN 064B · DAMMATAN 064C · KASRATAN 064D
 *                FATHA 064E · DAMMA 064F · KASRA 0650 · SHADDA 0651 · SUKUN 0652
 *   superscript  DAMMAH 0670 (small high meem/vowel marks), 06E1 sukun mark
 *   madd letters ا 0627 · و 0648 · ي 064A (ي also 0649 alif maqsurah context)
 *   ghunnah      ن 0646 · م 0645
 *   qalqalah     ق 0642 · ط 0637 · ب 0628 · ج 062C · د 062F
 *   throat       ء 0621 · ه 0647 · ع 0639 · ح 062D · غ 063A · خ 062E
 *   ikhfa set    ص ض ث ك ج ش ق س د ط ز ف ت ذ  (15 letters, standard Hafs table)
 *   idgham set   ي ر م ل و ن  (6 letters)
 *
 * Every table above is the standard Hafs 'an Asim table taught in every
 * madrasah; the module documents them so a reader can check them against a
 * printed copy rather than trusting a comment.
 */
(function (root) {
  'use strict';

  function create() {
    return API;
  }

  var AR = {
    FATHATAN: '\u064B',
    DAMMATAN: '\u064C',
    KASRATAN: '\u064D',
    FATHA: '\u064E',
    DAMMA: '\u064F',
    KASRA: '\u0650',
    SHADDA: '\u0651',
    SUKUN: '\u0652',
    SMALL_HIGH_MEEM: '\u06E2',
    SUPERSCRIPT_ALEF: '\u0670',
    MADDAH: '\u0653',
    SMALL_WAW: '\u06E5',
    SMALL_YEH: '\u06E6'
  };

  // Letters that can carry a harakah or a mark AFTER them (all Arabic letters).
  var LETTER_MIN = 0x0621, LETTER_MAX = 0x064A;
  // Diacritics that attach to the letter before them.
  var MARKS = {
    '\u064B': 1, '\u064C': 1, '\u064D': 1, '\u064E': 1, '\u064F': 1,
    '\u0650': 1, '\u0651': 1, '\u0652': 1, '\u0653': 1, '\u0654': 1,
    '\u0655': 1, '\u0670': 1, '\u06D6': 1, '\u06D7': 1, '\u06D8': 1,
    '\u06D9': 1, '\u06DA': 1, '\u06DB': 1, '\u06DC': 1, '\u06DF': 1,
    '\u06E0': 1, '\u06E2': 1, '\u06E3': 1, '\u06E4': 1, '\u06E5': 1,
    '\u06E6': 1, '\u06E7': 1, '\u06E8': 1, '\u06EA': 1, '\u06EB': 1,
    '\u06EC': 1, '\u06ED': 1
  };

  var MADD_LETTERS = { '\u0627': 'alif', '\u0648': 'waw', '\u064A': 'yeh', '\u0649': 'alif-maqsurah' };
  var GHUNNAH = { '\u0646': 'noon', '\u0645': 'meem' };
  var QALQALAH = { '\u0642': 'qaf', '\u0637': 'tah', '\u0628': 'ba', '\u062C': 'jeem', '\u062F': 'dal' };
  var THROAT = { '\u0621': 'hamzah', '\u0647': 'ha', '\u0639': 'ain', '\u062D': 'hah', '\u063A': 'ghain', '\u062E': 'kha' };
  var IDGHAM = { '\u064A': 'yeh', '\u0631': 'ra', '\u0645': 'meem', '\u0644': 'lam', '\u0648': 'waw', '\u0646': 'noon' };
  // The fifteen ikhfa letters of Hafs (كل حرف ليس من الإظهار ولا الإدغام ولا الإقلاب)
  var IKHFA = {
    '\u0635': 'sad', '\u0636': 'dad', '\u062B': 'tha', '\u0643': 'kaf', '\u062C': 'jeem',
    '\u0634': 'sheen', '\u0642': 'qaf', '\u0633': 'seen', '\u062F': 'dal', '\u0637': 'tah',
    '\u0632': 'zay', '\u0641': 'fa', '\u062A': 'ta', '\u0630': 'thal', '\u0638': 'zah'
  };

  function isMark(ch) { return !!MARKS[ch]; }
  function isLetter(ch) {
    if (!ch) return false;
    var c = ch.charCodeAt(0);
    // hamzah and the letters; exclude the tatweel (0640) and marks
    if (c === 0x0640) return false;
    return c >= LETTER_MIN && c <= LETTER_MAX;
  }

  /**
   * Split a word into letters, each with the marks that follow it.
   * Returns [{ letter, marks, harakah, saakin, shadda, tanween, index }]
   * where `harakah` is 'fatha'|'damma'|'kasra'|null and `tanween` is
   * 'fathatan'|'dammatan'|'kasratan'|null.
   */
  function segments(word) {
    var out = [];
    var current = null;
    var chars = Array.from(word || '');
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      if (isLetter(ch)) {
        current = {
          letter: ch,
          marks: [],
          harakah: null,
          tanween: null,
          saakin: false,
          shadda: false,
          index: out.length,
          raw: ch
        };
        out.push(current);
        continue;
      }
      if (!current) continue;          // a leading mark (rare) is ignored
      current.marks.push(ch);
      current.raw += ch;
      if (ch === AR.FATHA) current.harakah = 'fatha';
      else if (ch === AR.DAMMA) current.harakah = 'damma';
      else if (ch === AR.KASRA) current.harakah = 'kasra';
      else if (ch === AR.FATHATAN) { current.tanween = 'fathatan'; current.harakah = 'fatha'; }
      else if (ch === AR.DAMMATAN) { current.tanween = 'dammatan'; current.harakah = 'damma'; }
      else if (ch === AR.KASRATAN) { current.tanween = 'kasratan'; current.harakah = 'kasra'; }
      else if (ch === AR.SUKUN) current.saakin = true;
      else if (ch === AR.SHADDA) current.shadda = true;
    }
    // A letter with shadda and no vowel is still "closed" after the shadda;
    // saakin-ness for rules means: no harakah and not the second half of a
    // shadda. We expose the raw flags and let the rule module decide.
    out.forEach(function (s) {
      s.baseLetter = stripMarks(s.letter);
      s.isMaddLetter = !!MADD_LETTERS[s.letter];
      s.isGhunnahLetter = !!GHUNNAH[s.letter];
      s.isQalqalahLetter = !!QALQALAH[s.letter];
      s.isThroatLetter = !!THROAT[s.letter];
      s.isIdghamLetter = !!IDGHAM[s.letter];
      s.isIkhfaLetter = !!IKHFA[s.letter];
      s.voweled = !!(s.harakah) && !s.saakin;
    });
    return out;
  }

  /** Remove every diacritic: 'الْكِتَابُ' → 'الكتاب'. */
  function stripMarks(text) {
    return Array.from(text || '').filter(function (ch) { return !isMark(ch); }).join('');
  }

  /** The letter without its own marks, for tables. */
  function baseLetter(ch) {
    return ch;
  }

  /**
   * The "joined" view a rule actually needs: the last letter of one word and
   * the first letter of the next, because most noon/meem rules cross a word
   * boundary inside an ayah. Returns the pair plus the fact of the boundary.
   */
  function joinAcrossBoundary(prevWord, nextWord) {
    var a = segments(prevWord);
    var b = segments(nextWord);
    if (!a.length || !b.length) return null;
    return {
      prev: a[a.length - 1],
      next: b[0],
      acrossWordBoundary: true
    };
  }

  /** Does this word end the ayah by its own letters (for a waqf stop)? */
  function endsAyah(word) {
    var segs = segments(word);
    return segs.length ? segs[segs.length - 1] : null;
  }

  var API = {
    id: 'arabic-text',
    name: 'Arabic Text Analysis (letters and marks)',
    version: '0.1.0',
    phase: 2,
    status: 'ready',
    capabilities: ['letter-segmentation', 'harakah', 'letter-classes', 'boundary-joining'],
    notImplemented: ['phoneme-ids', 'audio-alignment'],
    tables: {
      madd: MADD_LETTERS, ghunnah: GHUNNAH, qalqalah: QALQALAH,
      throat: THROAT, idgham: IDGHAM, ikhfa: IKHFA
    },
    segments: segments,
    stripMarks: stripMarks,
    joinAcrossBoundary: joinAcrossBoundary,
    endsAyah: endsAyah,
    isLetter: isLetter,
    isMark: isMark,
    validate: function () {
      var s = segments('الْكِتَابُ');
      if (s.length !== 6) return 'expected 6 letters in الْكِتَابُ, got ' + s.length;
      if (stripMarks('بِسْمِ') !== 'بسم') return 'stripMarks failed';
      return true;
    }
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create: create };
  } else {
    root.STEArabicText = { create: create };
  }
})(typeof window !== 'undefined' ? window : this);
