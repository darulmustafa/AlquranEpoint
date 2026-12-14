# STE — Development Roadmap

Twelve phases. **A phase does not start until the previous one has a green test
run and its result is written down.** That rule exists because the tempting
failure mode here is a demo that looks finished: glowing green words on a page
with nothing behind them.

---

## Phase 1 — Core architecture and testing ✅ DONE

- `ste-core.js`: modules, events, sessions, observation validation, evidence
  policy, reports, error codes.
- Seven modules with honest status (`not_implemented` where they are stubs).
- Quran reference **metadata** (114/6236) generated from the repo's own source.
- 17-rule tajweed registry, none of them `validated`.
- `ste-test.html`, separate from the app.
- 134 automated checks, plain Node.
- Result: `ste/docs/TEST-REPORT.md`.

**Not done in Phase 1, by design:** no audio, no model, no score.

---

## Phase 2 — Quran reference engine (word + phoneme)

Goal: every ayah addressable word by word, with vowels marked, ready to map to
phonemes.

- Source decision is the gating item. Needs a *licensed* word-by-word dataset
  (candidate: the Quran Lab reference dataset, whose units already line up with
  the model the adapter targets). **Nothing gets typed from memory.**
- Add `wordIndex`, `wordText`, `vowelPattern`, `isMaddLetter`, `isGhunnahLetter`
  per word.
- Extend `quran-reference.js`: `words(surah, ayah)`, `phonemes(surah, ayah)`.
- Tests: 6236 ayahs all resolvable; word counts monotonic; every madd letter
  flagged where the text has one.

Exit criterion: `ref.words(36,1)` returns real words from the licensed source,
and a test proves the total word count.

## Phase 3 — Tajweed rules database (applicability)

- Turn `applicable_conditions` into executable predicates over the Phase 2
  reference: e.g. *noon sakinah + next letter ∈ {ء ه ع ح غ خ}*.
- Locate where each rule applies in each ayah, without any audio.
- This is the first phase that can be **fully correct with no microphone**:
  rule *sites* are a fact about the text.
- Tests: counts per rule across the Quran; spot checks against a printed mushaf.

## Phase 4 — Audio processing engine

- 16 kHz mono float32 capture, 40 ms frames, RMS, silence marks.
- One owner for the microphone (the lock already exists).
- Verify on an entry-level Android phone in Chrome and in HopWeb.

## Phase 5 — Model adapter (TajweedFormer V4)

Blocked on two decisions that belong to the project owner, not to code:

1. a **web key** for `darulmustafa.github.io` (sign in at sdk.quranlab.ai and
   register the origin);
2. approval of the first-run download (55.5 MB) for classroom phones.

Then: attach an adapter implementing `ai-adapter.js`'s contract, prove it with
`model.sampleClips` (real output, no microphone), and inspect every result with
`validateResult()` before the core sees it. Read thresholds from
`model.calibration` at runtime — never copy a number into source.

## Phase 6 — Arabic phoneme analysis

- Map model tokens (38-token vocabulary) onto the Phase 2 reference units.
- Implement the CTC forward log-probability comparison the docs describe, using
  **the calibration's own fusion weights and thresholds**.
- Start with `strict` thresholds (fewest false flags).

## Phase 7 — Timing analysis

- Vowel segmentation; median short-vowel span; per-vowel ratio.
- Madd measurement against that median — never a fixed millisecond constant.

## Phase 8 — Evaluation engine (scoring, with review)

- Only phase allowed to enable `CONFIRMED_ALLOWED`.
- A scoring model must be reviewed by a human tajweed expert and its error rates
  recorded before `score` stops being `null`.

## Phase 9 — Teacher feedback engine

- Per-place Bengali guidance, practice steps, and progress comparison between
  takes.

## Phase 10 — Expert validation

- Held-out recordings of correct recitation to measure false-alarm rate per
  rule; recordings with known mistakes to measure recall.
- Publish both. A rule with a bad false-alarm rate goes back to `unverified`.

## Phase 11 — Integration into AL QURAN KAREEM

- A separate "তাজবিদ টেস্ট" section; the existing tracker keeps the microphone
  until STE is asked for it (the lock settles the conflict).
- Existing features untouched: reader, para, page, bookmarks, qibla, prayer
  times, theme.

## Phase 12 — Full Quran expansion

- All 6236 ayahs, per-rule site tables, performance budget on low-end phones.

---

## Current blockers, stated plainly

| Blocker | Owner | Needed by |
|---|---|---|
| licensed word/phoneme reference dataset | project owner (licence decision) | Phase 2 |
| Quran Lab web key for the Pages origin | project owner (account) | Phase 5 |
| expert review of scoring | a human tajweed teacher | Phase 8 |
| false-alarm measurements | recordings of correct recitation | Phase 10 |
