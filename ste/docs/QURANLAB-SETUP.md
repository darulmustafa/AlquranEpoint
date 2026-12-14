# Quran Lab setup — what must be sent, and what is already done

The Quran Lab portal hands a developer one prompt for a coding assistant. That
prompt runs a "skill" against `https://api.quranlab.ai`. **This sandbox cannot
reach that host** (only github.com, npmjs.org and pypi.org are reachable), and the
key and setup token in the prompt arrive masked. So the API half cannot be run
from here. This file records exactly what that API call should contain, and what
in this repository it describes truthfully.

The SDK-side half — installing the SDK, calling the documented API, using
`model.calibration` at runtime, `prefetch()`, `diagnose()`,
`session.reportRecited` — **is already implemented** in
`ste/modules/ai-adapter.js` and covered by `ste/test/ai.test.js`.

---

## What the portal needs (step 2 and step 9 of the skill)

`POST https://api.quranlab.ai/v1/setup` with `Authorization: Bearer <setup token>`
and a body like this. Every value below is read from this repository; nothing is
invented.

```json
{
  "tool": "<the assistant you use — e.g. Cursor, Claude Code>",
  "skill": "3.1.35",
  "key": {
    "name": "AlquranEpoint, Web, production",
    "type": "web",
    "environment": "production",
    "origins": ["https://darulmustafa.github.io"]
  },
  "declaration": {
    "name": "AlquranEpoint — Salamot Tajweed Engine",
    "description": "A free, non-commercial Quran reading web app for Bengali-speaking learners. Its tajweed practice page lets a learner recite one ayah and shows, in Bengali, what the model heard, always labelled unverified and never as a teacher's ruling.",
    "platforms": ["web"],
    "on_device": true,
    "server_side": false,
    "batch_processing": false,
    "payment": false,
    "religious_ruling": false,
    "trains_other_models": false,
    "url": "https://darulmustafa.github.io/AlquranEpoint/ste/ste-test.html",
    "source": "https://github.com/darulmustafa/AlquranEpoint"
  }
}
```

The skill's own field list (`ref/declaration.md`) carries a `status`, `basis` and
`evidence` per value. The safe answers for this project:

| Field | Value | Basis in this repository |
|---|---|---|
| `payment` | `false` | the licence accepted at sign-up is NPL-1.3; nothing is sold, and `ste/README.md` says so |
| `religious_ruling` | `false` | `score: null`, all 18 rules `unverified`, every learner sentence says "যাচাই হয়নি" (`ste/test/feedback.test.js` asserts it) |
| `trains_other_models` | `false` | nothing here trains anything; `docs/SDK-FACTS.md` records that the SDK ships no scorer |
| `on_device` | `true` | the model runs in the learner's browser through the web SDK |
| `server_side` / `batch_processing` | `false` | no server exists; the app is static files on GitHub Pages |
| `sharing` | the SDK's own sheet | not touched by this app (Rules, "Sharing") |

## What is already implemented, and where

| Skill requirement | Where it is |
|---|---|
| the four calls (`create`, `model()`, `listen()`, `chunk.decoded`) | `createQuranLabAdapter` in `ste/modules/ai-adapter.js` |
| `TajweedClient.create` awaited (it is async) | same, `ensureClient()` |
| token times in ms, `settled` as a count | `chunkToResult()` |
| thresholds from `model.calibration`, never in code | `load()` + `ste/modules/evidence-engine.js`; a test asserts no threshold is hard-coded |
| `client.prefetch()` at first launch | `prefetch()` |
| `client.diagnose()` read and acted on | `diagnose()` + the page's diagnose button |
| `session.reportRecited` at the end of every take | `listen({ recited })` — and **nothing** is reported when the ayah is unknown |
| feedback built on the documented engine, not a text diff | `ste/modules/ctc-forward.js` + `ste/modules/evidence-engine.js` |
| the SDK's own microphone **not** used; the app owns its audio | `ste/modules/audio-engine.js` captures at 16 kHz mono |

## What is deliberately NOT done

- **No `QURANLAB_KEY` is committed anywhere.** The key is typed into the page at
  runtime, which is the web equivalent of a git-ignored config file. The repo has
  no `.env` and no key.
- **No assistant token is stored.** `~/.config/quranlab/assistant-token` belongs to
  the machine that runs the skill; this sandbox cannot write it meaningfully and
  cannot reach the API anyway.
- **No screen was added to the main app.** The tutorial page is separate by design;
  integrating it is Phase 11 and needs the owner's permission.

## If you run the skill yourself

The prompt is safe to paste into an assistant **that has internet access**, but
tell it to stop at step 3: this project already has the SDK wiring (steps 4, 5,
7 and 8 are implemented and tested), and letting it "add what is missing" would
rewrite working code. The only thing genuinely missing is the portal registration
(`POST /v1/setup`) and the key itself.

Simplest path, no assistant needed:

1. `sdk.quranlab.ai` → **Keys** → new **web** key, production, origin
   `https://darulmustafa.github.io`.
2. Open `https://darulmustafa.github.io/AlquranEpoint/ste/ste-test.html`, paste the
   key into the **AI মডেল** card, press **মডেল লোড করুন** (~55.5 MB, once).
3. Press **নমুনা ক্লিপে চালান** — a real model output with no microphone — then
   **diagnose()**.
