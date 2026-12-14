/* Recitation analysis: local microphone signal check + a live madd-length
   measurement, plus an optional run of the locally-trained model.

   What is real here
     - the signal level (RMS) — measured from the microphone
     - the longest voiced run, converted to harakat using the reader's own
       short-vowel length, learned live during the same session
     - the classifier prediction, with its confidence and the fact that the
       shipped checkpoint is trained on synthetic tones

   What is NOT claimed
     - no makhraj, qalafah/ghunnah, sifaat or "tajweed score"
     - no recording, no upload, nothing leaves the device
*/
(function () {
  'use strict';
  var stream = null, context = null, raf = null, pending = false, generation = 0;
  var button = document.getElementById('audioTestBtn');
  var status = document.getElementById('audioTestStatus');
  var maddOut = document.getElementById('maddModelOut');
  if (!button || !status) return;

  // How long a single analysis window is when we hand audio to the model.
  // The model was trained on single words, so 1.2 s of the loudest part of the
  // last utterance is a reasonable unit; longer input just averages away.
  var CLIP_MS = 1200;
  var captured = [];       // rolling buffer of recent samples (device memory only)
  var sampleRate = 48000;

  function stop(message) {
    generation++;
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null;
    if (context) { context.close().catch(function () {}); context = null; }
    pending = false;
    captured = [];
    button.disabled = false;
    button.textContent = 'মাইক্রোফোন সিগন্যাল পরীক্ষা শুরু';
    status.textContent = message || 'বন্ধ — কোনো অডিও সংরক্ষণ করা হয়নি।';
  }

  /* ---------- tiny resampler: browser rate → 16 kHz (what the model wants) ---------- */
  function to16k(x, sr) {
    if (sr === 16000) return Float32Array.from(x);
    var ratio = sr / 16000, n = Math.floor(x.length / ratio), out = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var pos = i * ratio, i0 = Math.floor(pos), i1 = Math.min(i0 + 1, x.length - 1), w = pos - i0;
      out[i] = x[i0] * (1 - w) + x[i1] * w;
    }
    return out;
  }

  /* Keep the loudest CLIP_MS of what we have — that is where a held vowel is. */
  function loudestWindow(x, sr) {
    var want = Math.floor(sr * CLIP_MS / 1000);
    if (x.length <= want) return x;
    var hop = Math.floor(want / 4), best = 0, bestE = -1;
    for (var start = 0; start + want <= x.length; start += hop) {
      var e = 0;
      for (var i = start; i < start + want; i += 8) e += x[i] * x[i];
      if (e > bestE) { bestE = e; best = start; }
    }
    return x.slice(best, best + want);
  }

  /* The reader's own short-vowel unit, learned from the shortest voiced runs. */
  function estimateRefMs(x, sr) {
    var hop = Math.floor(sr * 0.01), n = Math.floor(x.length / hop), e = new Float32Array(n);
    for (var f = 0; f < n; f++) {
      var s = 0;
      for (var i = f * hop; i < (f + 1) * hop; i++) s += x[i] * x[i];
      e[f] = Math.sqrt(s / hop);
    }
    var mx = 0;
    for (f = 0; f < n; f++) mx = Math.max(mx, e[f]);
    if (mx <= 0) return null;
    var thr = 0.25 * mx, runs = [], cur = 0;
    for (f = 0; f < n; f++) {
      if (e[f] > thr) cur++;
      else { if (cur > 2) runs.push(cur * 10); cur = 0; }
    }
    if (cur > 2) runs.push(cur * 10);
    if (!runs.length) return null;
    runs.sort(function (a, b) { return a - b; });
    return runs[Math.floor(runs.length / 4)] || null;   // shortest quartile
  }

  function showPrediction(result, refMs) {
    if (!maddOut) return;
    var meta = (window.MaddRuntime && window.MaddRuntime.isReady && window.MaddRuntime.isReady())
      ? { synthetic: result.synthetic, warning: result.warning } : {};
    var labelBn = {
      none: 'সাধারণ (মদ্দ নেই)', tabee: 'মদ্দে তাবেঈ (২ হারকাত)',
      muttasil: 'মদ্দে মুত্তাসিল (৪–৫)', munfasil: 'মদ্দে মুনফাসিল (৪–৫)',
      lazim: 'মদ্দে লাযিম (৬)', arid: 'মদ্দে আরিদ (২–৬)'
    };
    var parts = [];
    if (result.label) {
      parts.push('শনাক্ত: <b>' + (labelBn[result.label] || result.label) + '</b> — নিশ্চয়তা '
        + Math.round(result.confidence * 100) + '%');
    } else {
      parts.push('মডেল নিশ্চিত নয় (সর্বোচ্চ ' + Math.round(result.confidence * 100) + '% — '
        + (labelBn[result.top] || result.top) + ')');
    }
    if (result.measuredHarakat) {
      parts.push('মেপে পাওয়া দৈর্ঘ্য: <b>' + result.measuredHarakat.toFixed(1) + ' হারকাত</b>'
        + (refMs ? ' (আপনার ১ হারকাত ≈ ' + Math.round(refMs) + ' ms)' : ''));
    }
    if (meta.synthetic) {
      parts.push('<span class="hint">⚠ এই মডেল আপাতত কৃত্রিম (synthetic) শব্দে প্রশিক্ষিত — '
        + 'পাইপলাইন কাজ করছে বোঝানোর জন্য। এটি তাজবিদের বিচার নয়।</span>');
    }
    maddOut.innerHTML = parts.join('<br>');
  }

  async function runModel(x, sr) {
    if (!window.MaddRuntime || !window.MaddFeatures || !maddOut) return;
    var refMs = estimateRefMs(x, sr);
    var clip = to16k(loudestWindow(x, sr), sr);
    try {
      var result = await window.MaddRuntime.predict(clip, { refMs: refMs });
      showPrediction(result, refMs);
    } catch (err) {
      maddOut.textContent = 'মডেল লোড হয়নি: ' + (err && err.message ? err.message : err);
    }
  }

  async function start() {
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      status.textContent = 'মাইক্রোফোনের জন্য HTTPS ও সমর্থিত ব্রাউজার প্রয়োজন।'; return;
    }
    pending = true;
    button.disabled = true;
    status.textContent = 'মাইক্রোফোনের অনুমতির অপেক্ষায়…';
    var request = ++generation;
    try {
      var localStream = await navigator.mediaDevices.getUserMedia({audio: true});
      if (request !== generation) { localStream.getTracks().forEach(function (t) { t.stop(); }); return; }
      stream = localStream;
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) throw new Error('AudioContext unsupported');
      context = new AudioCtx();
      await context.resume();
      if (request !== generation) return;
      sampleRate = context.sampleRate;
      var source = context.createMediaStreamSource(stream);
      var analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser); // Deliberately not connected to speakers.
      var buffer = new Float32Array(analyser.fftSize);
      pending = false;
      button.disabled = false;
      button.textContent = 'সিগন্যাল পরীক্ষা বন্ধ করুন';
      var lastSend = 0;
      function measure() {
        if (!stream || request !== generation) return;
        analyser.getFloatTimeDomainData(buffer);
        var sum = 0;
        for (var i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
        var rms = Math.sqrt(sum / buffer.length);
        status.textContent = 'সিগন্যাল স্তর: ' + (rms * 100).toFixed(1)
          + '% — স্পষ্ট করে এক শব্দ ধরে পড়ুন।';
        // keep at most ~3 s of recent audio, in device memory only
        captured.push(Float32Array.from(buffer));
        var maxBlocks = Math.ceil(3 * sampleRate / buffer.length);
        while (captured.length > maxBlocks) captured.shift();
        var now = performance.now();
        if (now - lastSend > 2500 && captured.length > 4) {
          lastSend = now;
          var joined = new Float32Array(captured.length * buffer.length);
          for (var b = 0; b < captured.length; b++) joined.set(captured[b], b * buffer.length);
          runModel(joined, sampleRate);
        }
        raf = requestAnimationFrame(measure);
      }
      measure();
    } catch (e) {
      if (request !== generation) return;
      stop(e.name === 'NotAllowedError' ? 'মাইক্রোফোনের অনুমতি দেওয়া হয়নি।' : 'মাইক্রোফোন চালু হয়নি। HTTPS, ডিভাইস ও অনুমতি যাচাই করুন।');
    }
  }
  button.addEventListener('click', function () {
    if (stream || pending) stop(); else start();
  });
  document.querySelectorAll('.bottom-nav button, #readerBack').forEach(function (el) {
    el.addEventListener('click', function () { if (stream || pending) stop(); });
  });
  window.addEventListener('pagehide', function () { if (stream || pending) stop(); });
})();
