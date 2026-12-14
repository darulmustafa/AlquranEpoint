"""Generate audio → feature vectors with the PYTHON implementation.

Run:  /tmp/venv/bin/python ml/make_parity_vectors.py
then: node ml/check_parity.js

The audio is written exactly as used (rounded to 4 dp BEFORE computing), so the
JavaScript side sees identical input. That rounding step was missing once and
produced a 6.0 "parity error" that was really just different input.
"""
import json, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import features as F

rng = np.random.default_rng(123)
samples = []
for i in range(3):
    n = int(16000 * rng.uniform(0.35, 0.8))
    t = np.arange(n) / 16000
    f0 = rng.uniform(100, 180)
    x = (np.sin(2 * np.pi * f0 * t) * 0.3 + rng.standard_normal(n) * 0.02)
    x = (x * np.exp(-2.0 * t / t[-1])).astype(np.float32)
    # round FIRST, then compute — the browser gets the same numbers
    x = np.round(x, 4).astype(np.float32)
    f = F.extract(x, ref_ms=110.0)
    samples.append({
        "sr": 16000,
        "audio": [float(v) for v in x],
        "spec": np.round(f["spec"], 5).tolist(),
        "stats": np.round(f["stats"], 5).tolist(),
    })

out = {"note": "python→js feature parity vectors (ml/features.py vs js/madd/features.js)",
       "samples": samples}
path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "parity_vectors.json")
json.dump(out, open(path, "w"))
print("wrote", path, os.path.getsize(path), "bytes")
