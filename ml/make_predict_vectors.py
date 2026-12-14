"""
make_predict_vectors.py — clips for ml/check_predict.js.

These are held-out clips (never in the training split) written as raw 16 kHz
audio, so the JS test runs the SAME feature + model path as the phone without
needing a wav decoder in node.

    /tmp/venv/bin/python ml/make_predict_vectors.py --data /tmp/madddata
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import features as F  # noqa: E402
from train import group_split, load_rows  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="/tmp/madddata")
    ap.add_argument("--out", default="predict_vectors.json")
    ap.add_argument("--per-class", type=int, default=6)
    ap.add_argument("--ref-ms", type=float, default=110.0)
    args = ap.parse_args()

    rows = load_rows(args.data)
    _, test_rows = group_split(rows, "reciter")
    by_label: dict[str, list] = {}
    for r in test_rows:
        by_label.setdefault(r["label"], []).append(r)

    samples = []
    for label, rs in sorted(by_label.items()):
        for r in rs[:args.per_class]:
            x = F.load_audio(r["_path"])
            samples.append({
                "truth": label,
                "ref_ms": args.ref_ms,
                "audio": [round(float(v), 4) for v in x],
            })

    payload = {
        "note": "held-out synthetic clips, raw 16 kHz audio, for the browser path test",
        "min_accuracy": 0.6,
        "samples": samples,
    }
    json.dump(payload, open(args.out, "w"))
    print(f"wrote {args.out}: {len(samples)} clips from {len(by_label)} classes")


if __name__ == "__main__":
    main()
