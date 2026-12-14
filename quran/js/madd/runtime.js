/* ============================================================
   AL QURAN KAREEM — js/madd/runtime.js
   Runs the trained madd classifier in the browser.

   WHAT THIS IS
     A plain-JavaScript forward pass of the network in ml/model.py:
       3 conv layers (3×3, relu, one stride-2) → mean-pool → flatten
       → 64 relu → 6 logits      (spectral branch)
       8 stats → 32 relu → 6 logits (duration branch)
       logits = spectral + duration
     Weights come from js/madd/model/madd_weights.json, which is extracted from
     madd_model.onnx by ml/export_weights.py — so the .onnx file stays the
     source of truth and this file can never quietly drift from it.

   WHY NOT ONNX RUNTIME WEB
     It needs a CDN script and a wasm download. This app is one HTML file with
     no bundler, and the model is 36k parameters (192 KB of JSON). A forward
     pass in plain JS is smaller, works offline, and is verified against ONNX
     Runtime by ml/check_runtime.js.

   WHAT IT DOES NOT DO
     The shipped checkpoint is trained on SYNTHETIC tones — it proves the
     pipeline runs end to end, not that it judges tajweed. meta.synthetic is
     surfaced to the caller and the UI must say so. Never present a synthetic
     checkpoint's prediction as a tajweed verdict.
   ============================================================ */
(function (global) {
  'use strict';

  var META_URL = 'js/madd/model/madd_meta.json';
  var WEIGHTS_URL = 'js/madd/model/madd_weights.json';

  var state = {
    meta: null, weights: null, loading: null, error: null
  };

  function b64ToFloat32(b64, shape) {
    var bin = global.atob(b64);
    var n = bin.length;
    var bytes = new Uint8Array(n);
    for (var i = 0; i < n; i++) bytes[i] = bin.charCodeAt(i);
    var out = new Float32Array(bytes.buffer, 0, n / 4);
    if (shape) {
      var want = shape.reduce(function (a, b) { return a * b; }, 1);
      if (out.length !== want) throw new Error('weight shape mismatch: ' + out.length + ' vs ' + want);
    }
    return out;
  }

  /* ---------- conv2d, NCHW, 'same'-style zero padding, relu ---------- */
  function conv2d(x, cin, hin, win, layer) {
    var w = layer.w, b = layer.b, sh = layer.stride[0], sw = layer.stride[1];
    var ph = layer.pad[0], pw = layer.pad[1];
    var cout = layer.bShape[0], kh = layer.wShape[2], kw = layer.wShape[3];
    var hout = Math.floor((hin + 2 * ph - kh) / sh) + 1;
    var wout = Math.floor((win + 2 * pw - kw) / sw) + 1;
    var out = new Float32Array(cout * hout * wout);
    for (var co = 0; co < cout; co++) {
      var woff = co * cin * kh * kw, boff = co * hout * wout, bias = b[co];
      for (var oy = 0; oy < hout; oy++) {
        for (var ox = 0; ox < wout; ox++) {
          var acc = bias;
          for (var ci = 0; ci < cin; ci++) {
            var xoff = ci * hin * win, koff = woff + ci * kh * kw;
            for (var ky = 0; ky < kh; ky++) {
              var iy = oy * sh - ph + ky;
              if (iy < 0 || iy >= hin) continue;
              var row = xoff + iy * win, krow = koff + ky * kw;
              for (var kx = 0; kx < kw; kx++) {
                var ix = ox * sw - pw + kx;
                if (ix < 0 || ix >= win) continue;
                acc += x[row + ix] * w[krow + kx];
              }
            }
          }
          out[boff + oy * wout + ox] = acc > 0 ? acc : 0;   // relu
        }
      }
    }
    return { data: out, c: cout, h: hout, w: wout };
  }

  function dense(x, layer, relu) {
    var nOut = layer.bShape[0], w = layer.w, b = layer.b;
    var out = new Float32Array(nOut), nIn = x.length;
    for (var o = 0; o < nOut; o++) {
      var acc = b[o], off = o * nIn;
      for (var i = 0; i < nIn; i++) acc += x[i] * w[off + i];
      out[o] = relu && acc <= 0 ? 0 : acc;
    }
    return out;
  }

  /* ---------- forward pass ---------- */
  function forward(weights, spec, stats) {
    var nF = 64, nM = 24, i;
    // spec arrives as a flat (3,64,24) Float32Array from MaddFeatures.extract
    var x = { data: spec, c: 3, h: nF, w: nM };
    for (i = 0; i < weights.conv.length; i++) x = conv2d(x.data, x.c, x.h, x.w, weights.conv[i]);

    // GlobalAveragePool → (C,)
    var pooled = new Float32Array(x.c);
    for (var c = 0; c < x.c; c++) {
      var acc = 0, off = c * x.h * x.w;
      for (var k = 0; k < x.h * x.w; k++) acc += x.data[off + k];
      pooled[c] = acc / (x.h * x.w);
    }

    var h = dense(pooled, weights.head[0], true);
    h = dense(h, weights.head[1], false);
    var d = dense(stats, weights.dur[0], true);
    d = dense(d, weights.dur[1], false);

    var logits = new Float32Array(h.length);
    for (i = 0; i < h.length; i++) logits[i] = h[i] + d[i];
    return logits;
  }

  function softmax(logits, temperature) {
    var T = temperature > 0 ? temperature : 1;
    var mx = -Infinity, i;
    for (i = 0; i < logits.length; i++) mx = Math.max(mx, logits[i] / T);
    var sum = 0, out = new Float32Array(logits.length);
    for (i = 0; i < logits.length; i++) { out[i] = Math.exp(logits[i] / T - mx); sum += out[i]; }
    for (i = 0; i < out.length; i++) out[i] /= sum;
    return out;
  }

  function load() {
    if (state.loading) return state.loading;
    state.loading = Promise.all([
      fetch(META_URL).then(function (r) { return r.json(); }),
      fetch(WEIGHTS_URL).then(function (r) { return r.json(); })
    ]).then(function (res) {
      var meta = res[0], raw = res[1];
      var weights = {
        conv: raw.conv.map(function (l) {
          return {
            w: b64ToFloat32(l.w, l.wShape), wShape: l.wShape,
            b: b64ToFloat32(l.b, l.bShape), bShape: l.bShape,
            stride: l.stride, pad: l.pad
          };
        }),
        head: raw.head.map(function (m) {
          return { w: b64ToFloat32(m.w, m.wShape), wShape: m.wShape, b: b64ToFloat32(m.b, m.bShape), bShape: m.bShape };
        }),
        dur: raw.dur.map(function (m) {
          return { w: b64ToFloat32(m.w, m.wShape), wShape: m.wShape, b: b64ToFloat32(m.b, m.bShape), bShape: m.bShape };
        })
      };
      if (!meta.feature || !meta.feature.stats_mu) {
        throw new Error('madd_meta.json has no stats_mu — re-run ml/train.py + ml/export_onnx.py');
      }
      state.meta = meta;
      state.weights = weights;
      return state;
    }).catch(function (err) {
      state.error = err;
      throw err;
    });
    return state.loading;
  }

  /* Standardise the 8 duration stats exactly as train.py did. Skipping this was
     a real bug: the model then saw harakat on a scale it never trained on. */
  function normaliseStats(stats, meta) {
    var mu = meta.feature.stats_mu, sd = meta.feature.stats_sd;
    var out = new Float32Array(stats.length);
    for (var i = 0; i < stats.length; i++) out[i] = (stats[i] - mu[i]) / (sd[i] || 1e-6);
    return out;
  }

  /**
   * predict(audioFloat32, {refMs}) → Promise<result>
   *   result = { label, harakat, confidence, probs: {label: p}, synthetic, warning }
   * `label` is null when the model is not confident enough to be useful.
   */
  function predict(audio, opts) {
    opts = opts || {};
    return load().then(function (st) {
      var feats = global.MaddFeatures.extract(audio, {
        refMs: opts.refMs || null,
        peakNormalise: opts.peakNormalise !== false
      });
      var stats = normaliseStats(feats.stats, st.meta);
      var logits = forward(st.weights, feats.spec, stats);
      var probs = softmax(logits, st.meta.temperature);
      var best = 0;
      for (var i = 1; i < probs.length; i++) if (probs[i] > probs[best]) best = i;
      var labels = st.meta.labels;
      var byLabel = {};
      for (i = 0; i < labels.length; i++) byLabel[labels[i]] = probs[i];
      return {
        label: probs[best] < (opts.minConfidence || 0.45) ? null : labels[best],
        top: labels[best],
        confidence: probs[best],
        harakat: st.meta.harakat[labels[best]],
        measuredHarakat: feats.stats[3] || null,
        probs: byLabel,
        synthetic: !!st.meta.synthetic,
        warning: st.meta.warning || null,
        refMs: opts.refMs || null
      };
    });
  }

  /* Used by ml/check_runtime.js: takes ALREADY-normalised stats and returns the
     raw logits, so the caller compares like with like. (This used to normalise
     again inside — a double transform that still produced plausible-looking
     numbers, which is why the parity test disagreed with a hand-run pipeline.) */
  function rawLogits(spec, normalisedStats) {
    return load().then(function (st) {
      return Array.from(forward(st.weights, spec, normalisedStats));
    });
  }

  /* Convenience for callers holding raw features.extract() output. */
  function logitsFromFeatures(spec, rawStats) {
    return load().then(function (st) {
      return Array.from(forward(st.weights, spec, normaliseStats(rawStats, st.meta)));
    });
  }

  global.MaddRuntime = {
    load: load,
    predict: predict,
    rawLogits: rawLogits,
    logitsFromFeatures: logitsFromFeatures,
    softmax: softmax,
    forward: forward,
    normaliseStats: normaliseStats,
    isReady: function () { return !!(state.meta && state.weights); },
    error: function () { return state.error; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
