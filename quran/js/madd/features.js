/* ============================================================
   features.js — the browser twin of ml/features.py
   ------------------------------------------------------------
   If you change one side you MUST change the other and run
   `node ml/check_parity.js`, which compares both implementations on the same
   audio vectors. A model trained on Python features is worthless if the
   browser feeds it something slightly different.

   Input : mono Float32 samples at 16 kHz
   Output: { spec: Float32Array(3*64*24), stats: Float32Array(8) }
           - spec  : [log-mel, delta, energy-masked] resized to 64 frames
           - stats : duration facts (where "madd" actually lives)
   ============================================================ */
(function (global) {
  'use strict';

  var SR = 16000, FRAME_MS = 25, HOP_MS = 10, N_FFT = 400, N_MELS = 24, N_FRAMES = 64;
  var WIN = Math.round(SR * FRAME_MS / 1000);   // 400
  var HOP = Math.round(SR * HOP_MS / 1000);     // 160

  // Radix-2 FFT needs a power of two; the 400-sample window is zero-padded to
  // 512. Declared BEFORE the filterbank, which must be built for this size.
  var FFT_N = 512;

  /* ---------- mel filterbank (same maths as numpy) ---------- */
  function hz2mel(f) { return 2595.0 * Math.log10(1.0 + f / 700.0); }
  function mel2hz(m) { return 700.0 * (Math.pow(10.0, m / 2595.0) - 1.0); }

  // NOTE: built for FFT_N (512), NOT N_FFT (400). The radix-2 FFT pads to 512,
  // so bin k = k*SR/512. Building the bank for 400 points shifted every band.
  function melFilterbank() {
    var nb = FFT_N / 2 + 1;
    var fb = new Float32Array(N_MELS * nb);
    var mels = new Float64Array(N_MELS + 2);
    var lo = hz2mel(80.0), hi = hz2mel(SR / 2);
    for (var i = 0; i < N_MELS + 2; i++) mels[i] = lo + (hi - lo) * i / (N_MELS + 1);
    var bins = new Int32Array(N_MELS + 2);
    for (i = 0; i < N_MELS + 2; i++) bins[i] = Math.floor((FFT_N + 1) * mel2hz(mels[i]) / SR);
    for (var m = 1; m <= N_MELS; m++) {
      var loB = bins[m - 1], midB = bins[m], hiB = bins[m + 1];
      if (hiB > nb) hiB = nb;   // clip: same support as numpy's bank
      for (var k = loB; k < midB && k < nb; k++) if (midB > loB) fb[(m - 1) * nb + k] = (k - loB) / (midB - loB);
      for (k = midB; k < hiB; k++) if (hiB > midB) fb[(m - 1) * nb + k] = (hiB - k) / (hiB - midB);
    }
    return fb;
  }
  var MEL_FB = melFilterbank();
  var nBins = FFT_N / 2 + 1;   // must match the FFT the bank was built for

  /* ---------- radix-2 FFT ---------- */
  var fftCos = new Float64Array(FFT_N / 2), fftSin = new Float64Array(FFT_N / 2);
  for (var q = 0; q < FFT_N / 2; q++) {
    fftCos[q] = Math.cos(-2 * Math.PI * q / FFT_N);
    fftSin[q] = Math.sin(-2 * Math.PI * q / FFT_N);
  }
  function fft(re, im) {
    var n = FFT_N, i, j, k, m, len, ang;
    // bit reversal
    for (i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        var tr = re[i]; re[i] = re[j]; re[j] = tr;
        var ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (len = 2; len <= n; len <<= 1) {
      var half = len >> 1, step = n / len;
      for (i = 0; i < n; i += len) {
        for (k = 0; k < half; k++) {
          var c = fftCos[k * step], s = fftSin[k * step];
          var pr = re[i + k + half] * c - im[i + k + half] * s;
          var pi = re[i + k + half] * s + im[i + k + half] * c;
          re[i + k + half] = re[i + k] - pr;
          im[i + k + half] = im[i + k] - pi;
          re[i + k] += pr; im[i + k] += pi;
        }
      }
    }
  }
  function powerSpectrum(frame) {
    var re = new Float64Array(FFT_N), im = new Float64Array(FFT_N);
    for (var i = 0; i < WIN && i < FFT_N; i++) re[i] = frame[i];
    fft(re, im);
    var out = new Float64Array(nBins);
    for (i = 0; i < nBins; i++) out[i] = re[i] * re[i] + im[i] * im[i];
    return out;
  }

  function hann(i, n) { return 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)); }

  function logmel(x) {
    var frames = 1 + Math.floor((x.length - WIN) / HOP);
    if (frames < 1) return { data: [], frames: 0 };
    var out = new Float32Array(frames * N_MELS);
    var buf = new Float32Array(WIN);
    for (var t = 0; t < frames; t++) {
      var base = t * HOP;
      for (var i = 0; i < WIN; i++) buf[i] = x[base + i] * hann(i, WIN);
      var ps = powerSpectrum(buf);
      for (var m = 0; m < N_MELS; m++) {
        var acc = 0, off = m * nBins;
        for (var k = 0; k < nBins; k++) acc += ps[k] * MEL_FB[off + k];
        out[t * N_MELS + m] = Math.log(acc + 1e-8);
      }
    }
    return { data: out, frames: frames };
  }

  function frameEnergy(x) {
    var n = Math.floor(x.length / HOP);
    var out = new Float32Array(Math.max(1, n));
    for (var i = 0; i < n; i++) {
      var s = 0;
      for (var j = 0; j < HOP; j++) { var v = x[i * HOP + j]; s += v * v; }
      out[i] = Math.sqrt(s / HOP) + 1e-12;
    }
    return out;
  }

  function resizeTime(data, frames, nFrames) {
    var out = new Float32Array(nFrames * N_MELS);
    if (!frames) return out;
    for (var i = 0; i < nFrames; i++) {
      var src = frames === 1 ? 0 : (i * (frames - 1) / (nFrames - 1));
      var lo = Math.floor(src), hi = Math.min(lo + 1, frames - 1), w = src - lo;
      for (var m = 0; m < N_MELS; m++) {
        out[i * N_MELS + m] = data[lo * N_MELS + m] * (1 - w) + data[hi * N_MELS + m] * w;
      }
    }
    return out;
  }

  function delta(resized) {
    var d = new Float32Array(resized.length);
    for (var t = 0; t < N_FRAMES; t++) {
      for (var m = 0; m < N_MELS; m++) {
        var i = t * N_MELS + m;
        if (t === 0) d[i] = resized[N_MELS + m] - resized[m];
        else if (t === N_FRAMES - 1) d[i] = resized[i] - resized[i - N_MELS];
        else d[i] = (resized[i + N_MELS] - resized[i - N_MELS]) / 2;
      }
    }
    return d;
  }

  function zscore(v) {
    var n = v.length, s = 0, s2 = 0, i;
    for (i = 0; i < n; i++) s += v[i];
    var mean = s / n;
    for (i = 0; i < n; i++) { var d = v[i] - mean; s2 += d * d; }
    var std = Math.sqrt(s2 / n) + 1e-5;
    var out = new Float32Array(n);
    for (i = 0; i < n; i++) out[i] = (v[i] - mean) / std;
    return out;
  }

  function speechSpan(e) {
    var total = 0, i;
    for (i = 0; i < e.length; i++) total += e[i];
    if (!total) return [0, 0];
    var lo = 0, hi = e.length - 1, acc = 0;
    for (i = 0; i < e.length; i++) { acc += e[i]; if (acc / total >= 0.05) { lo = i; break; } }
    acc = 0;
    for (i = 0; i < e.length; i++) { acc += e[i]; if (acc / total >= 0.95) { hi = i; break; } }
    return [lo, Math.max(lo + 1, hi)];
  }

  function durationStats(x, refMs) {
    var e = frameEnergy(x);
    var durMs = 1000 * x.length / SR;
    var max = 0, i;
    for (i = 0; i < e.length; i++) if (e[i] > max) max = e[i];
    var thr = 0.06 * (max || 1);
    var voiced = 0, best = 0, cur = 0, s2 = 0, mean = 0;
    for (i = 0; i < e.length; i++) { mean += e[i]; s2 += e[i] * e[i]; if (e[i] > thr) { voiced++; cur++; if (cur > best) best = cur; } else cur = 0; }
    mean /= e.length; s2 = Math.sqrt(Math.max(0, s2 / e.length - mean * mean));
    var span = speechSpan(e);
    var spanMs = (span[1] - span[0]) * HOP_MS;
    var runMs = best * HOP_MS;
    var zc = 0;
    for (i = 1; i < x.length; i++) if ((x[i] >= 0) !== (x[i - 1] >= 0)) zc++;
    var ratio = refMs ? runMs / refMs : 0;
    return new Float32Array([
      durMs / 1000, spanMs / 1000, runMs / 1000, ratio,
      voiced / Math.max(1, e.length), s2, max, zc / Math.max(1, x.length - 1)
    ]);
  }

  function extract(x, opts) {
    opts = opts || {};
    var sig = Float32Array.from(x);
    if (opts.peakNormalise !== false) {
      var peak = 0, i;
      for (i = 0; i < sig.length; i++) { var a = Math.abs(sig[i]); if (a > peak) peak = a; }
      if (peak > 0) for (i = 0; i < sig.length; i++) sig[i] /= peak;
    }
    if (sig.length < WIN) {
      var padded = new Float32Array(WIN);
      padded.set(sig); sig = padded;
    }
    var lm = logmel(sig);
    var lmR = resizeTime(lm.data, lm.frames, N_FRAMES);
    var dR = delta(lmR);
    var lmZ = zscore(lmR), dZ = zscore(dR);
    var e = frameEnergy(sig);
    var eR = new Float32Array(N_FRAMES);
    for (var t = 0; t < N_FRAMES; t++) {
      var src = e.length === 1 ? 0 : t * (e.length - 1) / (N_FRAMES - 1);
      var lo = Math.floor(src), hi = Math.min(lo + 1, e.length - 1), w = src - lo;
      eR[t] = e[lo] * (1 - w) + e[hi] * w;
    }
    var spec = new Float32Array(3 * N_FRAMES * N_MELS);
    for (t = 0; t < N_FRAMES; t++) {
      var logE = Math.log(eR[t] + 1e-3);
      for (var m = 0; m < N_MELS; m++) {
        var idx = t * N_MELS + m;
        spec[idx] = lmZ[idx];
        spec[N_FRAMES * N_MELS + idx] = dZ[idx];
        spec[2 * N_FRAMES * N_MELS + idx] = lmZ[idx];
        spec[2 * N_FRAMES * N_MELS + idx] *= logE;
      }
    }
    return { spec: spec, stats: durationStats(sig, opts.refMs) };
  }

  global.MaddFeatures = {
    SR: SR, N_FRAMES: N_FRAMES, N_MELS: N_MELS, HOP_MS: HOP_MS, FRAME_MS: FRAME_MS,
    extract: extract, logmel: logmel, frameEnergy: frameEnergy,
    resizeTime: resizeTime, durationStats: durationStats, zscore: zscore
  };
})(typeof window !== 'undefined' ? window : globalThis);
