/**
 * ste/modules/rule-sites.js — WHERE each tajweed rule applies (Phase 3).
 *
 * This is the most important honest distinction in the whole engine:
 *
 *   A SITE is a fact about the text.        "In 2:6, the noon of مِن is
 *                                            saakinah and the next letter is
 *                                            ب, so iqlab applies here."
 *   A FINDING is a claim about a voice.     "You did not perform iqlab."
 *
 * This module produces SITES ONLY. It never produces an observation, never
 * touches the microphone, and never says a reciter did anything wrong. Every
 * site it returns is verifiable by opening a printed mushaf — and the tests
 * prove that on real ayahs.
 *
 * WHY THIS IS WORTH BUILDING BEFORE THE AUDIO
 *   Once the audio engine arrives, the only missing piece for many rules is a
 *   comparison at a known place. Doing the place-finding first means Phase 6
 *   has a reference to compare against, and the reference can be audited by a
 *   teacher today.
 *
 * SCOPE OF THIS VERSION (stated, so nobody assumes more)
 *   Implemented: noon/meem sakinah (izhar, idgham, ikhfa, iqlab), madd tabeei,
 *                qalqalah kubra at an ayah end, ghunnah mushaddadah, shadda.
 *   Not implemented: madd muttasil/munfasil/arid (needs waqf intention),
 *                ra/lam tafkheem (needs a heavier grammar model),
 *                waqf & ibtida (a meaning decision, not a text fact).
 */
(function (root) {
  'use strict';

  function create(options) {
    options = options || {};
    var arabic = options.arabic || (root.STEArabicText && root.STEArabicText.create());
    if (!arabic) throw new Error('rule-sites needs the arabic-text module');

    /* ---- helpers ------------------------------------------------------- */

    // A letter is "saakinah" for the noon/meem rules when it carries no vowel
    // and no second shadda. A noon with shadda is a different rule (ghunnah
    // mushaddadah), so it is excluded here on purpose.
    function isSaakin(seg) {
      if (!seg) return false;
      if (seg.tanween) return false;         // tanween is handled as its own case
      if (seg.shadda) return false;
      return seg.saakin || !seg.harakah;
    }

    // Tanween nasals: fathatan/dammatan/kasratan all behave like noon sakinah.
    function tanweenKind(seg) {
      return seg && seg.tanween ? seg.tanween : null;
    }

    /* The six letters of izhar (throat) and the classification of a following
       letter for noon sakinah / tanween. */
    function classifyAfterNoon(next) {
      if (!next) return null;
      var L = next.letter;
      if (arabic.tables.throat[L]) return { rule: 'noon_sakinah_izhar', detail: 'throat letter ' + arabic.tables.throat[L] };
      if (arabic.tables.idgham[L]) {
        // idgham with ghunnah (ينمو) vs without (ل ر)
        var withGhunnah = ['\u064A', '\u0646', '\u0645', '\u0648'].indexOf(L) > -1;
        return {
          rule: 'noon_sakinah_idgham',
          detail: (withGhunnah ? 'with ghunnah' : 'without ghunnah') + ' into ' + arabic.tables.idgham[L]
        };
      }
      if (L === '\u0628') return { rule: 'noon_sakinah_iqlab', detail: 'into ب' };
      if (arabic.tables.ikhfa[L]) return { rule: 'noon_sakinah_ikhfa', detail: 'before ' + arabic.tables.ikhfa[L] };
      return null;
    }

    function classifyAfterMeem(next) {
      if (!next) return null;
      if (next.letter === '\u0628') return { rule: 'meem_sakinah_ikhfa', detail: 'before ب' };
      if (next.letter === '\u0645') return { rule: 'meem_sakinah_idgham', detail: 'into م' };
      return { rule: 'meem_sakinah_izhar', detail: 'clear meem before ' + next.letter };
    }

    /* Is this a madd letter that is actually lengthened? In Hafs, an alif after
       a fatha, a waw after a damma, a yeh after a kasra. A madd letter with no
       such vowel before it (e.g. a silent alif) is not a madd. */
    function isMaddHere(prev, seg) {
      if (!seg || !seg.isMaddLetter) return false;
      if (seg.harakah) return false;                 // it carries its own vowel
      if (seg.saakin || seg.shadda) {
        // still a madd letter in most cases; the vowel test below is the gate
      }
      if (!prev) return false;
      if (seg.letter === '\u0627' && prev.harakah === 'fatha') return true;
      if (seg.letter === '\u0648' && prev.harakah === 'damma') return true;
      if (seg.letter === '\u064A' && prev.harakah === 'kasra') return true;
      return false;
    }

    /* ---- the scanner --------------------------------------------------- */

    /**
     * Find every rule site in one ayah.
     * @param {string[]} words  the ayah's words, in mushaf order
     * @param {object} where    { surah, ayah } for reporting
     * @returns {{sites: object[], ayah: string}}
     */
    function scanAyah(words, where) {
      if (!Array.isArray(words) || !words.length) {
        throw new Error('scanAyah needs the words of an ayah');
      }
      var sites = [];
      var flat = [];          // every letter of the ayah, in order, with its word
      words.forEach(function (w, wi) {
        arabic.segments(w).forEach(function (seg, li) {
          flat.push({ seg: seg, word: wi, wordText: w, letterIndex: li, wordLength: 0 });
        });
      });
      // record each letter's position inside its word (for the report)
      flat.forEach(function (item) {
        item.wordLength = flat.filter(function (x) { return x.word === item.word; }).length;
      });

      for (var i = 0; i < flat.length; i++) {
        var cur = flat[i];
        var next = flat[i + 1] || null;
        var prev = flat[i - 1] || null;
        var seg = cur.seg;

        /* --- ghunnah mushaddadah: noon or meem with shadda --- */
        if (seg.shadda && seg.isGhunnahLetter) {
          sites.push(site('ghunnah_mushaddadah', where, cur, {
            reason: (seg.letter === '\u0646' ? 'noon' : 'meem') + ' with shadda',
            letters: seg.letter
          }));
        }

        /* --- noon sakinah / tanween --- */
        var noonLike = (seg.letter === '\u0646' && isSaakin(seg)) ||
          (seg.letter === '\u0646' && tanweenKind(seg)) ||
          (tanweenKind(seg) && seg.letter !== '\u0646');
        // A tanween is written on the letter that carries it; it behaves as a
        // noon sakinah followed by the next letter.
        if (tanweenKind(seg) || (seg.letter === '\u0646' && isSaakin(seg))) {
          if (next) {
            var cls = classifyAfterNoon(next.seg);
            if (cls) {
              sites.push(site(cls.rule, where, cur, {
                reason: (tanweenKind(seg) ? 'tanween (' + tanweenKind(seg) + ')' : 'noon sakinah') +
                  ' + ' + cls.detail,
                nextLetter: next.seg.letter,
                crossesWord: next.word !== cur.word
              }));
            }
          }
        }

        /* --- meem sakinah --- */
        if (seg.letter === '\u0645' && isSaakin(seg) && !seg.shadda) {
          if (next) {
            var mc = classifyAfterMeem(next.seg);
            if (mc) {
              sites.push(site(mc.rule, where, cur, {
                reason: 'meem sakinah + ' + mc.detail,
                nextLetter: next.seg.letter,
                crossesWord: next.word !== cur.word
              }));
            }
          }
        }

        /* --- madd tabeei (natural lengthening) --- */
        if (isMaddHere(prev && prev.seg, seg)) {
          // two counts by default; the exceptions (hamzah / sukoon after) are
          // the longer madd classes and are deliberately NOT claimed here.
          sites.push(site('madd_tabeei', where, cur, {
            reason: 'madd letter after ' + (prev && prev.seg.harakah),
            letters: seg.letter
          }));
        }

        /* --- qalqalah kubra: a qalqalah letter ending the ayah --- */
        if (i === flat.length - 1 && seg.isQalqalahLetter) {
          sites.push(site('qalqalah_kubra', where, cur, {
            reason: 'ayah ends on a qalqalah letter (waqf)',
            letters: seg.letter
          }));
        }

        /* --- shadda on any letter (gemination) --- */
        if (seg.shadda && !seg.isGhunnahLetter) {
          sites.push(site('shadda_gemination', where, cur, {
            reason: 'shadda on ' + seg.letter,
            letters: seg.letter
          }));
        }
      }

      return {
        ayah: (where && where.surah) + ':' + (where && where.ayah),
        words: words.length,
        letters: flat.length,
        sites: sites
      };
    }

    function site(ruleId, where, item, extra) {
      var s = {
        rule_id: ruleId,
        surah: where ? where.surah : null,
        ayah: where ? where.ayah : null,
        wordIndex: item.word,
        letterIndexInWord: item.letterIndex,
        wordText: item.wordText,
        letter: item.seg.letter,
        letterName: null,
        // Evidence fields stay null: this is a TEXT site, not an audio finding.
        // The core's evidence policy will refuse to turn this into a
        // possible_issue until real audio evidence is attached.
        audio: null,
        source: 'rule_engine',
        textOnly: true
      };
      if (extra) {
        Object.keys(extra).forEach(function (k) { s[k] = extra[k]; });
      }
      return s;
    }

    /**
     * Scan a whole surah. `wordsFor(surah, ayah)` must return the words.
     * Returns per-rule totals and the sites of the requested ayah range.
     */
    function scanSurah(surah, wordsFor, range) {
      range = range || {};
      var from = range.from || 1;
      var to = range.to || null;
      var out = { surah: surah, ayahs: 0, letters: 0, words: 0, byRule: {}, sites: [] };
      var ayah = from;
      while (true) {
        var words = wordsFor(surah, ayah);
        if (!words) break;
        if (to !== null && ayah > to) break;
        var res = scanAyah(words, { surah: surah, ayah: ayah });
        out.ayahs++;
        out.words += res.words;
        out.letters += res.letters;
        res.sites.forEach(function (s) {
          out.byRule[s.rule_id] = (out.byRule[s.rule_id] || 0) + 1;
        });
        out.sites = out.sites.concat(res.sites);
        ayah++;
        if (out.sites.length > 20000) break;      // guard for a full-Quran scan
      }
      return out;
    }

    return {
      id: 'rule-sites',
      name: 'Tajweed Rule Sites (text)',
      version: '0.1.0',
      phase: 3,
      status: 'ready',
      capabilities: ['site-detection', 'noon-sakinah', 'meem-sakinah', 'madd-tabeei',
        'qalqalah-kubra', 'ghunnah-mushaddadah', 'shadda'],
      notImplemented: ['madd-muttasil', 'madd-arid', 'ra-tafkheem', 'lam-jalalah', 'waqf-ibtida',
        'ANY audio comparison'],
      scanAyah: scanAyah,
      scanSurah: scanSurah,
      classifyAfterNoon: classifyAfterNoon,
      classifyAfterMeem: classifyAfterMeem,
      validate: function () {
        // 1:1 has shaddas on ل and ر (no ghunnah) — a good negative check.
        var one = scanAyah(['بِسْمِ', 'اللَّهِ', 'الرَّحْمَنِ', 'الرَّحِيمِ'], { surah: 1, ayah: 1 });
        var gh = one.sites.filter(function (s) { return s.rule_id === 'ghunnah_mushaddadah'; });
        if (gh.length !== 0) return '1:1 must not report a ghunnah site (its shaddas are on ل and ر)';
        var shadda = one.sites.filter(function (s) { return s.rule_id === 'shadda_gemination'; });
        if (shadda.length < 2) return 'expected 2 shadda sites in 1:1, got ' + shadda.length;
        // النَّاسِ etc: إِنَّ in 2:6 opens with a noon carrying shadda.
        var two = scanAyah(['إِنَّ', 'الَّذِينَ', 'كَفَرُواْ'], { surah: 2, ayah: 6 });
        var gh2 = two.sites.filter(function (s) { return s.rule_id === 'ghunnah_mushaddadah'; });
        if (!gh2.length) return 'expected a ghunnah site in إِنَّ';
        return true;
      }
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.STERuleSites = { create: create };
})(typeof window !== 'undefined' ? window : this);
