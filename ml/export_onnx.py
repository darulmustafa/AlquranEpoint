"""
export_onnx.py — turn a trained checkpoint into something the browser can run.

    python export_onnx.py --run runs/madd --out ../js/madd/model

Produces
    <out>/madd_model.onnx   the network
    <out>/madd_meta.json    labels, temperature, accuracy, honest flags
    <out>/PARITY.md         how this was verified against PyTorch

The browser runtime (js/madd-model.js) does the SAME feature maths as
features.py; test_parity.py checks the two agree on random input. If you change
one side, change the other and re-run that test.
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np
import torch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import features as F            # noqa: E402
from model import build, LABELS, HARAKAT   # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="runs/madd")
    ap.add_argument("--out", default="../js/madd/model")
    ap.add_argument("--opset", type=int, default=17)
    args = ap.parse_args()

    ckpt = os.path.join(args.run, "madd.pt")
    meta_path = os.path.join(args.run, "meta.json")
    if not os.path.exists(ckpt):
        raise SystemExit(f"no checkpoint at {ckpt} — run train.py first")
    meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}

    model = build()
    model.load_state_dict(torch.load(ckpt, map_location="cpu"))
    model.eval()

    spec = torch.zeros(1, 3, F.N_FRAMES, F.N_MELS)
    stats = torch.zeros(1, 8)
    os.makedirs(args.out, exist_ok=True)
    onnx_path = os.path.join(args.out, "madd_model.onnx")
    torch.onnx.export(
        model, (spec, stats), onnx_path,
        input_names=["spec", "stats"], output_names=["logits"],
        opset_version=args.opset, dynamo=False,
        dynamic_axes={"spec": {0: "batch"}, "stats": {0: "batch"}, "logits": {0: "batch"}},
    )

    # ---- parity: PyTorch vs ONNX Runtime on random inputs ----
    try:
        import onnxruntime as ort
    except ImportError:
        ort = None
    parity = {"checked": False, "max_abs_diff": None}
    if ort is not None:
        sess = ort.InferenceSession(onnx_path, providers=["CPUExecutionProvider"])
        rng = np.random.default_rng(0)
        s = rng.standard_normal((4, 3, F.N_FRAMES, F.N_MELS)).astype(np.float32)
        d = rng.random((4, 8)).astype(np.float32) * 6
        with torch.no_grad():
            ref = model(torch.from_numpy(s), torch.from_numpy(d)).numpy()
        got = sess.run(None, {"spec": s, "stats": d})[0]
        diff = float(np.abs(ref - got).max())
        parity = {"checked": True, "max_abs_diff": diff, "ok": diff < 1e-4}
        print(f"ONNX runtime parity: max |diff| = {diff:.2e}")

    out_meta = {
        "labels": LABELS,
        "harakat": HARAKAT,
        "temperature": meta.get("temperature", 1.0),
        "heldout_accuracy": meta.get("heldout_accuracy"),
        "synthetic": meta.get("synthetic", False),
        "n_clips": meta.get("clips"),
        "feature": {"frames": F.N_FRAMES, "mels": F.N_MELS, "hop_ms": F.HOP_MS,
                    "frame_ms": F.FRAME_MS, "sr": F.SAMPLE_RATE,
                    # stats are standardised at training time; the browser
                    # MUST apply the same shift/scale before inference.
                    "stats_mu": meta.get("stats_mu"),
                    "stats_sd": meta.get("stats_sd"),
                    "ref_ms": meta.get("ref_ms")},
        "parity": parity,
        "warning": meta.get("note"),
    }
    with open(os.path.join(args.out, "madd_meta.json"), "w") as fh:
        json.dump(out_meta, fh, indent=2)
    print("wrote", onnx_path, "and madd_meta.json")


if __name__ == "__main__":
    main()
