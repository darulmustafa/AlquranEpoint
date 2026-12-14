"""
model.py — the madd classifier network.

Small on purpose: it must run in a phone browser after ONNX export.
Input : spec  (B, 3, 64, 24) — spectral shape (features.extract()['spec'])
        stats (B, 8)         — duration facts (features.extract()['stats'])
Output: (B, 6)               logits over
        none, tabee, muttasil, munfasil, lazim, arid
"""
from __future__ import annotations

import torch
import torch.nn as nn

LABELS = ["none", "tabee", "muttasil", "munfasil", "lazim", "arid"]
# Expected duration weight (harakat) per class — used by the UI, not by the loss.
HARAKAT = {"none": 0.0, "tabee": 2.0, "muttasil": 4.5, "munfasil": 4.5, "lazim": 6.0, "arid": 3.5}


class MaddNet(nn.Module):
    def __init__(self, n_classes: int = len(LABELS), width: int = 24):
        super().__init__()
        self.features = nn.Sequential(
            nn.Conv2d(3, width, 3, padding=1), nn.BatchNorm2d(width), nn.ReLU(),
            nn.Conv2d(width, width * 2, 3, padding=1, stride=(2, 1)),
            nn.BatchNorm2d(width * 2), nn.ReLU(),
            nn.Conv2d(width * 2, width * 2, 3, padding=1), nn.BatchNorm2d(width * 2), nn.ReLU(),
            nn.AdaptiveAvgPool2d((1, 1)),
        )
        self.head = nn.Sequential(
            nn.Flatten(),
            nn.Dropout(0.25),
            nn.Linear(width * 2, 64), nn.ReLU(),
            nn.Linear(64, n_classes),
        )

    def forward(self, spec: torch.Tensor, stats: torch.Tensor) -> torch.Tensor:
        h = self.head(self.features(spec))
        return h + self.dur(stats)

    def _init_dur(self, width: int) -> None:
        self.dur = nn.Sequential(
            nn.Linear(8, 32), nn.ReLU(),
            nn.Linear(32, len(LABELS) if False else 6),
        )


# ---- pure-python twin of features.extract(), so the browser and Python agree ----
def build() -> "MaddNet":
    m = MaddNet()
    m._init_dur(24)
    return m


def madd_probs_from_features(x):  # pragma: no cover - reference only
    raise NotImplementedError("use export_onnx.py / the browser runtime")
