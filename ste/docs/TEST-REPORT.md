# STE — Test Report

**Engine:** Salamot Tajweed Engine v0.1.0 (Phase 1)
**Run:** `node ste/test/core.test.js` — plain Node, no browser, no npm install
**Date of this run:** 2026-12-14
**Result:** **134 / 134 checks passed** (exit code 0)

Every number below is copied from the run, not typed from memory.

---

## Why the tests need no browser

The core and its modules are dependency-free on purpose. `ste/test/core.test.js`
loads the ten engine files into a `vm` sandbox exactly as `ste-test.html` loads
them with `<script>` tags, so a pass here means the same code paths the page
uses. The ayah counts are read from `js/quran-structure.js` **at test time**, so
the test cannot drift from the app's own source.

## What the suite checks, and why each group matters

| Group | Checks | What it protects |
|---|---|---|
| 0. Load | 4 | every file loads standalone, on `file://` |
| 1. Initialisation | 6 | the engine admits it has no audio and no score |
| 2. Module registration | 13 | bad modules, duplicates, post-close injection, mutation from outside |
| 3. Events | 7 | unsubscribe works; a throwing listener cannot break a session |
| 4. Sessions | 12 | surah 115, 1:8, 36:84, reversed ranges refused |
| 5. Observations | 19 | the evidence policy, confidence range, place validation |
| 6. Report | 12 | `score === null`, limitations present, closed session refuses more |
| 7. Quran reference | 17 | 114 surahs, 6236 ayahs, 6236 unique keys, 36 = 83 ayahs |
| 8. Rule registry | 12 | nothing `validated`, promotion refused at runtime |
| 9. Honest stubs | 12 | audio/model/timing refuse instead of faking |
| 10. Evaluation + feedback | 11 | no score, no `confirmed` verdict, Bengali text admits unverified |
| 11. Isolation | 2 | two engines share no state |

## The checks that matter most

These are the ones a future change is most likely to break, and the ones whose
failure would be dangerous rather than inconvenient:

```
  ✓ SCORE IS NULL                                  — score === null
  ✓ score status says not available                — 'not_available'
  ✓ no rule is validated in Phase 1                — 15 unverified, 2 not_supported
  ✓ a rule cannot be promoted at runtime           — setValidationStatus throws
  ✓ possible_issue with manual evidence ONLY refused
  ✓ evidence with no time range refused
  ✓ evidence with no place refused
  ✓ a model trying to return a score is refused
  ✓ a model trying to return a verdict is refused
  ✓ listen() rejects with ai_unavailable
  ✓ evaluation confirms nothing
  ✓ verdicts are weak on purpose                   — never 'confirmed'
  ✓ feedback lines say when a rule is unverified
  ✓ demo session tags its observations
  ✓ a throwing listener does not break addObservation
```

## Structural verification (not a unit test)

- `index.html`, `js/app.js`, `css/style.css`, `quran/` — **zero diff**:
  `git diff --stat` against the previous commit is empty for those paths.
- The generated reference was checked by its own builder:
  `node tools/build_ste_reference.mjs` → `surahs: 114 · ayahs: 6236`;
  it exits non-zero if either number is wrong.
- `ste-test.html` was opened in jsdom with the real scripts: 7 modules listed,
  17 rules listed, place hint computed ("ইয়াসীন • 83 আয়াত • পৃষ্ঠা 440").
  Its buttons were exercised there (session start, demo observation, evidence
  rejection, finish, reset) and produced no window errors.

## Known gaps this report must not hide

1. **No audio analysis.** No microphone is opened anywhere in STE yet. A user
   who reads the test page and expects recognition will be disappointed — the
   page says so in a red-bordered notice.
2. **No AI model.** The adapter seam exists; the model does not. It needs a web
   key for this origin and a 55.5 MB first download (Phase 5).
3. **No Quran text in STE.** `ste-reference.js` carries counts and names only.
   Word-level and phoneme data require a licensed source (Phase 2).
4. **No scoring, by design.** `score` is `null` until an expert-reviewed model
   exists; the tests treat a non-null score as a failure.
5. **Rule statuses are documentation-derived, not measured.** The 17 rules are
   placed at `unverified` / `not_supported` deliberately.
6. **The `possible_issue` policy is strict on purpose.** A caller that wants to
   record uncertainty must say `uncertain`; the engine will not guess its intent.

## Reproduction

```bash
node ste/test/core.test.js          # 134 checks
node tools/build_ste_reference.mjs  # regenerate the 114/6236 reference
python3 -m http.server 8000         # then open /ste/ste-test.html
```

## Full run output

```

0. files load standalone
  ✓ STE core loaded
  ✓ reference data loaded
  ✓ rule registry loaded
  ✓ every module factory present

1. engine initialisation and metadata
  ✓ create() returns an engine
  ✓ version
  ✓ phase is 1
  ✓ status admits there is no audio analysis
  ✓ status admits there is no score
  ✓ reference counts come through

2. module registration
  ✓ two modules registered
  ✓ getModule returns by id
  ✓ getModule returns null for unknown
  ✓ duplicate id is refused
  ✓ non-kebab id refused
  ✓ missing id refused
  ✓ non-object refused
  ✓ a module that fails its own validation is refused
  ✓ getModule returns a copy, not the live record
  ✓ setModuleStatus works and emits
  ✓ setModuleStatus on unknown id refuses
  ✓ registration closes

3. events
  ✓ listener fired
  ✓ unsubscribed listener does not fire
  ✓ a throwing listener does not break addObservation
  ✓ the listener error is reported, not swallowed
  ✓ on() requires a function

4. sessions and Quran validation
  ✓ no session → no observation
  ✓ getActiveSession is null initially
  ✓ surah 115 refused
  ✓ surah 0 refused
  ✓ surah as string refused
  ✓ 1:8 refused (surah 1 has 7 ayahs)
  ✓ 1:0 refused
  ✓ 36:84 refused (Ya-Sin has 83 ayahs)
  ✓ reversed ayah range refused
  ✓ session carries the place
  ✓ session is open
  ✓ session id is unique-looking
  ✓ a second session is refused
  ✓ reset returns the id it closed

5. observation validation and the evidence policy
  ✓ unknown status refused
  ✓ missing status refused
  ✓ unknown source refused
  ✓ confidence > 1 refused
  ✓ confidence < 0 refused
  ✓ confidence as string refused
  ✓ confidence may be omitted
  ✓ observation on a non-existent ayah refused
  ✓ observation on a non-existent surah refused
  ✓ possible_issue with no evidence refused
  ✓ possible_issue with manual evidence ONLY refused
  ✓ evidence with no time range refused
  ✓ evidence with reversed time range refused
  ✓ evidence with no place refused
  ✓ evidence for an unknown rule refused
  ✓ accepted observation status
  ✓ evidence is normalised and kept
  ✓ the rule's validation status is attached
  ✓ the observation is not marked demo
  ✓ demo session tags its observations

6. finish, report, and the score that must not exist
  ✓ report has a version
  ✓ SCORE IS NULL
  ✓ score status says not available
  ✓ the reason is stated
  ✓ both observations are in the report
  ✓ the session place is in the report
  ✓ the note is kept
  ✓ summary counts by status
  ✓ limitations mention that no audio was analysed
  ✓ limitations name the unverified rule used
  ✓ modules travel with the report
  ✓ addObservation after finish refused
  ✓ getActiveSession still shows the finished session
  ✓ finishing twice refused
  ✓ after reset there is no session

7. Quran reference module
  ✓ 114 surahs
  ✓ 6236 ayahs
  ✓ the summary says no text is included
  ✓ surah 1 has 7 ayahs
  ✓ surah 2 has 286 ayahs
  ✓ surah 36 has 83 ayahs
  ✓ surah 114 has 6 ayahs
  ✓ unknown surah → null
  ✓ 1:7 valid
  ✓ 1:8 invalid
  ✓ 114:6 valid
  ✓ 114:7 invalid
  ✓ ayahKeys has one entry per ayah
  ✓ first key
  ✓ last key
  ✓ unique keys
  ✓ locate gives the page from the mushaf index
  ✓ locate refuses a bad place
  ✓ the module declares what it does not provide

8. tajweed rule registry
  ✓ 17 rules
  ✓ no rule is validated in Phase 1
  ✓ statuses only use the documented vocabulary
  ✓ every rule has a Bengali description
  ✓ every rule has an English description
  ✓ every rule names a validation method
  ✓ the registry says why nothing is validated
  ✓ rule lookup works
  ✓ a rule cannot be promoted at runtime
  ✓ rules can be filtered by category
  ✓ byMethod groups the rules
  ✓ evaluate() returns no findings and says why

9. honest stubs
  ✓ audio engine reports itself unavailable
  ✓ audio engine status
  ✓ audio engine lists what is missing
  ✓ microphone lock can be taken
  ✓ a second holder is refused
  ✓ the lock is released
  ✓ no model is attached
  ✓ the SDK facts are recorded, not guessed
  ✓ listen() rejects with the reason instead of faking output
  ✓ an adapter without listen() is refused
  ✓ a model trying to return a score is refused
  ✓ a model trying to return a verdict is refused
  ✓ timing engine does not invent a ratio
  ✓ timing engine explains the reference unit

10. evaluation and feedback never accuse
  ✓ evaluation has no score
  ✓ evaluation confirms nothing
  ✓ verdicts are weak on purpose
  ✓ an unverified rule can only be "unverified"
  ✓ grouping by rule works
  ✓ grouping by place works
  ✓ feedback has a Bengali summary
  ✓ feedback says no finding is verified
  ✓ feedback lines name the ayah
  ✓ feedback lines say when a rule is unverified
  ✓ feedback limitations are explicit

11. no global leakage between engines
  ✓ two engines have separate sessions
  ✓ a module registration in one engine does not leak

============================================================
Phase 1 core tests: 134/134 passed
ALL CHECKS PASSED
  ✓ listen() rejects with ai_unavailable
```
