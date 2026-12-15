# STE — Architecture (Phase 9)

Salamot Tajweed Engine, short **STE**, v0.5.0. A hybrid engine that will read a
learner's recitation and explain it the way a tajweed teacher would. This
document describes what exists **today**, not what is planned.

> **Status in one line:** the engine holds the whole Quran as text, says *where a
> tajweed rule applies in that text* (92 145 sites), records the microphone at
> 16 kHz mono with a silence gate, and can load TajweedFormer V4 when a Quran Lab
> key is supplied — but it still turns none of that into a tajweed judgement, and
> `score` is still `null`.

---

## 1. The one rule everything is built around

> A wrong accusation against a correct reciter is worse than no feedback at all.

Every design decision below follows from that sentence. Concretely:

- The engine never computes a score. `score` is `null` and `scoreStatus` is
  `not_available`, because no expert-reviewed scoring model exists.
- A finding (`possible_issue`) is refused unless it carries *measured* evidence
  with a rule, a place in the ayah, and a span of audio time.
- A rule whose own status is `unverified` cannot produce a "likely" verdict, and
  nothing can produce a "confirmed" verdict before Phase 8.
- A model is allowed to report only what it heard. It may not return a score or
  a verdict — the adapter rejects such a result by inspection.

---

## 2. Layers

```
  [ learner speaks ]
          │
          ▼
  Audio DSP .............. RESAMPLE + FRAMES + GATE (4) · ste/modules/audio-dsp.js
          │                 16 kHz mono, 40 ms, adaptive silence gate
          │
          ▼
  Audio Engine ........... CAPTURE + OWNERSHIP (4)     · ste/modules/audio-engine.js
          │                 one microphone owner, pcm retained
          │
          ▼
  AI Model Adapter ....... WIRED, NEEDS A KEY (5)      · ste/modules/ai-adapter.js
          │                 documented SDK surface; refuses without key
          ▼
  Quran Reference ........ METADATA + TEXT (Phase 2)   · ste/modules/quran-reference.js
          │                 114 surahs · 6236 ayahs · 77448 words
          │
          ▼
  Arabic Text ............ LETTERS + HARAKAT (Phase 2) · ste/modules/arabic-text.js
          │                 segmentation, letter classes, no judgement
          │
          ▼
  Ayah Store ............. 6236 AYAHS OF WORDS (Phase 2) · ste/modules/ayah-store.js
          │
          ▼
  Rule Sites ............. TEXT SITES, NO AUDIO (Phase 3) · ste/modules/rule-sites.js
          │                 11 rules · 92145 sites · textOnly
          ▼
  Tajweed Rules .......... REGISTRY ONLY (Phase 3)     · ste/modules/tajweed-rules.js
          │                 18 rules · honest statuses
          │
          ▼
  Evidence Engine ........ CTC FORWARD + FUSION (6)    · ste/modules/evidence-engine.js
          │                 ratio, threshold, status — never a verdict
          │                 ste/modules/ctc-forward.js
          ▼
  Timing Engine .......... MEDIANS + COUNTS (Phase 7)  · ste/modules/timing-engine.js
          │
          ▼
  Evaluation Engine ...... GROUPS + STRENGTH, NO SCORE (8) · ste/modules/evaluation-engine.js
          │
          ▼
  Feedback Engine ........ BENGALI TEXT + LIMITS (Phase 9) · ste/modules/feedback-engine.js
          │
          ▼
  Core ................... SESSIONS · OBSERVATIONS · EVIDENCE · REPORTS · EVENTS
                            ste/ste-core.js
```

The core is at the centre, not at the top: every module reports *into* it, and
the core decides what may be kept. A module cannot write into a report directly.

---

## 3. Files

| File | Phase | What it really does today |
|---|---|---|
| `ste/ste-core.js` | 1 | engine, modules, events, sessions, observation validation, reports, `analyseText()` |
| `ste/data/ste-reference.js` | 2 | **generated** surah metadata + ayah counts (114 / 6236) |
| `ste/data/ste-words.js` | 2 | **generated** all 77448 words of the Quran, by ayah, full tashkeel |
| `ste/data/ste-words-index.js` | 2 | **generated** per-surah ayah/word counts |
| `ste/data/ste-tajweed-rules.js` | 3 | 18 tajweed rules with honest validation status |
| `ste/modules/quran-reference.js` | 2 | surah/ayah lookup, words, rule sites |
| `ste/modules/arabic-text.js` | 2 | letter/harakah segmentation and letter classes |
| `ste/modules/ayah-store.js` | 2 | words by ayah, counts, refusal to hand out live data |
| `ste/modules/rule-sites.js` | 3 | text-only site detection for 11 rules |
| `ste/modules/tajweed-rules.js` | 3 | rule lookup, status, refusal to promote |
| `ste/modules/audio-dsp.js` | 4 | resample, frames, rms, adaptive silence gate (pure) |
| `ste/modules/audio-engine.js` | 4 | real capture, microphone single-owner lock, PCM retention |
| `ste/modules/ai-adapter.js` | 5 | adapter seam + the real Quran Lab adapter, model not switched on |
| `ste/modules/timing-engine.js` | 7 | stub + the measurement contract |
| `ste/modules/evaluation-engine.js` | 8 | grouping and weak verdicts, no score |
| `ste/modules/feedback-engine.js` | 9 | Bengali feedback that admits what is unverified |
| `ste/ste-test.html` | 1 | separate test page, separate from the app |
| `ste/test/core.test.js` | 1 | 140 automated checks, plain Node |
| `ste/test/reference.test.js` | 2 | 91 checks on the words and the rule sites |
| `ste/test/audio.test.js` | 4 | 56 checks on the capture pipeline (browser faked) |
| `ste/test/ai.test.js` | 5 | 41 checks on the model adapter (SDK faked) |

The engine is dependency-free and works on `file://` (no fetch, no CORS, no
build step) because `ste-test.html` loads it with plain `<script>` tags.

---

## 3a. The text pipeline, and why it is not a finding

```
data/quran/pages/*.json  (QCF4, already in this repo)
        │  tools/build_ste_words.mjs — aborts unless 604 pages, 6236 ayahs,
        │  77448 words, and positions 1..n inside every ayah
        ▼
ste/data/ste-words.js    { ayahs: { "2:6": ["إِنَّ", …] }, meta }
        │
        ▼
arabic-text.js           ب + kasra → a segment with harakah, saakin, shadda,
        │                tanween, and its class (madd / ghunnah / qalqalah /
        │                throat / idgham / ikhfa). No judgement here.
        ▼
rule-sites.js            scans one ayah and reports SITES:
        │                { rule_id, wordIndex, wordText, letter, reason,
        │                  textOnly: true, audio: null, source: 'rule_engine' }
        ▼
ste-core.js analyseText() drops sites whose rule is not_supported, attaches
                          the registry status, and returns them as TEXT.
```

A site answers *"does this rule apply at this place in the printed ayah?"*
It does **not** answer *"did this reciter perform it?"* — nothing has been
heard. The difference is enforced, not just documented:

- a site has no `fromMs`/`toMs`, so the evidence policy refuses it as evidence;
- `analyseText()` returns `isAudioEvidence: false`;
- a test builds a `possible_issue` from a real text site and asserts the engine
  answers `insufficient_evidence`.

## 4. The evidence policy (the core's most important code)

`addObservation()` accepts `possible_issue` only if **all** of these hold:

1. `evidence` is a non-empty array;
2. at least one item has `source` `ai_model` or `rule_engine` — *a human note is
   not a measurement*, so manual evidence alone is refused;
3. every item names a `ruleId`;
4. every item names a place: `wordIndex` or `phonemeIndex`;
5. every item carries `fromMs < toMs`;
6. `confidence`, if present, is a real number in `[0, 1]`;
7. the rule exists in the registry.

Anything short of that is refused with a specific code
(`insufficient_evidence`, `invalid_confidence`, …) rather than quietly
downgraded. A silent downgrade would hide a caller's bug; a refusal tells the
truth.

---

## 5. Status vocabulary

Observations — `match` · `uncertain` · `possible_issue`.

Sources — `ai_model` · `rule_engine` · `manual`.

Rule validation (the same words Quran Lab uses, so the two cannot drift):

| Status | Meaning | Used by STE when |
|---|---|---|
| `validated` | measured on held-out recordings; false-alarm rate known | a rule is promoted after Phase 8 — **not yet** |
| `experimental` | usable signal, false-alarm rate not promised | after a rule is measured once — **not yet** |
| `unverified` | plausible, never measured | **16 of 18 rules** |
| `off` | the model marks this check off | when the model's own calibration says so |
| `not_supported` | nothing in the engine can measure it | **2 of 18 rules** |

Verdicts in a report — `note` · `unverified` · `likely` · `confirmed`.
`confirmed` is **never** returned before Phase 8; the constant that would allow it
(`CONFIRMED_ALLOWED`) is `false` and changing it is a reviewed Phase 8 action.

---

## 6. What is honestly missing

| Missing | Why | Phase |
|---|---|---|
| the model switched on | needs a web key for `darulmustafa.github.io` and a 55.5 MB first download — the owner's decision, entered on the page | 5 |
| turning model output into evidence | Phase 6: CTC forward comparison against `model.reference` | 6 |
| phoneme-level analysis | the words are not enough; a phonemised reference is not in this repo yet | 6 |
| timing measurement | needs vowel segmentation | 7 |
| scoring | needs expert review; a number without it is fiction | 8 |
| seven of the 18 rules in text | `madd_muttasil`, `madd_arid_lissukoon`, `qalqalah_sughra`, `tafkheem_ra`, `lam_jalalah_tafkheem`, `waqf_ibtida`, `harakat_length` — named in `rule-sites.notImplemented`, never guessed | 3 |

`ste-test.html` shows each of these as a red-bordered notice, so nobody can
mistake a green test page for a working recogniser.

---

## 6a. Audio: what is captured, and what is still not heard

`audio-engine.js` records. It does not listen.

```
getUserMedia → AudioContext (device rate, reported not assumed)
        │
        ▼
audio-dsp.resample  ── 41-tap sinc low-pass, then linear read
        │               a 48 kHz phone stream becomes 16 kHz mono float32
        ▼
audio-dsp.frames    ── 40 ms = 640 samples
        │
        ▼
audio-dsp.createVad ── adaptive floor, hangover; a GATE, not a detector
        │
        ▼
engine.startCapture / stopCapture  ── one take, attached to the open session,
                                       PCM retained for Phase 7
```

The gate's limit is written into its own header: a steady loud tone is
indistinguishable from a held vowel at this level of analysis, and a test asserts
that known limitation so it cannot be quietly "fixed" into a false claim.

## 7. The app boundary and Phase 11 bridge

The main reader now loads the pure CTC/evidence modules and
`ste/modules/take-measurement.js`. Its separate model/reference card lets the user
choose one ayah, enter a Quran Lab web key transiently, and explicitly load the
SDK/model/reference. `js/app.js` stops the legacy tracker and signal-test capture
while the SDK owns the microphone, then waits for the SDK take to end and reads
only `session.finish()` whole-take heads. The bridge gets the selected ayah's
units, vocabulary ids, calibration, context and default preset from the loaded
model/adapter at runtime. It returns a comparison card, never an observation or
verdict.

The underlying STE test page remains a separate diagnostic surface. The root
application and test page share the evidence modules but not their user flow.
A valid web key and real-device checks are still needed to run the production
main-app path; no key is committed or stored by the page.

---

## 8. Provenance

- Ayah counts and surah metadata: `quran-meta@7.1.0` (MIT), Hafs 'an Asim,
  reached through `js/quran-structure.js`; Kufic counting, 6236 ayahs.
- Model head names, calibration statuses and the SDK surface:
  `sdk.quranlab.ai/docs` (read 2026-12-14). Quoted in
  `ste/modules/ai-adapter.js` and `ste/data/ste-tajweed-rules.js` with the date,
  because these are documentation, not our own measurements.
- Tajweed rule wording: ours, in Bengali and English. The rules themselves are
  standard Hafs teaching; no Quran text was typed from memory.

### What a live model taught us (2026-12-14)

The first real session — SDK 4.1.2, engine `20261118.4b211eb5e29a`, model 4.0.0,
key accepted, config fresh, model verified — still failed the take with
`session.chunks.next is not a function`. Three assumptions from the docs did not
survive contact:

| Assumption | What the live SDK did | What the adapter now does |
|---|---|---|
| `model.tokens` is an object keyed by id | it is an **array of names** (`sb6287`, …) | counts the array; a key-list was reported as a vocabulary |
| `model.listen({})` runs a clip | it opens the **microphone**; a clip needs `{ from }` | `listen({from})` passes `from` through, and the page hands it `sampleClips[0]` |
| `session.chunks` is async-iterable | truthy, with no iterator | reads `session`, `session.chunks`, a pull function, or `.next`; otherwise `sdk_shape_unknown` naming the session's own keys |

A second run, this time to the end, added two more rows:

| Assumption | What the live chunk had | What the adapter does |
|---|---|---|
| every token carries `firstMs/peakMs/lastMs/confidence` | all four `undefined`; only `id` and `name` (a phone) | keeps them `null`, publishes `phones`, and never invents a time |
| every chunk carries `heads` | `heads: {}` on all 18 chunks | no head, no evidence — the page shows an empty list, not a verdict |

A third run answered the reference question and closed the last guess:

```
model.reference = { isDownloaded, fetch, units, words, crossAyah, names }
```

It is present at load and **empty until `fetch()` runs** — the "fetch it once" the
docs mention without naming. `fetchReference()` does it once; the calibration's
`madd.min_short_vowels` (3, not STE's 6) and its per-preset cuts (ratios, e.g.
`2|4: 4.7`) are now read as data instead of assumed, so `timing-engine.classify()`
reports `cutSource: 'calibration'` when it used them.

`timing-engine.spansFromChunk()` turns model token times into short/long vowel spans;
with no times it returns zero spans and says how many vowels it could not use. The
page's Phase 7 card then reports "সময় পাওয়া যায়নি" rather than a measurement.

Nothing here was guessed: each row is a defect a real run exposed, and `ai.test.js`
now pins the shape so a regression cannot return silently.
