# Salamot Tajweed Engine (STE)

**Version 0.5.0 — Phases 1–9: core · Quran text · rule sites · capture · model adapter ·
CTC evidence · timing · evaluation · Bengali feedback.**

STE contains a live, opt-in model/reference measurement path in the main reader,
but it is **not a validated tajweed judge or teacher-feedback system**. The
engine test page and the main-app integration have separate purposes; this page
states what is usable today and what remains unvalidated.

> ### What works right now
> - An engine with sessions, events, module registration and error codes.
> - An observation model whose **evidence policy** refuses to record a finding
>   without a rule, a place in the ayah, a measured time span and a non-human
>   source.
> - **The whole Quran as text:** 6236 ayahs, **77 448 words**, full tashkeel,
>   built from the mushaf pages this repository already ships.
> - **92 145 tajweed rule sites** over 11 rules — *where a rule applies in the
>   text*, found by scanning the letters and their marks.
> - 18 tajweed rules with honest statuses — **none of them validated**.
> - Evaluation that groups findings and **never** invents a score.
> - Bengali feedback that always says when a rule is unverified.
> - **Real microphone capture:** 16 kHz mono, 40 ms frames, an adaptive silence
>   gate, one owner for the microphone, and the take retained as PCM.
> - **A finished TajweedFormer V4 adapter** that loads only when a Quran Lab key
>   is supplied — and refuses with the exact reason when it is not.
> - **The CTC maths that turns model output into evidence:** a forward
>   algorithm verified against brute force, head fusion with the calibration's
>   own weight, and threshold comparison that carries the class's status.
> - **Timing that uses the reciter's own speed:** a madd is counted against the
>   take's median short vowel, never a fixed number of milliseconds, and the test
>   proves a slow child and a fast adult get the same verdicts.
> - **Bengali feedback whose sentences are tested:** no line may accuse, every
>   line carries its rule's status, and `score` is still `null`.
> - A separate engine test page plus a **main-reader model–reference measurement panel**; the integration uses `session.finish()` whole-take heads only.
> - The main-app panel never creates a score, verdict, or `possible_issue`; it labels the result as a model/reference measurement.
>
> ### What does NOT work yet
> - **The microphone records, but nothing is recognised.** What you say is
>   captured and gated; no sound is identified, so no tajweed is judged.
> - **The live model is opt-in, not preconfigured.** In the main reader, the
>   learner must enter an origin-registered Quran Lab web key and explicitly
>   consent to loading the SDK/model/reference. The key is transient and is not
>   stored by the app. Without the project owner's valid web key, live inference
>   cannot be exercised; the first model download is about 55.5 MB.
> - **No score.** `score: null` until an expert-reviewed scoring model exists.
> - **A rule site is not a finding.** "Ikhfa applies on the word مِن here" is a
>   fact about the printed text. Whether *you* performed it is not known, and
>   the engine refuses to say so.
> - **7 of the 18 rules are not detected in text at all** — they are named in
>   `rule-sites.notImplemented`, and no site is invented for them.
> - **Phoneme ids are not done** — the printed words are not a phonemised
>   reference.

---

## Try it

```bash
# from the repository root
python3 -m http.server 8000
# open  http://localhost:8000/ste/ste-test.html
```

The engine probe page is standalone; the main app now includes a separate
whole-ayah measurement card in the reader. Both pages use the same STE modules,
but the probe remains diagnostic-only and is not a substitute for trying the
main-app flow. HTTPS (or localhost for development) is required for microphone use.

Run the automated checks:

```bash
node ste/test/core.test.js       # 144 checks
node ste/test/reference.test.js  # 91 checks
node ste/test/audio.test.js      # 56 checks; browser faked
node ste/test/ai.test.js         # 158 checks; SDK faked
node ste/test/ctc.test.js        # 113 checks
node ste/test/timing.test.js     # 61 checks
node ste/test/feedback.test.js   # 44 checks
node ste/test/main-integration.test.js # 15 checks; live model not needed
node test/ste-measurement.mainapp.test.js # UI flow with fake SDK
```

---

## The rule the engine is built around

> A wrong accusation against a correct reciter is worse than no feedback.

So:

- a `possible_issue` observation is **refused** unless it carries audio-derived
  evidence with a time range — a human's note is not a measurement;
- a rule that has not been measured can only produce an `unverified` verdict,
  and nothing produces `confirmed` before Phase 10's expert validation;
- a model may report what it heard and **may not** return a score or a verdict
  (the adapter inspects the result and rejects it);
- the report carries a `limitations` array that a UI must display;
- every demo observation is tagged `demo: true`.

---

## Files

```
ste/
├── ste-test.html                 the separate test page
├── ste-core.js                   engine, sessions, observations, reports
├── modules/
│   ├── audio-dsp.js              resample, frames, silence gate (pure)    (Phase 4)
│   ├── audio-engine.js           real capture + single-owner lock         (Phase 4)
│   ├── ai-adapter.js             seam + Quran Lab adapter (needs a key)   (Phase 5)
│   ├── ctc-forward.js            CTC forward, fusion, comparison (pure)   (Phase 6)
│   ├── evidence-engine.js        ratios from model output, never verdicts (Phase 6)
│   ├── arabic-text.js            letters + harakat + letter classes       (Phase 2)
│   ├── ayah-store.js             words by ayah, 6236 ayahs                (Phase 2)
│   ├── quran-reference.js        metadata + words + rule sites            (Phase 2)
│   ├── rule-sites.js             11 rules, text sites only                (Phase 3)
│   ├── tajweed-rules.js          18-rule registry, no promotion           (Phase 3)
│   ├── timing-engine.js          median short vowel + counts              (Phase 7)
│   ├── evaluation-engine.js      grouping, evidence strength, no score    (Phase 8)
│   └── feedback-engine.js        Bengali text + limitations               (Phase 9)
├── data/
│   ├── ste-reference.js          GENERATED — surah metadata + ayah counts
│   ├── ste-words.js              GENERATED — all 77 448 Quran words (0.86 MB)
│   ├── ste-words-index.js        GENERATED — per-surah ayah/word counts
│   └── ste-tajweed-rules.js      the rule catalogue
├── docs/
│   ├── ARCHITECTURE.md           how the pieces fit, and what is missing
│   ├── MODULE-INTERFACES.md      every function a module exposes
│   ├── DEVELOPMENT-ROADMAP.md    12 phases, with the blockers named
│   ├── SDK-FACTS.md              every Quran Lab fact, dated and sourced
│   ├── QURANLAB-SETUP.md         what the portal must be told, and what is done
│   └── TEST-REPORT.md            the runs, the gaps, the reproduction steps
├── test/core.test.js             143 checks — the engine contract
├── test/reference.test.js        91 checks — the text and the rule sites
├── test/audio.test.js            56 checks — capture, browser faked
└── test/ai.test.js               41 checks — adapter, SDK faked
```

## Regenerating the data

```bash
node tools/build_ste_reference.mjs   # 114 surahs / 6236 ayahs
node tools/build_ste_words.mjs       # 6236 ayahs / 77448 words
```

`build_ste_reference.mjs` reads the ayah counts from `js/quran-structure.js`
(which the app already generates from `quran-meta@7.1.0`, MIT, Hafs).
`build_ste_words.mjs` reads `data/quran/pages/*.json` (QCF4, JSON MIT, KFGQPC
fonts) and **aborts** unless it sees 604 pages, 6236 ayahs, 77448 words, and
positions `1..n` inside every ayah. Nothing is hand-typed, and no text was
written from memory.

## Provenance and limits

- **Ayah counts / surah names:** `quran-meta@7.1.0` (MIT), reached through
  `js/quran-structure.js`.
- **Words of the Quran:** `quran-qcf4@1.1.0` (JSON MIT, KFGQPC fonts), already in
  `data/quran/pages/*.json`; rebuilt into `ste/data/ste-words.js` by
  `tools/build_ste_words.mjs`.
- **Model facts** (38-token vocabulary, the twelve heads, calibration statuses,
  async `TajweedClient.create`, millisecond token times, `settled` as a count,
  the loader URL, the 55.5 MB first download): the Quran Lab documentation, read
  on 2026-12-14. Every one is collected with its source in
  `docs/SDK-FACTS.md`. These are documentation, not our measurements.
- **GitHub Pages cannot host a model server.** If a future phase needs one, that
  is a separate service with its own costs; a static page cannot run it.

## Main-app integration and remaining gates

Phase 11 code integration is complete. In the main reader, open a surah/page/para,
choose one ayah in **পুরো আয়াতের মডেল–reference মাপ**, enter an origin-registered
Quran Lab web key, explicitly consent to the downloads, and prepare the model.
Then read that selected ayah; after the SDK detects silence, the app measures only
the finished take's CTC heads against the model's own reference and calibration.
The transient key is not persisted. The existing speech tracker and signal test
are stopped/disabled during the model take to avoid competing microphone owners.

The feature is integrated, but it cannot perform a real inference until the
project owner supplies a valid web key at runtime and a device test succeeds.
The model's calibrated threshold flags are only model/reference comparisons, not
learner findings. Expert review, false-alarm evaluation on held-out recitations,
validated tajweed feedback, and any score remain out of scope and must not be
implied by this measurement.
