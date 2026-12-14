/**
 * ste/modules/audio-dsp.js — the pure signal half of the audio engine.
 *
 * Everything here is a plain function over Float32Array, with no browser API in
 * sight, so it can be tested in Node against synthetic signals where the right
 * answer is known in advance. That matters: an audio pipeline that is "probably
 * right" produces wrong verdicts about a reciter's voice, and this project's
 * whole rule is that a wrong accusation is worse than no feedback.
 *
 * WHAT IT DOES
 *   resample(input, fromHz, toHz)   windowed-sinc low-pass + linear read, so a
 *                                   48 kHz phone stream can be decimated to the
 *                                   16 kHz the model expects without aliasing
 *   frames(samples, size, hop)       fixed-size frames (40 ms = 640 @ 16 kHz)
 *   rms(frame) / dbFromRms(rms)      level in the linear and log domains
 *   createVad(opts)                  an adaptive noise floor and a speech gate
 *   isSilent(frame, threshold)       a cheap pre-check
 *
 * WHAT IT DOES NOT DO
 *   No VAD model, no speech recognition, no phoneme extraction. A frame is
 *   called "speaking" when it is clearly above the room's own noise floor; that
 *   is a gate for the recorder, not evidence about tajweed.
 *
 * The alias problem, concretely: a phone captures at 48 kHz. Naively taking
 * every third sample folds 9 kHz content back onto 3 kHz (aliasing). A 41-tap
 * Hamming-windowed sinc low-pass at 0.45 · toHz removes it first.
 */
(function (root) {
  'use strict';

  var DEFAULT_RATE = 16000;
  var DEFAULT_FRAME = 640;            // 40 ms at 16 kHz

  /* ---- low-pass design ------------------------------------------------- */

  /* Windowed-sinc low-pass. cutoff is a fraction of the sample rate
     (0 < cutoff < 0.5), taps is odd. Returns a normalised Float32Array that
     sums to 1, so a constant signal keeps its amplitude. */
  function designLowPass(cutoff, taps) {
    taps = taps || 41;
    if (taps % 2 === 0) taps += 1;
    if (!(cutoff > 0 && cutoff < 0.5)) {
      throw new Error('cutoff must be between 0 and 0.5, got ' + cutoff);
    }
    var h = new Float32Array(taps);
    var mid = (taps - 1) / 2;
    var sum = 0;
    for (var i = 0; i < taps; i++) {
      var n = i - mid;
      var sinc = n === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * n) / (Math.PI * n);
      var w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)); // Hamming
      h[i] = sinc * w;
      sum += h[i];
    }
    for (i = 0; i < taps; i++) h[i] /= sum;
    return h;
  }

  function applyFir(input, taps) {
    var out = new Float32Array(input.length);
    var mid = (taps.length - 1) / 2;
    for (var i = 0; i < input.length; i++) {
      var acc = 0;
      for (var k = 0; k < taps.length; k++) {
        var j = i + k - mid;
        if (j >= 0 && j < input.length) acc += input[j] * taps[k];
      }
      out[i] = acc;
    }
    return out;
  }

  /* ---- resampling ------------------------------------------------------ */

  /**
   * Resample a mono Float32Array from one rate to another.
   * When down-sampling, a low-pass at 0.45 · toHz is applied first so content
   * above the new Nyquist does not fold back into the voice band.
   * The output length is round(input.length * toHz / fromHz).
   */
  function resample(input, fromHz, toHz, opts) {
    opts = opts || {};
    if (!input || typeof input.length !== 'number') {
      throw new Error('resample needs an array of samples');
    }
    if (!(fromHz > 0) || !(toHz > 0)) {
      throw new Error('sample rates must be positive');
    }
    var src = input instanceof Float32Array ? input : Float32Array.from(input);
    if (fromHz === toHz) return Float32Array.from(src);

    var worked = src;
    if (toHz < fromHz) {
      // Cut just under the new Nyquist, expressed against the OLD rate.
      var cutoff = (0.45 * toHz) / fromHz;
      var taps = opts.taps || 41;
      worked = applyFir(src, designLowPass(cutoff, taps));
    }

    var ratio = toHz / fromHz;
    var outLen = Math.max(1, Math.round(src.length * ratio));
    var out = new Float32Array(outLen);
    for (var i = 0; i < outLen; i++) {
      var pos = i / ratio;                 // position in the source
      var i0 = Math.floor(pos);
      var frac = pos - i0;
      var a = worked[i0] || 0;
      var b = worked[i0 + 1];
      if (b === undefined) b = a;
      out[i] = a + (b - a) * frac;         // linear interpolation
    }
    return out;
  }

  /* ---- framing --------------------------------------------------------- */

  /** Split samples into fixed frames; the last frame is padded with zeros. */
  function frames(samples, size, hop) {
    size = size || DEFAULT_FRAME;
    hop = hop || size;
    var out = [];
    if (!samples || !samples.length) return out;
    for (var start = 0; start < samples.length; start += hop) {
      var f = new Float32Array(size);
      var n = Math.min(size, samples.length - start);
      for (var i = 0; i < n; i++) f[i] = samples[start + i];
      out.push(f);
    }
    return out;
  }

  /* ---- level ----------------------------------------------------------- */

  function rms(frame) {
    if (!frame || !frame.length) return 0;
    var sum = 0;
    for (var i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    return Math.sqrt(sum / frame.length);
  }

  function dbFromRms(value) {
    if (!(value > 0)) return -Infinity;
    return 20 * Math.log10(value);
  }

  function isSilent(frame, threshold) {
    var t = threshold === undefined ? 0.01 : threshold;
    return rms(frame) < t;
  }

  /* ---- voice activity gate --------------------------------------------- */

  /**
   * An adaptive gate over frame RMS.
   *
   * RULES, in the order they matter:
   *   1. The floor starts at `initialFloor` and follows a frame only when that
   *      frame is NOT speech. A reciter can therefore never train the gate to
   *      ignore their own voice — the mistake that makes a level-based VAD go
   *      permanently silent.
   *   2. It follows downward fairly quickly (a quieter room) and upward slowly
   *      (so a steady loud noise raises the bar within a second or two instead
   *      of reading as speech forever).
   *   3. A frame is speech when its RMS is above max(minSpeech, floor × ratio).
   *      `minSpeech` is an absolute floor for a phone microphone, so a room that
   *      is digitally silent does not turn a breath into "speech".
   *   4. Hangover: once speech starts, a short pause does not end it, so words
   *      are not chopped into pieces. `hangoverFrames` frames is 320 ms.
   *
   * THE LIMIT, STATED: this is a level gate, not a speech detector. A sustained
   * loud noise and a sustained recitation look alike at this level of analysis.
   * It answers "is something worth recording", never "is this a voice" — that
   * needs spectral/periodicity analysis, which Phase 6 (phonemes) brings.
   */
  function createVad(opts) {
    opts = opts || {};
    var floor = typeof opts.initialFloor === 'number' ? opts.initialFloor : 0.006;
    var ratio = opts.ratio || 3.0;              // how far above the floor is voice
    var minSpeech = opts.minSpeech || 0.01;     // absolute minimum for a phone mic
    var adaptDown = opts.adaptDown || 0.05;     // follow a quieter room
    var adaptUp = opts.adaptUp || 0.02;         // climb toward a steady noise
    var hangoverFrames = opts.hangoverFrames === undefined ? 8 : opts.hangoverFrames;

    var quietLeft = 0;
    var framesSeen = 0;
    var speechFrames = 0;

    function threshold() {
      return Math.max(minSpeech, floor * ratio);
    }

    function push(frameOrRms) {
      var level = typeof frameOrRms === 'number' ? frameOrRms : rms(frameOrRms);
      var speech = level > threshold();
      framesSeen++;

      if (speech) {
        speechFrames++;
        quietLeft = hangoverFrames;
      } else if (quietLeft > 0) {
        quietLeft--;
      }

      // Adapt only on frames that are NOT speech.
      if (!speech) {
        if (level < floor) floor += (level - floor) * adaptDown;
        else floor += (level - floor) * adaptUp;
      }

      return {
        speaking: speech || quietLeft > 0,
        aboveThreshold: speech,
        level: level,
        db: dbFromRms(level),
        noiseFloor: floor,
        threshold: threshold(),
        frameIndex: framesSeen - 1
      };
    }

    return {
      push: push,
      threshold: threshold,
      noiseFloor: function () { return floor; },
      stats: function () {
        return {
          frames: framesSeen,
          speechFrames: speechFrames,
          speechRatio: framesSeen ? speechFrames / framesSeen : 0,
          noiseFloor: floor
        };
      },
      reset: function () {
        quietLeft = 0;
        framesSeen = 0;
        speechFrames = 0;
      }
    };
  }

  var API = {
    DEFAULT_RATE: DEFAULT_RATE,
    DEFAULT_FRAME: DEFAULT_FRAME,
    designLowPass: designLowPass,
    applyFir: applyFir,
    resample: resample,
    frames: frames,
    rms: rms,
    dbFromRms: dbFromRms,
    isSilent: isSilent,
    createVad: createVad
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.STEAudioDsp = API;
})(typeof window !== 'undefined' ? window : this);
