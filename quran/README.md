# কুরআন পাঠ — the para-based platform

A separate platform from the main app, built for one specific complaint:

> "মাইক্রোফোন ট্র্যাকার আর আয়াত বায় আয়াতের অনুবাদ আলাদায় নিয়ে যায়"
> (the microphone tracker and the ayah-by-ayah translation drag each other apart)
> "মাইক্রোফোনের সাহায্যে যেখানে পাঠ করবে যেইটা আলাদা করো"
> (make reading and microphone-following separate things)
> "পারা অনুযায়ী করো"  •  "মাইক্রোফোনের সিস্টেমটা ঠিকই রাখবে"

Open it at **`/quran/index.html`** (also linked from the main app's home screen).

## The split, as built

| screen | shows | has a microphone? |
|---|---|---|
| **পারা** (index) | 30 paras, each with its real start → end ayah | no |
| **সূরা** | 114 surahs, ayah count, para, page | no |
| **পাঠ** (read) | Arabic + Bengali **per ayah**, bookmark, jump to `36:2` | **no** — deliberately none |
| **শোনা** (listen) | one ayah per line, only what the mic heard, live madd length | yes — the only place |

The two screens never share a viewport. Leaving the listen screen stops the
microphone; the read screen has no mic control at all. That is the whole point,
so it is asserted by a test rather than left to review.

## Data is local, not an API call

`js/quran-data.js` (3.4 MB) is generated once and committed:

| field | source | licence |
|---|---|---|
| Arabic (Uthmani) | `quran-json@3.1.2` → The Noble Qur'an Encyclopedia | CC-BY-SA-4.0 |
| Bengali translation | same file | CC-BY-SA-4.0 |
| juz / page / surah structure | `quran-meta@7.1.0` (Hafs) | MIT |

Why: the old reader resolved pages from `api.alquran.cloud` on every open. In a
classroom with no wifi that is a blank screen. Because the structure is now
local, a para opens instantly and the ayah walk is exact.

Regenerate with:

```bash
mkdir -p /tmp/qmeta && cd /tmp/qmeta && npm init -y
npm i quran-json@3.1.2 quran-meta@7.1.0
node /path/to/AlquranEpoint/tools/build_quran_data.mjs /tmp/qmeta/node_modules
```

The previous hand-typed para table was **wrong** (it put para 19 at 25:1 and
para 30 at 24:1). Every boundary now comes from `quran-meta`'s ayah→juz map, and
`test/platform.test.js` pins the four boundaries that were wrong.

## The microphone system is the same code, not a fork

`tools/sync_shared.sh` copies `js/tracker.js`, `js/madd.js`, `js/madd/features.js`
and the model from the main app into `quran/js/`. Edit in `js/`, then re-run it.
Both suites are run after every sync — a tracker fix that breaks one app and not
the other is the failure mode this prevents.

## Tests

```bash
cd quran/test && npm i && node platform.test.js && node recitation.test.js
```

`platform.test.js` — 30 paras, 6236 ayahs, every ayah has Arabic **and**
Bengali, para boundaries match the authoritative map, the read screen has no
mic, the listen screen has no translation, the listen screen builds its target
words.

`recitation.test.js` — the real `QuranTracker`, driven by a fake
`SpeechRecognition`, fed the actual words of Yasin 1–2. It checks that ayah 1
goes green and that the cursor lands on the ayah **after** the words spoken
(`pos` is the next word to read). That distinction is easy to get wrong: the
first version of the test expected the cursor to stay on the ayah just
finished, and "fixed" production code to match — which broke the main app. The
tracker was right; the test was wrong.

## Bugs found while building this

1. **Hand-typed para table was wrong** — paras 19 and 30 started on the wrong
   ayah. Replaced with generated data from `quran-meta`, and pinned by tests.
2. **`quran-json`'s Bengali "translation" of a surah name is a translation**
   ("সূচনা", "বকনা-বাছুর"), not a name. Surah names are now a curated table;
   Arabic names come from `quran-meta`.
3. **Dropdown of mic state** — the listen screen never updated `location.hash`,
   so the next `hashchange` re-routed to the read screen and killed the mic
   mid-ayah. Fixed by making the listen view own its hash and reuse its window.
4. **`stopMic()` fired without a live mic**, which stopped a tracker that had
   just started (a `start()` race). It now returns unless tracking is real.
5. **Word filtering broke alignment** — dropping short words meant 36:1 (`يس`)
   never entered the target list, so green landed one ayah early.

## Honest limits

- The **madd length in harakat** shown on the listen screen is a real DSP
  measurement. The **madd name** comes from the checkpoint in `js/madd/model/`,
  which is trained on synthetic tones — the UI labels it as such.
- Following a recitation needs the browser's Speech Recognition; on Chrome
  Android that means an Arabic language pack and a network connection. The
  on-screen help says this instead of pretending the page is broken.
- Makhraj, ghunnah and sifaat are not judged anywhere.
