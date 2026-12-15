# Phase 11 — main reader model/reference measurement

## Main-app flow

1. Open the root Quran reader and load a surah, page, or para.
2. In **পুরো আয়াতের মডেল–reference মাপ**, enter one ayah in `surah:ayah` form (e.g. `1:1`); it must be part of the currently open reader content.
3. Enter an origin-registered Quran Lab web key and explicitly confirm the SDK/model/reference download. The input is cleared on successful load; the app does not persist the key.
4. Press **নির্বাচিত আয়াত পড়ে মাপুন**, grant microphone access, recite the selected ayah, then pause. SDK silence detection closes the take.
5. The app waits for `session.finish()` output, fetches the selected ayah's units from the model's own reference (downloaded on opt-in), and runs the calibrated whole-take comparison.

The old browser speech tracker and local audio signal test are stopped and disabled while the SDK owns the mic. Navigation and target selection are also disabled until the SDK take finishes. No audio is kept by this integration in app storage.

## Measurement contract

- Source heads are exclusively the finished take's `log_probs` and `inter1_log_probs`; missing or shape-mismatched heads refuse the measurement.
- Calibration, default threshold preset, context, token ids/names, per-class statuses, thresholds, fusion weights and clipping come from the loaded model at runtime. The UI does not contain fixture thresholds.
- The result is a model/reference comparison. It does not add to the STE observation store, does not create `possible_issue`, and does not produce a learner verdict or score. A site-level details section shows flagged class, alternative, fused value, live threshold and status; its copyable JSON excludes audio and key.
- A calibrated flag means a threshold comparison against the model's own reference. It is not evidence that a person made a tajweed error. No learner-facing judgement should be added until separate expert review and false-alarm evaluation are completed.

## Requirements and known remaining gates

- Live use needs the project owner's Quran Lab production web key registered for `https://darulmustafa.github.io`. It is intentionally not committed, shipped, or saved in browser storage.
- First model download is about 55.5 MB; the reference also downloads on the user's explicit request.
- Real Android/low-memory device smoke test is still required for SDK microphone permission, download performance, silence completion, and navigation restore.
- Expert validation, held-out correct recitations and false-alarm rates remain Phase 10 work. This phase does not claim a deployed/validated tajweed judge.

## Automated coverage

- `node ste/test/main-integration.test.js` — 15 bridge checks.
- `node test/mushaf.mainapp.test.js`
- `node test/para.mainapp.test.js`
- `node test/highlight.mainapp.test.js`
- `node test/ste-measurement.mainapp.test.js` — end-to-end UI flow with a fake SDK.
- The existing seven STE suites also pass. No live key is needed for automated tests.
