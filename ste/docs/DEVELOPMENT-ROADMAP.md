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

## Phase 2 — Quran reference engine (word level) ✅ DONE (text) · phonemes still open

Goal: every ayah addressable word by word, with vowels marked, ready to map to
phonemes.

**Source decision — resolved without a new licence.** The repository already
ships the QCF4 mushaf pages (`data/quran/pages/*.json`, `quran-qcf4@1.1.0`,
JSON MIT, KFGQPC fonts) and every word in them carries `verse_key`, `position`
and fully vowelled `text`. That is a licensed, already-present word reference,
so no dataset was invented or retyped:

- `tools/build_ste_words.mjs` builds `ste/data/ste-words.js` and
  `ste/data/ste-words-index.js`, and **aborts** unless it sees 604 pages,
  6236 ayahs, **77448 words**, and positions `1..n` inside every ayah.
- `modules/arabic-text.js` splits a word into letters and marks and classifies
  each letter (madd / ghunnah / qalqalah / throat / idgham / ikhfa).
- `modules/ayah-store.js` serves words by ayah; `quran-reference.js` gained
  `words(s,a)` and `text(s,a)`.
- Tests: `ste/test/reference.test.js` — 6236/77448, 1:1 is the basmalah, 2:282
  is the longest ayah (128 words), tashkeel survived, index agrees with the data.

**Still open in Phase 2:** `phonemes(surah, ayah)`. Phoneme ids need a
phonemised reference aligned to the model's 38-token vocabulary; the printed
words are not enough, and nothing was guessed. `quran-reference.notProvided`
says `phoneme-ids`.

## Phase 3 — Tajweed rules database (applicability) ✅ DONE for 11 of 18 rules

- Executable predicates over the Phase 2 text, in `modules/rule-sites.js`:
  noon sakinah (izhar / idgham with and without ghunnah / ikhfa / iqlab), meem
  sakinah (izhar / idgham / ikhfa), madd tabeei, qalqalah kubra at a waqf stop,
  ghunnah mushaddadah, and shadda gemination.
- `ste-core.js` `analyseText(surah, ayah)` returns the sites, drops rules the
  registry marks `not_supported`, and stamps each site with its registry status.
- Full-Quran scan: **92 145 sites** over 6236 ayahs in ~0.5 s, zero malformed
  sites, exact per-rule counts locked in the test (`reference.test.js` §5).
- The registry grew from 17 to **18** rules: `meem_sakinah_izhar` was being
  detected but had no registry entry, so an engine filter would have dropped it.

**Not detected in text (named in `rule-sites.notImplemented`):** `madd_muttasil`,
`madd_arid_lissukoon`, `qalqalah_sughra`, `tafkheem_ra`, `lam_jalalah_tafkheem`,
`waqf_ibtida`, `harakat_length`. No site is ever invented for them.

**A text site is not a finding.** It has no `fromMs`/`toMs`, so the evidence
policy refuses to turn it into `possible_issue`; a test asserts the refusal.

## Phase 4 — Audio processing engine ✅ DONE (untested on a real phone)

- `audio-dsp.js`: 41-tap sinc resampler (anti-aliasing proved by test),
  40 ms framing, RMS/dB, and an adaptive silence gate with hangover.
- `audio-engine.js`: real `getUserMedia` capture, device rate reported not
  assumed, mono downmix at 16 kHz, PCM retained, one microphone owner enforced.
- `engine.startCapture()/stopCapture()` attach the take to the open session and
  emit `capture:started` / `capture:stopped`.
- 56 checks through a faked browser: 48 kHz → 16 kHz keeps a 440 Hz tone at
  440 Hz, 12 kHz is filtered rather than aliased, tracks are stopped, contexts
  closed and locks released after every take, including failures.
- Test page: a real recording panel with a live level meter.

**Still open:** it has never been run on a phone in Chrome or in HopWeb. The
fake feeds exact PCM; a classroom is noisier.

## Phase 5 — Model adapter (TajweedFormer V4) ◐ ADAPTER WRITTEN, KEY MISSING

`createQuranLabAdapter()` is written against the documented SDK surface and
covered by 41 checks through a faked SDK. It awaits `TajweedClient.create`,
loads `client.model()`, iterates `session.chunks`, translates milliseconds and
`settled` correctly, reads thresholds from `model.calibration` at **runtime**,
and returns tokens/words/evidence — never a score or a verdict.

What is left is not code:

1. a **web key** for `darulmustafa.github.io` (the owner registers the origin);
2. approval of the 55.5 MB first download for classroom phones.

The key is typed into the page; it is never committed. Until then the adapter
refuses with `key_missing` / `sdk_unavailable`, and the engine keeps reporting
`aiModel: false`.

Verified SDK facts live in `docs/SDK-FACTS.md` (read 2026-12-14). Among them:
`TajweedClient.create` is async, token times are already in milliseconds,
`decoded.settled` is a count, and gemination is `off` while qalqalah is
`experimental` in this release.

## Phase 6 — Arabic phoneme analysis ◐ ARITHMETIC DONE, REAL OUTPUT NOT SEEN

- `ctc-forward.js`: the forward algorithm, verified against brute force on 108
  small cases (every alignment enumerated and collapsed), not against remembered
  numbers. Also the fusion step and the threshold comparison.
- `evidence-engine.js`: expected vs each single-unit alternative on both fused
  heads, fused with the calibration's own weight `a`, clipped, compared with the
  calibration's threshold for that context and class — and the class's **status**
  travels with the number.
- It refuses: an unfinished take, an unknown class, a missing alternative, a
  missing head, a fusion with no weight, a threshold that is not in the file.
- Measured evidence with no time span is still refused by the core's evidence
  policy; the engine never invents a span.

**What is missing is the input, not the maths:** which alternatives are legal at
a place comes from the reference dataset's join, and real `log_probs` frames come
from the model — which needs the web key. Until then every frame in the tests is
synthetic, and the docs say so.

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

## Where we actually are

```
Phase 1  ✅ core, modules, sessions, evidence policy, 140 checks
Phase 2  ◐  all 77 448 words of the Quran + letter segmentation; phoneme ids NOT done
Phase 3  ◐  11 of 18 rules have text sites (92 145 sites); 7 rules not detected
Phase 4  ✅  capture + resample + gate, 56 checks; not yet tried on a phone
Phase 5  ◐  adapter written and tested against a fake; blocked on a web key
Phase 6  ◐  CTC forward + fusion + thresholds, brute-force verified; no real frames yet
Phase 7+ ✗  no timing measurement, no score, no expert validation
```

## Current blockers, stated plainly

| Blocker | Owner | Needed by |
|---|---|---|
| phonemised reference aligned to the 38-token vocabulary | needs a licensed source; the printed words are not enough | Phase 2 remainder / 6 |
| Quran Lab web key for the Pages origin | project owner (account) | Phase 5 — the only thing between the adapter and real output |
| **real `log_probs` frames** | the same web key as Phase 5 | Phase 6 verification |
| expert review of scoring | a human tajweed teacher | Phase 8 |
| false-alarm measurements | recordings of correct recitation | Phase 10 |
