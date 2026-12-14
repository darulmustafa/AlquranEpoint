# Salamot Tajweed Engine (STE)

**Version 0.1.0 — Phase 1: core architecture and testing.**

STE is an engine that will read a learner's Quran recitation and explain it the
way a tajweed teacher would. It is **not built yet**. Phase 1 built the skeleton,
the contracts and the honesty rules, and this page tells you exactly what works
today and what does not.

> ### What works right now
> - An engine with sessions, events, module registration and error codes.
> - An observation model whose **evidence policy** refuses to record a finding
>   without a rule, a place in the ayah, a measured time span and a non-human
>   source.
> - A Quran reference with the real ayah counts: 114 surahs, 6236 ayahs (Kufic,
>   Hafs 'an Asim), validated on load.
> - 17 tajweed rules with honest statuses — **none of them validated**.
> - Evaluation that groups findings and **never** invents a score.
> - Bengali feedback that always says when a rule is unverified.
> - A separate test page and 134 automated checks.
>
> ### What does NOT work yet
> - **No microphone. No audio analysis. No AI model.** Nothing you say reaches
>   STE, and the test page says so in a red notice.
> - **No score.** `score: null` until an expert-reviewed scoring model exists.
> - **No Quran text** inside STE — a licensed word/phoneme source is a Phase 2
>   decision, and text is never typed from memory.
> - **No rule is applied to a recitation.** The registry is a catalogue, not a
>   detector.

---

## Try it

```bash
# from the repository root
python3 -m http.server 8000
# open  http://localhost:8000/ste/ste-test.html
```

The page is standalone: it is not linked from the app, shares no code with it,
and needs no build step (you can also open the file directly from disk).

Run the automated checks:

```bash
node ste/test/core.test.js     # 134 checks, plain Node, nothing to install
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
│   ├── audio-engine.js           stub + microphone single-owner lock      (Phase 4)
│   ├── ai-adapter.js             model seam + result inspection           (Phase 5)
│   ├── quran-reference.js        114/6236 metadata + validation           (Phase 2)
│   ├── tajweed-rules.js          17-rule registry, no promotion           (Phase 3)
│   ├── timing-engine.js          stub with the measurement contract       (Phase 7)
│   ├── evaluation-engine.js      grouping, no score                       (Phase 8)
│   └── feedback-engine.js        Bengali text + limitations               (Phase 9)
├── data/
│   ├── ste-reference.js          GENERATED — surah metadata + ayah counts
│   └── ste-tajweed-rules.js      the rule catalogue
├── docs/
│   ├── ARCHITECTURE.md           how the pieces fit, and what is missing
│   ├── MODULE-INTERFACES.md      every function a module exposes
│   ├── DEVELOPMENT-ROADMAP.md    12 phases, with the blockers named
│   └── TEST-REPORT.md            the run, the gaps, the reproduction steps
└── test/core.test.js             134 checks
```

## Regenerating the reference data

```bash
node tools/build_ste_reference.mjs
```

It reads the ayah counts from `js/quran-structure.js` (which the app already
generates from `quran-meta@7.1.0`, MIT, Hafs) and **fails the build** unless the
result is exactly 114 surahs and 6236 ayahs. Nothing is hand-typed.

## Provenance and limits

- **Ayah counts / surah names:** `quran-meta@7.1.0` (MIT), reached through
  `js/quran-structure.js`.
- **Model facts** (38-token vocabulary, the twelve heads, calibration statuses,
  the web SDK's loader URL, the 55.5 MB first download): the Quran Lab
  documentation, read on 2026-12-14 and quoted with that date. These are
  documentation, not our measurements.
- **GitHub Pages cannot host a model server.** If a future phase needs one, that
  is a separate service with its own costs; a static page cannot run it.

## Next

Phase 2 (licensed word/phoneme reference) is the next step, and it is blocked on
a licence decision — see `docs/DEVELOPMENT-ROADMAP.md` §Phase 2. Phase 5 is
blocked on a Quran Lab web key for `darulmustafa.github.io`.
