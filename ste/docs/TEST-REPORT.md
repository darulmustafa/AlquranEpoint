# STE — Test Report

**Engine:** Salamot Tajweed Engine v0.2.0 (Phase 1 + Phase 2 text + Phase 3 rule sites)
**Runs:** `node ste/test/core.test.js` · `node ste/test/reference.test.js`
—— plain Node, no browser, no npm install, works on `file://`
**Date of this run:** 2026-12-14
**Result:** **140 / 140 core checks + 91 / 91 reference checks = 231 checks passed** (exit code 0)

Every number below is copied from a run, not typed from memory.

---

## What changed since the Phase 1 report

| | Phase 1 | now (v0.2.0) |
|---|---|---|
| Quran text inside STE | none | **all 77448 words**, 6236 ayahs, full tashkeel |
| Words per ayah | — | generated from the shipped QCF4 pages |
| Tajweed rules | 17 (registry only) | **18** (one missing rule added, see bug 3) |
| Rule sites in the text | none | **92 145** sites over 11 rules |
| Engine API | sessions, observations | **+ `analyseText(surah, ayah)`** |
| Audio analysis | none | **still none** |
| Score | `null` | **still `null`** |

Nothing in this phase touched the main app. `git diff --stat` for `index.html`,
`js/`, `css/`, `quran/`, `data/quran/` is empty.

---

## Why the tests need no browser

The core and its modules are dependency-free on purpose. Both suites load the
engine files into a `vm` sandbox exactly as `ste-test.html` loads them with
`<script>` tags, so a pass here means the same code paths the page uses. The
ayah counts are read from `js/quran-structure.js` **at test time**, and the
words are read from `ste/data/ste-words.js`, which the builder re-creates from
`data/quran/pages/*.json` — neither can drift from the app's own source.

## What each suite checks

### `ste/test/core.test.js` — the engine contract (140 checks)

| Group | What it protects |
|---|---|
| 0. Load | every file loads standalone, on `file://` |
| 1. Initialisation | the engine admits it has no audio and no score |
| 2. Module registration | bad modules, duplicates, post-close injection, mutation from outside |
| 3. Events | unsubscribe works; a throwing listener cannot break a session |
| 4. Sessions | surah 115, 1:8, 36:84, reversed ranges refused |
| 5. Observations | the evidence policy, confidence range, place validation |
| 6. Report | `score === null`, limitations present, closed session refuses more |
| 7. Quran reference | 114 surahs, 6236 ayahs, 6236 unique keys, 36 = 83 ayahs |
| 8. Rule registry | nothing `validated`, promotion refused at runtime |
| 9. Honest stubs | audio/model/timing refuse instead of faking |
| 10. Evaluation + feedback | no score, no `confirmed` verdict, Bengali text admits unverified |
| 11. Isolation | two engines share no state |

### `ste/test/reference.test.js` — the text and the rule sites (91 checks)

| Group | What it protects |
|---|---|
| 1. The word reference is the real Quran | 6236 / 77448, 1:1 is the basmalah, 2:282 is 128 words, tashkeel survived, surah index agrees |
| 2. The ayah store refuses to be wrong | unknown ayah → `null`, `words()` returns a copy |
| 3. Letters and marks | segmentation of `بِسْمِ`, `اللَّهِ`, `الْكِتَابُ`, tanween, letter-class table sizes |
| 4. Rule sites are where the text says | iqlab on `مِن` in 2:27, izhar on `أَنْعَمْتَ` in 1:7, ikhfa on `يُنفِقُونَ` in 2:3, idgham without ghunnah in 2:5, qalqalah at the end of 113:2 |
| 5. A full-Quran scan holds together | every ayah, every word, no malformed site, exact per-rule counts |
| 6. The honest boundary is intact | sites declare `textOnly`, `audio: null`, no `fromMs`/`toMs` |
| 7. The engine analyses text without hearing it | `analyseText()` returns sites, never evidence; bad places refused |
| 8. A text site can never become a finding | the evidence policy refuses a `possible_issue` built from a text site |

## The checks that matter most

These are the ones a future change is most likely to break, and the ones whose
failure would be dangerous rather than inconvenient:

```
  ✓ SCORE IS NULL                                  — score === null
  ✓ no rule is validated                           — 16 unverified, 2 not_supported
  ✓ a rule cannot be promoted at runtime           — setValidationStatus throws
  ✓ possible_issue with manual evidence ONLY refused
  ✓ evidence with no time range refused
  ✓ no audio span, no possible_issue               — a text site cannot accuse
  ✓ every site is marked textOnly / audio null
  ✓ a site has no fromMs/toMs to feed the evidence policy
  ✓ 113:2 resolves four sites                      — ikhfa, shadda, madd, qalqalah
  ✓ its ن carries no harakah                       — the text really is the mushaf
  ✓ 1:1 reports no ghunnah site                    — negative check
  ✓ the totals are plausible                       — 92 145 sites, exact counts
```

## Bugs found by these tests (and fixed)

1. **The first `rule-sites.js` assertion was factually wrong.** It demanded two
   ghunnah sites in 1:1, but the shaddas in `اللَّهِ الرَّحْمَنِ الرَّحِيمِ` are
   on ل and ر, neither of which is a ghunnah letter. The test was corrected to
   the truth; the code was already right.
2. **Two hand-typed Arabic words in the test did not match the data.** The words
   had to be copied from `ste-words.js`, not retyped — a retyped word can carry
   a different mark order. Tests now read `WORDS.ayahs[...]` and compare
   letter-only forms where the marks are not what is under test.
3. **`STEWajweedRules` was a misspelled global** carried over from Phase 1. The
   module is now `STETajweedRules`, with the old name kept as an alias.
4. **A module's `status()` method leaked into the module table.** `registerModule`
   stored `mod.status` whatever its type, so `ai-adapter` — which has a
   `status()` function — showed a JavaScript function body in the Bengali table.
   It now stores only a string.
5. **`meem_sakinah_izhar` was implemented in the scanner but missing from the
   rule registry.** Once the engine filters sites by registry status, that rule
   would have been silently dropped. The registry now has 18 rules, and a test
   asserts every rule the scanner can emit exists in the registry.
6. **`ste-reference.js` only worked in a browser.** `require()` of it threw
   `window is not defined`, so the module could not be tested in Node. Its
   builder now emits an IIFE that sets both `window` and `module.exports`.

## Structural verification (not a unit test)

- `index.html`, `js/app.js`, `css/style.css`, `quran/` — **zero diff**.
- The word build is verified by its own aborts:
  `node tools/build_ste_words.mjs` refuses to write unless it sees 604 pages,
  6236 ayahs, **77448 words**, and positions `1..n` in every ayah.
- `ste-test.html` was driven in jsdom with the real scripts: 9 modules listed,
  1:1 rendered as `بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ` with the container
  `direction: rtl`, 113:2 resolved to four sites, the missing-ayah guard refused
  1:99, and next/previous crossed 1:7 → 2:1 and back with no window errors.
- Local HTTP: `/ste/ste-test.html` and `/ste/data/ste-words.js` both `200`.

## Known gaps this report must not hide

1. **No audio analysis.** No microphone is opened anywhere in STE. The rule
   sites are facts about the printed text; nothing here has heard a reciter.
2. **No AI model.** The adapter seam exists; the model does not. It needs a web
   key for this origin and a 55.5 MB first download (Phase 5).
3. **Rule sites are text sites, not findings.** `analyseText()` cannot produce
   `possible_issue`; the evidence policy still demands a time span.
4. **No scoring, by design.** `score` is `null` until an expert-reviewed model
   exists; the tests treat a non-null score as a failure.
5. **Rule statuses are documentation-derived, not measured.** All 16 text rules
   are `unverified`, and the two `not_supported` ones are `lam_jalalah_tafakheem`
   and `waqf_ibtida`.
6. **Seven rules are not text-detected yet** (`madd_muttasil`,
   `madd_arid_lissukoon`, `qalqalah_sughra`, `tafkheem_ra`,
   `lam_jalalah_tafkheem`, `waqf_ibtida`, `harakat_length`). They are named in
   `rule-sites.notImplemented`; no site is ever invented for them.
7. **The `possible_issue` policy is strict on purpose.** A caller that wants to
   record uncertainty must say `uncertain`.

## Reproduction

```bash
node ste/test/core.test.js           # 140 checks
node ste/test/reference.test.js      # 91 checks
node tools/build_ste_words.mjs       # regenerate 6236 / 77448 words
node tools/build_ste_reference.mjs   # regenerate the 114/6236 reference
python3 -m http.server 8000          # then open /ste/ste-test.html
```

## Full run output — core

```

0. files load standalone
  ✓ STE core loaded
  ✓ reference data loaded
  ✓ rule registry loaded
  ✓ every module factory present

1. engine initialisation and metadata
  ✓ create() returns an engine
  ✓ version
  ✓ phase is 3 (text analysis added, audio still absent)
  ✓ status admits there is no audio analysis
  ✓ status admits there is no score
  ✓ reference counts come through

2. module registration
  ✓ two modules registered
  ✓ getModule returns by id
  ✓ a status method never becomes the record status
  ✓ metadata-only reference says so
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
  ✓ no text without the word data
  ✓ status is metadata_only

8. tajweed rule registry
  ✓ 18 rules
  ✓ 16 unverified + 2 not_supported
  ✓ no rule is validated in Phase 1
  ✓ statuses only use the documented vocabulary
  ✓ every rule has a Bengali description
  ✓ every rule has an English description
  ✓ every rule names a validation method
  ✓ the registry says why nothing is validated
  ✓ rule lookup works
  ✓ a rule cannot be promoted at runtime
  ✓ rules can be filtered by category
  ✓ every scanned rule is in the registry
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
Phase 1 core tests: 140/140 passed
ALL CHECKS PASSED
  ✓ listen() rejects with ai_unavailable
```

## Full run output — reference

```

1. the word reference is the real Quran
  ✓ every module loads standalone
  ✓ 6236 ayahs
  ✓ 77448 words
  ✓ the meta says where the text came from
  ✓ 1:1 is the basmalah in four words
  ✓ 1:7 ends with الضالين
  ✓ 2:255 has 50 words
  ✓ 2:282 is the longest ayah at 128 words
  ✓ 114:6 ends the Quran
  ✓ tashkeel survived the build
  ✓ every surah in the index
  ✓ surah 1 has 7 ayahs in the index
  ✓ surah 36 word count matches its ayahs

2. the ayah store refuses to be wrong
  ✓ validate passes
  ✓ 1:1 through the store
  ✓ an unknown ayah returns null
  ✓ hasAyah is honest about it
  ✓ wordCount of 2:282
  ✓ total words
  ✓ words() returns a copy, not the live data

3. letters and marks are read correctly
  ✓ validate
  ✓ بِسْمِ has 3 letters
  ✓ the first letter is ب with kasra
  ✓ the س is saakinah
  ✓ stripMarks removes every mark
  ✓ اللَّهِ has a shadda on ل
  ✓ the shadda letter is not treated as a ghunnah letter
  ✓ the word is مِن
  ✓ its ن carries no harakah
  ✓ the ن is a ghunnah letter
  ✓ its م carries a kasra
  ✓ ق is a qalqalah letter
  ✓ عَذَابٌ ends with a dammatan
  ✓ a tanweened letter is never reported as a plain saakin
  ✓ a bare final letter carries no harakah
  ✓ the ikhfa table has 15 letters
  ✓ the idgham table has 6 letters
  ✓ the throat table has 6 letters
  ✓ the qalqalah table has 5 letters

4. rule sites are found where the text says they are
  ✓ validate
  ✓ 2:27 finds an iqlab site
  ✓ the iqlab site is on مِن
  ✓ the iqlab reason names the following letter
  ✓ 1:7 finds an izhar site on أَنْعَمْتَ
  ✓ 2:3 finds ikhfa on يُنفِقُونَ
  ✓ 2:5 finds idgham
  ✓ idgham into را is marked as without ghunnah
  ✓ 113:2 ends on a qalqalah letter
  ✓ 1:1 reports no ghunnah site
  ✓ 1:1 reports shadda sites
  ✓ 1:1 reports a madd site
  ✓ every site is marked textOnly
  ✓ no site carries an audio range
  ✓ every site names its source as the rule engine
  ✓ every site is inside the ayah it came from

5. a full-Quran scan holds together
  ✓ every ayah scanned
  ✓ every word seen
  ✓ every ayah has letters
  ✓ no site is malformed
  ✓ the scan finishes in a few seconds
  ✓ all eleven implemented rules fire somewhere
  ✓ the totals are plausible (92k sites)
     (92145 sites over 6236 ayahs in 0.4s)
  ✓ shadda sites
  ✓ madd tabeei sites
  ✓ ghunnah mushaddadah sites
  ✓ noon ikhfa sites
  ✓ noon idgham sites
  ✓ noon izhar sites
  ✓ noon iqlab sites
  ✓ meem ikhfa sites
  ✓ meem idgham sites
  ✓ qalqalah kubra sites

6. the honest boundary is intact
  ✓ rule-sites declares what it cannot do
  ✓ the arabic module declares no audio alignment
  ✓ a site has no fromMs/toMs to feed the evidence policy

7. the engine analyses text without pretending to hear it
  ✓ four modules registered
  ✓ the reference now reports text and rule sites
  ✓ the engine is at phase 3
  ✓ but it still reports no audio and no score
  ✓ 113:2 resolves four sites
  ✓ the sites are the expected rules
  ✓ analyseText is explicitly not audio evidence
  ✓ every site is textOnly with null audio
  ✓ every site carries its registry status
  ✓ cannot-support rules are dropped from text sites
  ✓ an ayah that does not exist is refused
  ✓ a surah that does not exist is refused
  ✓ no modules, no text analysis

8. a text site can never become a finding
  ✓ no audio span, no possible_issue
  ✓ a text site may be recorded as uncertain context
  ✓ and it is still flagged as unverified

============================================================
Phase 2/3 reference tests: 91/91 passed
ALL CHECKS PASSED
```
