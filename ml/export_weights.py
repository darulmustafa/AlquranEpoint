"""
export_weights.py — ONNX → plain-JS weights.

Why this exists
    ONNX Runtime Web needs a CDN script + a wasm download. On a phone held
    sideways in a mosque with a bad connection that is a real failure mode, and
    the app is a single-page file with no bundler. This network has ~36k
    parameters (≈140 KB), so the honest engineering choice is to run the forward
    pass in plain JavaScript and ship the numbers as a data file.

    The ONNX file is still produced (export_onnx.py) and is still the source of
    truth: this script READS it, so the browser cannot drift from the exported
    model. check_runtime.js then compares the JS logits against ONNX Runtime.

Usage
    python export_weights.py --onnx ../js/madd/model/madd_model.onnx \
                             --out  ../js/madd/model/madd_weights.json
"""
from __future__ import annotations

import argparse
import base64
import json
import os

import numpy as np
import onnx


def f32_b64(arr: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(arr, dtype="<f4").tobytes()).decode("ascii")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--onnx", default="../js/madd/model/madd_model.onnx")
    ap.add_argument("--out", default="../js/madd/model/madd_weights.json")
    args = ap.parse_args()

    model = onnx.load(args.onnx)
    graph = model.graph
    inits = {t.name: onnx.numpy_helper.to_array(t) for t in graph.initializer}

    # Map the graph nodes to the four things the JS runtime needs. Names are
    # taken from model.py's module names; if model.py changes, this fails loudly
    # instead of silently producing wrong numbers.
    def by_op(op_type, nth=0):
        nodes = [n for n in graph.node if n.op_type == op_type]
        return nodes[nth]

    convs = [n for n in graph.node if n.op_type == "Conv"]
    if len(convs) != 3:
        raise SystemExit(f"expected 3 Conv nodes, found {len(convs)} — model.py changed")

    layers = []
    for n in convs:
        w, b = inits[n.input[1]], inits[n.input[2]]
        attrs = {a.name: onnx.helper.get_attribute_value(a) for a in n.attribute}
        layers.append({
            "w": w.astype(np.float32), "b": b.astype(np.float32),
            "stride": [int(v) for v in attrs["strides"]],
            "pad": [int(v) for v in attrs["pads"]],
        })

    gemms = [n for n in graph.node if n.op_type == "Gemm"]
    if len(gemms) != 4:
        raise SystemExit(f"expected 4 Gemm nodes, found {len(gemms)} — model.py changed")

    def gemm(n):
        # transB=1 means ONNX stores the matrix as (out, in) — which is exactly
        # the layout the JS `dense()` wants (row o = weights of output neuron o).
        # Transposing here was a real bug: same element count, silently wrong
        # logits (max error 49). Do not transpose.
        w = inits[n.input[1]].astype(np.float32)
        b = inits[n.input[2]].astype(np.float32)
        if w.shape[0] != b.shape[0]:
            raise SystemExit(f"weight/bias mismatch: {w.shape} vs {b.shape}")
        return w, b

    head1 = gemm(gemms[0])
    head2 = gemm(gemms[1])
    dur1 = gemm(gemms[2])
    dur2 = gemm(gemms[3])

    def layer_json(l):
        return {
            "w": f32_b64(l["w"]), "wShape": list(l["w"].shape),
            "b": f32_b64(l["b"]), "bShape": list(l["b"].shape),
            "stride": l["stride"], "pad": l["pad"],
        }

    payload = {
        "note": "Extracted from madd_model.onnx by ml/export_weights.py — do not edit by hand.",
        "onnx": os.path.basename(args.onnx),
        "conv": [layer_json(l) for l in layers],
        "head": [{"w": f32_b64(m[0]), "wShape": list(m[0].shape),
                  "b": f32_b64(m[1]), "bShape": list(m[1].shape)} for m in (head1, head2)],
        "dur": [{"w": f32_b64(m[0]), "wShape": list(m[0].shape),
                 "b": f32_b64(m[1]), "bShape": list(m[1].shape)} for m in (dur1, dur2)],
    }
    with open(args.out, "w") as fh:
        json.dump(payload, fh, separators=(",", ":"))
    total = sum(int(np.prod(l["w"].shape)) + int(np.prod(l["b"].shape)) for l in layers)
    total += sum(int(np.prod(m[0].shape)) + int(np.prod(m[1].shape)) for m in (head1, head2, dur1, dur2))
    print(f"wrote {args.out} ({os.path.getsize(args.out)} bytes, {total} params)")


if __name__ == "__main__":
    main()
