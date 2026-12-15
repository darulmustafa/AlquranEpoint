/* ste/test/ai.test.js — Phase 5 gate: the adapter, against a fake SDK.
 *
 * There is no web key and no 55 MB download in this sandbox, so the Quran Lab
 * SDK is faked — but ONLY at its documented surface: TajweedClient.create,
 * client.model(), model.listen(params), session.chunks (async iterable),
 * chunk.decoded / chunk.heads. If the real SDK differs from that surface, this
 * test would not notice; the point of the test is the adapter's own logic:
 *
 *   - refuse cleanly with the exact code when there is no SDK, no key, or no
 *     loaded model (never a fake success);
 *   - read thresholds from the model's calibration at RUNTIME, never from a
 *     constant in source;
 *   - translate seconds to milliseconds, drop unknown heads, and never invent
 *     a token, word, score or verdict;
 *   - refuse a result that smuggles a score in.
 *
 *   node ste/test/ai.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const STE = path.resolve(__dirname, '..');

let passed = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failures.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), 'got ' + JSON.stringify(a) + ', expected ' + JSON.stringify(b)); }

/* ---- fakes, shaped exactly like the documented SDK ------------------- */

/* The reference as the live model reported it on 2026-12-14:
     { isDownloaded, fetch, units, words, crossAyah, names }
   `fetch()` is what the docs call "fetch it once" without naming it, and until
   it is called every lookup returns nothing. A fake that skipped this would
   hide the whole class of bug this shape caused. */
function makeLiveReference() {
  const state = { isDownloaded: false, fetched: 0 };
  return {
    get isDownloaded() { return state.isDownloaded; },
    fetch(progress) {
      state.fetched++;
      if (typeof progress === 'function') progress({ stage: 'downloaded', bytes: 1 });
      state.isDownloaded = true;
      return Promise.resolve();
    },
    units(surah, ayah) {
      if (!state.isDownloaded) return null;
      return surah === 1 && ayah === 1 ? [4, 5, 6] : null;
    },
    words(surah, ayah) {
      if (!state.isDownloaded) return null;
      return surah === 1 && ayah === 1
        ? ['\u0628\u0650\u0633\u0652\u0645\u0650', '\u0627\u0644\u0644\u0651\u064e\u0647\u0650'] : null;
    },
    crossAyah(surah, ayah) { return state.isDownloaded ? false : null; },
    names() { return state.isDownloaded ? [] : null; }
  };
}

function makeSdk(opts) {
  opts = opts || {};
  const log = { created: 0, modelCalls: 0, listenParams: null };

  function chunk(i, words) {
    return {
      decoded: {
        text: words.join(' '),
        // documented token shape: id / name / firstMs / peakMs / lastMs / confidence
        tokens: words.map((w, k) => ({
          id: k + 1, name: w,
          firstMs: 400 * k, peakMs: 400 * k + 170, lastMs: 400 * k + 350,
          confidence: 0.9
        })),
        words: words.map((w, k) => ({ text: w, firstMs: 400 * k, lastMs: 400 * k + 350 })),
        settled: i > 0 ? 3 : 0,          // a COUNT, per the docs
        isFinal: i === (opts.chunks || 3) - 1
      },
      heads: {
        log_probs: { log_probs: -0.2 - i * 0.01, conf: 0.8 },
        timing_log_probs: { log_probs: -0.5 },
        attr_ghunna: { log_probs: -0.7 },
        gem: { log_probs: -0.9 },
        // a head this project does not use must be ignored
        mystery_head: { log_probs: -42 }
      }
    };
  }

  const QuranLab = {
    TajweedClient: {
      // the quickstart awaits this call, so the fake is async too
      create(config) {
        log.created++;
        log.key = config && config.key;
        return Promise.resolve({
          prefetch(progress) {
            log.prefetched = true;
            if (progress) progress({ done: 1, total: 1 });
            return Promise.resolve();
          },
          diagnose() {
            return Promise.resolve({
              key: { accepted: true },
              config: 'fresh',
              model: 'verified',
              sdk: { version: '4.1.2', latest: '4.1.2' }
            });
          },
          model() {
            log.modelCalls++;
            return Promise.resolve({
              defaultContext: 'live-context',
              calibration: {
                source: 'the model itself',
                heads: { attr_ghunna: { status: 'unverified', threshold: 0.61 } },
                statuses: ['validated', 'experimental', 'unverified', 'off']
              },
              // The real SDK hands back an ARRAY of names (sb6287, 2026-12-14),
              // not an object keyed by id.
              tokens: ['a', 'b'],
              reference: makeLiveReference(),
              sampleClips: ['clip-a', 'clip-b'],
              reportRecited: true,      // the session does it; see below
              listen(params) {
                log.listenParams = params;
                const n = opts.chunks || 3;
                let i = 0;
                return Promise.resolve({
                  reportRecited(surah, ayah, ayahEnd) {
                    log.recited = { surah: surah, ayah: ayah, ayahEnd: ayahEnd };
                    return Promise.resolve({ ok: true });
                  },
                  chunks: {
                    [Symbol.asyncIterator]() { return this; },
                    next() {
                      if (i >= n) return Promise.resolve({ done: true });
                      const value = chunk(i, ['بِسْمِ', 'اللَّهِ', 'الرَّحْمَنِ']);
                      i++;
                      return Promise.resolve({ done: false, value });
                    }
                  }
                });
              }
            });
          }
        });
      }
    }
  };

  return { QuranLab, log, makeLiveReference };
}

function load() {
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  // Only the adapter is needed here; it has no dependency on the core.
  vm.runInContext(fs.readFileSync(path.join(STE, 'modules/ai-adapter.js'), 'utf8'), sandbox);
  return sandbox.window.STEAiAdapter;
}

(async function () {
  const MOD = load();

  console.log('\n1. no SDK, no key: refusals, not fake success');
  {
    const noSdk = MOD.createQuranLabAdapter({});
    let code = null;
    await noSdk.load().catch((e) => { code = e.code; });
    eq('without the SDK the load fails with sdk_unavailable', code, 'sdk_unavailable');

    const noKey = MOD.createQuranLabAdapter({ QuranLab: {} });
    code = null;
    await noKey.load().catch((e) => { code = e.code; });
    eq('with an SDK but no key: sdk_unavailable (client surface missing)', code, 'sdk_unavailable');

    const { QuranLab } = makeSdk();
    const keyless = MOD.createQuranLabAdapter({ QuranLab });
    code = null;
    await keyless.load().catch((e) => { code = e.code; });
    eq('with a real client surface but no key: key_missing', code, 'key_missing');

    code = null;
    await keyless.listen().catch((e) => { code = e.code; });
    eq('listen() before load() is model_not_loaded', code, 'model_not_loaded');
  }

  console.log('\n2. the adapter loads from the documented surface only');
  {
    const { QuranLab, log } = makeSdk();
    const adapter = MOD.createQuranLabAdapter({ QuranLab, key: 'test-key-not-real' });
    eq('status before load', [adapter.status().sdkPresent, adapter.status().keyPresent, adapter.status().loaded],
      [true, true, false]);

    const info = await adapter.load();
    eq('the client was created exactly once', log.created, 1);
    eq('the key was passed through', log.key, 'test-key-not-real');
    eq('the model was asked for once', log.modelCalls, 1);
    eq('it reports itself loaded', info.loaded, true);
    eq('adapter status exposes the loaded model context at runtime', adapter.status().context, 'live-context');
    eq('it reports the token vocabulary it was given', info.tokens, 2);
    eq('it notices the reference data is present', info.hasReference, true);
    eq('and says what kind of thing the reference is', info.referenceType, 'object');
    ok('and lists the model\'s own keys, so a missing call can be named',
      info.modelKeys.indexOf('listen') > -1 && info.modelKeys.indexOf('reference') > -1);
    eq('and counts the sample clips', info.sampleClips, 2);
    /* The live reference is downloaded on demand: isDownloaded was false, and
       every lookup returned null until fetch() ran. The adapter must say which
       of the two it is looking at, never "this ayah has no units". */
    eq('before the fetch, the lookup refuses by name',
      adapter.reference(1, 1), null);
    eq('and expectedUnits() says why',
      adapter.expectedUnits(1, 1).source, 'not_downloaded');
    eq('the status shows the reference is not here yet',
      [adapter.referenceStatus().present, adapter.referenceStatus().downloaded],
      [true, false]);

    const fetched = await adapter.fetchReference();
    eq('fetchReference() fetches once', [fetched.fetched, fetched.downloaded], [true, true]);
    eq('the status now says downloaded', adapter.referenceStatus().downloaded, true);
    eq('an ayah of the reference resolves', adapter.reference(1, 1).units, [4, 5, 6]);
    eq('its words come through as the reference gives them',
      adapter.expectedWords(1, 1).length, 2);
    eq('crossing is reported as the reference says', adapter.crossesAyah(1, 1), false);
    eq('an ayah that is not in it resolves to null', adapter.reference(2, 282), null);
    const refAgain = await adapter.fetchReference();
    eq('a second fetch downloads nothing', [refAgain.fetched, refAgain.reason],
      [false, 'already downloaded']);

    // thresholds must come from the model, not from source
    eq('calibration is copied from the model, at runtime',
      info.calibration.heads.attr_ghunna.threshold, 0.61);
    const again = await adapter.load();
    ok('calibration is a fresh copy on every call',
      again.calibration !== info.calibration &&
      JSON.stringify(again.calibration) === JSON.stringify(info.calibration));

    // the source must not contain a hard-coded threshold
    const src = fs.readFileSync(path.join(STE, 'modules/ai-adapter.js'), 'utf8');
    ok('no 0.61 threshold is baked into the adapter source', src.indexOf('0.61') === -1);
  }

  console.log('\n3. a take becomes STE-shaped results, never a verdict');
  {
    const { QuranLab, log } = makeSdk({ chunks: 3 });
    const adapter = MOD.createQuranLabAdapter({ QuranLab, key: 'k' });
    await adapter.load();

    const seen = [];
    const summary = await adapter.listen({
      endOnSilenceMs: 1200,
      onChunk: (r) => seen.push(r)
    });

    eq('the silence setting reaches the SDK', log.listenParams.endOnSilenceMs, 1200);
    eq('every chunk was reported', seen.length, 3);
    eq('the summary counts chunks', summary.chunks, 3);
    // The whole take comes back with it: timing is measured from these, never
    // from a second reading of the model's output.
    eq('every token of the take is in the summary', summary.tokens.length, 9);
    eq('and so is the phone sequence', summary.phones.length, 9);
    ok('the summary carries the take boundaries',
      typeof summary.startedAt === 'number' && summary.endedAt >= summary.startedAt);
    eq('the last text is kept', summary.lastText, 'بِسْمِ اللَّهِ الرَّحْمَنِ');
    eq('the final chunk is marked final', seen[2].isFinal, true);

    const first = seen[0];
    ok('a result names the model', first.model.id === 'quran-lab/tajweedformer-v4');
    eq('three tokens became three tokens', first.tokens.length, 3);
    eq('token times are milliseconds, as documented', first.tokens[1].firstMs, 400);
    eq('token peak and end are carried', [first.tokens[1].peakMs, first.tokens[1].lastMs], [570, 750]);
    eq('token confidence is carried', first.tokens[0].confidence, 0.9);
    eq('token names survive', first.tokens[1].name, 'اللَّهِ');
    eq('words kept their timing', first.words[1].lastMs, 750);
    eq('settled is a count, not a boolean', [seen[0].settledCount, seen[1].settledCount], [0, 3]);
    ok('there is no score anywhere in a result', !('score' in first) && !('verdict' in first));

    // heads: only the documented, required ones survive
    const headNames = first.evidence.map((e) => e.head);
    ok('evidence names only known heads', headNames.every((h) => MOD.REQUIRED_HEADS.indexOf(h) > -1),
      JSON.stringify(headNames));
    ok('the unknown head was dropped', headNames.indexOf('mystery_head') === -1);
    eq('every evidence item is an ai_model reading', first.evidence.every((e) => e.source === 'ai_model'), true);
    ok('evidence carries the raw log-prob, not a judgement',
      typeof first.evidence[0].value === 'number' && !('wrong' in first.evidence[0]));
  }

  console.log('\n3b. prefetch, diagnose and the ayah report the rules require');
  {
    const { QuranLab, log } = makeSdk({ chunks: 2 });
    const adapter = MOD.createQuranLabAdapter({ QuranLab, key: 'k' });
    await adapter.load();

    // prefetch at first launch, not at the first recitation
    let progressed = 0;
    const pf = await adapter.prefetch(() => { progressed++; });
    eq('prefetch goes through the client', pf.supported, true);
    eq('and reports progress', progressed, 1);

    const d = await adapter.diagnose();
    eq('diagnose reports the key', d.key.accepted, true);
    eq('and the model state', d.model, 'verified');

    // STE knows the ayah, so the take must report it — one search per take
    const summary = await adapter.listen({
      recited: { surah: 2, ayah: 255, ayahEnd: 255 }
    });
    eq('the take reports the ayah STE already knew', log.recited,
      { surah: 2, ayah: 255, ayahEnd: 255 });
    eq('and the summary says it was reported', summary.recited.reported, true);

    // without a recited range it must NOT invent one
    log.recited = null;
    const bare = await adapter.listen({});
    eq('no ayah known: nothing is reported', log.recited, null);
    eq('and the summary says so', bare.recited, null);

    // the pieces are on the public object
    const api = Object.keys(adapter);
    ok('the adapter exposes prefetch / diagnose',
      api.indexOf('prefetch') > -1 && api.indexOf('diagnose') > -1);
  }

  console.log('\n4. the core refuses a model that tries to judge');
  {
    const sandbox = { window: {}, console };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(STE, 'ste-core.js'), 'utf8'), sandbox);
    vm.runInContext(fs.readFileSync(path.join(STE, 'modules/ai-adapter.js'), 'utf8'), sandbox);
    const W = sandbox.window;

    const meta = W.STEAiAdapter.create({ makeError: W.STE.SteError });

    eq('a result with a score is refused',
      /score/i.test(meta.validateResult({ score: 92, evidence: [] })), true);
    eq('a result with a verdict is refused',
      /verdict/i.test(meta.validateResult({ verdict: 'good', evidence: [] })), true);
    eq('a result with "wrong" is refused',
      /verdict/i.test(meta.validateResult({ wrong: true, evidence: [] })), true);
    eq('a clean result passes', meta.validateResult({ evidence: [] }), null);
    eq('an adapter without listen() is refused',
      (() => { try { meta.attach({ id: 'x', status: () => ({}) }); return null; } catch (e) { return e.code; } })(),
      'module_invalid');

    // no model attached → the engine-facing refusal is still exact
    let code = null;
    await meta.listen().catch((e) => { code = e.code; });
    eq('no attached model still means ai_unavailable', code, 'ai_unavailable');
  }

  console.log('\n5. the shapes a live model actually gave (2026-12-14)');
  {
    // Everything below comes from a real session, not from a guess: SDK 4.1.2,
    // engine 20261118.4b211eb5e29a, model 4.0.0, key accepted, config fresh,
    // model verified. The take still died with
    //   "session.chunks.next is not a function"
    // because session.chunks was truthy but not an async iterator.
    const realish = (listen) => ({
      TajweedClient: {
        create() {
          return Promise.resolve({
            model: () => Promise.resolve({
              tokens: ['sb6287', 'sb6288'],       // an ARRAY of names
              sampleClips: ['clip-a', 'clip-b'],
              calibration: { heads: {} },
              listen
            })
          });
        }
      }
    });

    // 5a. the session a live model handed back
    const broken = MOD.createQuranLabAdapter({
      QuranLab: realish(() => Promise.resolve({
        reportRecited() { return Promise.resolve({ ok: true }); },
        chunks: {},   // truthy, and nothing on it is readable — the real one
        finish() { return Promise.resolve({ heads: {} }); }
      })),
      key: 'k'
    });
    const infoB = await broken.load();
    eq('an array token vocabulary is counted as an array', infoB.tokens, 2);
    const code = await broken.listen({}).then(() => null, (e) => e.code);
    eq('a session with no readable chunks gives a code, not a TypeError',
      code, 'sdk_shape_unknown');
    ok('and the refusal names the keys the session did have',
      (await broken.listen({}).then(() => '', (e) => e.message)).indexOf('finish') > -1);

    // 5b. model.listen({ from: sampleClip }) — a clip, never the microphone
    let seen = null;
    const logging = realish((params) => {
      seen = params;
      return Promise.resolve({
        chunks: {
          [Symbol.asyncIterator]() { return this; },
          next: () => Promise.resolve({ done: true })
        }
      });
    });
    const clipAdapter = MOD.createQuranLabAdapter({ QuranLab: logging, key: 'k' });
    const infoC = await clipAdapter.load();
    eq('the first sample clip is handed to the page', infoC.sampleClip, 'clip-a');
    await clipAdapter.listen({ from: infoC.sampleClip, endOnSilenceMs: 1500 });
    eq('the clip reaches model.listen as `from`', seen.from, 'clip-a');
    eq('and the silence setting still reaches it', seen.endOnSilenceMs, 1500);

    // 5c. a pull-shaped chunks(): a function that returns a chunk, then nothing
    let n = 0, pulled = 0;
    const pullAdapter = MOD.createQuranLabAdapter({
      QuranLab: realish(() => Promise.resolve({
        chunks: function () {
          if (n++ >= 2) return Promise.resolve(null);
          return Promise.resolve({
            decoded: { text: '\u0628\u0650\u0633\u0652\u0645\u0650', tokens: [], words: [], settled: 0, isFinal: false },
            heads: {}
          });
        }
      })),
      key: 'k'
    });
    await pullAdapter.load();
    const sum = await pullAdapter.listen({ onChunk() { pulled++; } });
    eq('a pull-shaped chunks() is read to the end', sum.chunks, 2);
    eq('and every chunk reaches the page', pulled, 2);

    // 5d. a session that is itself the async iterable
    let got = 0;
    const iterAdapter = MOD.createQuranLabAdapter({
      QuranLab: realish(() => {
        let k = 0;
        const s = {
          [Symbol.asyncIterator]() { return this; },
          next() {
            if (k++ >= 1) return Promise.resolve({ done: true });
            return Promise.resolve({ done: false, value: {
              decoded: { text: '\u0627\u0644\u0644\u0651\u064e\u0647\u064f', tokens: [], words: [], settled: 0, isFinal: true },
              heads: {}
            } });
          }
        };
        return Promise.resolve(s);
      }),
      key: 'k'
    });
    await iterAdapter.load();
    const sumIter = await iterAdapter.listen({ onChunk() { got++; } });
    eq('a session that is async-iterable is read', sumIter.chunks, 1);
    eq('and its chunk reaches the page', got, 1);

    // 5f2. the expected units, from whatever shape the reference has
    const refAdapter = MOD.createQuranLabAdapter({ QuranLab: makeSdk().QuranLab, key: 'k' });
    await refAdapter.load();
    await refAdapter.fetchReference();   // the live reference needs this once
    eq('a reference that hands back an object with units',
      refAdapter.expectedUnits(1, 1).units, [4, 5, 6]);
    // the live reference's units() hands back a plain array
    eq('and says where it got them', refAdapter.expectedUnits(1, 1).source, 'array');
    eq('an ayah the reference does not have is null, not an empty list',
      refAdapter.expectedUnits(2, 282), null);
    ok('the probe can name the model\'s own keys',
      refAdapter.shape().ownKeys.indexOf('reference') > -1);

    /* The live reference returned an ARRAY-LIKE object: Object.keys() empty,
       units still in it. A plain Array.isArray() check reported it as
       "unrecognised" and every unit id was lost. */
    const likeAdapter = MOD.createQuranLabAdapter({
      QuranLab: {
        TajweedClient: {
          create: () => Promise.resolve({
            model: () => Promise.resolve({
              tokens: ['', '|', 'a', '\u0628', 'i'], sampleClips: [],
              calibration: { heads: {} },
              listen: () => Promise.resolve({ chunks: {} }),
              reference: (function () {
                var done = false;
                return {
                  get isDownloaded() { return done; },
                  fetch: () => { done = true; return Promise.resolve(); },
                  units: (sg, ay) => {
                    if (!done) return null;
                    var vals = ay === 1 ? ['\u0628', 'i', '|', 'i'] : null;
                    if (!vals) return null;
                    var o = { length: vals.length };
                    vals.forEach(function (v, i) { o[i] = v; });
                    return o;                       // array-like, not an array
                  },
                  words: () => null, crossAyah: () => null, names: () => null
                };
              })()
            })
          })
        }
      },
      key: 'k'
    });
    await likeAdapter.load();
    await likeAdapter.fetchReference();
    const like = likeAdapter.expectedUnits(1, 1);
    eq('an array-like reference value is read', like.source, 'array-like');
    eq('and its units come out in order', like.units, ['\u0628', 'i', '|', 'i']);
    eq('units map to the model\'s own token ids', likeAdapter.unitIds(like.units).ids, [3, 4, 1, 4]);

    /* The live units() is ASYNC: it returned a Promise, whose Object.keys()
       is empty and whose prototype is then/catch/finally. Read synchronously it
       looked "unrecognised"; awaited, the units are there. Every reference
       lookup goes through the same rule (value or Promise of one). */
    const asyncRefAdapter = MOD.createQuranLabAdapter({
      QuranLab: {
        TajweedClient: {
          create: () => Promise.resolve({
            model: () => Promise.resolve({
              tokens: ['', '|', 'a', '\u0628', 'i'], sampleClips: [],
              calibration: { heads: {} },
              listen: () => Promise.resolve({ chunks: {} }),
              reference: (function () {
                var done = false;
                return {
                  get isDownloaded() { return done; },
                  fetch: () => { done = true; return Promise.resolve(); },
                  units: (sg, ay) => {
                    if (!done) return Promise.resolve(null);
                    if (sg === 1 && ay === 1) return Promise.resolve(['\u0628', 'i', '|', 'i']);
                    if (sg === 1 && ay === 2) {
                      // a Promise resolving to an array-like object
                      var vals = ['\u0628', 'i'];
                      var o = { length: vals.length };
                      vals.forEach(function (v, i) { o[i] = v; });
                      return Promise.resolve(o);
                    }
                    return Promise.resolve(null);
                  },
                  words: (sg, ay) => Promise.resolve(
                    sg === 1 && ay === 1 ? ['w1', 'w2'] : null),
                  crossAyah: () => Promise.resolve(false),
                  names: () => Promise.resolve(null)
                };
              })()
            })
          })
        }
      },
      key: 'k'
    });
    await asyncRefAdapter.load();
    await asyncRefAdapter.fetchReference();
    const aUnits = await asyncRefAdapter.expectedUnits(1, 1);
    eq('a Promise of units is awaited', aUnits.source, 'array');
    eq('and its units come out in order', aUnits.units, ['\u0628', 'i', '|', 'i']);
    eq('and map to the model\'s own token ids',
      asyncRefAdapter.unitIds(aUnits.units).ids, [3, 4, 1, 4]);
    const aLike = await asyncRefAdapter.expectedUnits(1, 2);
    eq('a Promise of an array-like is awaited too', aLike.source, 'array-like');
    eq('and the units are read out of it', aLike.units, ['\u0628', 'i']);
    eq('an empty answer stays null, not an empty list',
      await asyncRefAdapter.expectedUnits(2, 282), null);
    const aRef = await asyncRefAdapter.reference(1, 1);
    eq('reference() resolves too', aRef.units, ['\u0628', 'i', '|', 'i']);
    eq('words() resolves', await asyncRefAdapter.expectedWords(1, 1), ['w1', 'w2']);
    eq('crossAyah() resolves', await asyncRefAdapter.crossesAyah(1, 1), false);
    // before it is awaited, an async lookup is a thenable — which is why a
    // synchronous reader got an "unrecognised" object with keys then/catch/finally
    const pending = asyncRefAdapter.expectedUnits(1, 1);
    eq('an async lookup is a thenable until awaited', typeof pending.then, 'function');
    await pending;
    eq('and the raw value behind it is recorded after awaiting',
      [asyncRefAdapter.rawReferenceValue().isArray,
       asyncRefAdapter.rawReferenceValue().length,
       asyncRefAdapter.rawReferenceValue().first],
      [true, 4, '\u0628']);

    // a unit not in the vocabulary is refused by name, never given an id
    const unknown = likeAdapter.unitIds(['\u0628', '\u0637']);
    eq('an unknown unit yields no ids', unknown.ids, null);
    ok('and the refusal names it', /not in model\.tokens/.test(unknown.reason), unknown.reason);

    /* A browser can keep the old module cached and pair it with a new page:
       that is exactly what the 2026-12-14 probe run did (it showed the old
       unrecognised shape and no ref1_1). Every local script tag carries the
       same build stamp, and the probe says its own build. */
    {
      const pageHtml = fs.readFileSync(path.join(STE, 'ste-test.html'), 'utf8');
      const localTags = [...pageHtml.matchAll(/<script src="([^"]+)"/g)]
        .map((m) => m[1]).filter((src) => !/^https?:/.test(src));
      ok('every local script on the test page is cache-busted',
        localTags.length >= 18 && localTags.every((src) => /\?v=20261214\.9$/.test(src)),
        localTags.length + ' tags');
      ok('and the probe says which build answered',
        pageHtml.indexOf("build: '20261214.9'") > -1);
      ok('the evidence card exists on the page',
        pageHtml.indexOf('id="evOut"') > -1 && pageHtml.indexOf('function evidenceFromTake(') > -1);
      /* timingFromTake lived outside the panel closure and named `adapter`,
         which was only defined inside it: every call threw a ReferenceError
         that the caller's try/catch swallowed, so the timing card never ran.
         The adapter must be passed in as a parameter. */
      ok('the timing card receives the adapter instead of reaching for an out-of-scope name',
        pageHtml.indexOf('function timingFromTake(tokens, liveAdapter)') > -1 &&
        pageHtml.indexOf('timingFromTake(summary.tokens, adapter)') > -1);
      ok('the evidence card uses calibration.default_preset, not a hard-coded strict set',
        pageHtml.indexOf("var setName = cal.default_preset || 'strict'") > -1 &&
        pageHtml.indexOf("var setName = 'strict'") === -1);
      ok('the probe includes finish() head shapes without serializing arrays',
        pageHtml.indexOf('takeHeads: takeHeadsSummary()') > -1 &&
        pageHtml.indexOf('valuesLength: h.values') > -1);
      ok('the probe includes the evidence card badge and text',
        pageHtml.indexOf('evidenceCard: evidenceCardSummary()') > -1 &&
        pageHtml.indexOf("text: body ? body.textContent : null") > -1);
      ok('the no-flags summary uses the calibration-selected set, never hard-coded strict',
        pageHtml.indexOf("lines.push(res.thresholdSet + ' সেটে কোনো সাইটের ফ্ল্যাগ নেই।')") > -1 &&
        pageHtml.indexOf("lines.push('strict সেটে কোনো সাইটের ফ্ল্যাগ নেই।')") === -1);
      ok('and the probe awaits the reference before describing it',
        pageHtml.indexOf('Promise.all([') > -1 &&
        pageHtml.indexOf('describe(adapter.expectedUnits(1, 1))') === -1);
    }

    /* The live SDK (github.com/Quran-Lab/tajweedformer-web sdk4/loader/model.js,
       read 2026-12-14): units() resolves { units: number[], words: number[],
       wordCount }, rejects invalid_argument for a surah outside 1..114 or an
       ayah the surah does not have, and rejects reference_missing before
       fetch. The probe called expectedUnits(115, 1) and the raw rejection
       surfaced as "invalid_argument" — one refusal hid four answers. */
    const sdkShapeAdapter = MOD.createQuranLabAdapter({
      QuranLab: {
        TajweedClient: {
          create: () => Promise.resolve({
            model: () => Promise.resolve({
              tokens: ['', '|', 'a', '\u0628', 'i'], sampleClips: [],
              calibration: { heads: {} },
              listen: () => Promise.resolve({ chunks: {} }),
              reference: (function () {
                var done = false;
                var ERR = function (code, message) {
                  var e = new Error(message || code); e.code = code; return e;
                };
                return {
                  get isDownloaded() { return done; },
                  fetch: () => { done = true; return Promise.resolve(); },
                  units: (sg, ay) => {
                    if (!Number.isInteger(sg) || sg < 1 || sg > 114) {
                      return Promise.reject(ERR('invalid_argument',
                        'surah ' + sg + ' is not 1 to 114'));
                    }
                    if (!done) return Promise.reject(ERR('reference_missing'));
                    if (sg === 1 && ay === 1) {
                      return Promise.resolve({
                        units: [3, 32, 13, 25],
                        words: [0, 0, 0, 0],
                        wordCount: 1
                      });
                    }
                    return Promise.reject(ERR('invalid_argument',
                      'surah ' + sg + ' has no ayah ' + ay));
                  },
                  words: (sg, ay) => {
                    if (sg === 115) return Promise.reject(ERR('invalid_argument'));
                    return Promise.resolve([{ units: [3], wordIndex: 0 }]);
                  },
                  crossAyah: () => Promise.resolve(false),
                  names: () => Promise.resolve(['a', 'b'])
                };
              })()
            })
          })
        }
      },
      key: 'k'
    });
    await sdkShapeAdapter.load();
    await sdkShapeAdapter.fetchReference();
    const live = await sdkShapeAdapter.expectedUnits(1, 1);
    eq('the live shape is units + word index of each unit + wordCount',
      [live.source, live.units, live.words, live.wordCount],
      ['object.units', [3, 32, 13, 25], [0, 0, 0, 0], 1]);
    eq('the numeric unit ids pass through unitIds unchanged',
      sdkShapeAdapter.unitIds(live.units).ids, [3, 32, 13, 25]);
    const outOfRange = await sdkShapeAdapter.expectedUnits(115, 1);
    eq('a surah the reference refuses is a named refusal, not a crash',
      [outOfRange.units, outOfRange.source], [null, 'invalid_argument']);
    ok('and the refusal carries the reference\'s own words',
      /1 to 114/.test(outOfRange.reason), outOfRange.reason);
    const noSuchAyah = await sdkShapeAdapter.expectedUnits(2, 282);
    eq('an ayah the surah does not have is also a named refusal',
      [noSuchAyah.units, noSuchAyah.source], [null, 'invalid_argument']);
    eq('a refused words() lookup is null, not an unhandled rejection',
      await sdkShapeAdapter.expectedWords(115, 1), null);
    eq('words() of a good ayah passes through',
      (await sdkShapeAdapter.expectedWords(1, 1)).length, 1);

    // an ayah the reference has, but in a shape this code does not know
    const oddAdapter = MOD.createQuranLabAdapter({
      QuranLab: {
        TajweedClient: {
          create: () => Promise.resolve({
            model: () => Promise.resolve({
              tokens: [], sampleClips: [],
              reference: { 1: { 1: { somethingElse: 1 } } },
              listen: () => Promise.resolve({ chunks: {} })
            })
          })
        }
      },
      key: 'k'
    });
    await oddAdapter.load();
    const odd = oddAdapter.expectedUnits(1, 1);
    eq('an unrecognised reference shape says so', odd.source, 'unrecognised');
    eq('and carries no units rather than a guess', odd.units, null);

    // 5e. the live chunk's own token shape: { id, name }, no times anywhere
    const liveChunk = {
      decoded: {
        text: '\u0628 i \u0633 \u0645 i \u0644 aa \u0647 i',
        tokens: [
          { id: 23, name: '\u0628' }, { id: 1, name: 'i' }, { id: 27, name: '\u0633' },
          { id: 12, name: 'aa' }
        ],
        words: [], settled: 3, isFinal: true
      },
      heads: {}                                  // exactly what the live chunk had
    };
    const r = MOD.createQuranLabAdapter({ Qatar: 1, key: 'k' });
    const parsed = MOD.createQuranLabAdapter({ QuranLab: {}, key: 'k' })._chunkToResult(liveChunk);
    ok('a live chunk parses', !!parsed);
    eq('its phones survive in order', parsed.phones, ['\u0628', 'i', '\u0633', 'aa']);
    eq('a token with no time keeps null, never a number', parsed.tokens[0].firstMs, null);
    eq('an empty heads object yields no evidence, not a fake one', parsed.evidence, []);
    eq('settled is still a count', parsed.settledCount, 3);

    // the vocabulary fills a missing name, and only when it has one
    const adapterV = MOD.createQuranLabAdapter({
      QuranLab: {
        TajweedClient: {
          create() {
            return Promise.resolve({
              model: () => Promise.resolve({
                tokens: ['', 'a', 'i', 'u'], sampleClips: ['c'], calibration: { heads: {} },
                listen: () => Promise.resolve({ chunks: { [Symbol.asyncIterator]() { return this; }, next: () => Promise.resolve({ done: true }) } })
              })
            });
          }
        }
      },
      key: 'k'
    });
    await adapterV.load();
    const named = adapterV._chunkToResult({ decoded: { text: null, tokens: [{ id: 2 }], words: [] }, heads: {} });
    eq('a nameless token takes its name from the vocabulary', named.tokens[0].name, 'i');

    /* The live SDK's chunk.heads is a TajweedHeads INSTANCE, not a plain
       object (github.com/Quran-Lab/tajweedformer-web, web/api/heads.js, read
       2026-12-14). Object.keys() on it lists only the private fields, so a real
       chunk read as `heads: {}` and every head was lost. The heads are named
       by .names and read through .get(name). */
    function makeTajweedHeads(arrays) {
      class TajweedHeads {
        constructor(a, n40) {
          this._a = a; this._n40 = n40;
          this._names = null; this._o = {}; this._model = null;
          this._spec = new Map(Object.keys(a).map((n) => [n, { name: n, kind: 'ctc', frameMs: 40, classes: 38 }]));
        }
        get names() { return [...this._spec.keys()].filter((n) => this._a[n]); }
        get(name) {
          const s = this._spec.get(name);
          if (!s) throw new Error('unknown head ' + name);
          const values = this._a[name];
          if (!values) return null;
          return { name, kind: s.kind, frameMs: s.frameMs, frames: this._n40, classes: s.classes, values };
        }
      }
      return new TajweedHeads(arrays, 3);
    }
    const liveHeads = makeTajweedHeads({
      log_probs: new Float32Array(3 * 38),
      inter1_log_probs: new Float32Array(3 * 38),
      timing_log_probs: new Float32Array(3 * 76),
      gem: new Float32Array(3 * 76),
      attr_qalqalah: new Float32Array(3 * 76),
      conf: new Float32Array(3 * 76),
      mystery_head: new Float32Array(3 * 76)
    });
    eq('the live heads instance has only private keys',
      Object.keys(liveHeads), ['_a', '_n40', '_names', '_o', '_model', '_spec']);
    const headChunk = {
      decoded: { text: '\u0628 i', tokens: [{ id: 3, name: '\u0628' }, { id: 32, name: 'i' }],
        words: [], settled: 0, isFinal: false },
      heads: liveHeads
    };
    const withHeads = MOD.createQuranLabAdapter({ QuranLab: {}, key: 'k' })._chunkToResult(headChunk);
    ok('a TajweedHeads instance is not read as an empty object', withHeads.evidence.length > 0);
    const instNames = withHeads.evidence.map((e) => e.head);
    eq('every documented head on the instance is evidenced, in order',
      instNames, ['log_probs', 'inter1_log_probs', 'timing_log_probs', 'gem',
        'attr_qalqalah', 'conf']);
    eq('the unknown head on the instance is dropped',
      instNames.indexOf('mystery_head'), -1);
    eq('a live head reading says it came from the heads instance',
      withHeads.evidence.every((e) => e.shape === 'heads-instance'), true);
    eq('its value is a shape, not an invented number',
      [withHeads.evidence[0].metric, withHeads.evidence[0].value.kind,
       withHeads.evidence[0].value.frameMs, withHeads.evidence[0].value.frames,
       withHeads.evidence[0].value.classes,
       withHeads.evidence[0].value.valuesType,
       withHeads.evidence[0].value.valuesLength],
      ['head_shape', 'ctc', 40, 3, 38, 'Float32Array', 3 * 38]);
    ok('and it still carries no score or verdict',
      !('score' in withHeads) && !('verdict' in withHeads) && !('wrong' in withHeads));

    // 5f. the adapter must never open a microphone of its own
    const src = fs.readFileSync(path.join(STE, 'modules/ai-adapter.js'), 'utf8');
    ok('no take silently falls back to the microphone',
      src.indexOf('getUserMedia') === -1);
  }

  console.log('\n5g. the take the evidence engine reads: five heads, finish(), the model\'s vocabulary');
  {
    /* The live 4.x loader (sdk4/loader/model.js makeTokens, read 2026-12-14)
       gives model.tokens as an OBJECT { count, blank, wordBar, name(id),
       id(name) }, not an array. The 3.x test double uses an array. Both must
       be read; an earlier version only understood the array. */
    const vocabNames = ['', '|', '\u0628', 'a', 'i', 'u'];
    const objectTokens = {
      count: vocabNames.length, blank: 0, wordBar: 1,
      name: (id) => vocabNames[id] === undefined ? null : vocabNames[id],
      id: (name) => vocabNames.indexOf(name)
    };
    const T = 18, V = 6;
    function headsArray(fill) {
      const a = new Float32Array(T * V);
      for (let i = 0; i < a.length; i++) a[i] = fill + (i % V) * 0.01;
      return a;
    }
    const lpValues = headsArray(-2), i1Values = headsArray(-3);
    class LiveHeads {
      constructor(a, n40) {
        this._a = a; this._n40 = n40;
        this._spec = new Map([
          ['log_probs', { name: 'log_probs', kind: 'ctc', frameMs: 40, classes: 38 }],
          ['inter1_log_probs', { name: 'inter1_log_probs', kind: 'ctc', frameMs: 40, classes: 38 }],
          ['timing_log_probs', { name: 'timing_log_probs', kind: 'ctc', frameMs: 20, classes: 38 }],
          ['attr_qalqalah', { name: 'attr_qalqalah', kind: 'attribute', frameMs: 20, classes: 3 }],
          ['gem', { name: 'gem', kind: 'attribute', frameMs: 20, classes: 2 }],
          ['conf', { name: 'conf', kind: 'attribute', frameMs: 20, classes: 1 }]
        ]);
      }
      get names() { return [...this._spec.keys()].filter((n) => this._a[n]); }
      get(name) {
        const s = this._spec.get(name);
        if (!s) throw new Error('unknown head');
        const values = this._a[name];
        if (!values) return null;
        return { name, kind: s.kind, frameMs: s.frameMs,
          frames: s.frameMs === 40 ? T : 2 * T, classes: s.classes, values };
      }
    }
    let listenSeen = null;
    let finishCalls = 0;
    const takeHeads = new LiveHeads({
      log_probs: lpValues, inter1_log_probs: i1Values,
      timing_log_probs: new Float32Array(2 * T * 38), attr_qalqalah: new Float32Array(2 * T * 3),
      gem: new Float32Array(2 * T * 2), conf: new Float32Array(2 * T)
    }, T);
    const liveCal = { format: 'quranlab.tajweed-calibration/1', json: { model_id: 'v4.0', classes: [], contexts: {} } };
    const withModel = (session) => MOD.createQuranLabAdapter({
      QuranLab: {
        TajweedClient: {
          create: () => Promise.resolve({
            model: () => Promise.resolve({
              id: 'v4.0', version: '4.1.0', defaultContext: 'c16_l64',
              tokens: objectTokens, calibration: liveCal, sampleClips: ['clip-live'],
              reference: makeLiveReference(),
              listen(params) { listenSeen = params; return Promise.resolve(session); }
            })
          })
        }
      },
      key: 'k'
    });

    const adapter = withModel({
      finish() { finishCalls++; return Promise.resolve(takeHeads); },
      chunks: { [Symbol.asyncIterator]() { return this; },
        next: () => Promise.resolve({ done: true }) }
    });
    const info = await adapter.load();
    eq('an object vocabulary is counted by its own count', info.tokens, 6);
    eq('and its blank and word bar are read from the model, not assumed',
      [info.tokenInfo.shape, info.tokenInfo.blank, info.tokenInfo.wordBar], ['object', 0, 1]);
    eq('the take context is the model\'s own default', info.context, 'c16_l64');
    eq('the token names come through .name(id)', adapter.tokenNames(), ['', '|', '\u0628', 'a', 'i', 'u']);
    eq('the calibration json is the wrapper\'s own .json', adapter.calibrationJson().model_id, 'v4.0');

    const summary = await adapter.listen({ from: 'clip-live', recited: { surah: 1, ayah: 1, ayahEnd: 1 } });
    eq('the five heads (and conf) are asked for in the session options',
      listenSeen.heads, ['log_probs', 'inter1_log_probs', 'timing_log_probs', 'attr_qalqalah', 'gem', 'conf']);
    eq('the CPU engine is named explicitly for the live check', listenSeen.backend, 'cpu');
    eq('a clip plays at fast pace unless told otherwise', listenSeen.pace, 'fast');
    eq('finish() is called once, after the take ended', finishCalls, 1);
    eq('the take reports the heads the feedback engine reads',
      summary.headsTake.present, true);
    const got = summary.headsTake.heads;
    eq('the whole take\'s log_probs values are the model\'s own array (not a copy or a guess)',
      got.log_probs.values, lpValues);
    eq('with its shape from the head object',
      [got.log_probs.kind, got.log_probs.frameMs, got.log_probs.frames, got.log_probs.classes],
      ['ctc', 40, T, 38]);
    eq('inter1_log_probs is there too', got.inter1_log_probs.values, i1Values);
    eq('timing, qalqalah and gem are the take\'s own',
      ['timing_log_probs', 'attr_qalqalah', 'gem'].map((n) => !!got[n]), [true, true, true]);
    eq('conf is asked for (the decoded layer reads it) but is not one of the five measured heads',
      [listenSeen.heads.indexOf('conf') > -1, got.conf], [true, null]);
    ok('the take heads are exposed for the page to measure',
      adapter.takeHeads() && adapter.takeHeads().present === true);
    eq('and no measurement error is recorded', adapter.takeHeadsError(), null);

    // a take whose session has no finish(): said as such, never faked
    const noFinish = withModel({
      chunks: { [Symbol.asyncIterator]() { return this; },
        next: () => Promise.resolve({ done: true }) }
    });
    await noFinish.load();
    const s2 = await noFinish.listen({});
    eq('a session without finish() is reported, not faked', s2.headsTake.present, false);
    ok('and the reason says finish()', /finish\(\)/.test(s2.headsTake.reason));
    eq('a rejected finish() is caught and named',
      (await (async () => {
        const rej = withModel({
          finish: () => Promise.reject(Object.assign(new Error('nope'), { code: 'engine_failed' })),
          chunks: { [Symbol.asyncIterator]() { return this; },
            next: () => Promise.resolve({ done: true }) }
        });
        await rej.load();
        const s3 = await rej.listen({});
        return [s3.headsTake.present, rej.takeHeadsError()];
      })()), [false, 'engine_failed']);

    // the page's evidence card needs both fused heads or says so
    const noHeads = await (async () => {
      const a = withModel({
        finish: () => Promise.resolve({ names: ['conf'], get: (n) => n === 'conf'
          ? { frameMs: 20, frames: 2, classes: 1, values: new Float32Array(2) } : null }),
        chunks: { [Symbol.asyncIterator]() { return this; },
          next: () => Promise.resolve({ done: true }) }
      });
      await a.load();
      const s4 = await a.listen({});
      return s4.headsTake;
    })();
    eq('a take without the fused heads measures nothing', noHeads.present, false);
    ok('and the reason names what the take did have', /conf/.test(noHeads.reason));

    // the adapter source still carries no threshold from the live calibration
    const src = fs.readFileSync(path.join(STE, 'modules/ai-adapter.js'), 'utf8');
    ok('no live threshold is baked into the adapter (-0.4281)', src.indexOf('-0.4281') === -1);
    ok('no live weight is baked in (0.8 default comes from the calibration)', src.indexOf('cons_sub: 0.5') === -1);
    const evSrc = fs.readFileSync(path.join(STE, 'modules/evidence-engine.js'), 'utf8');
    ok('no live threshold is baked into the evidence engine', evSrc.indexOf('-0.4281') === -1 && evSrc.indexOf('2.0384') === -1);
  }

  console.log('\n6. the madd numbers come from the calibration, as data');
  {
    // The live calibration (2026-12-14) says: a lengthening is counted in the
    // take's median short-vowel span, needs at least 3 of them, and the 2|4 cut
    // is 9.433 in the balanced preset at c16_l64. The adapter must copy those
    // numbers, never carry its own.
    function withCalibration(cal) {
      return MOD.createQuranLabAdapter({
        QuranLab: {
          TajweedClient: {
            create: () => Promise.resolve({
              model: () => Promise.resolve({
                tokens: [], sampleClips: [], calibration: cal,
                listen: () => Promise.resolve({ chunks: {} }),
                reference: makeLiveReference()
              })
            })
          }
        },
        key: 'k'
      });
    }
    const cal = {
      json: {
        default_context: 'c16_l64', default_preset: 'balanced',
        contexts: { c16_l64: { madd: {
          status: 'validated', unit: 'median_short_vowel_segment', min_short_vowels: 3,
          cuts: { free: { '2|4': 4.7, '4|6': 23.6 } },
          preset_cuts: { balanced: { free: { '2|4': 4.7, '4|6': 23.6 } } },
          display_ladder: { A2: 1.333, A6: 45.375 }
        } } }
      }
    };
    const a = withCalibration(cal);
    await a.load();
    const m = a.maddCalibration();
    eq('the unit is the model\'s own', m.unit, 'median_short_vowel_segment');
    eq('the minimum short vowels is the model\'s own', m.minShortVowels, 3);
    eq('the cut is copied from the calibration', m.cuts.free['2|4'], 4.7);
    eq('and the preset it came from is named', m.preset, 'balanced');

    // No calibration: no numbers, and no default invented in their place.
    const b = withCalibration(null);
    await b.load();
    eq('no calibration means no madd numbers', b.maddCalibration(), null);

    // The source must not carry the live thresholds as constants.
    const src = fs.readFileSync(path.join(STE, 'modules/ai-adapter.js'), 'utf8');
    ok('no 9.433 is baked into the adapter', src.indexOf('9.433') === -1);
    ok('and no 23.6 either', src.indexOf('23.6') === -1);
  }

  console.log('\n' + '='.repeat(60));
  console.log('Phase 5 AI adapter tests: ' + passed + '/' + (passed + failures.length) + ' passed');
  if (failures.length) {
    console.log('\nFAILURES:');
    failures.forEach((f) => console.log('  • ' + f));
    process.exit(1);
  }
  console.log('ALL CHECKS PASSED');
})();
