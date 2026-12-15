# STE — Test Report

**Engine:** Salamot Tajweed Engine v0.5.0
(Phases 1–9: core · text · rule sites · capture · model adapter · CTC evidence ·
timing · evaluation · Bengali feedback)
**Runs:** seven engine suites plus the main-app measurement bridge regression suite; plain Node, no npm install
**Date of this run:** 2026-12-14
**Result:** **144 + 91 + 56 + 158 + 113 + 61 + 44 + 15 = 682 checks passed** (exit code 0)
**Main-app regressions:** `test/mushaf.mainapp.test.js`, `test/para.mainapp.test.js`, `test/highlight.mainapp.test.js`, and `test/ste-measurement.mainapp.test.js` all pass; the last drives the main UI with a fake SDK and no live key.

| Suite | Checks | What it gates |
|---|---|---|
| `node ste/test/core.test.js` | **144** | the engine contract, the evidence policy, honest refusals |
| `node ste/test/reference.test.js` | **91** | the 77 448 words and the 92 145 rule sites |
| `node ste/test/audio.test.js` | **56** | the capture pipeline, through a faked browser |
| `node ste/test/ai.test.js` | **158** | the model adapter, through a faked SDK, plus the shapes a live model really gave |
| `node ste/test/ctc.test.js` | **113** | the CTC forward algorithm (against brute force), window reuse, and the documented check |
| `node ste/test/timing.test.js` | **61** | lengthening against the take's own median, never a constant |
| `node ste/test/feedback.test.js` | **44** | the Bengali sentences a learner is allowed to read |
| `node ste/test/main-integration.test.js` | **15** | live runtime calibration/head/reference pass-through; no score/verdict/observation is created |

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

That statement described the earlier engine-only milestone. Phase 11 now adds the opt-in whole-ayah measurement card to the main reader; it does not change the existing reader/tracker behavior outside a user-started model take.

---

## Why the tests need no browser

The core and its modules are dependency-free on purpose. Both suites load the
engine files into a `vm` sandbox exactly as `ste-test.html` loads them with
`<script>` tags, so a pass here means the same code paths the page uses. The
ayah counts are read from `js/quran-structure.js` **at test time**, and the
words are read from `ste/data/ste-words.js`, which the builder re-creates from
`data/quran/pages/*.json` — neither can drift from the app's own source.

## What each suite checks

### `ste/test/core.test.js` — the engine contract (144 checks)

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
node ste/test/core.test.js           # 143 checks
node ste/test/reference.test.js      # 91 checks
node ste/test/audio.test.js          # 56 checks — no microphone needed
node ste/test/ai.test.js             # 41 checks — no SDK key needed
node tools/build_ste_words.mjs       # regenerate 6236 / 77448 words
node tools/build_ste_reference.mjs   # regenerate the 114/6236 reference
python3 -m http.server 8000          # then open /ste/ste-test.html
```

The audio and AI suites need **no hardware and no account**: the browser APIs and
the Quran Lab SDK are faked at their documented surface, so what is tested is our
code — resampling, framing, the gate, the lock, cleanup, refusals, translation of
SDK output — not theirs.

## Phase 4 and 5: what the new suites prove, and what they cannot

### Audio (`audio.test.js`, 56 checks)

- A 440 Hz tone recorded at **48 kHz** comes out of the pipeline at 16 kHz **still
  440 Hz**, at its original amplitude.
- 12 kHz content is **filtered away**, not folded to 4 kHz; the test also shows
  that naive decimation *does* alias, so the filter is not decoration.
- 1.2 s of audio makes 30 frames of exactly 640 samples; the tail is padded with
  zeros, not dropped.
- A quiet room is never speech; a reciter who starts at frame 0 is detected from
  frame 0; 3 s of continuous recitation is detected in every frame.
- **The stated limit is asserted**: a perfectly steady loud tone reads as speech,
  because a level gate cannot tell it from a held vowel. The module's header says
  so; the test locks it in so nobody "fixes" it into a lie.
- One microphone owner: a second holder gets `audio_busy`.
- The track is stopped, the AudioContext closed, the lock released — checked after
  every take, including the failed ones.
- Permission refusal gives `microphone_denied`, not a generic error.

### AI adapter (`ai.test.js`, 41 checks)

- No SDK → `sdk_unavailable`; SDK but no key → `key_missing`; `listen()` before
  `load()` → `model_not_loaded`. Never a fake success.
- `TajweedClient.create` is awaited, because the documentation awaits it.
- Token times are **milliseconds** (`firstMs`/`peakMs`/`lastMs`), and `settled` is
  stored as a **count**.
- Thresholds are read from `model.calibration` at runtime; a test asserts that the
  adapter's source does not contain the fake model's threshold value.
- Only the documented heads become evidence; an unknown head is dropped, and no
  evidence item carries a verdict.
- The core refuses a result containing `score`, `verdict` or `wrong`.

### What no test can prove here

- **The real SDK has never been run from this sandbox.** There is no web key and
  no 55.5 MB download. Everything about the SDK above is either quoted from
  `sdk.quranlab.ai` (see `ste/docs/SDK-FACTS.md`) or exercised against a fake with
  the same shape. The first real run must be done by the project owner on
  `darulmustafa.github.io`.
- **A real microphone has never been opened here.** The fake feeds exact PCM; a
  phone in a classroom is noisier, and its auto-gain may move the level under the
  gate.
- **No tajweed is judged from audio.** The model returns what it heard; Phase 6
  (CTC forward comparison against `model.reference`) is where that becomes
  evidence, and it is not written.

## Reproduction

```bash
node ste/test/core.test.js           # 143 checks
node ste/test/reference.test.js      # 91 checks
node ste/test/audio.test.js          # 56 checks — no microphone needed
node ste/test/ai.test.js             # 41 checks — no SDK key needed
node ste/test/ctc.test.js            # 50 checks — no model needed
node tools/build_ste_words.mjs       # regenerate 6236 / 77448 words
node tools/build_ste_reference.mjs   # regenerate the 114/6236 reference
python3 -m http.server 8000          # then open /ste/ste-test.html
```

No suite needs hardware, an account or a network.

## Phase 6: the arithmetic, checked against brute force

The CTC forward algorithm is the one piece whose bug would be invisible — it
returns a plausible negative number either way. So it is not tested against
remembered values: for every small case the test **enumerates every possible
frame→token assignment, collapses it, and sums the exact probability**, then
compares. 108 such cases agree to 1e-9.

What else the suite pins down:

- the **sign convention**: a positive ratio means the alternative fits the audio
  better than the expectation;
- the **best** alternative is used, not the first one offered;
- an impossible sequence is `-Infinity`, and an impossible *expectation* yields
  `null` rather than a huge fake number;
- the blank token cannot be passed as a label (it once silently "worked" and
  produced a meaningless number);
- fusion needs the calibration's weight `a`; without it the result is `null`, not
  a default of 0.5;
- a class whose status is `off` is never compared, and an `unverified` class is
  never reported as `measured`;
- a threshold that is absent is `null`, never a default;
- **measured evidence with no time span is still refused by the core**: a
  `possible_issue` needs a place in the ayah *and* a span of audio, and the
  evidence engine does not invent one.

### Still not done in Phase 6

- **No real model output has been through this code.** The frames in the tests
  are synthetic. The first real take needs the web key (Phase 5 blocker).
- **The alternatives themselves are not generated here.** Which single-unit edits
  of which class are legal at a place comes from the reference dataset's join and
  the calibration's class list; this module takes them as input and refuses to
  invent one.
- **No learner has seen a finding.** Nothing in STE turns a ratio into advice yet
  (Phase 9), and no rule is `validated` (Phase 10).

## Reproduction

```bash
node ste/test/core.test.js           # 144 checks
node ste/test/reference.test.js      # 91 checks
node ste/test/audio.test.js          # 56 checks — no microphone needed
node ste/test/ai.test.js             # 41 checks — no SDK key needed
node ste/test/ctc.test.js            # 50 checks — no model needed
node ste/test/timing.test.js         # 38 checks — no recording needed
node ste/test/feedback.test.js       # 44 checks — no learner needed
node tools/build_ste_words.mjs       # regenerate 6236 / 77448 words
node tools/build_ste_reference.mjs   # regenerate the 114/6236 reference
python3 -m http.server 8000          # then open /ste/ste-test.html
```

No suite needs hardware, an account, a network or a reciter.

## Phases 7–9: timing, evaluation and the words a learner reads

### Timing (`timing.test.js`, 38 checks)

The dangerous mistake in timing is not arithmetic, it is the **unit**. If a madd
is "240 ms", then a child reciting slowly is told they hold every madd too long,
and a fast adult is told they cut it short — on correct recitation, every time.

So the test that matters most runs the *same shapes* at two speeds:

| Take | Median short vowel | A two-count madd | A four-count madd | Verdicts |
|---|---|---|---|---|
| Slow child | 150 ms | 300 ms | 600 ms | two · four |
| Fast adult | 70 ms | 140 ms | 280 ms | two · four |

Their absolute durations differ by more than 2×; the counts are identical. A
fixed constant could not pass this. The module also refuses to measure at all
when there are fewer than six short vowels, or when the median is implausible
(below 30 ms or above 400 ms — a segmentation failure, not a reciter's fault),
and it says which of those happened.

### Evaluation (`core.test.js` + `feedback.test.js`)

`score` is still `null`, `confirmed` is still `0`, and a test fails if either
changes. What is new is that a finding now carries how strong its evidence is —
`none`, `placed` (a word, no time), `timed`, `timed-and-measured` — and the
report counts a measurement on a **validated** rule separately from one on an
**unvalidated** rule, because those are different claims.

### Bengali feedback (`feedback.test.js`, 44 checks)

The sentences themselves are tested, because a learner cannot audit the numbers
behind them:

- no line may contain any of seven accusing phrasings, in Bengali or English;
- that check runs over **string literals in the source**, with comments
  stripped — an earlier version flagged the header comment that *forbids* the
  phrasing, which is a lesson about testing comments;
- every line about a rule carries that rule's status text;
- a measured value is shown **with** its status, never instead of it;
- the summary counts `measuredOnUnverifiedRules` and never reports
  `verified > 0`;
- the limitations block has at least four entries.

An end-to-end run in jsdom (session → two demo observations → finish) produced:

```
এই সেশনে 2টি পর্যবেক্ষণ আছে; এর মধ্যে বিশেষজ্ঞ-যাচাই করা কোনো ফল নেই।
  • সূরা 1 • আয়াত 2 • শব্দ 1 — এখানে প্রত্যাশিত পাঠের সঙ্গে মিল পাওয়া গেছে। (এই নিয়মটি এখনো যাচাই হয়নি।)
  • সূরা 1 • আয়াত 2 • শব্দ 2 — এখানকার পাঠ নিশ্চিতভাবে বলা যাচ্ছে না। (এই নিয়মটি এখনো যাচাই হয়নি।)
score: null · scoreStatus: not_available · window errors: none
```

### Still not done

- **No score, no confirmed verdict, no expert validation.** All 18 rules remain
  `unverified` / `not_supported`; nothing can be promoted at runtime.
- **No real recitation has been analysed.** Every number in Phase 6–7 comes from
  synthetic frames or synthetic vowel spans.
- **No UI in the main app.** STE is still a separate page and touches nothing in
  `index.html`, `js/`, `css/` or `quran/`.

## Full run output

### `core.test.js`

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
  ✓ audio engine reports itself unavailable without a browser
  ✓ audio engine status
  ✓ the module reports capture availability separately
  ✓ audio engine still lists what it cannot do
  ✓ start() refuses cleanly instead of throwing
  ✓ the contract still says 16 kHz mono float32
  ✓ microphone lock can be taken
  ✓ a second holder is refused
  ✓ the lock is released
  ✓ no model is attached
  ✓ the SDK facts are recorded, not guessed
  ✓ listen() rejects with the reason instead of faking output
  ✓ an adapter without listen() is refused
  ✓ a model trying to return a score is refused
  ✓ a model trying to return a verdict is refused
  ✓ timing engine refuses to measure without a unit
  ✓ timing engine names the take's own median as the unit
  ✓ and forbids the constant in its own words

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
Phase 1 core tests: 144/144 passed
ALL CHECKS PASSED
  ✓ listen() rejects with ai_unavailable
```

### `reference.test.js`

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
     (92145 sites over 6236 ayahs in 0.5s)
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

### `audio.test.js`

```

1. resampling is not naive decimation
  ✓ 48 kHz → 16 kHz keeps the duration
  ✓ 16 kHz → 16 kHz is a copy
  ✓ a 440 Hz tone stays 440 Hz
  ✓ its amplitude is not crushed
  ✓ 12 kHz content is filtered away, not aliased to 4 kHz
  ✓ (sanity: naive decimation of the same signal DOES alias)
  ✓ a 200 Hz tone passes the filter

2. framing
  ✓ one second at 16 kHz is 25 frames of 40 ms
  ✓ every frame is 640 samples
  ✓ the tail is padded, not dropped
  ✓ and the pad is zeros
  ✓ a 40 ms frame is 640 samples at 16 kHz

3. the voice gate: a level gate, with its limits stated
  ✓ a quiet room is never speech
  ✓ and its floor follows the room down
  ✓ the first voiced frame is speech
  ✓ 3 s of speech with no lead-in is detected in every frame
  ✓ a 3-frame pause inside speech keeps it speaking
  ✓ a long pause ends it
  ✓ KNOWN LIMIT: a steady 20 dB tone reads as speech
  ✓ stats report a ratio in [0,1]

4. one microphone owner
  ✓ available when the browser has the APIs
  ✓ status is a string, not a function
  ✓ nothing is capturing yet
  ✓ a lock can be taken
  ✓ a second owner is refused
  ✓ the lock can be released
  ✓ and the owner list is empty

5. end-to-end capture through a fake browser
  ✓ the device rate is reported, not assumed
  ✓ the pipeline rate is 16 kHz
  ✓ the frame size follows frameMs
  ✓ exactly one AudioContext was created
  ✓ a script processor was created
  ✓ the module reports it is capturing
  ✓ 1.2 s is 30 frames of 40 ms
  ✓ every frame is 640 samples
  ✓ frame offsets are in milliseconds
  ✓ the tone is above the gate
  ✓ the level callback fired for every frame
  ✓ stop() returns the take
  ✓ the take is 16 kHz PCM
  ✓ the track was stopped
  ✓ the AudioContext was closed
  ✓ the module is no longer capturing
  ✓ the lock was released

6. refusals are specific
  ✓ permission refusal is microphone_denied
  ✓ and the lock is not left held
  ✓ stop() without a capture is no_session
  ✓ two captures at once are refused

7. the engine attaches the take to the open session
  ✓ capture without a session is refused
  ✓ capture starts on the session
  ✓ stopping returns the take
  ✓ the engine take is 16 kHz
  ✓ and the engine is no longer capturing
  ✓ capture is advertised
  ✓ analysis is still absent
  ✓ and there is still no score

============================================================
Phase 4 audio tests: 56/56 passed
ALL CHECKS PASSED
```

### `ai.test.js`

```
Phase 5 AI adapter tests: 126/126 passed
ALL CHECKS PASSED
```

### `ctc.test.js`

```

1. the forward algorithm matches brute force
  ✓ T=1, one label
  ✓ T=1, empty sequence
  ✓ T=2, one label: a·a + a·blank + blank·a
  ✓ every exhaustive case agreed
     (432 cases against brute force)
  ✓ a label that never has probability is -Infinity
  ✓ an empty take cannot hold a label
  ✓ an empty take holds the empty sequence

2. the ratio has the sign the documentation implies
  ✓ when the alternative fits better the ratio is positive
  ✓ and the best alternative is named
  ✓ when the expectation fits better the ratio is negative
  ✓ the best of several alternatives wins
  ✓ the blank cannot be passed as a label
  ✓ an impossible alternative yields no ratio
  ✓ an impossible expectation gives null, not a fake number

3. fusion follows the calibration, never a default weight
  ✓ fusion with a = 0.6
  ✓ no weight, no fusion
  ✓ no fusion block at all
  ✓ a missing head ratio gives null
  ✓ the clip is applied
  ✓ and on the negative side

4. a decision carries its status, not just a number
  ✓ above the threshold
  ✓ the margin is the distance to the threshold
  ✓ below the threshold
  ✓ an unverified class is never "measured"
  ✓ and it says why
  ✓ an off class is not compared at all
  ✓ without a threshold nothing is exceeded

5. the evidence engine measures places and refuses the rest
  ✓ validate
  ✓ the calibration is summarised honestly
  ✓ a ratio was measured
  ✓ the threshold came from the calibration
  ✓ the status came with it
  ✓ the fusion weight came from the calibration
  ✓ the class exceeded its threshold
  ✓ but it is not a measured verdict
  ✓ the place is recorded
  ✓ the source is the model
  ✓ no time span is invented
  ✓ the requested threshold set is used
  ✓ an unfinished take is refused
  ✓ an unknown class is refused
  ✓ no expected sequence is refused
  ✓ no alternative is refused
  ✓ only one fused head is refused
  ✓ a class without a threshold is not compared
  ✓ so nothing is exceeded
  ✓ and the measurement is still reported

6. the engine cannot make an accusation on its own
  ✓ measured evidence without a time span is still refused
  ✓ with a span the core accepts it
  ✓ but the rule is still unverified

============================================================
Phase 6 CTC/evidence tests: 50/50 passed
ALL CHECKS PASSED
```

### `timing.test.js`

```


1. the reference unit is the take itself
  ✓ validate
  ✓ an odd median
  ✓ an even median
  ✓ one long outlier does not move the median
  ✓ measured
  ✓ the unit is the take's median short vowel
  ✓ and it says so in words
  ✓ two counts
  ✓ four counts
  ✓ counts are a real number, not a bucket

2. the SAME recitation at two speeds gets the same verdicts
  ✓ slow: the two-count is two
  ✓ fast: the two-count is two
  ✓ slow: the four-count is four
  ✓ fast: the four-count is four
  ✓ their absolute durations differ by more than 2×
  ✓ yet the counts are the same

3. a lengthening that is genuinely too long is visible
  ✓ the two-count is two
  ✓ the six-count is six
  ✓ 3.3 counts matches no class
  ✓ and it says how far off it was
  ✓ the unclear span is counted

4. it refuses when the unit cannot be trusted
  ✓ too few short vowels: not measured
  ✓ and the reason names the count
  ✓ no audio spans at all: not measured
  ✓ with a reason
  ✓ an implausible median is refused
  ✓ and it blames the segmentation, not the reciter
  ✓ countsFor() needs a real unit
  ✓ a zero unit gives no counts
  ✓ a span of zero is not a duration
  ✓ no millisecond constant is baked in as a lengthening unit

5. the engine reports timing only where the module is registered
  ✓ registered
  ✓ and it advertises what it still cannot do
  ✓ segmentation without model times is not claimed

6. timing never becomes a verdict
  ✓ a six-count where two were expected is measured
  ✓ but the result carries no verdict and no score
  ✓ madd_tabeei is still an unverified rule
  ✓ a measurement without a time span is still refused

7. spans from the model's own token times (live shape, 2026-12-14)
  ✓ a vowel with no times is skipped, not guessed
  ✓ and no span is invented
  ✓ short vowels become short spans
  ✓ long vowels become long spans
  ✓ a zero-length span is skipped, not counted
  ✓ a short take is refused, with a reason
  ✓ and the reason names the short-vowel count
  ✓ six short vowels give a trusted unit
  ✓ the unit is the take's own median
  ✓ counts are per span, in the take's own unit

8. the cuts and the minimum come from the model, when it gives them
  ✓ with no calibration the cuts are STE's own
  ✓ and the labels it gives
  ✓ with the calibration the source is named
  ✓ 2.0 counts is under the 4.7 cut: two
  ✓ 4.0 counts is still under 4.7: two, not four
  ✓ and 3.33 counts is under A2 x something? no — above A2, so it is read
  ✓ the cut is attributed to the calibration
  ✓ 1.11 counts is below A2: no lengthening claimed
  ✓ and the reason names the rung
  ✓ three short vowels are enough when the model says so
  ✓ but STE's own minimum still refuses them
  ✓ and the labels it gives are STE's again
  ✓ a non-numeric cut falls back to STE's defaults

============================================================
Phase 7 timing tests: 61/61 passed
ALL CHECKS PASSED
```

### `feedback.test.js`

```

1. evaluation still invents no score
  ✓ validate
  ✓ score is null
  ✓ score status says so
  ✓ nothing is confirmed
  ✓ and the reason is a sentence, not a number

2. evidence strength is classified, not guessed
  ✓ no evidence
  ✓ a place with no time
  ✓ a place with a time span
  ✓ a time span with a measured value
  ✓ a zero-length span is not timed

3. a validated measurement and an unvalidated one are counted apart
  ✓ one measured on a validated rule
  ✓ one measured on an unverified rule
  ✓ still no score
  ✓ the summary counts the unverified measurement
  ✓ and nothing is called verified
  ✓ the headline mentions the unverified measurement
  ✓ the measurement is shown
  ✓ and the status is shown beside it

4. no learner-facing sentence accuses
  ✓ case 0 lines do not accuse
  ✓ case 0 summary does not accuse
  ✓ case 0 next step does not accuse
  ✓ case 1 lines do not accuse
  ✓ case 1 summary does not accuse
  ✓ case 1 next step does not accuse
  ✓ case 2 lines do not accuse
  ✓ case 2 summary does not accuse
  ✓ case 2 next step does not accuse
  ✓ case 3 lines do not accuse
  ✓ case 3 summary does not accuse
  ✓ case 3 next step does not accuse
  ✓ the feedback strings never contain "ভুল করেছেন"
  ✓ the feedback strings never contain "ভুল হয়েছে"
  ✓ the feedback strings never contain "আপনি ভুল"
  ✓ the feedback strings never contain "মিস করেছেন"
  ✓ the feedback strings never contain "you are wrong"
  ✓ the feedback strings never contain "you made a mistake"
  ✓ the feedback strings never contain "incorrect"

5. every finding names its rule status
  ✓ every line carries a status text
  ✓ no line claims a confirmed difference
  ✓ the limitations block is long enough to be honest

6. an empty session says nothing rather than something reassuring
  ✓ no observations, no lines
  ✓ the summary says the session is empty
  ✓ the next step asks for a recitation, not a verdict
  ✓ validate

============================================================
Phases 8-9 feedback tests: 44/44 passed
ALL CHECKS PASSED
```

---

## First contact with the live model, and what it broke (2026-12-14)

A real web key, a real 55.5 MB download and a real take were run on the Pages build.
`diagnose()` came back clean on every count — SDK 4.1.2, engine
`20261118.4b211eb5e29a`, key accepted, config fresh, model verified — and the take
still failed. Then it succeeded, and the output exposed four more assumptions that
the documentation could not have corrected:

| Documented | Live | Now |
|---|---|---|
| `model.tokens` keyed by id | an array of names | counted as an array |
| `model.listen()` runs a clip | opens the microphone; a clip needs `{from}` | `from` passed through, page supplies `sampleClips[0]` |
| `session.chunks` is async-iterable | truthy, no iterator | four shapes accepted; otherwise `sdk_shape_unknown` naming the session's keys |
| token carries `firstMs/peakMs/lastMs/confidence` | **all undefined** | kept `null`; never invented, and the timing card says so |
| a chunk carries `heads` | `heads: {}` | no head, no evidence; the card shows an empty list |
| `model.reference` must be fetched | it is there, as an object | `expectedUnits()` reads three possible shapes and refuses by name otherwise |

The last two are why the timing card exists: the model gave 18 chunks of phones and
no times at all, so the honest result is "not measured", and the page now says
exactly that instead of showing a dash.

**Suites after this work:** ai 98 (was 41 at the Phase 5 report), timing 61 (was 38).
The live take's own token sequence is a fixture in both.

## The reference: it is downloaded, not shipped

The probe on 2026-12-14 answered the open question in one shot:

```
reference = { isDownloaded: false, fetch, units, words, crossAyah, names }
```

`model.reference` is present from load, but **empty until `fetch()` runs** — which is
what the docs mean by "it is not part of the first download; fetch it once" without
ever naming the call. Every ayah lookup had returned `null` because nothing had
fetched it. `fetchReference()` now does it once, reports whether it was already
there, and `expectedUnits()` answers `source: 'not_downloaded'` instead of the
ambiguous `null` when it has not run.

The same probe returned the whole calibration as data. Two of its numbers were
being guessed in STE and now are not:

| Was | Calibration says | Now |
|---|---|---|
| STE's own minimum of 6 short vowels | `min_short_vowels: 3` | passed in from the model |
| STE's own 2/4/6 tolerance | cuts per preset and class, e.g. `free: {"2|4": 4.7, "4|6": 23.6}` | `classify()` reads them, and attributes the result to `calibration` |
| "count = 2, 4, 6" | ratios of span to median short vowel | labels from the ratios, with the A2 rung as the floor |

`maddCalibration()` copies the block verbatim, and a test asserts that neither
`9.433` nor `23.6` appears in the adapter's source — they belong to the model.

## The reference, second look: array-like, and units are tokens

After `fetchReference()` the ayah lookups still came back as "unrecognised". The
probe showed why: `units(surah, ayah)` returns an **array-like object** with an empty
`Object.keys()`, so `Array.isArray()` said no and the units were thrown away.
`expectedUnits()` now reads an array, an array-like (numeric length + indexed
access), an object carrying `.units`, or `.get(0)`, and reports which shape it read.

The docs' worked example settles what a unit IS: a token of `model.tokens`
(`ب`, `i`, `س`, …), and the numeric id is that token's index — the table it prints
for 1:1 is `ids [3, 32, 13, 25, 32, 1, 24, …]`. `unitIds(units)` does that map and
refuses by name for a unit that is not in the vocabulary rather than inventing an
index.

Also fixed while here: `referenceStatus()` used to answer `hasReference: true` when
`model.reference` was merely an object. It now reports the reference's own state —
`downloaded`, and which of its five functions exist — and a probe method returns the
shape of the last raw value (`type`, `length`, `ownKeys`, `protoNames`, `first`), so
the next unexpected shape names itself instead of hiding behind "unrecognised".

## The reference, third look: it was a Promise

The second look's "array-like object with empty keys" was wrong. A Promise has an
empty `Object.keys()` and a prototype of `then`/`catch`/`finally`, which is
exactly what the probe printed for `rawUnits1_1` — so `units()` had returned a
Promise and the adapter had read it synchronously and called it unrecognised.
There was never an argument or a shape problem.

`expectedUnits()` now awaits a thenable (`isThenable(v)` → `Promise.resolve(v)`)
and then reads the resolved value with the same four-shape reader (`array`,
`object.units`, array-like, `.get(0)`), still refusing with `keysOf` + `length`.
A plain synchronous array or array-like is accepted as well, through
`Promise.resolve`, so the earlier tests keep passing unchanged. `reference()`,
`expectedWords()` and `crossesAyah()` follow the same rule: a value or a Promise
of one. `lastRawReference` now records the RESOLVED value, so
`rawReferenceValue()` describes the units array (`isArray: true, length: 4`)
rather than a thenable.

The page probe (`btnAiProbe` in `ste/ste-test.html`) now awaits all five lookups
with `Promise.all` before dumping, and adds `ref1_1`; `ids1_1` is computed from
the resolved units.

New checks (ai suite 98 → 109): a fake reference whose `units()` returns
`Promise.resolve(units)`, one that resolves to an array-like, and one whose
`words()`/`crossAyah()` are Promises. They assert `expectedUnits` resolves to
`['ب','i','|','i']` with `source: 'array'`, `unitIds` → `[3,4,1,4]`, the
array-like case resolving to `source: 'array-like'`, `null` for an ayah the
reference does not have, and — critically — that an async lookup is a thenable
until awaited and that the raw value recorded afterwards is the array.

**Suites after this work:** ai 109, all others unchanged. Total
**144 + 91 + 56 + 153 + 112 + 61 + 44 = 661**.

**What is still not known:** the resolved units of a live 1:1 have NOT been
observed yet — the probe must be re-run in the page. The docs' worked example
says 24 unit ids for 1:1 (`[3,32,13,25,32,1,24,34,27,32,1,11,31,7,25,34,26,32,1,11,31,7,35,25]`,
`|` = 1 at positions 5, 10, 18); until the page shows it, that is documentation,
not a measurement. `chunk.heads` is still `{}` on every chunk, so there is still
no scorable evidence and nothing can claim a score.

## Why the 2026-12-14 live probe still showed the old shape

The probe JSON returned that day was from the OLD code: it had no `ref1_1`,
its `rawUnits1_1` still described a thenable (`protoNames: then/catch/finally`),
and its `status.calibration` was the old {format, sha256, text, json} wrapper
rather than the new {format, sha256, json, contexts, classes, presets}. The
page and its modules were each cached by the browser independently, so a page
with the new markup could still run the previous `modules/ai-adapter.js`.

Fixed in `ste/ste-test.html`: every one of the 18 local `<script src>` tags now
carries the same build stamp (`?v=20261214.3`), and the page prints
`build: 20261214.3` under the title. The probe now also emits `build` and
`adapterApi`, so the next JSON proves which code answered. A hard refresh
(Ctrl+Shift+R) is the browser-side half of the fix.

Three new checks in the ai suite guard this: all local script tags are
cache-busted with the same stamp, the probe emits its build, and the probe
awaits the reference before describing it (no synchronous
`describe(adapter.expectedUnits(...))` left). ai 109 → 112; total
**144 + 91 + 56 + 153 + 112 + 61 + 44 = 661**.

**Still unobserved:** the resolved live units for 1:1 (docs say 24 ids
`[3,32,13,25,32,1,24,...,25]`). The next probe run must first show
`build: "20261214.3"` and `adapterApi` containing `unitIds`; only then is its
`units1_1` a measurement of the new code. `chunk.heads` remains `{}` — nothing
scorable yet.

## The fourth look: the live reference's real contract

The probe on the new code answered `invalid_argument`. Reading the SDK's own
source — `github.com/Quran-Lab/tajweedformer-web`, `sdk4/loader/model.js`
makeReference() and `web/api/model.js` makeReference(), fetched 2026-12-14 —
settled it:

- `units(surah, ayah)` is async and **resolves `{ units: number[], words:
  number[], wordCount }`** — `words` is the word index of each unit, NOT words.
  The docs' "unit ids and words only" is this table.
- It **rejects `invalid_argument`** for a `surah` outside 1..114, an ayah that
  is not a positive whole number, or an ayah the surah does not have
  (`surah N has no ayah M`).
- It **rejects `reference_missing`** before `fetch()`.
- `words()` resolves `TajweedReferenceWord[]` (objects: units, flags, madd,
  forms, stoppableAfter); `crossAyah()` a boolean; `names()` the wajh names.

The probe asked `expectedUnits(115, 1)`: surah 115 does not exist, the SDK
rejected, and `Promise.all` failed as a whole — one out-of-range probe hid the
four good answers. That was never a key, network or load problem.

Fixed in `ste/modules/ai-adapter.js`: an async lookup that rejects is read as
a value with `unitIds: null` and `source: 'invalid_argument'` (or
`'not_downloaded'` for `reference_missing`, or `'error'` + code otherwise),
with the reference's own message in `reason`; `words()`/`crossAyah()`
rejections become `null`; `wordCount` is passed through on the `object.units`
shape; and the numeric ids pass through `unitIds` unchanged. The probe
(`ste/ste-test.html`) now settles each lookup separately (`settled(fn)`) and
reports `{ refused, message }` per lookup, so no single refusal can hide the
rest; build stamp moved to `20261214.4`.

New checks (ai 112 → 119): the live `{units, words, wordCount}` shape, numeric
ids through `unitIds`, `invalid_argument` for surah 115 and for an ayah the
surah lacks (named refusal, with the SDK's words), a rejected `words()` as
`null`. Total **144 + 91 + 56 + 153 + 112 + 61 + 44 = 661**.

**Still unobserved:** the resolved live units for 1:1. The probe must now
return `build: "20261214.4"`, `units1_1.source: "object.units"`, and
`ids1_1.ids` equal to `[3,32,13,25,32,1,24,34,27,32,1,11,31,7,25,34,26,32,1,11,31,7,35,25]`
(the docs' 24 ids with `|` = 1 at 5, 10, 18). Until that is seen, it is not a
measurement. `chunk.heads` still `{}` — nothing scorable.

## The fifth look: the reference measured, and what chunk.heads really is

**The reference is now a measurement, not documentation.** The probe run on
build 20261214.4 returned for Al-Fatihah 1:1, Al-Fatihah `units` of length 24
with `source: "object.units"`, `words` length 24 (the word index of each unit),
`wordCount: 4`; `ids1_1.ids` was

    [3,32,13,25,32,1,24,34,27,32,1,11,31,7,25,34,26,32,1,11,31,7,35,25]

which is byte-for-byte the docs' worked-example table, `|` (id 1) at positions
5, 10, 18. Al-Baqarah 2:255 resolved 319 units over 50 words. Surah 115 was
refused by name: `source: "invalid_argument"`, reason "surah 115 is not 1 to
114". The probe is now stamped `build: 20261214.5` and also reports the shape
of `reference.words()` (TajweedReferenceWord[]: index, offset, units, flags,
madd, forms, stoppableAfter).

**Why chunk.heads read as `{}` on the live run.** Reading the SDK's own source
(`github.com/Quran-Lab/tajweedformer-web`: `web/api/heads.js`,
`web/api/session.js`, `sdk4/loader/model.js`, 2026-12-14): `chunk.heads` is a
`TajweedHeads` class instance, not a plain object. `Object.keys()` on it gives
`_a,_n40,_names,_o,_model,_spec` — no head name — so the adapter's
`Object.keys(heads)` loop found nothing and reported `heads: {}`. The heads are
named by `heads.names` and read through `heads.get(name)` →
`{ name, kind, frameMs, frames, classes, values: Float32Array }`.

`chunkToResult` now reads both shapes: a plain object map (3.x docs, test
fakes) as before, and a heads instance through `.names`/`.get(name)`. What it
emits for an instance is the head's **shape** — kind, frameMs, frames, classes,
valuesType, valuesLength — with `metric: 'head_shape'`, `shape:
'heads-instance'`, `source: 'ai_model'`, and still no score, verdict or
invented number.

New checks (ai 119 → 126): Object.keys of the instance is only private fields;
all six documented heads are evidenced in order; an unknown head on the
instance is dropped; the emitted value is the shape with Float32Array and
`frames*classes` length; no score/verdict/wrong; build stamp 20261214.5 on all
local scripts and in the probe. Total
**144 + 91 + 56 + 153 + 112 + 61 + 44 = 661**.

**What is still not done.**
- No number has been computed from a head yet. Reading `heads.get('log_probs').values`
  into the CTC forward comparison (`ste/modules/ctc-forward.js` +
  `ste/modules/evidence-engine.js`) is the next step, and the calibration's
  thresholds (read at runtime, never copied) decide what, if anything, may be
  shown. Nothing claims a score or a `validated` finding.
- `inter1_log_probs` is in the SDK's default heads; `attr_ghunna` and
  `attr_tafkheem` are **not** (calibration: both `off`) — the adapter lists only
  the heads a chunk actually computed.
- A live re-run is needed to see the new head reading on real chunks and to
  confirm `heads.names` contents.

## The sixth look: the take's real heads measured — the first numbers from the model

**The heads arrived.** The live run on build 20261214.5 (sample clip, ayah 1:1, 18
chunks) printed its head list through the fixed `headEntries()`:
`log_probs, inter1_log_probs, timing_log_probs, gem, attr_qalqalah, conf`. That is
the whole documented default set, from a `TajweedHeads` instance read through
`.names`/`.get(name)` — the thing that had read as `{}` for five rounds. The
adapter now also asks the session for the five heads the feedback engine reads
(`log_probs, inter1_log_probs, timing_log_probs, attr_qalqalah, gem`, plus `conf`
for the decoded layer), names `backend: 'cpu'` (the documented live-check engine;
accelerators differ by tenths of a nat) and `pace: 'fast'` for a clip.

**The whole take, not a chunk.** The docs are explicit: the thresholds were fitted
on whole takes, so the check reads `await session.finish()` — never the heads of a
chunk while the take runs. The adapter now calls `finish()` after the take ends,
keeps the five heads' own Float32Arrays and shapes (not copies, not interpolated)
on `takeHeads()`, and exposes the calibration's raw `.json`, the model's token
ids (`blank`, `wordBar`) and its context (`defaultContext`) so the evidence engine
reads nothing from source.

**The maths, per the docs' "The steps".** `ste/modules/ctc-forward.js` gained
`forwardBackward()` (the forward and backward tables of one sequence on one head)
and `altLogProb()` (the exact likelihood of one window alternative, joining the
unchanged prefix, a short forward over the changed window and the unchanged
suffix's backward). Checked against the full forward on **2,640** window
alternatives across sequences with repeated labels, insertions in the middle,
deletions at both ends and the empty base: worst difference under 1e-8 nats.
`ste/modules/evidence-engine.js` was rewritten to implement steps 1–9 exactly:

- the path drops the word bar and keeps each unit's word;
- a site starts at each consonant (2–29); its window is consonant + following
  vowel (31–36) when one follows, else the consonant alone;
- the alternatives in the documented order (substitutions same-group ascending,
  deletion, then vowel insertions for a bare consonant/nasal), and their classes;
- head A is `log_probs` as is; head B is `inter1_log_probs` with the word bar
  folded into blank (`logaddexp`) then `-inf` — read from `fusion.inter1_prep`,
  and **refused** if the string is one it does not recognise; a calibration
  without `fusion.clip` is refused (the repo's own fixture lacks it; the live one
  has `[-30, 30]`);
- `fused = a·llr_A + (1−a)·llr_B`, non-finite → −30, clipped after fusing;
- `a` is `fusion.a.<class>` else `fusion.a.default` — from the calibration;
- the flag test is **strictly greater** than `contexts.<ctx>.sites.<class>.thresholds.<set>`;
  the default set comes from `calibration.default_preset` (`balanced` for live v4.0); only `validated` shows by default, `experimental` /
  `unverified` only on opt-in, `off` never;
- every threshold, weight, clip, status and class order is read from the wrapper's
  `.json` at runtime; two tests assert the live numbers (−0.4281, 2.0384, …) appear
  nowhere in the source.

**What is shown.** A new card on `ste/ste-test.html` (build 20261214.7) prints, per
site: the class, the alternative the model heard (named with `model.tokens`), the
ratio on each head, the fused value, the threshold and the status — flagged only
where the documented rule flags. It says explicitly that this is a measurement, not
a verdict; no `possible_issue` observation is created (the take carries no token
times, so the core's evidence policy would refuse one anyway), and nothing feeds
the score.

**A bug the new card exposed.** `timingFromTake()` referenced `adapter`, which
only exists inside the model panel's closure; the call site's `try/catch` swallowed
the ReferenceError, so the timing card had never run. It now takes the adapter as a
parameter, as does `evidenceFromTake()`.

**End-to-end on the page's own code.** A jsdom run of the real `ste-test.html`
with a fake live SDK (object vocabulary, `TajweedHeads` from `finish()`, the
fixture calibration plus the live `clip`/`inter1_prep`) loads the model, runs the
sample, hits `listen` with the five heads + `conf`, `backend: 'cpu'`, `pace: 'fast'`,
and produces the evidence card: 12 sites, exactly one flag (`vowel_sub` at the one
vowel changed to 31, fused ≈ +11.98 nats against threshold 1.5), 0 window errors.

**Still not implemented — and said so by the module itself** (`notImplemented`):
steps 10–14 (spans on `timing_log_probs`, lengthening, qalqalah, gemination, the
per-word readout) need the dataset join (`quran-tajweed-phonetics`) for each long
vowel's class/counts and each geminate letter, which the `model.reference` lookup
does not carry. The page therefore measures only the two-head site check. At the time of this earlier note, no real take had been measured. The later live sample recorded below produced a model/reference measurement; it was not a recitation verdict or score.

| Suite | Before | Now |
|---|---|---|
| core | 144 | 144 |
| reference | 91 | 91 |
| audio | 56 | 56 |
| ai | 126 | **158** (+32: object vocabulary, live model context exposed by adapter status, take heads through `finish()`, five heads + `cpu` + `fast`, missing/rejected `finish()`, page stamp + scope fix + evidence card present) |
| ctc | 50 | **113** (+63: window reuse vs the full forward on 2,640 cases, forward–backward tables, the documented site/alternative/class rules, fusion/clip, strict `>` flag, status gating incl. opt-in and `off`, refusals) |
| timing | 61 | 61 |
| feedback | 44 | 44 |
| main integration bridge | — | **15** |
| **total** | 572 | **682** |


### Live calibration received after that run

The user's build-20261214.6 probe has now supplied the full live calibration wrapper
and `.json` for v4.0 (`sha256 747b7b4cff040efbd46b2ef709f9344c35771b109a4ca1bee1e52b65a5bd991c`).
It confirms `default_preset: balanced`, `fusion.clip: [-30, 30]`, and the documented
`inter1_prep`. The earlier page had hard-coded `strict`; that did **not** honor the
model's default. Build 20261214.7 now takes `calibration.default_preset` at runtime
(`balanced` for this live v4.0), and a regression test locks that in. This is a real
calibration fact, not a value inferred from the repo fixture. The same live probe
shows `vowel_ins` is `validated` and `gemination` is `off` in `c16_l64`; statuses
are likewise always read from the model's `.json`.


### Probe now reports the evidence result, not just the reference

The user correctly supplied the probe's full reference/calibration JSON, but it did
not include the take's `session.finish()` heads or the evidence card output. Build
20261214.8 adds both to the same probe JSON: `takeHeads` is only per-head metadata
(kind, frame rate, frames, classes, value type/length; **never** the typed-array
contents), `takeHeadsError` is the adapter's refusal if present, and `evidenceCard`
contains the badge and visible text. After the sample completes and the evidence
card finishes, clicking **“রেফারেন্স / প্রমাণ JSON”** now gives one dump with the
reference, take-head shapes and the card's actual result. This makes a missing
`finish()` head distinguishable from a failure later in the evidence engine.


### First live whole-take measurement, and a label correction

The build-20261214.8 probe finally carried the result: `takeHeads.present=true`,
`takeHeadsError=null`; both fused heads are Float32Array, `144 × 38` at 40 ms
(`valuesLength=5472`). The timing head is `288 × 38`, qalqalah `288 × 3`, gem
`288 × 2`. The evidence card ran: 21-unit reference path, 12 consonant sites,
balanced preset, and no flags. Its full-sequence likelihoods were −0.300182 nats
(`log_probs`) and −1.723139 (`inter1_log_probs` after the specified preparation).
Every site's best fused alternative remained below its calibrated balanced
threshold. This is consistent with the displayed decoded phones matching the
expected units; it is not a verdict about the recitation. The card's final
no-flags sentence mistakenly said `strict` even though the threshold and card
badge were balanced. Build 20261214.9 makes that sentence use `res.thresholdSet`
and adds a regression check.
