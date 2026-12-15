# Quran Lab SDK — verified facts

Every line below was read from the official documentation on **2026-12-14** and
is quoted with its source. Nothing here is from memory, and nothing here is a
measurement of ours. When the SDK changes, this file must be re-read, not edited
from intuition.

Sources:

- `sdk.quranlab.ai/docs/quickstart/web`
- `sdk.quranlab.ai/docs/feedback`
- `sdk.quranlab.ai/docs/reference`

---

## Loading

```html
<script src="https://web.quranlab.ai/4/loader.js" crossorigin="anonymous"></script>
```

Fallback, if that host is unreachable:

```html
<script src="https://web.quranlab.ai/4/loader.js" crossorigin="anonymous"
  onerror="var s=document.createElement('script');s.src='https://web2.quranlab.ai/4/loader.js';s.crossOrigin='anonymous';document.head.appendChild(s)"></script>
```

npm package: `@quran-lab/tajweedformer@4.1.2` (a thin wrapper; **the model never
comes through it**).

## The key

- A **web** key is public by design and works only from the exact https origins
  registered for it. This project's origin is `darulmustafa.github.io`.
- The page needs a secure context (`https`, or `http://localhost` — and
  `localhost` needs a *development* key).
- So the key is supplied by the page at runtime. It is never committed, and STE
  sends nothing anywhere until a user asks for the model.

## Client → model → listen

```js
const client = await QuranLab.TajweedClient.create({ key });  // ASYNC
const model  = await client.model();                         // ~55.5 MB first time
const session = await model.listen({ endOnSilenceMs: 1500 });
for await (const chunk of session.chunks) { /* chunk.decoded, chunk.heads */ }
```

- **`TajweedClient.create` is awaited.** (An earlier draft of our adapter
  treated it as synchronous.)
- First visit downloads **55.5 MB** once per site; later visits are served from
  browser storage, including offline. A browser that blocks storage downloads it
  every visit.
- `listen()` asks for microphone permission, captures at the device's own rate,
  and tells the session that rate. **STE does its own capture and resampling,**
  so when the SDK is driven by `session.push(samples)` the samples must be mono
  at **16 kHz**.
- No microphone at all: `model.sampleClips` holds short clips that run through
  the same path.
- Chunks arrive **every 320 ms**; the engine runs in a Worker inside Quran Lab's
  frame.

## What a chunk carries

`chunk.decoded` — `text`, `tokens`, `words`, `settled`, `isFinal`:

| Field | Type | Note |
|---|---|---|
| `text` | string | what was heard |
| `tokens[]` | array | each `{ id, name, firstMs, peakMs, lastMs, confidence }` — **times already in milliseconds** |
| `words[]` | array | the decoded words |
| `settled` | **number** | the **count** of leading tokens that will not change any more — not a boolean |
| `isFinal` | boolean | true on the last chunk |

`chunk.heads` — the raw network outputs, twelve of them:

| Head | Rate | Kind |
|---|---|---|
| `log_probs` | 40 ms | CTC log-probabilities over 38 tokens |
| `inter1_log_probs` | 40 ms | CTC from an early layer |
| `inter4_log_probs` | 40 ms | CTC from a middle layer (diagnosis) |
| `id_log_probs` | 20 ms | identity CTC |
| `timing_log_probs` | 20 ms | durations / lengthening |
| `gem` | 20 ms | gemination, probabilities per class |
| `attr_tafkheem` | 20 ms | thin / heavy / low heavy |
| `attr_ghunna` | 20 ms | none / plain / geminate / ikhfa / idgham with ghunna |
| `attr_qalqalah` | 20 ms | none / sughra / kubra |
| `attr_face` | 20 ms | none / imala / tasheel / sakt |
| `boundary` | 20 ms | logit per frame (sigmoid) |
| `conf` | 20 ms | confidence logit per frame |

A session computes `log_probs`, `inter1_log_probs`, `timing_log_probs`, `gem`,
`attr_qalqalah` and `conf` unless others are requested.

## The vocabulary

`model.tokens` — **38 tokens**: blank (id 0), word boundary (id 1), the 28 consonants
(ids 2–29), the ikhfa nasal (30), the short vowels a/i/u (31–33), the long vowels
/aa/ii/uu (34–36), and one token for foreign sounds (37). It is an **object** in 4.x
(`{ count, blank, wordBar, name(id), id(name) }`), not an array — see "The vocabulary" below.

## The calibration (read it, never copy it)

`model.calibration` is read-only data that **the SDK never applies**. It holds:

- `classes` of single-unit difference: `vowel_sub`, `vowel_del`, `vowel_ins`,
  `short_to_long`, `long_to_short`, `cons_sub`, `cons_del`, `insertion`;
- four threshold sets — `strict`, `balanced`, `sensitive`, `very_sensitive` — each
  fitted to a target **false-alarm rate on correct recitation**;
- per context `fusion`: the two heads used (`log_probs` and `inter1_log_probs`),
  a weight `a` per class, how `inter1_log_probs` is prepared (word boundary
  merged into blank), and the clip;
- per context and class, a threshold in nats for each set, and a `status`:
  `validated` / `experimental` / `unverified` / `off`;
- per context numbers for **lengthening** (`madd`, from `timing_log_probs`),
  **qalqalah** (from `attr_qalqalah`), **gemination** (from `gem`), and — when the
  build has it — a per-word readout (`word`).

> "The thresholds may differ from one model version to the next. Read them from
> the loaded model; never copy them into your code."

For **this release** (V4, model card): gemination is `off`, qalqalah is
`experimental`; `attr_ghunna` and `attr_tafkheem` have **no validated
thresholds**. Phone recordings and children's voices are the weakest case. Lāzim
lengthening has too few calibration sites; muttasil is the weakest class.

## The reference (observed on the live model, 2026-12-14)

`model.reference` is a lookup over `quran-tajweed-phonetics`, and **its live shape
is none of the shapes the docs suggest**. Read from the SDK's source
(`github.com/Quran-Lab/tajweedformer-web`: `sdk4/loader/model.js`, `web/api/heads.js`,
`web/api/session.js`) and confirmed by live probe runs on the Pages build:

| Fact | Observed |
|---|---|
| own keys | `isDownloaded`, `fetch`, `units`, `words`, `crossAyah`, `names` |
| delivery | **not** in the first download; call `await reference.fetch()` once, then `isDownloaded` is `true` |
| `units(surah, ayah)` | **async**; resolves `{ units: number[], words: number[], wordCount }` — `words[i]` is the **word index** of `units[i]`, not a word; ids are `model.tokens` ids |
| refusals | **rejects** `invalid_argument` for `surah ∉ 1..114`, a non-positive ayah, or an ayah the surah lacks (`surah N has no ayah M`); rejects `reference_missing` before `fetch()` |
| `words(surah, ayah)` | **async**; `TajweedReferenceWord[]` — each `{ index, offset, units, flags[], madd[], forms[], stoppableAfter }` |
| `crossAyah(surah, ayah)` | **async**; a boolean (whether the ayah's forms cross the boundary) |
| `names()` | **async**; the wajh names |
| rule ids | not in the lookup: a ruling id resolves through the dataset's `rulings.jsonl`; the table holds units and words only |
| verified row | Al-Fatihah 1:1 → 24 units / 4 words, ids `[3,32,13,25,32,1,24,34,27,32,1,11,31,7,25,34,26,32,1,11,31,7,35,25]`, `|` (id 1) at 5, 10, 18 — byte-for-byte the docs' worked example; Al-Baqarah 2:255 → 319 units / 50 words; surah 115 → `invalid_argument` |

## The heads a chunk carries (live SDK 4.x)

`chunk.heads` is **not a plain object** — it is a `TajweedHeads` class instance:

- `Object.keys(chunk.heads)` → `_a, _n40, _names, _o, _model, _spec` (private fields only; no head name).
- `chunk.heads.names` → the head names the take computed, in model order
  (`log_probs, inter1_log_probs, timing_log_probs, gem, attr_qalqalah, conf` for defaults).
- `chunk.heads.get(name)` → `{ name, kind: 'ctc'|'attribute', frameMs: 40|20, frames, classes, values: Float32Array }`
  — `values` is `frames × classes` row-major; `null` when the take did not compute that head; throws `invalid` for an unknown name.
- `chunk.heads.greedy(name)` → per-token `{ id, firstMs, peakMs, lastMs }`; `chunk.heads.decoded()` → the decoded layer.
- **Whole-take heads** come from `await session.finish()` (the same `TajweedHeads` over the joined arrays);
  the docs say to read the calibrated check from `finish()`, **never** from single chunks' heads.

`chunk.decoded` is an enumerable lazy getter over the take-so-far store: `text`, `tokens`, `words`, `frames`,
`settled` (a **count** of settled leading tokens), `isFinal`.

## The vocabulary (live SDK 4.x)

`model.tokens` is an **object** in the 4.x loader (`makeTokens`):
`{ count, blank, wordBar, name(id) → string|null, id(name) → number|null }`, count 38; `blank = 0`,
`wordBar = 1`. The 3.x docs describe an array of names — the adapter reads both shapes; an earlier
adapter only understood the array and reported `null`.

## The calibration's real nesting (read from the live `model.calibration`, 2026-12-14)

`model.calibration` is a wrapper `{ format, sha256, text, json, contexts[], classes[], presets[] }`;
the thresholds are in `.json`:

```
json.format                  "quranlab.tajweed-calibration/1"
json.model_id                "v4.0"
json.classes                 ["vowel_sub","vowel_del","vowel_ins","short_to_long",
                              "long_to_short","cons_sub","cons_del","insertion"]
json.contexts.<ctx>.fusion   { heads: ["log_probs","inter1_log_probs"],
                               a: { cons_sub: 0.5, cons_del: 0.5, default: 0.8 },
                               inter1_prep: "'|' (id 1) merged into blank (logaddexp), then -inf",
                               clip: [-30, 30] }
json.contexts.<ctx>.sites.<class> { status: "validated"|"experimental"|"unverified"|"off",
                               thresholds: { strict, balanced, sensitive, very_sensitive } (nats on the fused value),
                               evidence: { … fit/test read … } }
json.contexts.<ctx>.madd, .qalqalah, .gemination, .word, .ghunna, .tafkheem
```

The fusion weight is `a.<class>`, else `a.default`. The clip is applied **after** fusing,
never to each head before. `madd`, `qalqalah` and `gemination` carry their own `status`
and thresholds (`qalqalah.tau` / `preset_tau`, `gemination.tau`, `madd.cuts` / `preset_cuts`).

## The calibrated check (sdk.quranlab.ai/docs/engine, "The steps", read 2026-12-14)

1. path P = expected units **without** the word bars, with the word of each unit;
2. head A = `log_probs` as is; head B = `inter1_log_probs` with the word bar merged into blank
   (`logaddexp`), then `-inf` — as `fusion.inter1_prep` says;
3. full-sequence CTC forward log-likelihood on each head (whole take, after `finish()`);
4. a **site** starts at each consonant unit (ids 2–29); its window is that consonant plus the
   following vowel (ids 31–36) when one follows, else the consonant alone;
5. alternatives per window position in order: every substitution by another id in the same
   group ascending (consonants+ikhfa nasal 2–30; vowels 31–36), the deletion of that unit,
   then — for a consonant/nasal with no vowel after it in the window — the insertion right
   after it of each vowel 31–36 ascending;
6. classes: same vowel, other length → `short_to_long` / `long_to_short`; other vowel-for-vowel
   → `vowel_sub`; other substitution → `cons_sub`; deleted vowel → `vowel_del`; other deletion
   → `cons_del`; insertion → `vowel_ins`; `insertion` never arises from this list;
7. `llr_A = LL(A,S) − LL(A,P)`, `llr_B` the same on B; `fused = a·llr_A + (1−a)·llr_B`;
   non-finite → `−30`; then clip to `fusion.clip`;
8. per site and class keep the alternative with the largest fused value (ties: first in step 5's order);
9. flag a class at a site when its status lets it show **and** `fused > thresholds.<set>`
   (strictly); the site's class is the flagged class with the largest fused value
   (ties: the calibration's `classes` order); default set is `calibration.default_preset`
   (`balanced` in this v4.0 live calibration); only `validated` may show
   unless the learner opted in; `off` never shows.

Steps 10–14 (spans on `timing_log_probs`, lengthening, qalqalah, gemination, per-word readout)
need the dataset join (`quran-tajweed-phonetics`) and are **not** implemented in STE.

## What the SDK does NOT do

**Quran Lab ships no scorer.** The SDK is an inference engine: audio in, the
model's output out. It never compares a recitation with an expected ayah and
never says something was wrong. Building the feedback is the app's job, on the
model's output — which is exactly what STE was designed around.

---

## Consequence for STE

| Decision | Why |
|---|---|
| The key is entered by the user on the page, never committed | it is origin-locked to `darulmustafa.github.io` and belongs to the project owner |
| The SDK script is fetched only when the user asks for the model | a page that never asks never contacts Quran Lab, and 55.5 MB is a real cost on a classroom phone |
| Token times are taken as **milliseconds** | documented field names `firstMs`/`peakMs`/`lastMs` |
| `settled` is stored as `settledCount` | documented as a count, not a boolean |
| Thresholds are read from `model.calibration` at runtime | documented instruction; a constant in source goes stale silently |
| Gemination is treated as `off`, qalqalah as `experimental` | this release's model card — read from the model, not assumed |
| `model.reference` is fetched separately | it is not in the first download |
| STE keeps its own capture pipeline | the documented 16 kHz mono input is what our resampler already produces, and one microphone owner stays in control |
