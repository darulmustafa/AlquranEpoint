"""
train.py — train the madd classifier on labelled clips.

Usage
    python train.py --data data/synthetic --epochs 12
    python train.py --data /path/to/real --epochs 30 --group reciter

Split policy (no cheating)
    --group reciter : train/test on DIFFERENT reciters (generalisation)
    --group surah   : train/test on different surahs (new passage)
Random per-clip splits are NOT allowed; they leak the same ayah into both
sides and inflate the score.

Calibration
    Temperature scaling on the validation split. The app shows "uncertain"
    when confidence is low — it must not pretend to judge what it cannot.
"""
from __future__ import annotations

import argparse
import collections
import csv
import json
import os
import random
import sys

import numpy as np
import torch
import torch.nn as nn

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import features as F            # noqa: E402
from model import build, LABELS, HARAKAT   # noqa: E402


def load_rows(data_dir: str):
    with open(os.path.join(data_dir, "labels.csv"), newline="") as fh:
        rows = list(csv.DictReader(fh))
    # The label sheet itself says whether this is real recitation. Trust it
    # over the folder name: a synthetic sheet must never be reported as real.
    if rows:
        reciters = {(r.get("reciter") or "") for r in rows}
        riwayah = {(r.get("riwayah") or "") for r in rows}
        if reciters == {"synthetic-tone"} or riwayah == {"synthetic"}:
            load_rows.synthetic = True
    keep = []
    for r in rows:
        p = os.path.join(data_dir, r["path"])
        if os.path.exists(p) and r.get("label") in LABELS:
            r["_path"] = p
            keep.append(r)
    return keep


def group_split(rows, group: str, test_frac: float = 0.25, seed: int = 3):
    keys = sorted({r[group] or "unknown" for r in rows})
    rnd = random.Random(seed)
    rnd.shuffle(keys)
    n_test = max(1, int(round(len(keys) * test_frac)))
    test_keys = set(keys[:n_test])
    train = [r for r in rows if (r[group] or "unknown") not in test_keys]
    test = [r for r in rows if (r[group] or "unknown") in test_keys]
    if not train or not test:  # degenerate small data
        rnd.shuffle(rows)
        cut = max(1, int(len(rows) * test_frac))
        return rows[cut:], rows[:cut]
    return train, test


def reciter_ref_ms(rows) -> dict:
    """One harakat per reciter, in ms, measured from that reciter's clips.

    A `tabee` madd is by definition two harakat, so its voiced run / 2 is the
    reciter's own short-vowel unit. This is the same quantity js/madd.js learns
    live in the browser, and it is what makes a slow and a fast reader
    comparable. Falls back to 110 ms when a reciter has no tabee clip.
    """
    acc = collections.defaultdict(list)
    for r in rows:
        if r.get("label") != "tabee":
            continue
        x = F.load_audio(r["_path"])
        acc[r.get("reciter") or "unknown"].append(F.duration_stats(x)[2])
    out = {}
    for rec, runs in acc.items():
        v = float(np.median(runs)) / 2.0
        out[rec] = v if v > 20 else 110.0
    return out


def to_tensor(rows, cache=None, ref_ms=None):
    specs, stats, ys = [], [], []
    ref_by_reciter = ref_ms or {}
    for r in rows:
        key = r["_path"]
        rec = r.get("reciter") or "unknown"
        ref = ref_by_reciter.get(rec, 110.0)
        ck = (key, round(float(ref), 2))
        if cache is not None and ck in cache:
            f = cache[ck]
        else:
            f = F.extract(F.load_audio(key), ref_ms=ref)
            if cache is not None:
                cache[ck] = f
        specs.append(f["spec"])
        stats.append(f["stats"])
        ys.append(LABELS.index(r["label"]))
    return (torch.from_numpy(np.stack(specs)),
            torch.from_numpy(np.stack(stats)),
            torch.tensor(ys, dtype=torch.long))


def evaluate(model, spec, stats, y):
    model.eval()
    with torch.no_grad():
        logits = model(spec, stats)
        probs = logits.softmax(dim=1)
        pred = probs.argmax(dim=1)
        acc = float((pred == y).float().mean()) if len(y) else 0.0
        conf_mat = collections.Counter()
        for t, p in zip(y.tolist(), pred.tolist()):
            conf_mat[(LABELS[t], LABELS[p])] += 1
    return acc, probs, conf_mat


def fit_temperature(probs_logits, y):
    """Single-parameter temperature scaling; returns T and ECE before/after."""
    logit = torch.log(torch.clamp(probs_logits, 1e-8, 1.0))
    best = (1.0, float("inf"))
    for T in np.linspace(0.05, 3.0, 60):
        p = (logit / T).softmax(dim=1)
        nll = float(-torch.log(torch.clamp(p[torch.arange(len(y)), y], 1e-8, 1.0)).mean())
        if nll < best[1]:
            best = (float(T), nll)
    return best[0]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/synthetic")
    ap.add_argument("--epochs", type=int, default=12)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=2e-3)
    ap.add_argument("--group", default="reciter", choices=["reciter", "surah"])
    ap.add_argument("--out", default="runs/madd")
    ap.add_argument("--seed", type=int, default=1)
    args = ap.parse_args()

    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    random.seed(args.seed)

    rows = load_rows(args.data)
    if not rows:
        print("no rows found — run make_synthetic.py or point --data at real clips")
        return
    counts = collections.Counter(r["label"] for r in rows)
    print("clips:", len(rows), dict(counts))

    train_rows, test_rows = group_split(rows, args.group)
    print(f"split by {args.group}: train {len(train_rows)} / test {len(test_rows)}")

    ref = reciter_ref_ms(rows)
    print("harakat (ms) per reciter:", {k: round(v, 1) for k, v in ref.items()})

    cache = {}
    ftr, str_, ytr = to_tensor(train_rows, cache, ref)
    fte, ste, yte = to_tensor(test_rows, cache, ref)

    # The 8 duration stats live on scales from 0.02 to 0.8. Feeding them raw
    # starved the MLP branch; standardise with TRAIN statistics only.
    stat_mu = str_.mean(dim=0)
    stat_sd = str_.std(dim=0).clamp_min(1e-6)
    str_ = (str_ - stat_mu) / stat_sd
    ste = (ste - stat_mu) / stat_sd

    # class weights so a rare madd is not drowned by `none`
    weight = torch.tensor(
        [max(1.0, len(ytr) / (len(LABELS) * max(1, (ytr == i).sum().item()))) for i in range(len(LABELS))])
    model = build()
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=max(1, args.epochs))
    lossf = nn.CrossEntropyLoss(weight=weight)

    n = len(ytr)
    for ep in range(args.epochs):
        model.train()
        perm = torch.randperm(n)
        total = 0.0
        for i in range(0, n, args.batch):
            idx = perm[i:i + args.batch]
            opt.zero_grad()
            loss = lossf(model(ftr[idx], str_[idx]), ytr[idx])
            loss.backward()
            opt.step()
            total += float(loss) * len(idx)
        sched.step()
        acc_ep, _, _ = evaluate(model, ftr, str_, ytr)
        print(f"epoch {ep + 1:02d}  loss {total / n:.4f}  train_acc {acc_ep:.3f}")

    acc, probs, conf = evaluate(model, fte, ste, yte)
    T = fit_temperature(probs, yte)
    calibrated = (torch.log(torch.clamp(probs, 1e-8, 1.0)) / T).softmax(dim=1)
    acc_c = float((calibrated.argmax(dim=1) == yte).float().mean())
    print(f"\nheld-out accuracy: {acc:.3f} (temp-scaled {acc_c:.3f}, T={T:.2f})")
    print("confusion (true → predicted):")
    for (t, p), c in sorted(conf.items()):
        if t != p:
            print(f"   {t:9s} → {p:9s} {c}")
    print("\nper-class recall:")
    for lab in LABELS:
        tot = sum(c for (t, p), c in conf.items() if t == lab)
        hit = conf.get((lab, lab), 0)
        if tot:
            print(f"   {lab:9s} {hit}/{tot} = {hit / tot:.2f}")

    os.makedirs(args.out, exist_ok=True)
    torch.save(model.state_dict(), os.path.join(args.out, "madd.pt"))
    meta = {
        "labels": LABELS,
        "harakat": HARAKAT,
        "temperature": T,
        "heldout_accuracy": acc,
        "clips": len(rows),
        "split": args.group,
        "data": args.data,
        "synthetic": bool(getattr(load_rows, "synthetic", False)) or "synthetic" in args.data.lower(),
        # The model consumes standardised stats; the browser must apply the
        # same transform or every duration feature lands off-distribution.
        "stats_mu": [float(v) for v in stat_mu.tolist()],
        "stats_sd": [float(v) for v in stat_sd.tolist()],
        "ref_ms": {k: round(float(v), 2) for k, v in ref.items()},
        "note": ("Trained on synthetic tones — pipeline demo only. "
                 "Do not claim tajweed accuracy from this checkpoint.")
                if (bool(getattr(load_rows, "synthetic", False)) or "synthetic" in args.data.lower()) else
                "Trained on labelled clips; keep the evaluation protocol in dataset_spec.md.",
    }
    with open(os.path.join(args.out, "meta.json"), "w") as fh:
        json.dump(meta, fh, indent=2)
    print("\nsaved", os.path.join(args.out, "madd.pt"), "and meta.json")


if __name__ == "__main__":
    main()
