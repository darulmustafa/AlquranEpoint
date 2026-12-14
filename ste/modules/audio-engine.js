/**
 * ste/modules/audio-engine.js — Phase 1 STUB, and it says so.
 *
 * This module exists so the architecture is visible and the interfaces are
 * frozen early. It deliberately contains no DSP: no resampling, no VAD, no
 * feature extraction. Those arrive in Phase 4, and writing them blind — without
 * the model's actual input contract — is how audio pipelines end up subtly
 * wrong (wrong sample rate, wrong channel, wrong normalisation) and silently.
 *
 * WHAT IT DOES provide, and why that is useful now:
 *   - describe()      what a Phase 4 engine must deliver, in one place;
 *   - isAvailable()   honest false, so the caller renders "not available"
 *                     instead of a spinner that never stops;
 *   - a single-session lock, because the app already owns the microphone with
 *     its recitation tracker: two microphone owners on one page is the conflict
 *     the brief warns about.
 */
(function (root) {
  'use strict';

  function create(options) {
    options = options || {};
    var makeError = options.makeError || function (c, m) {
      var e = new Error(m); e.code = c; return e;
    };
    var owner = null;   // the one holder of the microphone

    function isAvailable() {
      return false;     // Phase 1: nothing to record or analyse yet
    }

    /* Contract the true engine must satisfy. Kept here, next to the stub, so
       Phase 4 inherits it instead of reinventing it. */
    function describe() {
      return {
        phase: 4,
        implemented: false,
        input: { sampleRateHz: 16000, channels: 1, format: 'float32' },
        outputs: ['pcm-16k-mono', 'frames-40ms', 'rms', 'silence-marks'],
        note: 'TajweedFormer V4 captures at the device rate and reports it; the adapter, ' +
          'not this module, is responsible for matching that contract.'
      };
    }

    function acquire(who) {
      if (owner && owner !== who) {
        throw makeError('audio_busy',
          'the microphone is already held by "' + owner + '"; one session at a time');
      }
      owner = who || 'unknown';
      return true;
    }

    function release(who) {
      if (!owner) return false;
      if (who && owner !== who) {
        throw makeError('audio_busy',
          'microphone is held by "' + owner + '", not by "' + who + '"');
      }
      owner = null;
      return true;
    }

    function ownerOf() { return owner; }

    return {
      id: 'audio-engine',
      name: 'Audio Engine (stub)',
      version: '0.1.0',
      phase: 4,
      status: 'not_implemented',
      capabilities: ['microphone-lock'],
      notImplemented: ['capture', 'resample', 'vad', 'feature-extraction'],
      isAvailable: isAvailable,
      describe: describe,
      acquire: acquire,
      release: release,
      ownerOf: ownerOf
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create: create };
  } else {
    root.STEAudioEngine = { create: create };
  }
})(typeof window !== 'undefined' ? window : this);
