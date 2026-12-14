/* ste/test/audio.test.js — Phase 4 gate: the capture pipeline, without a mic.
 *
 * A microphone cannot run in Node, but almost everything that can be WRONG
 * about the pipeline is not the microphone: resampling that aliases, a frame
 * size that drifts, a VAD whose noise floor creeps until it thinks a quiet room
 * is speech, a lock that lets two owners in, a track that is never stopped.
 *
 * So the browser is faked — getUserMedia, AudioContext, the nodes — and the
 * real module code is driven through a synthetic signal whose answer is known:
 * a 440 Hz tone recorded at 48 kHz must come out of the pipeline as a 440 Hz
 * tone at 16 kHz, in 40 ms frames, gated as speech, with the track closed.
 *
 *   node ste/test/audio.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const STE = path.resolve(__dirname, '..');
const DSP = require(path.join(STE, 'modules/audio-dsp.js'));

let passed = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failures.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), 'got ' + JSON.stringify(a) + ', expected ' + JSON.stringify(b)); }
function near(name, a, b, tol) {
  ok(name, Math.abs(a - b) <= tol, 'got ' + a + ', expected ' + b + ' ±' + tol);
}

/* ---- fakes ----------------------------------------------------------- */

function sine(hz, rate, seconds, amp) {
  const n = Math.round(rate * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (amp === undefined ? 0.5 : amp) * Math.sin(2 * Math.PI * hz * i / rate);
  return out;
}

/** A browser-shaped fake: one AudioContext, one capture node, a real track. */
function makeBrowser(opts) {
  opts = opts || {};
  const deviceRate = opts.deviceRate || 48000;
  let denied = opts.denied || null;
  let last = null;                 // the most recent FakeContext

  const log = { contexts: 0, closed: 0, tracksStopped: 0, procCreated: 0 };

  class FakeTrack {
    constructor() { this.readyState = 'live'; this.stopped = false; }
    stop() { this.stopped = true; this.readyState = 'ended'; log.tracksStopped++; }
  }

  class FakeNode {
    constructor() { this.connections = []; }
    connect(n) { this.connections.push(n); return n; }
    disconnect() { this.connections = []; }
  }

  class FakeGain extends FakeNode {
    constructor() { super(); this.gain = { value: 1 }; }
  }

  class FakeSource extends FakeNode {
    constructor(stream) { super(); this.stream = stream; }
  }

  class FakeProcessor extends FakeNode {
    constructor() { super(); this.onaudioprocess = null; log.procCreated++; }
  }

  class FakeContext {
    constructor() {
      log.contexts++;
      last = this;
      this.sampleRate = deviceRate;
      this.state = 'running';
      this.destination = new FakeNode();
      this._source = null;
      this._proc = null;
    }
    createMediaStreamSource(stream) { this._source = new FakeSource(stream); return this._source; }
    createScriptProcessor() { this._proc = new FakeProcessor(); return this._proc; }
    createGain() { return new FakeGain(); }
    resume() { this.state = 'running'; return Promise.resolve(); }
    close() { this.state = 'closed'; log.closed++; return Promise.resolve(); }
  }

  const mediaDevices = {
    getUserMedia(constraints) {
      if (denied) {
        const e = new Error(denied);
        e.name = denied;
        return Promise.reject(e);
      }
      const track = new FakeTrack();
      const stream = {
        _track: track,
        getAudioTracks() { return [track]; },
        getTracks() { return [track]; }
      };
      return Promise.resolve(stream);
    }
  };

  return {
    env: { navigator: { mediaDevices }, AudioContext: FakeContext },
    mediaDevices,
    log,
    context: () => last,
    // drive the recorder as the browser would: hand it blocks of PCM
    pump(samples, block) {
      const proc = last && last._proc;
      if (!proc) throw new Error('no capture node to pump');
      const size = block || 2048;
      let at = 0;
      while (at < samples.length) {
        const n = Math.min(size, samples.length - at);
        const buf = new Float32Array(n);
        buf.set(samples.subarray(at, at + n));
        proc.onaudioprocess({ inputBuffer: { getChannelData: () => buf } });
        at += n;
      }
      return proc;
    }
  };
}

function loadModule(browser, opts) {
  const src = fs.readFileSync(path.join(STE, 'modules/audio-engine.js'), 'utf8');
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return sandbox.window.STEAudioEngine.create(Object.assign({
    makeError: (c, m) => { const e = new Error(m); e.code = c; return e; },
    dsp: DSP,
    env: browser.env,
    mediaDevices: browser.mediaDevices,
    AudioContext: browser.env.AudioContext
  }, opts || {}));
}

function zeroCrossHz(pcm, rate) {
  let zc = 0;
  for (let i = 1; i < pcm.length; i++) if (pcm[i - 1] < 0 && pcm[i] >= 0) zc++;
  return zc / (pcm.length / rate);
}

/* ---- 1. resampling --------------------------------------------------- */
console.log('\n1. resampling is not naive decimation');
{
  eq('48 kHz → 16 kHz keeps the duration', DSP.resample(sine(440, 48000, 1), 48000, 16000).length, 16000);
  eq('16 kHz → 16 kHz is a copy', DSP.resample(sine(440, 16000, 0.5), 16000, 16000).length, 8000);

  const tone = DSP.resample(sine(440, 48000, 1), 48000, 16000);
  near('a 440 Hz tone stays 440 Hz', zeroCrossHz(tone, 16000), 440, 3);
  near('its amplitude is not crushed', Math.max(...tone.map(Math.abs)), 0.5, 0.05);

  // The point of the filter: content above the new Nyquist must not fold back.
  const hi = DSP.resample(sine(12000, 48000, 1, 0.5), 48000, 16000);
  ok('12 kHz content is filtered away, not aliased to 4 kHz', DSP.rms(hi) < 0.01,
    'rms ' + DSP.rms(hi).toFixed(4));

  const naive = new Float32Array(16000);
  const src = sine(12000, 48000, 1, 0.5);
  for (let i = 0; i < 16000; i++) naive[i] = src[i * 3];
  ok('(sanity: naive decimation of the same signal DOES alias)', DSP.rms(naive) > 0.3,
    'rms ' + DSP.rms(naive).toFixed(3));

  // and a low tone must pass the filter unharmed
  const low = DSP.resample(sine(200, 48000, 1), 48000, 16000);
  near('a 200 Hz tone passes the filter', zeroCrossHz(low, 16000), 200, 2);
}

/* ---- 2. framing ------------------------------------------------------ */
console.log('\n2. framing');
{
  const f = DSP.frames(new Float32Array(16000), 640, 640);
  eq('one second at 16 kHz is 25 frames of 40 ms', f.length, 25);
  eq('every frame is 640 samples', f.every((x) => x.length === 640), true);
  const padded = DSP.frames(new Float32Array(700), 640);
  eq('the tail is padded, not dropped', padded.length, 2);
  eq('and the pad is zeros', [padded[1][60], padded[1][639]], [0, 0]);
  eq('a 40 ms frame is 640 samples at 16 kHz', Math.round(16000 * 40 / 1000), 640);
}

/* ---- 3. the voice gate ----------------------------------------------- */
console.log('\n3. the voice gate: a level gate, with its limits stated');
{
  const quietRoom = new Float32Array(640).fill(0.0005);
  const voice = new Float32Array(640).fill(0.05);

  const vad = DSP.createVad({});
  let sawSpeech = false;
  for (let i = 0; i < 100; i++) if (vad.push(quietRoom).speaking) sawSpeech = true;
  eq('a quiet room is never speech', sawSpeech, false);
  ok('and its floor follows the room down', vad.noiseFloor() < 0.005,
    vad.noiseFloor().toExponential(2));

  ok('the first voiced frame is speech', vad.push(voice).speaking === true);
  // A reciter who starts at frame 0 must be detected from frame 0; a gate that
  // "calibrated" on their own voice would go silent.
  const fresh = DSP.createVad({});
  let loud = 0;
  for (let i = 0; i < 75; i++) if (fresh.push(voice).speaking) loud++;
  eq('3 s of speech with no lead-in is detected in every frame', loud, 75);

  // hangover: short pauses inside a word do not cut it
  const h = DSP.createVad({ hangoverFrames: 5 });
  for (let i = 0; i < 10; i++) h.push(quietRoom);
  h.push(voice);
  let still = false;
  for (let i = 0; i < 3; i++) still = h.push(quietRoom).speaking;
  eq('a 3-frame pause inside speech keeps it speaking', still, true);
  for (let i = 0; i < 10; i++) h.push(quietRoom);
  eq('a long pause ends it', h.push(quietRoom).speaking, false);

  // The stated limit, asserted so nobody "fixes" it into a lie:
  // a perfectly steady loud tone is indistinguishable from a held vowel at this
  // level of analysis. The module says so in its own header comment.
  const steady = DSP.createVad({});
  let steadySpeaking = 0;
  for (let i = 0; i < 100; i++) if (steady.push(new Float32Array(640).fill(0.02)).speaking) steadySpeaking++;
  eq('KNOWN LIMIT: a steady 20 dB tone reads as speech', steadySpeaking, 100);

  const stats = vad.stats();
  ok('stats report a ratio in [0,1]', stats.speechRatio >= 0 && stats.speechRatio <= 1);
}

/* ---- 4. the lock ----------------------------------------------------- */
console.log('\n4. one microphone owner');
{
  const browser = makeBrowser();
  const audio = loadModule(browser);
  eq('available when the browser has the APIs', audio.isAvailable(), true);
  eq('status is a string, not a function', typeof audio.status, 'string');
  ok('nothing is capturing yet', audio.captureStatus().capturing === false);

  ok('a lock can be taken', audio.acquire('ste') === true);
  let code = null;
  try { audio.acquire('tracker'); } catch (e) { code = e.code; }
  eq('a second owner is refused', code, 'audio_busy');
  ok('the lock can be released', audio.release('ste') === true);
  ok('and the owner list is empty', audio.ownerOf() === null);
}

/* ---- 5. a real capture, end to end ----------------------------------- */
(async function captureSuite() {
  console.log('\n5. end-to-end capture through a fake browser');
  {
    const browser = makeBrowser({ deviceRate: 48000 });
    const audio = loadModule(browser);
    const levels = [];
    const frames = [];
    let info = null;

    await audio.start({
      frameMs: 40,
      onFrame: (r, f, ms) => frames.push({ speaking: r.speaking, ms, len: f.length }),
      onLevel: (l) => levels.push(l)
    }).then((i) => { info = i; });

    eq('the device rate is reported, not assumed', info.sampleRateIn, 48000);
    eq('the pipeline rate is 16 kHz', info.sampleRateOut, 16000);
    eq('the frame size follows frameMs', info.frameSize, 640);

    eq('exactly one AudioContext was created', browser.log.contexts, 1);
    eq('a script processor was created', browser.log.procCreated, 1);
    ok('the module reports it is capturing', audio.captureStatus().capturing === true);

    // capture 1.2 s: a quiet opening (the VAD's calibration) then a 440 Hz tone
    // AT THE DEVICE RATE, handed over in 2048-sample blocks like a real browser
    const quietLead = new Float32Array(4800);                       // 100 ms
    const tone = sine(440, 48000, 1.1, 0.4);
    const take = new Float32Array(quietLead.length + tone.length);
    take.set(quietLead, 0);
    take.set(tone, quietLead.length);
    browser.pump(take, 2048);
    eq('1.2 s is 30 frames of 40 ms', frames.length, 30);
    eq('every frame is 640 samples', frames.every((f) => f.len === 640), true);
    eq('frame offsets are in milliseconds', frames[1].ms, 40);
    ok('the tone is above the gate', frames.filter((f) => f.speaking).length >= 25,
      frames.filter((f) => f.speaking).length + ' of 30');
    ok('the level callback fired for every frame', levels.length === frames.length);

    const res = await audio.stop('test');
    ok('stop() returns the take', !!res && res.pcmLength > 0);
    eq('the take is 16 kHz PCM', res.sampleRateOut, 16000);
    ok('the track was stopped', browser.log.tracksStopped >= 1, 'stopped ' + browser.log.tracksStopped);
    ok('the AudioContext was closed', browser.log.closed === 1);
    eq('the module is no longer capturing', audio.captureStatus().capturing, false);
    ok('the lock was released', audio.ownerOf() === null);
  }

  /* ---- 6. refusals ---------------------------------------------------- */
  console.log('\n6. refusals are specific');
  {
    const denied = makeBrowser({ denied: 'NotAllowedError' });
    const audioDenied = loadModule(denied);
    let code = null;
    await audioDenied.start().catch((e) => { code = e.code; });
    eq('permission refusal is microphone_denied', code, 'microphone_denied');
    eq('and the lock is not left held', audioDenied.ownerOf(), null);

    const browser = makeBrowser();
    const audio = loadModule(browser);
    code = null;
    await audio.stop().catch((e) => { code = e.code; });
    eq('stop() without a capture is no_session', code, 'no_session');

    // a second start while one is running
    await audio.start();
    code = null;
    await audio.start().catch((e) => { code = e.code; });
    eq('two captures at once are refused', code, 'audio_busy');
    await audio.stop();
  }

  /* ---- 7. the engine owns the take ------------------------------------ */
  console.log('\n7. the engine attaches the take to the open session');
  {
    const browser = makeBrowser();
    // A page always has `window`, so the modules attach to it — exactly as in
    // the browser. Using a bare sandbox here once put the globals on the vm
    // global instead and the test silently found nothing.
    const sandbox = { window: {}, console };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(STE, 'ste-core.js'), 'utf8'), sandbox);
    vm.runInContext(fs.readFileSync(path.join(STE, 'modules/audio-engine.js'), 'utf8'), sandbox);
    const W = sandbox.window;
    const audio = W.STEAudioEngine.create({
      makeError: W.STE.SteError, dsp: DSP, env: browser.env,
      mediaDevices: browser.mediaDevices, AudioContext: browser.env.AudioContext
    });
    const engine = W.STE.create({});
    engine.registerModule(audio);

    let code = null;
    try { engine.startCapture(); } catch (e) { code = e.code; }
    eq('capture without a session is refused', code, 'no_session');

    engine.startSession({ surah: 1, ayah: 1, demo: true });
    const info = await engine.startCapture();
    ok('capture starts on the session', !!info && engine.captureStatus().sessionId === engine.getActiveSession().id);
    // feed 1 s of audio while the engine owns the capture, then stop
    browser.pump(sine(440, 48000, 1, 0.3), 2048);
    const res = await engine.stopCapture('done');
    ok('stopping returns the take', res.pcmLength > 0, 'pcm ' + res.pcmLength);
    eq('the engine take is 16 kHz', res.sampleRateOut, 16000);
    eq('and the engine is no longer capturing', engine.captureStatus(), null);
    engine.resetSession();

    // audio still produces no analysis and no score
    const st = engine.status();
    eq('capture is advertised', st.audio.capture, true);
    eq('analysis is still absent', [st.audio.analysis, st.audio.aiModel], [false, false]);
    eq('and there is still no score', st.scoring.available, false);
  }

  console.log('\n' + '='.repeat(60));
  console.log('Phase 4 audio tests: ' + passed + '/' + (passed + failures.length) + ' passed');
  if (failures.length) {
    console.log('\nFAILURES:');
    failures.forEach((f) => console.log('  • ' + f));
    process.exit(1);
  }
  console.log('ALL CHECKS PASSED');
})();
