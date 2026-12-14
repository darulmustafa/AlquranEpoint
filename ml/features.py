"""
features.py — audio → fixed-size features for madd classification.

Deliberately tiny and dependency-light (numpy only at runtime; soundfile only
for decoding files). The model that consumes this is trained in train.py.

What "madd" means here
    A madd is a *held vowel*. Per frame we describe:
      1. energy / voicing proxies
      2. spectral shape (log-mel), which separates long vowels (ا و ي) from
         consonants, so the model can learn what a held vowel looks like
      3. delta features over time, because madd is about DURATION

We do NOT claim phonetic alignment: the browser gives us the Quran word being
recited (from the existing tracker), so each training clip is one word, and the
model only has to answer "which madd rule, if any, is this word read with?"
"""
from __future__ import annotations

import numpy as np

SAMPLE_RATE = 16000
FRAME_MS = 25
HOP_MS = 10
WIN = 400            # 25 ms @16k analysis window
N_FFT = 512          # FFT size: 400 is not a power of two, so the window is
                     # zero-padded to 512. The browser does a radix-2 FFT and
                     # therefore MUST use the same 512; the mel bank is built
                     # for 512 bins-indexing too. (Mismatching 400 vs 512 was
                     # the cause of a 6.0 feature-parity error.)
N_MELS = 24
N_FRAMES = 64        # fixed time size after resize
FPS = 1000 // HOP_MS


def _mel_filterbank(n_fft: int, n_mels: int, sr: int) -> np.ndarray:
    def hz2mel(f):
        return 2595.0 * np.log10(1.0 + f / 700.0)

    def mel2hz(m):
        return 700.0 * (10.0 ** (m / 2595.0) - 1.0)

    fmax = sr / 2
    mels = np.linspace(hz2mel(80.0), hz2mel(fmax), n_mels + 2)
    f = mel2hz(mels)
    bins = np.floor((n_fft + 1) * f / sr).astype(int)
    fb = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float32)
    for m in range(1, n_mels + 1):
        lo, mid, hi = bins[m - 1], bins[m], bins[m + 1]
        for k in range(lo, mid):
            if mid > lo:
                fb[m - 1, k] = (k - lo) / (mid - lo)
        for k in range(mid, hi):
            if hi > mid:
                fb[m - 1, k] = (hi - k) / (hi - mid)
    return fb


_MEL = None


def logmel(x: np.ndarray, sr: int = SAMPLE_RATE) -> np.ndarray:
    """(T,) → (T_frames, N_MELS) log-mel energies."""
    global _MEL
    if _MEL is None:
        _MEL = _mel_filterbank(N_FFT, N_MELS, sr)
    x = np.asarray(x, dtype=np.float32)
    win = WIN
    hop = int(sr * HOP_MS / 1000)
    if len(x) < win:
        x = np.pad(x, (0, win - len(x)))
    frames = 1 + (len(x) - win) // hop
    idx = np.arange(win)[None, :] + hop * np.arange(frames)[:, None]
    framed = x[idx] * np.hanning(win).astype(np.float32)
    spec = np.abs(np.fft.rfft(framed, n=N_FFT, axis=1)) ** 2
    mel = spec @ _MEL.T
    return np.log(mel + 1e-8).astype(np.float32)


def resize_time(feat: np.ndarray, n_frames: int = N_FRAMES) -> np.ndarray:
    """Linear resize along time so every clip has the same shape."""
    t = feat.shape[0]
    if t == n_frames:
        return feat
    src = np.linspace(0, t - 1, n_frames)
    lo = np.floor(src).astype(int)
    hi = np.minimum(lo + 1, t - 1)
    w = (src - lo).astype(np.float32)[:, None]
    return (feat[lo] * (1 - w) + feat[hi] * w).astype(np.float32)


def delta(feat: np.ndarray) -> np.ndarray:
    if feat.shape[0] < 3:
        return np.zeros_like(feat)
    d = np.zeros_like(feat)
    d[1:-1] = (feat[2:] - feat[:-2]) / 2.0
    d[0] = feat[1] - feat[0]
    d[-1] = feat[-1] - feat[-2]
    return d


def frame_energy(x: np.ndarray, sr: int = SAMPLE_RATE) -> np.ndarray:
    hop = int(sr * HOP_MS / 1000)
    n = len(x) // hop
    if n == 0:
        return np.zeros(1, dtype=np.float32)
    e = np.sqrt(np.mean(x[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    return e.astype(np.float32)


def _speech_span(e: np.ndarray) -> tuple[int, int]:
    """Frames between 5% and 95% of the energy mass — where the word is."""
    if len(e) == 0:
        return 0, 0
    total = float(e.sum()) or 1.0
    c = np.cumsum(e) / total
    lo = int(np.searchsorted(c, 0.05))
    hi = int(np.searchsorted(c, 0.95))
    return lo, max(lo + 1, hi)


def duration_stats(x: np.ndarray, ref_ms: float | None = None,
                   sr: int = SAMPLE_RATE) -> np.ndarray:
    """
    Duration statistics — the part that actually carries "madd".

    Resizing a clip to a fixed number of frames destroys duration, which is the
    whole signal for madd. So duration lives in this small vector instead.

    `ref_ms` is the reader's own short-vowel length (one harakat). When it is
    known, the held length is expressed in harakat, so a slow reciter and a fast
    one are comparable. The browser learns ref_ms live (see js/madd.js).
    """
    e = frame_energy(x, sr)
    dur_ms = 1000.0 * len(x) / sr
    voiced = e > (0.06 * (float(e.max()) or 1.0))
    vo = float(voiced.mean()) if len(voiced) else 0.0
    # longest continuous voiced run = the held vowel candidate
    best = cur = 0
    for v in voiced:
        cur = cur + 1 if v else 0
        best = max(best, cur)
    run_ms = best * HOP_MS
    span = _speech_span(e)
    span_ms = (span[1] - span[0]) * HOP_MS
    zcr = float(np.mean(np.abs(np.diff(np.sign(x))) > 0)) if len(x) > 1 else 0.0
    ratio = (run_ms / ref_ms) if ref_ms else 0.0
    return np.array([
        dur_ms / 1000.0,
        span_ms / 1000.0,
        run_ms / 1000.0,
        ratio,                       # held length in harakat
        vo,
        float(np.std(e)),
        float(e.max()),
        zcr,
    ], dtype=np.float32)


def extract(x: np.ndarray, sr: int = SAMPLE_RATE, peak_normalise: bool = True,
            ref_ms: float | None = None) -> dict:
    """
    (samples,) → {'spec': (3, N_MELS, N_FRAMES), 'stats': (8,)}

    spec  — spectral shape over a normalised timeline (what vowel/consonant,
            and whether the spectrum is steady like a held vowel)
    stats — duration facts (see duration_stats), where madd lives
    """
    x = np.asarray(x, dtype=np.float32).reshape(-1)
    if peak_normalise and len(x):
        peak = float(np.max(np.abs(x))) or 1.0
        x = x / peak
    lm_raw = logmel(x, sr)
    lm = resize_time(lm_raw)
    # delta AFTER resize, to match js/madd/features.js exactly (parity test)
    d = delta(lm)
    e = frame_energy(x, sr)
    e_r = np.interp(np.linspace(0, len(e) - 1, N_FRAMES), np.arange(len(e)), e)
    lm_norm = (lm - lm.mean()) / (lm.std() + 1e-5)
    d_norm = (d - d.mean()) / (d.std() + 1e-5)
    mask = lm_norm * np.log(e_r + 1e-3)[:, None]
    spec = np.stack([lm_norm, d_norm, mask], axis=0).astype(np.float32)
    return {"spec": spec, "stats": duration_stats(x, ref_ms, sr)}


def load_audio(path: str, sr: int = SAMPLE_RATE) -> np.ndarray:
    import soundfile as sf  # only needed when reading files
    x, file_sr = sf.read(path, dtype="float32", always_2d=False)
    if x.ndim > 1:
        x = x.mean(axis=1)
    if file_sr != sr:
        # simple polyphase-free resample is fine for features
        n = int(round(len(x) * sr / file_sr))
        x = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)
    return x


if __name__ == "__main__":  # tiny self-check
    rng = np.random.default_rng(0)
    x = (rng.standard_normal(16000) * 0.1).astype(np.float32)
    f = extract(x)
    print("spec:", f["spec"].shape, f["spec"].dtype)
    print("stats:", np.round(f["stats"], 3))
    print("stats with ref 110 ms:", np.round(duration_stats(x, 110.0), 3))
    print("frames:", len(frame_energy(x)), "~", FPS, "fps")
