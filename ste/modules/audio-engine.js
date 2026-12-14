/**
 * ste/modules/audio-engine.js — Phase 4: real microphone capture.
 *
 * WHAT IT DOES NOW
 *   start()  asks the browser for the microphone, resamples the device stream to
 *            16 kHz mono float32 (the model's documented input), cuts it into
 *            40 ms frames, runs an adaptive silence gate, and hands every frame
 *            to the caller. It also keeps the whole take in memory as PCM so
 *            Phase 7 can measure it.
 *   stop()   closes the track and the AudioContext and returns a summary + pcm.
 *
 * WHAT IT STILL DOES NOT DO
 *   No speech recognition, no phoneme extraction, no scoring. A frame marked
 *   "speaking" means "clearly louder than this room's own noise floor"; it is a
 *   recorder gate, not a statement about tajweed. Nothing here produces a
 *   finding, and no number from here reaches a report as a verdict.
 *
 * WHY THE LOCK EXISTS AND IS ENFORCED HERE
 *   The app already owns a microphone for its recitation tracker. Two owners on
 *   one page is the specific conflict the brief warns about, so `start()` takes
 *   a named lock and a second start — even from this engine — throws
 *   `audio_busy` until the first session is stopped.
 *
 * HOW IT IS TESTED WITHOUT A MICROPHONE
 *   The browser pieces are injected: `audioContextFactory` and `mediaDevices`.
 *   `ste/test/audio.test.js` supplies fakes and checks the real pipeline logic
 *   (resampling, framing, VAD, lock, cleanup) in plain Node.
 *
 * ScriptProcessorNode is used rather than an AudioWorklet on purpose: a worklet
 * needs a separate module file fetched over http(s), and this page must keep
 * working from `file://`. The node is deprecated but universally available; if a
 * later phase moves to a worklet, this is the only place that changes.
 */
(function (root) {
  'use strict';

  function create(options) {
    options = options || {};
    var makeError = options.makeError || function (c, m) {
      var e = new Error(m); e.code = c; return e;
    };
    var dsp = options.dsp || (root && root.STEAudioDsp) || null;

    var env = options.env || root || {};
    var now = options.now || function () { return Date.now(); };

    /* Injected in tests; resolved from the browser otherwise. */
    var mediaDevices = options.mediaDevices ||
      (env.navigator && env.navigator.mediaDevices) || null;
    var AudioCtor = options.AudioContext ||
      (env.AudioContext || env.webkitAudioContext) || null;

    var lockOwner = null;

    function isAvailable() {
      return !!(mediaDevices && typeof mediaDevices.getUserMedia === 'function' && AudioCtor);
    }

    function describe() {
      return {
        phase: 4,
        implemented: true,
        input: { sampleRateHz: 16000, channels: 1, format: 'float32' },
        device: 'the AudioContext\'s own sampleRate, reported back, never assumed',
        outputs: ['pcm-16k-mono', 'frames-40ms', 'rms', 'silence-marks'],
        vad: 'adaptive noise floor + hangover; a gate, not an analyser',
        notImplemented: ['phonemes', 'tajweed findings', 'scoring']
      };
    }

    /* ---- lock ---- */
    function acquire(who) {
      if (lockOwner && lockOwner !== who) {
        throw makeError('audio_busy',
          'the microphone is already held by "' + lockOwner + '"; one session at a time');
      }
      lockOwner = who || 'unknown';
      return true;
    }

    function release(who) {
      if (!lockOwner) return false;
      if (who && lockOwner !== who) {
        throw makeError('audio_busy',
          'microphone is held by "' + lockOwner + '", not by "' + who + '"');
      }
      lockOwner = null;
      return true;
    }

    function ownerOf() { return lockOwner; }

    /* ---- capture ---- */
    /* One capture is one object with its own counters and its own finish(),
       so two starts can never share state and a stale callback cannot write
       into a newer take. */
    var capture = null;

    /**
     * Start recording.
     * @param {object} opts
     *   onFrame(vadResult, frame, offsetMs)  one call per 40 ms frame
     *   onLevel({db, rms, speaking})         cheap UI hook
     *   frameMs (default 40), maxMs (default 120000) — a hard stop, so a
     *   forgotten session cannot fill memory.
     */
    function start(opts) {
      opts = opts || {};
      if (capture) {
        return Promise.reject(makeError('audio_busy', 'a capture is already running'));
      }
      if (!isAvailable()) {
        return Promise.reject(makeError('audio_unavailable',
          'microphone capture is unavailable: needs a secure context (https or localhost), ' +
          'navigator.mediaDevices.getUserMedia and AudioContext'));
      }
      acquire('ste');

      var frameMs = opts.frameMs || 40;
      var maxMs = opts.maxMs || 120000;
      var vad = dsp.createVad(opts.vad || {});
      var frameSize = Math.round(16000 * frameMs / 1000);   // 640 for 40 ms

      var state = {
        chunks: [],            // 16 kHz pieces, in order
        carry: new Float32Array(0),
        frames: 0,
        speechFrames: 0,
        peak: 0,
        startedAt: now(),
        stopped: false,
        lastDb: -Infinity
      };

      function emit(pcm) {
        var merged = new Float32Array(state.carry.length + pcm.length);
        merged.set(state.carry, 0);
        merged.set(pcm, state.carry.length);
        var offset = 0;
        while (merged.length - offset >= frameSize) {
          var frame = merged.subarray(offset, offset + frameSize);
          offset += frameSize;
          var r = vad.push(frame);
          state.frames++;
          if (r.speaking) state.speechFrames++;
          state.lastDb = r.db;
          for (var i = 0; i < frame.length; i++) {
            var a = Math.abs(frame[i]);
            if (a > state.peak) state.peak = a;
          }
          var offsetMs = Math.round((state.frames - 1) * (1000 * frameSize) / 16000);
          if (typeof opts.onFrame === 'function') {
            try { opts.onFrame(r, frame, offsetMs); }
            catch (e) { /* a broken UI hook must not stop the recorder */ }
          }
          if (typeof opts.onLevel === 'function') {
            try { opts.onLevel({ db: r.db, rms: r.level, speaking: r.speaking }); }
            catch (e) { /* same */ }
          }
        }
        state.carry = merged.slice(offset);
      }

      return Promise.resolve()
        .then(function () {
          return mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true
            }
          });
        })
        .then(function (stream) {
          if (!stream || !stream.getAudioTracks || !stream.getAudioTracks().length) {
            throw makeError('audio_unavailable', 'no audio track was granted');
          }
          var context = new AudioCtor();
          var resume = (context.state === 'suspended' && context.resume)
            ? Promise.resolve(context.resume())
            : Promise.resolve();
          return resume.then(function () { return { stream: stream, context: context }; });
        })
        .then(function (pair) {
          var stream = pair.stream;
          var context = pair.context;
          var source = context.createMediaStreamSource(stream);
          // 2048 at 48 kHz is about 43 ms — close to one frame, low latency.
          var node = context.createScriptProcessor
            ? context.createScriptProcessor(2048, 1, 1)
            : null;
          if (!node) throw makeError('audio_unavailable', 'this AudioContext cannot capture');

          var cap = {
            stream: stream,
            context: context,
            source: source,
            node: node,
            sink: null,
            frameMs: frameMs,
            startedAt: state.startedAt,
            sampleRateIn: context.sampleRate,
            state: state
          };

          node.onaudioprocess = function (ev) {
            if (cap.state.stopped) return;
            var input = ev.inputBuffer.getChannelData(0);
            var copy = new Float32Array(input.length);   // the browser reuses this buffer
            copy.set(input);
            var pcm16 = dsp.resample(copy, context.sampleRate, 16000);
            cap.state.chunks.push(pcm16);
            emit(pcm16);
            if (now() - cap.startedAt > maxMs) finish('max_duration');
          };

          source.connect(node);
          // A ScriptProcessor with no destination gets no callbacks in some
          // browsers, so connect it to a muted gain node, never to the speakers.
          if (context.createGain) {
            var sink = context.createGain();
            sink.gain.value = 0;
            node.connect(sink);
            sink.connect(context.destination);
            cap.sink = sink;
          } else {
            node.connect(context.destination);
          }

          capture = cap;

          function finish(reason) {
            if (cap.state.stopped) {
              return {
                alreadyStopped: true, reason: reason || 'stop',
                durationMs: 0, pcm: new Float32Array(0), pcmLength: 0
              };
            }
            cap.state.stopped = true;
            try { node.onaudioprocess = null; } catch (e) {}
            try { source.disconnect(); } catch (e) {}
            try { node.disconnect(); } catch (e) {}
            try { if (cap.sink) cap.sink.disconnect(); } catch (e) {}
            try {
              stream.getTracks().forEach(function (t) { if (t.stop) t.stop(); });
            } catch (e) {}
            try { if (context.close) context.close(); } catch (e) {}
            if (capture === cap) capture = null;
            release('ste');

            // join the 16 kHz pieces once, so the caller gets real PCM
            var total = cap.state.chunks.reduce(function (n, c) { return n + c.length; }, 0);
            var pcm = new Float32Array(total);
            var at = 0;
            cap.state.chunks.forEach(function (c) { pcm.set(c, at); at += c.length; });

            var finishedAt = now();
            return {
              reason: reason || 'stop',
              startedAt: cap.startedAt,
              endedAt: finishedAt,
              durationMs: Math.round((finishedAt - cap.startedAt)),
              audioMs: Math.round(total / 16000 * 1000),
              sampleRateIn: cap.sampleRateIn,
              sampleRateOut: 16000,
              frameMs: cap.frameMs,
              frames: cap.state.frames,
              speechFrames: cap.state.speechFrames,
              speechRatio: cap.state.frames ? cap.state.speechFrames / cap.state.frames : 0,
              peak: cap.state.peak,
              pcm: pcm,
              pcmLength: pcm.length,
              vad: vad.stats()
            };
          }

          cap.finish = finish;

          return {
            sampleRateIn: cap.sampleRateIn,
            sampleRateOut: 16000,
            frameMs: frameMs,
            frameSize: frameSize,
            startedAt: cap.startedAt,
            maxMs: maxMs
          };
        })
        .catch(function (err) {
          release('ste');
          var code = err && err.code;
          if (code) throw err;
          if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
            throw makeError('microphone_denied', 'microphone permission was refused');
          }
          if (err && err.name === 'NotFoundError') {
            throw makeError('audio_unavailable', 'no microphone was found');
          }
          throw makeError('audio_failed', (err && err.message) || 'microphone capture failed');
        });
    }

    /** Stop the running capture and return its summary and 16 kHz PCM. */
    function stop(reason) {
      if (!capture) {
        return Promise.reject(makeError('no_session', 'no capture is running'));
      }
      return Promise.resolve().then(function () { return capture.finish(reason); });
    }

    /* Named captureStatus(), not status(): `status` is the module's string
       field, and a method with the same name silently replaced it once already. */
    function captureStatus() {
      return {
        available: isAvailable(),
        owner: lockOwner,
        capturing: !!capture,
        device: capture ? capture.sampleRateIn : null,
        frameMs: capture ? capture.frameMs : null
      };
    }

    return {
      id: 'audio-engine',
      name: 'Audio Engine (capture + VAD)',
      version: '0.2.0',
      phase: 4,
      status: 'ready',
      capabilities: ['microphone-lock', 'capture', 'resample-16k', 'frames-40ms',
        'rms', 'voice-activity-gate', 'pcm-retention'],
      notImplemented: ['phonemes', 'tajweed findings', 'scoring'],
      isAvailable: isAvailable,
      describe: describe,
      acquire: acquire,
      release: release,
      ownerOf: ownerOf,
      start: start,
      stop: stop,
      captureStatus: captureStatus,
      // exposed for the test page and for tests that inject fakes
      _internals: { dsp: dsp, env: env }
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create: create };
  } else {
    root.STEAudioEngine = { create: create };
  }
})(typeof window !== 'undefined' ? window : this);
