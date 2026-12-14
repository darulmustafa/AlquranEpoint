# Salamot Tajweed Engine (STE)

**Version 0.4.0 — Phases 1–6: core · Quran text · rule sites · capture · model adapter · CTC evidence.**

STE is an engine that will read a learner's Quran recitation and explain it the
way a tajweed teacher would. It is **not built yet**. Phase 1 built the skeleton,
the contracts and the honesty rules, and this page tells you exactly what works
today and what does not.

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
> - A separate test page and **381 automated checks**.
>
> ### What does NOT work yet
> - **The microphone records, but nothing is recognised.** What you say is
>   captured and gated; no sound is identified, so no tajweed is judged.
> - **The model is not switched on.** It needs a Quran Lab web key registered to
>   `darulmustafa.github.io`; that key is the project owner's, and the 55.5 MB
>   first download is a decision, not something to fetch silently.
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

The page is standalone: it is not linked from the app, shares no code with it,
and needs no build step (you can also open the file directly from disk).

Run the automated checks:

```bash
node ste/test/core.test.js       # 143 checks, plain Node, nothing to install
node ste/test/reference.test.js  # 91 checks on the words and the rule sites
node ste/test/audio.test.js      # 56 checks on capture — no microphone needed
node ste/test/ai.test.js         # 41 checks on the adapter — no SDK key needed
node ste/test/ctc.test.js        # 50 checks on the CTC maths — no model needed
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
│   ├── timing-engine.js          stub with the measurement contract       (Phase 7)
│   ├── evaluation-engine.js      grouping, no score                       (Phase 8)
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

## Next

**Phase 7 — timing.** Measure a madd against the take's own median short-vowel
span using `timing_log_probs`: a duration is objective only when the unit is the
reciter's own speed, never a fixed millisecond count.

**Phase 6 is not finished, and cannot be finished in this sandbox:** the maths is
verified, but no real model output has been through it. Two things block that,
and both belong to the project owner — the Quran Lab **web key** for
`darulmustafa.github.io`, and approval of the 55.5 MB first download on classroom
phones.
