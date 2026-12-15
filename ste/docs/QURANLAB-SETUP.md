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
| SDK microphone ownership | main-app measurement pauses the legacy tracker and local signal test before `model.listen()`; on completion they are restored |

## What is deliberately NOT done

- **No `QURANLAB_KEY` is committed anywhere.** The key is typed into the page at
  runtime, which is the web equivalent of a git-ignored config file. The repo has
  no `.env` and no key.
- **No assistant token is stored.** `~/.config/quranlab/assistant-token` belongs to
  the machine that runs the skill; this sandbox cannot write it meaningfully and
  cannot reach the API anyway.
- **The main reader now has a separate measurement card.** It requires explicit
  consent, a runtime key and model/reference downloads. It is measurement-only;
  it does not create observations, verdicts or scores.

## If you run the skill yourself

The key setup is an owner action: create the origin-restricted web key in the
Quran Lab portal, then enter it into the main reader only when choosing to run the
measurement. The code and automated integration tests are already in place; the
key is not committed, and live-device validation remains a separate requirement.

Simplest path, no assistant needed:

1. `sdk.quranlab.ai` → **Keys** → create a production **web** key restricted to
   `https://darulmustafa.github.io`.
2. Open the main app at `https://darulmustafa.github.io/AlquranEpoint/`, open a
   reader, enter the key in **পুরো আয়াতের মডেল–reference মাপ**, and choose
   **মডেল প্রস্তুত করুন**. Confirm the model/reference downloads (~55.5 MB first
   model download).
3. Select one ayah, choose **নির্বাচিত আয়াত পড়ে মাপুন**, grant microphone
   access, read that ayah and pause for the SDK's silence cutoff. The card shows
   a model/reference comparison, not a learner verdict. The integration doesn't
   persist the key; close/reload loses the entered key.
