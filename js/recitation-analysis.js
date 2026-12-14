/* Recitation analysis foundation: local microphone signal check only.
   No inference model, recordings, upload, or pronunciation diagnosis. */
(function () {
  'use strict';
  var stream = null, context = null, raf = null, pending = false, generation = 0;
  var button = document.getElementById('audioTestBtn');
  var status = document.getElementById('audioTestStatus');
  if (!button || !status) return;

  function stop(message) {
    generation++;
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null;
    if (context) { context.close().catch(function () {}); context = null; }
    pending = false;
    button.disabled = false;
    button.textContent = 'মাইক্রোফোন সিগন্যাল পরীক্ষা শুরু';
    status.textContent = message || 'বন্ধ — কোনো অডিও সংরক্ষণ করা হয়নি।';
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
      var source = context.createMediaStreamSource(stream);
      var analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser); // Deliberately not connected to speakers.
      var buffer = new Float32Array(analyser.fftSize);
      pending = false;
      button.disabled = false;
      button.textContent = 'সিগন্যাল পরীক্ষা বন্ধ করুন';
      function measure() {
        if (!stream || request !== generation) return;
        analyser.getFloatTimeDomainData(buffer);
        var sum = 0;
        for (var i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
        var rms = Math.sqrt(sum / buffer.length);
        status.textContent = 'সিগন্যাল স্তর: ' + (rms * 100).toFixed(1) + '% — এটি উচ্চারণ বা মদ্দের ফল নয়।';
        raf = requestAnimationFrame(measure);
      }
      measure();
    } catch (e) {
      if (request !== generation) return;
      stop(e.name === 'NotAllowedError' ? 'মাইক্রোফোনের অনুমতি দেওয়া হয়নি।' : 'মাইক্রোফোন চালু হয়নি। HTTPS, ডিভাইস ও অনুমতি যাচাই করুন।');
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
