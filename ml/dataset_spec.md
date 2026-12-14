# Madd dataset specification

The model is only as good as this data. Read this before recording.

## Goal

Per **Quran word** (not per ayah), classify which madd rule the reciter used:

| label | rule | harakat | notes |
|---|---|---|---|
| `none` | no madd | – | ordinary letters, consonants, short vowels |
| `tabee` | مدّ طبيعي | 2 | natural madd: ا و ي held twice |
| `muttasil` | مدّ متصل | 4–5 | long vowel + hamza in the same word (جَآءَ) |
| `munfasil` | مدّ منفصل | 4–5 | word-final long vowel + hamza-opening next word |
| `lazim` | مدّ لازم | 6 | الٓمٓ, ضرورة: closed madd |
| `arid` | مدّ عارض للسكون | 2–6 | ayah-final long vowel (waqf) |

`madd.js` (`QuranMadd.classifyMadd`) already implements these rules from the
Uthmani text; use it to **pre-label**, then have a human correct it.

## Folder layout

```
ml/data/
├── audio/                      # wav, 16 kHz, mono, 16-bit PCM
│   ├── ar.alafasy/             # one folder per reciter
│   │   ├── 001.001.01.wav      # surah.ayah.word  (1-based word index)
│   │   └── ...
│   └── <your-recording>/       
└── labels.csv                  # one row per clip
```

`labels.csv`:

```csv
path,surah,ayah,word_idx,word,label,harakat,reciter,license,riwayah,teacher_checked
ar.alafasy/001.001.01.wav,1,1,1,بِسْمِ,none,,ar.alafasy,open, hafs,no
ar.alafasy/001.001.02.wav,1,1,2,ٱللَّهِ,none,,ar.alafasy,open,hafs,no
ar.alafasy/002.001.01.wav,2,1,1,الٓمٓ,lazim,6,ar.alafasy,open,hafs,yes
```

### Field rules

* `harakat` — the **measured/annotated** length for `arid`/`muttasil` (2 or 4–6);
  leave empty for `none`/`lazim`/`tabee` where the rule fixes it.
* `riwayah` — `hafs`, `warsh`, `qalun`… **never mix them in one model.**
* `teacher_checked` — `yes` only when a qualified teacher listened to the clip.
  Train only on `yes` for the *evaluation* set; `no` data may be used for
  pre-training but must be reported separately.
* `license` — must permit ML use. Do not add data you cannot redistribute or
  use for training.

## How to cut clips (must be reproducible)

```bash
# 1. one surah as ayah-level mp3 (permission-checked source!)
# 2. split ayah mp3 into words using the ayah's word boundaries:
python ml/cut_clips.py --audio surah_002.mp3 --ayah 2:1 --out ml/data/audio/mine
```

A word boundary that is not known from a timing file is **estimated** from the
energy dips; every clip made that way is flagged `boundary=auto` in the CSV, and
must be spot-checked. Wrong boundaries teach the model the wrong duration.

## Size targets (honest)

| stage | clips | purpose |
|---|---|---|
| smoke test | 300 | pipeline works, nothing more |
| first model | 3 000 | tabee vs none, single reciter |
| useful | 15 000 | + muttasil/lazim, 3+ reciters |
| real claim | 50 000+ with **teacher-checked** held-out set | report precision/recall honestly |

Anything below 3 000 clips cannot support a tajweed claim; the README and the
UI say so.

## Evaluation protocol (no cheating)

1. Split **by reciter** for the generalisation number, and **by surah** for the
   "new passage" number. Never split randomly across words of the same ayah.
2. Report per-class precision/recall and the **false-accept rate for wrong
   madd** (the error that would embarrass a student).
3. Calibrate: if the model is not confident, output `uncertain`. The app already
   shows "যাচাই হয়নি" and must keep doing so for uncertain frames.
4. An AI result is a hint for a teacher, never a fatwa.
