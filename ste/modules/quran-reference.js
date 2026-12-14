/**
 * ste/modules/quran-reference.js — the Quran reference module (Phase 1: metadata).
 *
 * WHAT IT ANSWERS IN PHASE 1
 *   - does surah N exist, and how many ayahs does it have?
 *   - is ayah N of surah S inside that surah?
 *   - what does the engine know about the edition/counting behind those numbers?
 *
 * WHAT IT DOES NOT DO YET (Phase 2)
 *   - Arabic text, word split, phoneme mapping, rule locations.
 *   Those need a licensed word-level dataset; this repository has the mushaf
 *   page data and the ayah counts, but no phonemised reference. The module says
 *   so through `capabilities` instead of pretending.
 *
 * THE NUMBERS ARE NOT TYPED BY HAND. They are generated from
 * js/quran-structure.js by tools/build_ste_reference.mjs, which fails the build
 * unless there are 114 surahs and 6236 ayahs (Kufic counting, Hafs 'an Asim).
 */
(function (root) {
  'use strict';

  function create(options) {
    options = options || {};
    var data = options.data || root.STE_REFERENCE;
    if (!data || !Array.isArray(data.surahs)) {
      throw new Error('STE reference data missing (ste/data/ste-reference.js)');
    }
    if (typeof options.makeError !== 'function') {
      throw new Error('create() needs the engine\'s makeError');
    }
    var makeError = options.makeError;

    var byNumber = {};
    var totalAyahs = 0;
    data.surahs.forEach(function (s) {
      byNumber[s.n] = s;
      totalAyahs += s.ayahs;
    });
    if (Object.keys(byNumber).length !== 114 || totalAyahs !== 6236) {
      throw makeError('invalid_engine',
        'reference data is not the Kufic 114/6236 (got ' + Object.keys(byNumber).length +
        ' surahs, ' + totalAyahs + ' ayahs)');
    }

    function isValidSurah(n) {
      return typeof n === 'number' && Object.prototype.hasOwnProperty.call(byNumber, n);
    }

    function isValidAyah(surah, ayah) {
      if (!isValidSurah(surah)) return false;
      if (typeof ayah !== 'number' || Math.floor(ayah) !== ayah) return false;
      return ayah >= 1 && ayah <= byNumber[surah].ayahs;
    }

    function getSurah(n) {
      var s = byNumber[n];
      return s ? JSON.parse(JSON.stringify(s)) : null;
    }

    function locate(surah, ayah) {
      if (!isValidAyah(surah, ayah)) {
        throw makeError('invalid_ayah', 'surah ' + surah + ' has no ayah ' + ayah);
      }
      var s = byNumber[surah];
      return {
        surah: surah,
        ayah: ayah,
        nameArabic: s.ar,
        nameBengali: s.bn,
        ayahCount: s.ayahs,
        page: s.page,
        juz: s.juz
      };
    }

    /* Every ayah key in the mushaf order — 6236 strings. Cheap enough to build
       on demand, and the test page uses it to prove the count is real. */
    function ayahKeys() {
      var out = [];
      for (var s = 1; s <= 114; s++) {
        for (var a = 1; a <= byNumber[s].ayahs; a++) out.push(s + ':' + a);
      }
      return out;
    }

    return {
      id: 'quran-reference',
      name: 'Quran Reference (metadata)',
      version: '0.1.0',
      phase: 2,
      status: 'metadata_only',
      capabilities: ['surah-metadata', 'ayah-count', 'ayah-validation'],
      notProvided: ['arabic-text', 'word-split', 'phoneme-map', 'rule-locations'],
      getAyahCount: function (n) { return isValidSurah(n) ? byNumber[n].ayahs : null; },
      getSurah: getSurah,
      isValidSurah: isValidSurah,
      isValidAyah: isValidAyah,
      locate: locate,
      ayahKeys: ayahKeys,
      summary: function () {
        return {
          surahCount: 114,
          ayahCount: totalAyahs,
          edition: data.meta.upstream,
          counting: data.meta.counting,
          source: data.meta.source,
          generatedAt: data.meta.generatedAt,
          textIncluded: false
        };
      },
      validate: function () {
        return Object.keys(byNumber).length === 114 && totalAyahs === 6236
          ? true
          : 'reference is not 114/6236';
      }
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create: create };
  } else {
    root.STEQuranReference = { create: create };
  }
})(typeof window !== 'undefined' ? window : this);
