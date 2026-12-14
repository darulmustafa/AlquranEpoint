# ml/ — the madd audio model

A real, runnable pipeline: labelled clips in, a trained classifier out, and that
classifier running in the browser. Everything here has been executed; the
numbers in `README.md` come from these scripts.

## Honest status

The shipped checkpoint (`js/madd/model/`) is trained on **synthetic tones**
(`make_synthetic.py`). It proves the machinery works end to end. It does **not**
prove tajweed judgement — it has never heard a human recite. Do not quote its
accuracy as a tajweed result.

What *is* a real measurement today: the held-vowel **length in harakat**, computed
with DSP in `js/madd.js` using the reader's own short-vowel unit. That needs no
model and makes no claim beyond duration.

## Pipeline

```
make_synthetic.py ─┐
 dataset_spec.md   │  (real clips: same folder + labels.csv layout)
                   ▼
                 data/  ──►  features.py  ──►  train.py  ──►  runs/madd/madd.pt
                                │                               │
                     (numpy, 512-pt FFT)             export_onnx.py ─► madd_model.onnx
                                │                               │
                     js/madd/features.js              export_weights.py ─► madd_weights.json
                                │                               │
                                └──────► js/madd/runtime.js ◄───┘
```

## Commands

```bash
python ml/make_synthetic.py --out /tmp/madddata --per-class 110
python ml/train.py     --data /tmp/madddata --epochs 22 --out runs/madd
python ml/export_onnx.py --run runs/madd --out ../js/madd/model
python ml/export_weights.py --onnx ../js/madd/model/madd_model.onnx \
                            --out ../js/madd/model/madd_weights.json
```

(On this machine the interpreter is `/tmp/venv/bin/python` — numpy, torch CPU,
soundfile, onnx, onnxruntime.)

## The three checks (run them after touching features or the model)

| script | question it answers | last result |
|---|---|---|
| `make_parity_vectors.py` + `check_parity.js` | does the browser compute the SAME features as python? | max \|diff\| 0.0000 |
| `make_runtime_vectors.py` + `check_runtime.js` | does the JS forward pass match ONNX Runtime? | max \|diff\| 1.7e-5, argmax 5/5 |
| `make_predict_vectors.py` + `check_predict.js` | does the whole browser path still classify held-out clips? | 29/36 = 0.806 |

## Feature contract — change one side, change all three

```
spec  (3, 64, 24) float32
      ch0 = log-mel, z-scored (mean/std over the whole clip)
      ch1 = delta of the RESIZED log-mel (resize first, delta second)
      ch2 = ch0 * log(frame_energy + 1e-3)
stats (8,) float32
      [dur_s, span_s, run_s, run_ms/ref_ms (harakat), voicedFrac,
       energyStd, energyMax, zcr]
      then standardised with meta.feature.stats_mu / stats_sd
```

Audio: 16 kHz mono. Window 400 samples (25 ms), hop 160 (10 ms), **FFT 512**
(the browser's radix-2 FFT pads to 512; using 400 in python shifted every mel
band and cost us a 6.0 feature error). 24 mel bands, 80 Hz – 8 kHz, natural log.

## Bugs this pipeline already caught (kept as warnings, not history)

1. Fixed-size time resize destroys duration — the single strongest signal for
   madd. Duration therefore lives in `stats`, optionally in harakat.
2. Python `n_fft=400` vs browser FFT 512 → every mel band on the wrong frequency.
3. `resize`/`delta` order differed between the two languages.
4. GEMM `transB=1` weights were transposed when exported — same element count,
   silently wrong logits (error 49).
5. Stats fed to the MLP on unscaled ranges (0.02 … 1.5) starved the duration
   branch; they are standardised now, and `meta.json` carries the scaler.

## Next step that actually raises the ceiling

Label real recitation per `dataset_spec.md` (one word per clip, teacher-checked,
`boundary: exact`). Then training is a single command. For makhraj/ghunnah/sifaat
beyond duration, see `docs/RECITATION_ANALYSIS.md` — that is a different, much
larger model (QML 1.0 and similar), and it needs a GPU and licensed audio.
