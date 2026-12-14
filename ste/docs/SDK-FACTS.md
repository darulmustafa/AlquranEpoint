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

`model.tokens` — **38 tokens**: blank, word boundary, the 28 consonants, the
ikhfa nasal, the short vowels a/i/u, the long vowels aa/ii/uu, and one token for
foreign sounds.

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

## The reference

`model.reference` — a lookup of the expected units per ayah. It is **not** part
of the first download; it is fetched once. Its ids are `model.tokens` ids. The
underlying dataset is `quran-tajweed-phonetics` (6,236 ayahs, 522,475 phones)
made by `quran-g2p`; each phone carries the rulings that produced it. A ruling id
resolves through the dataset's `rulings.jsonl` to its name and classical
citation, and `rule_citations.jsonl` puts that citation on a printed page with a
link.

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
