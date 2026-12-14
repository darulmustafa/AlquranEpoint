# STE — Module Interfaces (Phase 3)

Every module is a factory: `Module.create(options) → moduleObject`. `options`
always accepts `makeError` (the core's `SteError`) so failures carry a code.

A module that the core registers must expose at least:

```js
{
  id: 'kebab-case',          // required, unique
  name: 'Human name',
  version: '0.1.0',
  phase: 4,                  // which build phase makes it real
  status: 'not_implemented' | 'metadata_only' | 'registry_only' | 'partial' | 'ready',
  capabilities: ['...'],     // what it can do TODAY
  notImplemented?: ['...'],  // what it cannot (the test page shows this)
  validate?: () => true | 'reason it is broken'
}
```

`status` is not decoration: the test page renders it, and `not_implemented`
modules are shown in warning colour. A module claims `ready` only when a test in
`ste/test/` proves what it claims.

---

## ste-core.js

```js
STE.create(options?) → engine
STE.buildReferenceCatalogue(quranStruct) → catalogue
STE.version === '0.2.0'
STE.ObservationStatus / ObservationSource / RuleValidation / ErrorCode
```

`options.catalogue` — the validated Quran catalogue; when present, surah/ayah
numbers are checked on `startSession()` and on every `addObservation()`.

### engine

| Method | Behaviour |
|---|---|
| `status()` | name, version, phase, reference counts, modules, current session, what is missing |
| `registerModule(mod)` | validates shape + id + `mod.validate()`; refuses duplicates; refuses after `closeRegistration()` |
| `getModule(id)` | a **copy** of the record, or `null` |
| `getModules()` | copies of all records |
| `setModuleStatus(id, status)` | the only way to change a status; emits `module:status` |
| `closeRegistration()` | no further modules; emits `engine:registration_closed` |
| `on(event, fn)` | returns an unsubscribe function |
| `startSession({surah, ayah, ayahEnd?, demo?})` | validates the place; one session at a time |
| `addObservation(obs)` | validates status/source/place/confidence/evidence (see below) |
| `finishSession(note?)` | closes, returns the report; a second call throws `session_closed` |
| `getActiveSession()` | a copy, or `null` |
| `resetSession()` | discards the session, returns the id it dropped |
| `analyseText(surah, ayah)` | rule sites in the TEXT of an ayah; needs the `ayah-store` and `rule-sites` modules; throws `module_not_found` / `invalid_surah` / `invalid_ayah` |

### analyseText() result

```js
{
  surah, ayah, words: 4, letters: 19,
  sites: [ { ruleId, ruleStatus, surah, ayah, wordIndex, wordText, letter,
             reason, source: 'rule_engine', textOnly: true, audio: null } ],
  droppedNotSupported: [],       // rules whose registry status is not_supported
  countsByRule: { madd_tabeei: 1, … },
  isAudioEvidence: false,
  note: 'Text sites only: no recitation was heard, so none of these is a judgement.'
}
```

`analyseText()` is the **only** way text reaches the engine. It never adds an
observation; a caller that wants to record a site as context must call
`addObservation()` with `status: 'uncertain'`, and the evidence policy will still
refuse `possible_issue` (no time span). Tested in `reference.test.js` §8.

Events: `module:registered` · `module:status` · `engine:registration_closed` ·
`session:started` · `session:finished` · `session:reset` · `observation:added` ·
`listener_error`.

A listener that throws does **not** break the session; the failure is reported as
a `listener_error` event. (Tested.)

### observation shape accepted by addObservation()

```js
{
  status: 'match' | 'uncertain' | 'possible_issue',   // required
  source: 'ai_model' | 'rule_engine' | 'manual',      // default 'manual'
  surah?, ayah?,                                      // default: the session's
  wordIndex?, phonemeIndex?,
  ruleId?,                                            // checked against the registry
  confidence?,                                        // 0..1, a number
  audio?: { fromMs, toMs, clipRef? },
  explanation?,
  evidence?: [ { source, ruleId, wordIndex|phonemeIndex, fromMs, toMs,
                 confidence?, head?, metric?, value? } ]
}
```

For `possible_issue` the evidence rules in ARCHITECTURE.md §4 apply, and
`manual`-only evidence is refused.

### report shape

```js
{
  reportVersion: 1,
  engine: { name, version },
  session: { id, surah, ayah, ayahEnd, startedAt, endedAt, durationMs, demo, note },
  score: null,                  // ALWAYS null (no reviewed scoring model)
  scoreStatus: 'not_available',
  scoreReason: '...',
  summary: { observations, byStatus, bySource, byRule },
  observations: [ ... ],
  modules: [ ... ],
  limitations: [ '...' ]        // must be shown by any UI
}
```

---

## modules/quran-reference.js — `STEQuranReference`

`STEQuranReference.create({ data, makeError, store?, ruleSites? })`

`store` is a `STEAyahStore` and `ruleSites` a `STERuleSites`. Both are optional:
without them the module degrades to metadata-only and reports `metadata_only` /
`hasText: false` instead of throwing.

| Method | Returns |
|---|---|
| `summary()` | `{surahCount, ayahCount, edition, counting, source, generatedAt, textIncluded, wordCount, textSource, ruleSitesIncluded}` |
| `getSurah(n)` | copy of `{n, ar, bn, ayahs, page, juz}` or `null` |
| `getAyahCount(n)` | number or `null` |
| `isValidSurah(n)` / `isValidAyah(s,a)` | boolean |
| `locate(s,a)` | `{surah, ayah, nameArabic, nameBengali, ayahCount, page, juz, words}`; throws `invalid_ayah` |
| `words(s,a)` | array of the ayah's words in mushaf order, or `null` |
| `text(s,a)` | the ayah as one space-joined string, or `null` |
| `ruleSites(s,a)` | `{ayah, words, letters, sites[]}` or `null` |
| `ayahKeys()` | 6236 strings, mushaf order |
| `status` | `metadata_only` · `text_only` · `text_and_rule_sites` |
| `notProvided` | always includes `phoneme-ids`, `audio-timing`, `performed-tajweed` |

The module refuses to construct itself unless the data is exactly 114/6236, and
`validate()` also checks 77448 words when a store is attached.

---

## modules/arabic-text.js — `STEArabicText`

| Method | Returns |
|---|---|
| `segments(word)` | `[{ letter, marks, harakah, tanween, saakin, shadda, raw, index, baseLetter, isMaddLetter, isGhunnahLetter, isQalqalahLetter, isThroatLetter, isIdghamLetter, isIkhfaLetter, voweled }]` |
| `stripMarks(text)` | the letters only |
| `joinAcrossBoundary(prev, next)` | the joined view the noon/meem rules need |
| `tables` | `{ madd, ghunnah, qalqalah, throat, idgham, ikhfa }` — the documented letter lists |
| `validate()` | `true` or a reason string |

This module **never** decides that a rule applies; it only reports what each
letter carries. It declares `audio-alignment` in `notImplemented`.

---

## modules/ayah-store.js — `STEAyahStore`

`STEAyahStore.create({ data })` where `data` is `window.STE_WORDS`.

| Method | Returns |
|---|---|
| `words(s, a)` | a **copy** of the ayah's words, or `null` |
| `hasAyah(s, a)` | boolean |
| `wordCount(s, a)` | number or `null` |
| `ayahCount()` / `totalWords()` | 6236 / 77448 |
| `meta()` | a copy of the generated metadata (source, tashkeel counts) |
| `validate()` | `true` or a reason string; throws `invalid_engine` if the data is not 6236 ayahs |

---

## modules/rule-sites.js — `STERuleSites`

`STERuleSites.create({ arabic })`

| Method | Returns |
|---|---|
| `scanAyah(words, {surah, ayah})` | `{ayah, words, letters, sites[]}` |
| `scanSurah(surah, wordsFor, {from,to})` | per-rule totals; stops at 20 000 sites |
| `classifyAfterNoon(seg)` / `classifyAfterMeem(seg)` | the rule that follows, or `null` |
| `validate()` | `true` or a reason string |

Site shape: `{ rule_id, surah, ayah, wordIndex, letterIndexInWord, wordText,
letter, reason, audio: null, source: 'rule_engine', textOnly: true, … }`

Rules detected (11): `noon_sakinah_izhar|idgham|ikhfa|iqlab`,
`meem_sakinah_izhar|idgham|ikhfa`, `madd_tabeei`, `qalqalah_kubra`,
`ghunnah_mushaddadah`, `shadda_gemination`.

`notImplemented`: `madd-muttasil`, `madd-arid`, `ra-tafkheem`, `lam-jalalah`,
`waqf-ibtida`, `ANY audio comparison`.

---

## modules/tajweed-rules.js — `STETajweedRules`

| Method | Notes |
|---|---|
| `hasRule(id)` / `getRule(id)` / `statusOf(id)` | registry lookup |
| `list({category?, validationStatus?, method?})` | rule ids |
| `byMethod()` | `{ method: [ruleId…] }` |
| `summary()` | counts by status, by method, by category |
| `evaluate()` | **always** `{findings: [], evaluated: false, reason}` — there is no audio |
| `setValidationStatus()` | **always throws** — promotion needs a measurement + review |

Rule record: `rule_id, rule_name, arabic_name, category, description_bn,
description_en, applicable_conditions, expected_pronunciation,
validation_method, supported_ai_features, validation_status,
expert_review_status, notes, example_ref`.

---

## modules/audio-dsp.js — `STEAudioDsp` (Phase 4, pure functions)

| Function | Behaviour |
|---|---|
| `resample(input, fromHz, toHz, opts?)` | 41-tap Hamming-windowed sinc low-pass, then linear read; output length `round(n · toHz/fromHz)` |
| `designLowPass(cutoff, taps)` / `applyFir(input, taps)` | the filter, exposed so it can be tested alone |
| `frames(samples, size, hop?)` | fixed frames, last one zero-padded |
| `rms(frame)` / `dbFromRms(v)` / `isSilent(frame, threshold?)` | level |
| `createVad(opts?)` | `push(frame\|rms)` → `{ speaking, aboveThreshold, level, db, noiseFloor, threshold, frameIndex }`; `threshold()`, `noiseFloor()`, `stats()`, `reset()` |

The VAD floor adapts only on frames that are **not** speech, so a reciter cannot
train the gate to ignore them. It is a level gate, not a speech detector — its own
header says so, and a test asserts the known limit.

## modules/audio-engine.js — `STEAudioEngine` (Phase 4, capture)

`create({ makeError, dsp, env?, mediaDevices?, AudioContext? })` — the last three
are injection points so the pipeline can be tested without a microphone.

| Method | Behaviour |
|---|---|
| `isAvailable()` | true only with `getUserMedia` + `AudioContext` |
| `start(opts)` | `{ onFrame, onLevel, frameMs=40, maxMs=120000 }` → `{ sampleRateIn, sampleRateOut:16000, frameMs, frameSize, startedAt }` |
| `stop(reason?)` | `{ durationMs, audioMs, sampleRateIn, pcmLength, frames, speechFrames, speechRatio, peak, pcm, vad }` |
| `captureStatus()` | `{ available, owner, capturing, device, frameMs }` |
| `describe()` | the contract, plus what is still not done |
| `acquire(who)` / `release(who)` — the
microphone single-owner lock (`audio_busy` on conflict).

## modules/ai-adapter.js — `STEAiAdapter` (+ `STEAiAdapter.createQuranLabAdapter`)

`createQuranLabAdapter({ QuranLab, key })` is the real TajweedFormer V4 adapter.
It is inert until a page supplies both, and then:

| Method | Behaviour |
|---|---|
| `load()` | `TajweedClient.create({key})` → `client.model()`; returns `{ loaded, tokens, calibration, hasReference, sampleClips }`. Never silently downloads: the caller decides. |
| `listen({ endOnSilenceMs, onChunk, stream?, recited? })` | iterates `session.chunks`; each chunk becomes `{ model, text, isFinal, settledCount, tokens[], words[], evidence[] }`. When `recited: {surah, ayah, ayahEnd}` is given, `session.reportRecited` is called at the end; with no ayah known, nothing is reported (never a guessed range) |
| `prefetch(progress?)` | `client.prefetch()` at first launch; returns `{supported}` |
| `diagnose()` | `client.diagnose()` verbatim: key accepted, config freshness, model verification, SDK version, microphone |
| `reference(surah, ayah)` | the model's own expected units, or `null` when not fetched |
| `status()` | `{ sdkPresent, keyPresent, loaded, calibration }` |

Verified against `sdk.quranlab.ai/docs/quickstart/web` and `/docs/feedback` on
2026-12-14. **Calibration is read at runtime** and never copied into source;
tokens carry `firstMs`/`peakMs`/`lastMs` in milliseconds; `decoded.settled` is a
**count**, not a boolean.

## modules/ai-adapter.js (seam)

`attach(impl)` (needs `id`, `listen()`, `status()`), `detach()`,
`isAvailable()`, `listen()` → **rejects** `ai_unavailable` with the reason,
`validateResult(result)` → a string if the result contains `score`/`wrong`/
`verdict` or no `evidence` array, `status()` → the recorded SDK facts
(`@quran-lab/tajweedformer`, loader URL, 55.5 MB, web-key requirement).

The result contract a Phase 5 adapter must return is documented at the top of
the file: tokens, words, unitSpans, headStatus, evidence — and **no verdict**.

## modules/ctc-forward.js — `STECtc` (Phase 6, pure functions)

| Function | Behaviour |
|---|---|
| `logSumExp(values)` | stable log-sum-exp |
| `logProb(frames, sequence, opts?)` | the CTC forward algorithm; `-Infinity` when impossible; **throws** when the sequence contains the blank |
| `logLikelihoodRatio(frames, expected, alternatives, opts?)` | `{ expected, best, bestSequence, llr }`; `llr = log P(best alt) − log P(expected)` |
| `fuse(llrMain, llrEarly, fusion)` | `clip(a·main + (1−a)·early)`; `null` without a weight |
| `decide(fused, threshold, status)` | `{ exceeds, margin, measured, status, reason }`; `off` is never compared, `unverified` is never `measured` |

Verified against brute force: `ste/test/ctc.test.js` enumerates every alignment
for small cases and requires agreement to 1e-9.

## modules/evidence-engine.js — `STEEvidenceEngine`

`create({ ctc, calibration?, reference?, makeError? })`

| Method | Returns |
|---|---|
| `measurePlace(input)` | one evidence item, or `{ skipped: reason }` |
| `thresholdFor(context, class, set?)` | `{ threshold, status, context, class, set }` or `null` |
| `fusionFor(context)` | `{ a, clip }` or `null` |
| `classesFor(context)` | the classes the calibration describes |
| `summary()` | model id, token hash, threshold sets, per-class status |
| `setCalibration(cal)` / `setReference(ref)` | attach after load |

`measurePlace` input: `{ surah, ayah, wordIndex, unitIndex, class, expected,
alternatives, heads: { log_probs, inter1_log_probs }, finished, thresholdSet?,
fromMs?, toMs? }`.

It refuses: an unfinished take, an unknown class, no expected sequence, no
described alternative, a missing fused head, and it returns `null` thresholds
rather than defaults. It **never** creates an observation.

## modules/timing-engine.js — `STETimingEngine`

`describe()` → the measurement contract (unit = the take's median short-vowel
span). `compare()` → `{measured: false, ratio: null, reason}`.

## modules/evaluation-engine.js — `STEEvaluationEngine`

`evaluate(session, observations)` → `{evaluated, score: null, scoreStatus,
scoreReason, byRule, byPlace, byVerdict, confirmed: 0, confirmedReason, place}`.
`verdictFor(obs)` → `note | unverified | likely` (never `confirmed`).

## modules/feedback-engine.js — `STEFeedbackEngine`

`build(evaluation, session, observations)` → `{summary, lines[], nextStep,
limitations[], verdictText, statusText}`. Bengali. Each line carries the rule's
validation status text, so "unverified" is always visible next to the finding.
