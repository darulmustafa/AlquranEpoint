/* ste/data/ste-tajweed-rules.js — the tajweed rule registry (Phase 1 data).
 *
 * WHY THIS FILE LOOKS SO CAUTIOUS
 *   A tajweed rule is a claim about what a learner should have done. If we mark
 *   a rule "supported" and the audio analysis cannot actually hear it, we accuse
 *   a correct reciter. So every rule carries an HONEST status, and the status
 *   vocabulary is the one Quran Lab uses for its calibration data:
 *
 *     validated     — measured on held-out recordings, false-alarm rate known
 *     experimental  — usable signal, false-alarm rate not promised
 *     unverified    — plausible, never measured against real recitation
 *     off           — the model marks this check off for this release
 *     not_supported — nothing in the current engine can measure it
 *
 *   Phase 1 has NO audio analysis at all, so every rule here is 'unverified'
 *   or 'not_supported'. That is not pessimism, it is the truth: an engine with
 *   no microphone cannot validate a ghunnah. The statuses will change only when
 *   measurements exist, and the change will be recorded in TEST-REPORT.md.
 *
 * WHAT IS FILLED IN FROM PUBLIC, DOCUMENTED FACTS
 *   `supported_ai_features`, `validation_method` and `notes` describe what the
 *   TajweedFormer V4 documentation *says* the model has heads or rules for.
 *   That is documentation, not our own measurement — which is exactly why no
 *   rule is marked 'validated' here.
 *
 * SOURCES
 *   - Tajweed rule descriptions: standard Hafs 'an Asim teaching (the rules and
 *     their conditions are agreed; the wording is ours, in Bengali and English).
 *   - model head / calibration status wording: sdk.quranlab.ai/docs/feedback,
 *     read on 2026-12-14. Quoted so a future reader can check it.
 *
 * NOTE: this file deliberately contains no Quran text example that was typed
 * from memory. `example_ref` points at surah:ayah, and the text for it comes
 * from the reference dataset in Phase 2.
 */
(function (root) {
  'use strict';

  var RULES = [
    {
      rule_id: 'madd_tabeei',
      rule_name: 'Natural lengthening (2 counts)',
      arabic_name: 'المد الطبيعي',
      category: 'madd',
      description_bn: 'হরফে মাদ্দের পর কোনো হামযা বা সুকুন না থাকলে স্বাভাবিকভাবে ২ হারকাত পরিমাণ টেনে পড়তে হয়।',
      description_en: 'A natural prolongation of two counts when a madd letter is not followed by hamzah or sukoon.',
      applicable_conditions: ['madd letter (ا و ي) without following hamzah or sukoon', 'not at a waqf stop with a longer madd'],
      expected_pronunciation: 'two counts (harakat)',
      validation_method: 'timing',
      supported_ai_features: ['timing_log_probs'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'Timing is measurable in principle: the SDK measures how long a long vowel is held against the median short-vowel span of the take. No threshold has been fitted for STE yet.',
      example_ref: '1:2'
    },
    {
      rule_id: 'madd_muttasil',
      rule_name: 'Connected lengthening (4-5 counts)',
      arabic_name: 'المد المتصل',
      category: 'madd',
      description_bn: 'একই শব্দে মাদ্দের হরফের পরে হামযা এলে ৪-৫ হারকাত টেনে পড়তে হয়।',
      description_en: 'Obligatory lengthening of 4-5 counts when hamzah follows a madd letter in the same word.',
      applicable_conditions: ['madd letter and hamzah in the same word', 'not a waqf stop'],
      expected_pronunciation: 'four to five counts',
      validation_method: 'timing',
      supported_ai_features: ['timing_log_probs'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'Quran Lab documentation names muttasil the weakest lengthening class. A weak signal must not be presented as a finding.',
      example_ref: '2:6'
    },
    {
      rule_id: 'madd_arid_lissukoon',
      rule_name: 'Lengthening for the stop (2-6 counts)',
      arabic_name: 'المد العارض للسكون',
      category: 'madd',
      description_bn: 'ওয়াকফের কারণে শেষ হরফে সুকুন এলে ২ থেকে ৬ হারকাত পর্যন্ত টানা যায়।',
      description_en: 'Lengthening at a waqf stop when the final letter takes a sukoon; two to six counts are permitted.',
      applicable_conditions: ['the reciter stops at the word', 'the letter before the stop is a madd letter'],
      expected_pronunciation: 'two, four or six counts',
      validation_method: 'timing',
      supported_ai_features: ['timing_log_probs', 'boundary'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'Requires knowing where the reciter intended to stop; the boundary head is needed to locate the stop.',
      example_ref: '1:7'
    },
    {
      rule_id: 'ghunnah_mushaddadah',
      rule_name: 'Ghunnah of noon/meem with shadda',
      arabic_name: 'الغنة المشددة',
      category: 'ghunnah',
      description_bn: 'শদ্দাযুক্ত নূন বা মীমে ২ হারকাত পরিমাণ গুন্নাহ (নাকের Resononce) করতে হয়।',
      description_en: 'A nasal hum of about two counts on a noon or meem carrying shadda.',
      applicable_conditions: ['noon or meem with shadda'],
      expected_pronunciation: 'nasal resonance, about two counts',
      validation_method: 'attribute_head',
      supported_ai_features: ['attr_ghunna'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'The SDK exposes attr_ghunna, but the release documentation says it has NO validated thresholds: treat as a raw signal only.',
      example_ref: '1:7'
    },
    {
      rule_id: 'noon_sakinah_izhar',
      rule_name: 'Clear pronunciation of noon sakinah',
      arabic_name: 'الإظهار',
      category: 'noon_sakinah',
      description_bn: 'নূন সাকিন বা তানভীনের পরে হালকির ৬ হরফ এলে গুন্নাহ ছাড়া স্পষ্টভাবে পড়তে হয়।',
      description_en: 'Noon sakinah or tanween followed by one of the six throat letters is pronounced clearly, without ghunnah.',
      applicable_conditions: ['noon sakinah or tanween', 'next letter is one of ء ه ع ح غ خ'],
      expected_pronunciation: 'clear noon, no nasal hum',
      validation_method: 'phoneme_sequence',
      supported_ai_features: ['log_probs', 'attr_ghunna'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'Needs a phoneme-accurate reference for the ayah (Phase 2) before it can be attempted.',
      example_ref: '1:7'
    },
    {
      rule_id: 'noon_sakinah_idgham',
      rule_name: 'Merging of noon sakinah',
      arabic_name: 'الإدغام',
      category: 'noon_sakinah',
      description_bn: 'নূন সাকিন বা তানভীনের পরে ي ر م ل و ن এলে নূন মিশে যায়; কিছু ক্ষেত্রে গুন্নাহসহ, কিছু ক্ষেত্রে ছাড়া।',
      description_en: 'Noon sakinah or tanween merges into a following ي ر م ل و ن, with ghunnah in four of the six.',
      applicable_conditions: ['noon sakinah or tanween', 'next letter is one of ي ر م ل و ن'],
      expected_pronunciation: 'merged letter, ghunnah where required',
      validation_method: 'phoneme_sequence',
      supported_ai_features: ['log_probs', 'gem', 'attr_ghunna'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'Separating idgham-with-ghunnah from idgham-without is a gemination question as much as a phoneme one.',
      example_ref: '1:7'
    },
    {
      rule_id: 'noon_sakinah_ikhfa',
      rule_name: 'Concealment of noon sakinah',
      arabic_name: 'الإخفاء',
      category: 'noon_sakinah',
      description_bn: 'নূন সাকিন বা তানভীনের পরে ১৫টি হরফ এলে নূন আধা-গোপন অবস্থায় গুন্নাহসহ পড়তে হয়।',
      description_en: 'Noon sakinah or tanween followed by one of fifteen letters is concealed with ghunnah.',
      applicable_conditions: ['noon sakinah or tanween', 'next letter is one of the fifteen ikhfa letters'],
      expected_pronunciation: 'concealed noon with nasal hum',
      validation_method: 'phoneme_sequence',
      supported_ai_features: ['log_probs', 'attr_ghunna'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'The model has a dedicated ikhfa nasal token, which makes this the most promising rule to measure first — but promising is not measured.',
      example_ref: '1:7'
    },
    {
      rule_id: 'noon_sakinah_iqlab',
      rule_name: 'Conversion of noon sakinah to meem',
      arabic_name: 'الإقلاب',
      category: 'noon_sakinah',
      description_bn: 'নূন সাকিন বা তানভীনের পরে বা (ب) এলে নূন বদলে মীম হয়ে গুন্নাহসহ পড়া হয়।',
      description_en: 'Noon sakinah or tanween followed by ب becomes a meem with ghunnah.',
      applicable_conditions: ['noon sakinah or tanween', 'next letter is ب'],
      expected_pronunciation: 'meem with two counts of ghunnah',
      validation_method: 'phoneme_sequence',
      supported_ai_features: ['log_probs', 'attr_ghunna'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: '',
      example_ref: '1:7'
    },
    {
      rule_id: 'meem_sakinah_ikhfa',
      rule_name: 'Concealment of meem sakinah',
      arabic_name: 'إخفاء الميم',
      category: 'meem_sakinah',
      description_bn: 'মীম সাকিনের পরে বা (ب) এলে মীম গোপনভাবে গুন্নাহসহ পড়তে হয়।',
      description_en: 'Meem sakinah followed by ب is concealed with ghunnah.',
      applicable_conditions: ['meem sakinah', 'next letter is ب'],
      expected_pronunciation: 'concealed meem with ghunnah',
      validation_method: 'phoneme_sequence',
      supported_ai_features: ['log_probs', 'attr_ghunna'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: '',
      example_ref: '1:7'
    },
    {
      rule_id: 'meem_sakinah_izhar',
      rule_name: 'Clear articulation of meem sakinah',
      arabic_name: 'إظهار الميم',
      category: 'meem_sakinah',
      description_bn: 'মীম সাকিনের পরে م ও ب ছাড়া অন্য কোনো হরফ এলে মীম স্পষ্টভাবে পড়তে হয়, গুন্নাহ ছাড়া।',
      description_en:
        'A meem sakinah followed by any letter except م or ب is pronounced clearly, without ghunnah.',
      applicable_conditions: ['meem sakinah', 'next letter is neither م nor ب'],
      expected_pronunciation: 'clear meem, no ghunnah',
      validation_method: 'phoneme_sequence',
      supported_ai_features: ['log_probs', 'attr_ghunna'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes:
        'Added in Phase 3: the text scanner already finds these sites (6400 in the mushaf), but the registry had no entry, so an engine-level rule filter would have silently dropped a rule that is actually implemented in the text.',
      example_ref: '1:2'
    },
    {
      rule_id: 'meem_sakinah_idgham',
      rule_name: 'Merging of meem sakinah',
      arabic_name: 'إدغام الميم',
      category: 'meem_sakinah',
      description_bn: 'মীম সাকিনের পরে মীম এলে দুটি মীম মিলে গুন্নাহসহ একটি মীম হয়।',
      description_en: 'Meem sakinah followed by meem merges into one meem with ghunnah.',
      applicable_conditions: ['meem sakinah', 'next letter is م'],
      expected_pronunciation: 'one meem with two counts of ghunnah',
      validation_method: 'phoneme_sequence',
      supported_ai_features: ['log_probs', 'gem', 'attr_ghunna'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: '',
      example_ref: '1:7'
    },
    {
      rule_id: 'qalqalah_sughra',
      rule_name: 'Minor qalqalah',
      arabic_name: 'القلقلة الصغرى',
      category: 'qalqalah',
      description_bn: 'ق ط ب ج د হরফে সুকুন থাকলে হালকা কম্পন (ক্বালক্বালা) করতে হয়।',
      description_en: 'A light echo on ق ط ب ج د carrying sukoon inside a word.',
      applicable_conditions: ['one of ق ط ب ج د', 'sukoon, not at a waqf stop'],
      expected_pronunciation: 'light echo, no added vowel',
      validation_method: 'attribute_head',
      supported_ai_features: ['attr_qalqalah'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'The SDK exposes attr_qalqalah, but this release marks qalqalah EXPERIMENTAL — usable signal, false-alarm rate not promised.',
      example_ref: '1:7'
    },
    {
      rule_id: 'qalqalah_kubra',
      rule_name: 'Major qalqalah',
      arabic_name: 'القلقلة الكبرى',
      category: 'qalqalah',
      description_bn: 'ওয়াকফের কারণে ق ط ب ج د হরফে সুকুন এলে জোরালো কম্পন করতে হয়।',
      description_en: 'A stronger echo when a waqf stop puts a sukoon on ق ط ب ج د.',
      applicable_conditions: ['one of ق ط ب ج د', 'at a waqf stop'],
      expected_pronunciation: 'stronger echo',
      validation_method: 'attribute_head',
      supported_ai_features: ['attr_qalqalah', 'boundary'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'Same experimental caveat as qalqalah_sughra, plus it needs the stop to be located.',
      example_ref: '1:7'
    },
    {
      rule_id: 'tafkheem_ra',
      rule_name: 'Heavy or light ra',
      arabic_name: 'تفخيم وترقيق الراء',
      category: 'tafkheem',
      description_bn: 'রার অবস্থান অনুযায়ী কখনো ভারী (তাফখীম), কখনো হালকা (তারকীক) পড়তে হয়।',
      description_en: 'Ra is pronounced heavy or light depending on its vowel and context.',
      applicable_conditions: ['ra with fatha, damma or a heavy context', 'ra with kasra in a light context'],
      expected_pronunciation: 'heavy or light as the context requires',
      validation_method: 'attribute_head',
      supported_ai_features: ['attr_tafkheem'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'The release documentation says attr_tafkheem has no validated thresholds.',
      example_ref: '1:7'
    },
    {
      rule_id: 'lam_jalalah_tafkheem',
      rule_name: 'Heavy lam of the divine name',
      arabic_name: 'تفخيم لام لفظ الجلالة',
      category: 'tafkheem',
      description_bn: 'আল্লাহ্ शब्दের লাম আগের হরফের হরকত অনুযায়ী ভারী বা হালকা হয়।',
      description_en: 'The lam of the divine name is heavy after fatha or damma and light after kasra.',
      applicable_conditions: ['the word لله / الله', 'preceded by fatha or damma → heavy; kasra → light'],
      expected_pronunciation: 'heavy or light as required',
      validation_method: 'attribute_head',
      supported_ai_features: ['attr_tafkheem'],
      validation_status: 'not_supported',
      expert_review_status: 'none',
      notes: 'Documentation does not claim a per-word lam-jalalah head. Needs the Phase 2 word reference to even locate the word.',
      example_ref: '1:2'
    },
    {
      rule_id: 'shadda_gemination',
      rule_name: 'Holding a doubled letter',
      arabic_name: 'التضعيف',
      category: 'shadda',
      description_bn: 'শদ্দাযুক্ত হরফ দ্বিগুণ হয়ে যায়: প্রথমটি সুকুনের মতো, দ্বিতীয়টি হরকতসহ।',
      description_en: 'A letter with shadda is doubled: the first part closed, the second carrying the vowel.',
      applicable_conditions: ['any letter with shadda'],
      expected_pronunciation: 'a measurably longer closure than a single letter',
      validation_method: 'attribute_head',
      supported_ai_features: ['gem'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'The SDK exposes gem, but this release marks gemination OFF in its calibration. Off means off: it must not produce a finding.',
      example_ref: '1:1'
    },
    {
      rule_id: 'waqf_ibtida',
      rule_name: 'Stopping and starting in the right place',
      arabic_name: 'الوقف والابتداء',
      category: 'waqf',
      description_bn: 'অর্থ ঠিক রাখতে যেখানে থামা যায় সেখানে থামা, আর যেখানে থামলে অর্থ বদলে যায় সেখানে না থামা।',
      description_en: 'Stopping and starting where the meaning allows, and not where it changes.',
      applicable_conditions: ['a stop inside an ayah'],
      expected_pronunciation: 'pause at a permitted place',
      validation_method: 'none',
      supported_ai_features: [],
      validation_status: 'not_supported',
      expert_review_status: 'none',
      notes: 'This is a meaning decision, not an audio measurement. Nothing in the current engine can judge it, and it must not be guessed.',
      example_ref: '1:7'
    },
    {
      rule_id: 'harakat_length',
      rule_name: 'Length of a short vowel',
      arabic_name: 'مقدار الحركة',
      category: 'timing',
      description_bn: 'প্রতিটি ছোট হরকতের পরিমাণ প্রায় এক আলিফের সমান হওয়া উচিত।',
      description_en: 'Each short vowel should be held for about one unit, consistently within the recitation.',
      applicable_conditions: ['any short vowel'],
      expected_pronunciation: 'one unit, consistent',
      validation_method: 'timing',
      supported_ai_features: ['timing_log_probs'],
      validation_status: 'unverified',
      expert_review_status: 'none',
      notes: 'This rule is the FOUNDATION of every timing rule: the SDK measures long vowels against the median short-vowel span, so an unstable short vowel destabilises the rest.',
      example_ref: '1:1'
    }
  ];

  var BY_ID = {};
  RULES.forEach(function (r) { BY_ID[r.rule_id] = r; });

  var REGISTRY = {
    meta: {
      name: 'STE tajweed rule registry',
      phase: 1,
      version: '0.1.0',
      ruleCount: RULES.length,
      statusVocabulary: ['validated', 'experimental', 'unverified', 'off', 'not_supported'],
      validationNote: 'No rule is "validated" in Phase 1: an engine with no audio analysis cannot measure anything. Statuses change only with measurements, recorded in docs/TEST-REPORT.md.',
      modelReference: 'TajweedFormer V4 head and calibration vocabulary (sdk.quranlab.ai/docs/feedback), read 2026-12-14',
      textNote: 'example_ref names surah:ayah; the Arabic text itself comes from the Phase 2 reference dataset.'
    },
    rules: RULES
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = REGISTRY;
  } else {
    root.STE_TAJWEED_RULES = REGISTRY;
  }
})(typeof window !== 'undefined' ? window : this);
