"""
make_runtime_vectors.py — build inputs for ml/check_runtime.js.

Takes REAL feature extractions (not random noise) so the test exercises the
input range the model actually sees: three synthetic clips from the training
distribution plus a couple of edge cases (very short clip, silence).

    /tmp/venv/bin/python ml/make_runtime_vectors.py \
        --data /tmp/madddata --out ml/runtime_vectors.json
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import features as F  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="/tmp/madddata")
    ap.add_argument("--out", default="runtime_vectors.json")
    ap.add_argument("--ref-ms", type=float, default=110.0)
    args = ap.parse_args()

    paths = sorted(glob.glob(os.path.join(args.data, "audio", "*.wav")))[:3]
    audio = [F.load_audio(p) for p in paths]
    audio.append(np.zeros(1200, dtype=np.float32))                      # silence
    audio.append(np.zeros(800, dtype=np.float32) + 1e-4)                # ~digital zero

    samples = []
    for x in audio:
        f = F.extract(x, ref_ms=args.ref_ms)
        samples.append({
            "spec": np.round(f["spec"], 5).tolist(),
            "stats": np.round(f["stats"], 5).tolist(),
        })
    json.dump({"ref_ms": args.ref_ms, "sources": [os.path.basename(p) for p in paths],
               "samples": samples}, open(args.out, "w"))
    print(f"wrote {args.out} ({len(samples)} samples)")


if __name__ == "__main__":
    main()
