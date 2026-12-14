# STE — Module Interfaces (Phase 1)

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
modules are shown in warning colour. A module may not claim `ready` in Phase 1.

---

## ste-core.js

```js
STE.create(options?) → engine
STE.buildReferenceCatalogue(quranStruct) → catalogue
STE.version === '0.1.0'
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
  score: null,                  // ALWAYS null in Phase 1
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

`STEQuranReference.create({ data, makeError })`

| Method | Returns |
|---|---|
| `summary()` | `{surahCount:114, ayahCount:6236, edition, counting, source, generatedAt, textIncluded:false}` |
| `getSurah(n)` | copy of `{n, ar, bn, ayahs, page, juz}` or `null` |
| `getAyahCount(n)` | number or `null` |
| `isValidSurah(n)` / `isValidAyah(s,a)` | boolean |
| `locate(s,a)` | `{surah, ayah, nameArabic, nameBengali, ayahCount, page, juz}`; throws `invalid_ayah` |
| `ayahKeys()` | 6236 strings, mushaf order |
| `notProvided` | `['arabic-text','word-split','phoneme-map','rule-locations']` |

The module refuses to construct itself unless the data is exactly 114/6236.

---

## modules/tajweed-rules.js — `STEWajweedRules`

| Method | Notes |
|---|---|
| `hasRule(id)` / `getRule(id)` / `statusOf(id)` | registry lookup |
| `list({category?, validationStatus?, method?})` | rule ids |
| `byMethod()` | `{ method: [ruleId…] }` |
| `summary()` | counts by status, by method, by category |
| `evaluate()` | **always** `{findings: [], evaluated: false, reason}` in Phase 1 |
| `setValidationStatus()` | **always throws** — promotion needs a measurement + review |

Rule record: `rule_id, rule_name, arabic_name, category, description_bn,
description_en, applicable_conditions, expected_pronunciation,
validation_method, supported_ai_features, validation_status,
expert_review_status, notes, example_ref`.

---

## modules/audio-engine.js — `STEAudioEngine`

`isAvailable()` → `false`. `describe()` → the Phase 4 contract (16 kHz, mono,
float32; outputs pcm/frames/rms/silence). `acquire(who)` / `release(who)` — the
microphone single-owner lock (`audio_busy` on conflict).

## modules/ai-adapter.js — `STEAiAdapter`

`attach(impl)` (needs `id`, `listen()`, `status()`), `detach()`,
`isAvailable()`, `listen()` → **rejects** `ai_unavailable` with the reason,
`validateResult(result)` → a string if the result contains `score`/`wrong`/
`verdict` or no `evidence` array, `status()` → the recorded SDK facts
(`@quran-lab/tajweedformer`, loader URL, 55.5 MB, web-key requirement).

The result contract a Phase 5 adapter must return is documented at the top of
the file: tokens, words, unitSpans, headStatus, evidence — and **no verdict**.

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
