/**
 * ste/modules/ai-adapter.js — the seam between STE and any Quran audio model.
 *
 * PHASE 5 STATUS: the seam is COMPLETE and the model is WIRED, but it is not
 * switched on. `createQuranLabAdapter()` below is a real adapter written against
 * the documented Quran Lab web SDK; it is only loaded when the page supplies a
 * key, and until then `listen()` refuses with code `ai_unavailable` and the
 * exact reason. No key is written in this repository: the key is origin-locked
 * to darulmustafa.github.io and belongs to the project owner.
 *
 * The first download is ~55.5 MB. That is a real cost on a classroom phone, so
 * it is a decision the page makes (a button), never a silent background fetch.
 *
 * WHAT THE SEAM DOES:
 *   1. it defines the ONE shape every model must speak (the contract below), so
 *      a future model can be swapped without touching the core;
 *   2. it enforces the rule that a model may only report OBSERVATIONS, never a
 *      score or a verdict — that stays in STE;
 *   3. it refuses cleanly, with the exact reason, when no model is attached.
 *
 * THE CONTRACT (what a real adapter must return from listen())
 *   {
 *     model: { id, version },              // e.g. 'quran-lab/tajweedformer-v4'
 *     headStatus: { <head>: 'validated'|'experimental'|'unverified'|'off' },
 *     tokens: [{ id, name, firstMs, peakMs, lastMs, confidence }],
 *     words:  [{ text, firstMs, lastMs }],
 *     unitSpans: [{ unitId, firstMs, lastMs, confidence }],
 *     evidence: [ <observation evidence item, see ste-core validation> ]
 *   }
 * Note what is absent: no score, no 'wrong', no verdict. Those are STE's job.
 *
 * DOCUMENTED SDK SURFACE (read 2026-12-14, sdk.quranlab.ai/docs/quickstart/web)
 *   script: https://web.quranlab.ai/4/loader.js
 *   QuranLab.TajweedClient.create({ key })
 *   client.model() → model with .listen({ endOnSilenceMs }) / .session() / .reference / .calibration
 *   session.chunks → async iterator of { decoded, heads }
 * Nothing below calls them: the SDK is absent from this page on purpose.
 */
(function (root) {
  'use strict';

  /* The heads this project reads, as the SDK names them. A session computes
     log_probs / inter1_log_probs / timing_log_probs / gem / attr_qalqalah / conf
     unless others are asked for (sdk.quranlab.ai/docs/feedback, 2026-12-14). */
  var REQUIRED_HEADS = [
    'log_probs', 'inter1_log_probs', 'timing_log_probs', 'gem',
    'attr_qalqalah', 'attr_ghunna', 'attr_tafkheem', 'conf'
  ];

  /* The heads the documented feedback engine reads, asked for in the session
     options (sdk.quranlab.ai/docs/engine, read 2026-12-14: "Ask for these five
     in the session options (`heads`)"). log_probs and inter1_log_probs are the
     fused pair, timing_log_probs is lengthening, attr_qalqalah and gem are
     qalqalah and shadda. */
  var TAKE_HEADS = [
    'log_probs', 'inter1_log_probs', 'timing_log_probs', 'attr_qalqalah', 'gem'
  ];
  /* `conf` is not one of the engine's five, but the decoded layer uses it for
     each token's confidence, so a take keeps it when the model computes it. */
  var TAKE_HEADS_ASKED = TAKE_HEADS.concat(['conf']);

  /* `TajweedClient.create` is async in the documented quickstart
     (`const client = await QuranLab.TajweedClient.create({key})`), so the
     adapter awaits it rather than assuming a plain object. */
  function callCreate(label, factory, arg) {
    var value = factory(arg);
    if (value && typeof value.then === 'function') return value;
    return Promise.resolve(value);
  }

  function create(options) {
    options = options || {};
    var makeError = options.makeError || function (c, m) {
      var e = new Error(m); e.code = c; return e;
    };
    var attached = null;      // { id, version, impl }

    function isAvailable() { return attached !== null; }

    /* Attach an adapter implementation. It must satisfy checkAdapter(). */
    function attach(impl) {
      var problem = checkAdapter(impl);
      if (problem) {
        throw makeError('module_invalid', 'adapter rejected: ' + problem);
      }
      attached = { id: impl.id, version: impl.version || '0.0.0', impl: impl };
      return { id: attached.id, version: attached.version };
    }

    function detach() {
      var was = attached ? attached.id : null;
      attached = null;
      return was;
    }

    function checkAdapter(impl) {
      if (!impl || typeof impl !== 'object') return 'adapter must be an object';
      if (!impl.id) return 'adapter.id is required';
      if (typeof impl.listen !== 'function') return 'adapter.listen must be a function';
      if (typeof impl.status !== 'function') return 'adapter.status must be a function';
      return null;
    }

    /* The Phase 5 integration point. Never guesses, never fakes output. */
    function listen() {
      if (!attached) {
        return Promise.reject(makeError('ai_unavailable',
          'no AI model is attached. TajweedFormer V4 needs a web key for this origin ' +
          '(darulmustafa.github.io) and a ~55 MB first download; both are Phase 5 decisions.'));
      }
      return Promise.resolve(attached.impl.listen.apply(null, arguments));
    }

    /* Refuse a result that tries to smuggle a verdict in. Called by Phase 5
       adapters before handing anything to the core. */
    function validateResult(result) {
      if (!result || typeof result !== 'object') return 'result must be an object';
      if ('score' in result) return 'a model may not return a score; scoring belongs to STE';
      if ('wrong' in result || 'verdict' in result) {
        return 'a model may not return a verdict; STE builds feedback from evidence';
      }
      if (!Array.isArray(result.evidence)) return 'result.evidence must be an array';
      return null;
    }

    function status() {
      return {
        attached: attached
          ? { id: attached.id, version: attached.version, status: attached.impl.status() }
          : null,
        available: isAvailable(),
        expectedHeads: REQUIRED_HEADS.slice(),
        sdk: {
          package: '@quran-lab/tajweedformer',
          loader: 'https://web.quranlab.ai/4/loader.js',
          downloadMb: 55.5,
          requiresWebKeyForOrigin: true,
          verifiedFrom: 'sdk.quranlab.ai/docs/quickstart/web (2026-12-14)'
        }
      };
    }

    return {
      id: 'ai-adapter',
      name: 'AI Model Adapter',
      version: '0.2.0',
      phase: 5,
      status: attached ? 'model_attached' : 'no_model_attached',
      capabilities: attached
        ? ['adapter-contract', 'model-inference']
        : ['adapter-contract'],
      // The seam exists; the numbered item is true only while no model is in.
      notImplemented: attached ? [] : ['model-inference'],
      isAvailable: isAvailable,
      attach: attach,
      detach: detach,
      listen: listen,
      validateResult: validateResult,
      status: status
    };
  }

  /* --------------------------------------------------------------------- *
   * createQuranLabAdapter — the real TajweedFormer V4 adapter (Phase 5).
   *
   * It implements the adapter contract above on top of the documented SDK
   * surface, and it invents nothing: every SDK call it makes is one that was
   * read in the quickstart on 2026-12-14.
   *
   *   QuranLab.TajweedClient.create({ key })
   *   client.model()                        → the model
   *   model.listen({ })                     → a session (async iterable chunks)
   *   session.chunks                        → { decoded, heads }
   *   decoded.{ text, tokens, words, settled, isFinal }
   *
   * It never returns a score or a verdict. It returns tokens/words in time and
   * an `evidence` array of raw head readings; STE decides what, if anything,
   * may be said about them.
   * --------------------------------------------------------------------- */
  function createQuranLabAdapter(config) {
    config = config || {};
    var QuranLab = config.QuranLab || (root && root.QuranLab) || null;
    var key = config.key || null;
    var client = null;
    var model = null;
    var ready = false;

    function fail(code, message) {
      var e = new Error(message);
      e.code = code;
      return e;
    }

    function ensureClient() {
      if (!QuranLab || typeof QuranLab.TajweedClient === 'undefined') {
        throw fail('sdk_unavailable',
          'QuranLab SDK is not loaded. Load https://web.quranlab.ai/4/loader.js first ' +
          '(a browser step; this project never fetches it silently).');
      }
      if (!key) {
        throw fail('key_missing',
          'no Quran Lab web key. The key is issued to the exact https origin ' +
          '(darulmustafa.github.io) and must be supplied by the page, not committed.');
      }
      if (client) return Promise.resolve(client);
      return callCreate('TajweedClient.create', QuranLab.TajweedClient.create,
        { key: key }).then(function (c) {
        if (!c) throw fail('sdk_unavailable', 'TajweedClient.create returned nothing');
        client = c;
        return c;
      });
    }

    /** Load the model. The first call downloads ~55 MB; later calls hit cache. */
    function load(progress) {
      if (ready) return Promise.resolve(statusSummary());
      return Promise.resolve()
        .then(function () { return ensureClient(); })
        .then(function (c) {
          if (!c || typeof c.model !== 'function') {
            throw fail('sdk_unavailable', 'the Quran Lab client has no model() method');
          }
          return c.model();
        })
        .then(function (m) {
          if (!m) throw fail('model_unavailable', 'the SDK returned no model');
          model = m;
          ready = true;
          if (typeof progress === 'function') {
            try {
              progress({ stage: 'ready', calibration: calibrationOf() });
            } catch (e) { /* a UI hook must not break loading */ }
          }
          return statusSummary();
        })
        .catch(function (err) {
          if (err && err.code) throw err;
          throw fail('model_failed', (err && err.message) || 'the model could not be loaded');
        });
    }

    /* Thresholds and head states come FROM the loaded model at runtime. Copying
       a number from the docs into source would silently go stale. */
    function calibrationOf() {
      if (!model) return null;
      var cal = model.calibration;
      if (!cal) return null;
      return JSON.parse(JSON.stringify(cal));
    }

    function tokenCount() {
      if (!model || !model.tokens) return null;
      if (Array.isArray(model.tokens)) return model.tokens.length;
      if (typeof model.tokens.count === 'number') return model.tokens.count;
      return null;
    }

    /* What the vocabulary object itself says: its size and which ids are blank
       and the word bar. The 40 ms CTC heads are over these ids; the evidence
       engine needs the two special ones, never assumed when the model says. */
    function tokenInfo() {
      if (!model || !model.tokens) return null;
      var t = model.tokens;
      if (Array.isArray(t)) {
        return { shape: 'array', count: t.length,
          blank: typeof t.indexOf === 'function' ? (t.indexOf('') > -1 ? t.indexOf('') : null) : null,
          wordBar: typeof t.indexOf === 'function' ? (t.indexOf('|') > -1 ? t.indexOf('|') : null) : null };
      }
      return {
        shape: 'object',
        count: typeof t.count === 'number' ? t.count : null,
        blank: typeof t.blank === 'number' ? t.blank : null,
        wordBar: typeof t.wordBar === 'number' ? t.wordBar : null
      };
    }

    /* The token names by id, when the vocabulary can give them: an array as it
       is, an object through .name(id). Used only to label an alternative. */
    function tokenNames() {
      if (!model || !model.tokens) return null;
      var t = model.tokens;
      if (Array.isArray(t)) return t.slice();
      if (typeof t.name === 'function' && typeof t.count === 'number') {
        var out = [];
        for (var i = 0; i < t.count; i++) {
          var n = t.name(i);
          out.push(typeof n === 'string' ? n : String(i));
        }
        return out;
      }
      return null;
    }

    /* The calibration as the model holds it: the raw JSON object (the live
       wrapper's `.json`), never a copy of a number into this file. */
    function calibrationJson() {
      if (!model || !model.calibration) return null;
      var cal = model.calibration;
      if (cal.json && typeof cal.json === 'object') return cal.json;
      return cal;
    }

    /* One head of a whole take, read from a TajweedHeads instance through
       .get(name), or from a plain object map. Returns the values themselves
       (a Float32Array of frames × classes, row-major) with its shape, or null.
       Nothing is interpolated: a head that is not there is null. */
    function takeHeadOf(heads, name) {
      if (!heads || typeof heads !== 'object') return null;
      var h = null;
      if (typeof heads.get === 'function') {
        try { h = heads.get(name); } catch (e) { h = null; }
      } else if (heads[name] && typeof heads[name] === 'object') {
        h = heads[name];
      }
      if (!h || typeof h !== 'object') return null;
      var values = h.values;
      if (!values || typeof values.length !== 'number') {
        // a 3.x plain head { log_probs: ... } cannot be read as frames here
        return null;
      }
      return {
        name: name,
        kind: h.kind === undefined ? null : h.kind,
        frameMs: typeof h.frameMs === 'number' ? h.frameMs : null,
        frames: typeof h.frames === 'number' ? h.frames : null,
        classes: typeof h.classes === 'number' ? h.classes : null,
        values: values
      };
    }

    /* The whole take's heads (from session.finish()), only the ones the
       feedback engine reads. Stored on the adapter so the page that ran the
       take can measure it without rebuilding a copy of the model's output. */
    var lastTakeHeads = null;
    var lastTakeHeadsError = null;
    function readTakeHeads(heads) {
      var out = {};
      var any = false;
      for (var i = 0; i < TAKE_HEADS.length; i++) {
        var n = TAKE_HEADS[i];
        var h = takeHeadOf(heads, n);
        out[n] = h;
        if (h && (n === 'log_probs' || n === 'inter1_log_probs')) any = true;
      }
      return { present: any, heads: out };
    }

    function statusSummary() {
      return {
        id: 'quran-lab/tajweedformer-v4',
        loaded: ready,
        calibration: calibrationOf(),
        // model.tokens is the token VOCABULARY. In the 3.x docs it is an array
        // of names; in the live 4.x loader (sdk4/loader/model.js, read
        // 2026-12-14, makeTokens) it is an object { count, blank, wordBar,
        // name(id), id(name) }. Both are read here — an array as its length, an
        // object as its `count`; anything else is null, never a guess.
        tokens: tokenCount(),
        tokenInfo: tokenInfo(),
        // The context this model runs a take in unless told otherwise.
        context: model && typeof model.defaultContext === 'string' ? model.defaultContext : null,
        // model.reference is a lookup (surah+ayah → unit ids); it is NOT part of
        // the first download and must be fetched once by the app.
        hasReference: !!(model && model.reference),
        // What the loaded model object actually offers. The docs say the
        // reference "is not part of the first download; fetch it once" without
        // naming the call, so the page reports the keys instead of guessing one.
        referenceType: model ? typeof model.reference : null,
        modelKeys: model ? Object.keys(model).sort() : null,
        sampleClips: model && Array.isArray(model.sampleClips) ? model.sampleClips.length : 0,
        // The clip itself, so a page can run it: model.listen({ from }) needs the
        // value, not a count. Never logged, never stored.
        sampleClip: model && Array.isArray(model.sampleClips) ? model.sampleClips[0] : null
      };
    }

    /* The reference's own shape, as the live model reported it on 2026-12-14:
         { isDownloaded, fetch, units, words, crossAyah, names }
       `fetch()` is the "fetch it once" the docs mention but never name, and it
       had not been called: isDownloaded was false, so every lookup returned
       null. Nothing is downloaded until a caller asks for it. */
    function referenceStatus() {
      var ref = model && model.reference;
      if (!ref) return { present: false };
      return {
        present: true,
        downloaded: ref.isDownloaded === true,
        canFetch: typeof ref.fetch === 'function',
        hasUnits: typeof ref.units === 'function',
        hasWords: typeof ref.words === 'function',
        hasNames: typeof ref.names === 'function',
        hasCrossAyah: typeof ref.crossAyah === 'function'
      };
    }

    /**
     * Fetch the reference data once, if it is not already here.
     * @returns {Promise<{downloaded: boolean, fetched: boolean, reason?: string}>}
     */
    function fetchReference(progress) {
      return Promise.resolve().then(function () {
        var ref = model && model.reference;
        if (!ref) {
          throw fail('reference_unavailable',
            'this model has no reference object; expected units cannot be read');
        }
        if (ref.isDownloaded === true) {
          return { downloaded: true, fetched: false, reason: 'already downloaded' };
        }
        if (typeof ref.fetch !== 'function') {
          throw fail('reference_unavailable',
            'the reference is not downloaded and has no fetch(); its keys are: ' +
            Object.keys(ref).join(', '));
        }
        return Promise.resolve(ref.fetch(function (p) {
          if (typeof progress === 'function') {
            try { progress(p); } catch (e) { /* a UI hook must not break this */ }
          }
        })).then(function () {
          return { downloaded: ref.isDownloaded === true, fetched: true };
        });
      }).catch(function (err) {
        if (err && err.code) throw err;
        throw fail('reference_failed', (err && err.message) || 'the reference could not be fetched');
      });
    }

    /**
     * The expected units of an ayah, as the model's reference gives them.
     * The shape of the reference is not documented, so this reads the three
     * shapes it can plausibly have and refuses by name otherwise — it never
     * builds a second, guessed reference of its own.
     *
     * @returns {{ units: number[], words?: number[], source: string } | null}
     */
    var lastRawReference = null;

    /* What a reference lookup really returned, for the probe. It is a probe:
       nothing else reads it. */
    function rawReferenceValue() {
      var v = lastRawReference;
      if (v === null || typeof v === 'undefined' || typeof v !== 'object') return v;
      var out = {
        type: typeof v,
        isArray: Array.isArray(v),
        length: typeof v.length === 'number' ? v.length : null,
        ownKeys: Object.keys(v).slice(0, 20),
        protoNames: Object.getPrototypeOf(v)
          ? Object.getOwnPropertyNames(Object.getPrototypeOf(v)).slice(0, 20) : null
      };
      if (typeof v.length === 'number' && v.length > 0) {
        out.first = v[0];
        out.second = v.length > 1 ? v[1] : undefined;
      }
      return out;
    }

    /* The reference's own bounds (Quran Lab sdk4/loader/model.js, read
       2026-12-14): surah outside 1..114 or an ayah that is not a positive
       whole number is invalid_argument, and an ayah a surah does not have is
       invalid_argument too — thrown inside the async lookup, so it rejects.
       A refusal named by the reference is a fact, not a crash: turn it into a
       value that says what happened. */
    function refusal(e) {
      var code = e && (e.code || e.name) ? (e.code || e.name) : null;
      var msg = e && e.message ? String(e.message) : String(e);
      if (code === 'invalid_argument' || /invalid_argument/i.test(msg)) {
        return { units: null, source: 'invalid_argument', reason: msg };
      }
      if (code === 'reference_missing' || /reference_missing/i.test(msg)) {
        return { units: null, source: 'not_downloaded',
          reason: 'the reference is not on this device yet; call fetchReference() once' };
      }
      return { units: null, source: 'error', reason: msg, code: code };
    }

    function expectedUnits(surah, ayah) {
      var ref = model && model.reference;
      if (!ref) return null;
      // Not downloaded yet: say so instead of returning null, which would read
      // as "this ayah has no units".
      if (ref.isDownloaded === false) {
        return { units: null, source: 'not_downloaded',
          reason: 'call fetchReference() once; the reference is not part of the first download' };
      }
      var got = null;
      try {
        if (typeof ref.units === 'function') got = ref.units(surah, ayah);
        else if (typeof ref.ayah === 'function') got = ref.ayah(surah, ayah);
        else if (typeof ref.get === 'function') got = ref.get(surah, ayah);
        else if (ref[surah] !== undefined) got = ref[surah][ayah];
      } catch (e) {
        return refusal(e);
      }
      if (got === null || typeof got === 'undefined') return null;
      /* The live reference's units() is ASYNC: it returned a Promise, and
         Object.keys() on a Promise is [] with a prototype of
         then/catch/finally — which is exactly what the probe saw. Await it,
         then read the shape. */
      if (isThenable(got)) {
        return Promise.resolve(got).then(function (v) {
          if (v === null || typeof v === 'undefined') return null;
          lastRawReference = v;
          return recogniseUnits(v);
        }, function (e) {
          return refusal(e);
        });
      }
      lastRawReference = got;
      return recogniseUnits(got);
    }

    function isThenable(v) {
      return !!v && (typeof v === 'object' || typeof v === 'function') &&
        typeof v.then === 'function';
    }

    /* The shape of whatever a reference gave for an ayah. Pure, synchronous. */
    function recogniseUnits(got) {
      // A plain array …
      if (Array.isArray(got)) return { units: got.slice(), source: 'array' };
      // … objects with a units array. The live shape (sdk4/loader/model.js)
      // is { units: number[], words: number[], wordCount } where `words` is
      // the word index of each unit, not text.
      if (got && Array.isArray(got.units)) {
        return { units: got.units,
          words: Array.isArray(got.words) ? got.words : null,
          wordCount: typeof got.wordCount === 'number' ? got.wordCount : null,
          source: 'object.units' };
      }
      // … or an array-LIKE object: a numeric length and indexed access.
      var liked = arrayLike(got);
      if (liked) return { units: liked, source: 'array-like' };
      if (got && typeof got.get === 'function') {
        var viaGet = arrayLike(got.get(0));
        if (viaGet) return { units: viaGet, source: 'object.get' };
      }
      return { units: null, source: 'unrecognised',
        shape: keysOf(got), length: typeof got.length === 'number' ? got.length : null };
    }

    /* Keys of an object, own and inherited, for a refusal that names what was
       actually there. A refusal without the shape is a dead end. */
    function keysOf(o) {
      if (!o || (typeof o !== 'object' && typeof o !== 'function')) return [];
      var own = Object.keys(o);
      var proto = Object.getPrototypeOf(o);
      var inherited = proto && proto !== Object.prototype
        ? Object.getOwnPropertyNames(proto)
          .filter(function (k) { return k !== 'constructor' && own.indexOf(k) === -1; })
        : [];
      return own.concat(inherited).slice(0, 20);
    }

    /* An array, or something with a numeric length and indexed access. */
    function arrayLike(got) {
      if (!got || typeof got !== 'object') return null;
      if (Array.isArray(got)) return got.slice();
      var n = got.length;
      if (typeof n !== 'number' || !isFinite(n) || n < 0 || n > 10000) return null;
      var out = [];
      for (var i = 0; i < n; i++) {
        var v = typeof got.at === 'function' ? got.at(i) : got[i];
        if (typeof v === 'undefined') return null;   // length without values is not units
        out.push(v);
      }
      return out;
    }

    /* The units as the model's own token ids. The reference gives units in the
       vocabulary of model.tokens (docs/reference, worked example: unit 0 is
       "ب" whose id is 3), so the id is the token's index. A unit that is not in
       the vocabulary is refused by name, never given a made-up id. */
    function unitIds(units) {
      var vocab = model && Array.isArray(model.tokens) ? model.tokens : null;
      if (!Array.isArray(units)) return null;
      var ids = [];
      for (var i = 0; i < units.length; i++) {
        var u = units[i];
        if (typeof u === 'number' && isFinite(u)) { ids.push(u); continue; }
        if (!vocab) {
          return { ids: null, reason: 'the model gave no token vocabulary to map units with' };
        }
        var at = vocab.indexOf(u);
        if (at === -1) {
          return { ids: null, reason: 'unit ' + JSON.stringify(u) + ' is not in model.tokens',
            unknownAt: i };
        }
        ids.push(at);
      }
      return { ids: ids };
    }

    /* The same async rule applies to every reference lookup: words() and
       crossAyah() return Promises too. A value, or a Promise of one. */
    function unwrap(got, check) {
      if (isThenable(got)) {
        return Promise.resolve(got).then(function (v) { return check(v); },
          function () { return null; });
      }
      return check(got);
    }

    /** The words of an ayah, when the reference can give them. */
    function expectedWords(surah, ayah) {
      var ref = model && model.reference;
      if (!ref || ref.isDownloaded === false || typeof ref.words !== 'function') return null;
      var got;
      try { got = ref.words(surah, ayah); } catch (e) { return null; }
      return unwrap(got, function (v) {
        return Array.isArray(v) ? v : null;
      });
    }

    /** Whether the model's reference counts an ayah across the surah boundary. */
    function crossesAyah(surah, ayah) {
      var ref = model && model.reference;
      if (!ref || ref.isDownloaded === false || typeof ref.crossAyah !== 'function') return null;
      var got;
      try { got = ref.crossAyah(surah, ayah); } catch (e) { return null; }
      return unwrap(got, function (v) {
        return typeof v === 'boolean' ? v : null;
      });
    }

    /* The madd block of the calibration, copied as data and never interpreted
       beyond the shape the calibration itself documents. `unit` is the model's
       own rule: a lengthening is counted in the take's median short-vowel span,
       with at least `min_short_vowels` of them. The default here is the
       calibration's own number when it is present. */
    function maddCalibration(context, preset) {
      var cal = calibrationOf();
      var ctx = cal && cal.json && cal.json.contexts
        ? (cal.json.contexts[context] || cal.json.contexts[cal.json.default_context])
        : null;
      if (!ctx || !ctx.madd) return null;
      var m = ctx.madd;
      var cuts = (m.preset_cuts && m.preset_cuts[preset || cal.json.default_preset]) || m.cuts || null;
      return {
        status: m.status || null,
        unit: m.unit || null,
        minShortVowels: typeof m.min_short_vowels === 'number' ? m.min_short_vowels : null,
        cuts: cuts,
        displayLadder: m.display_ladder || null,
        preset: preset || (cal.json.default_preset || null),
        context: context || (cal.json.default_context || null)
      };
    }

    /**
     * The expected units of an ayah, from the model's own reference.
     * Returns null when the reference has not been fetched — never a guess.
     */
    function reference(surah, ayah) {
      function shape(e) {
        if (!e || !Array.isArray(e.units)) return null;
        return { units: e.units, words: e.words || null,
          wordCount: typeof e.wordCount === 'number' ? e.wordCount : null };
      }
      var got = expectedUnits(surah, ayah);
      return isThenable(got) ? Promise.resolve(got).then(shape) : shape(got);
    }

    /* The heads of one chunk, read from whichever shape the SDK gave.

       The live SDK (github.com/Quran-Lab/tajweedformer-web, web/api/heads.js and
       sdk4/loader/model.js, read 2026-12-14) does NOT hand back a plain object:
       chunk.heads is a TajweedHeads instance. Object.keys() on it lists the
       private fields (_a, _n40, _names, _o, _model, _spec) and no head name —
       which is exactly why a real chunk read as `heads: {}` and every head was
       lost. The heads are named by .names, and each one is read through
       .get(name) → { name, kind, frameMs, frames, classes, values }, values a
       Float32Array of frames × classes, row-major. A plain object map (the
       documented 3.x shape, and the tests' fake) is still read as before. */
    function headEntries(heads) {
      var out = [];
      if (!heads || typeof heads !== 'object') return out;
      var names = null;
      try { names = heads.names; } catch (e) { names = null; }
      if (typeof heads.get === 'function' && names && typeof names.length === 'number') {
        for (var i = 0; i < names.length; i++) {
          var n = names[i];
          if (REQUIRED_HEADS.indexOf(n) === -1) continue;   // ignore unknown heads
          var h = null;
          try { h = heads.get(n); } catch (e) { h = null; }
          if (!h || typeof h !== 'object') continue;
          var v = h.values;
          out.push({
            name: n,
            shape: 'heads-instance',
            value: {
              kind: h.kind === undefined ? null : h.kind,
              frameMs: typeof h.frameMs === 'number' ? h.frameMs : null,
              frames: typeof h.frames === 'number' ? h.frames : null,
              classes: typeof h.classes === 'number' ? h.classes : null,
              valuesType: v && v.constructor ? v.constructor.name : typeof v,
              valuesLength: v && typeof v.length === 'number' ? v.length : null
            }
          });
        }
        return out;
      }
      Object.keys(heads).forEach(function (name) {
        if (REQUIRED_HEADS.indexOf(name) === -1) return;   // ignore unknown heads
        var h = heads[name];
        // A live chunk (2026-12-14) carried heads: {} — the heads are asked for
        // when the session is created, and this adapter asks for the defaults.
        // So a head is only evidence when it is actually here: no entry, no
        // evidence, and the UI says so instead of showing an empty list.
        if (h && typeof h === 'object' && typeof h.log_probs !== 'undefined') {
          out.push({ name: name, shape: 'plain', value: h.log_probs });
        }
      });
      return out;
    }

    /* Turn one SDK chunk into STE's contract, or null if it carries nothing.
       Deliberately conservative: an unrecognised chunk is dropped, never
       guessed at. */
    function chunkToResult(chunk) {
      if (!chunk || !chunk.decoded) return null;
      var d = chunk.decoded;
      var heads = chunk.heads || {};

      function num(x) {
        return typeof x === 'number' && isFinite(x) ? x : null;
      }

      /* Documented token shape (sdk.quranlab.ai/docs/feedback, 2026-12-14): each
         token already carries id, name, firstMs, peakMs, lastMs and confidence,
         with times in MILLISECONDS. An earlier draft of this adapter treated
         them as seconds and multiplied by 1000 — the test with a 400 ms token
         caught it immediately, which is exactly why that test exists. */
      var tokens = Array.isArray(d.tokens) ? d.tokens.map(function (tk) {
        return {
          id: num(tk.id),
          name: tk.name || null,
          firstMs: num(tk.firstMs),
          peakMs: num(tk.peakMs),
          lastMs: num(tk.lastMs),
          confidence: num(tk.confidence)
        };
      }) : [];

      /* Documented word shape: the decoded words of the take. Only text and
         timing are taken; nothing is inferred from them. */
      var words = Array.isArray(d.words) ? d.words.map(function (w) {
        if (typeof w === 'string') return { text: w, firstMs: null, lastMs: null };
        return {
          text: w.text || w.word || '',
          firstMs: num(w.firstMs),
          lastMs: num(w.lastMs)
        };
      }) : [];

      var evidence = headEntries(heads).map(function (e) {
        return {
          source: 'ai_model',
          head: e.name,
          metric: e.shape === 'heads-instance' ? 'head_shape' : 'log_probs',
          value: e.value,
          shape: e.shape,
          confidence: null
        };
      });

      /* The live model (2026-12-14) sends tokens as { id, name } where name is an
         IPA-ish phone such as "i", "aa", "ح" — and NO times at all: firstMs,
         peakMs, lastMs and confidence all arrived undefined. The previous shape
         was inferred from a docs page and never checked against a real chunk.
         Times are now filled from the vocabulary length only when the model
         really sends them; nothing is invented. */
      tokens = tokens.map(function (tk) {
        if (tk.name) return tk;
        var vocab = model && Array.isArray(model.tokens) ? model.tokens : null;
        var name = vocab && typeof tk.id === 'number' ? vocab[tk.id] : null;
        tk.name = typeof name === 'string' ? name : null;
        return tk;
      });

      return {
        model: { id: 'quran-lab/tajweedformer-v4', version: ready ? 'v4' : 'unknown' },
        text: typeof d.text === 'string' ? d.text : null,
        isFinal: d.isFinal === true,
        // `settled` is a COUNT of leading tokens that will not change any more,
        // not a boolean (same docs page). Copying it as a boolean would have
        // turned 3 settled tokens into `true`.
        settledCount: typeof d.settled === 'number' ? d.settled : null,
        tokens: tokens,
        // The phone sequence the model heard, which is what timing and length
        // measurements are made of. Kept separate from tokens so a caller can
        // see what a time belongs to.
        phones: tokens.map(function (tk) { return tk.name; }),
        words: words,
        evidence: evidence
      };
    }

    /* The SDK's documented shape is `for await (const chunk of session.chunks)`.
       A live model (sb6287, SDK 4.1.2, 2026-12-14) instead handed back a
       `session.chunks` that is truthy but has no async iterator, and the take
       died with "session.chunks.next is not a function". So the reader accepts
       the shapes that can exist and names the one it found; when none works it
       fails with the session's own keys, which is the only way to learn the
       next shape without guessing. */
    function chunkReader(session) {
      // The session itself may be the async iterable; check that first because
      // it costs one lookup and survives the SDK changing its mind.
      if (session && typeof session[Symbol.asyncIterator] === 'function') {
        var self = session[Symbol.asyncIterator]();
        return function () { return Promise.resolve(self.next()); };
      }
      var ch = session && session.chunks;
      if (ch && typeof ch[Symbol.asyncIterator] === 'function') {
        var it = ch[Symbol.asyncIterator]();
        return function () { return Promise.resolve(it.next()); };
      }
      if (typeof ch === 'function') {
        // a pull: each call returns {done,value}, a chunk, or nothing at the end
        return function () { return Promise.resolve(ch.call(session)).then(asStep); };
      }
      if (ch && typeof ch.next === 'function') {
        return function () { return Promise.resolve(ch.next.call(ch)).then(asStep); };
      }
      var method = ['read', 'next', 'poll', 'take'].filter(function (k) {
        return typeof session[k] === 'function';
      })[0];
      if (method) {
        return function () {
          return Promise.resolve(session[method].call(session)).then(asStep);
        };
      }
      throw fail('sdk_shape_unknown',
        'the session exposes no readable chunks; its keys are: ' +
        (session ? Object.keys(session).join(', ') || '(none)' : '(no session)'));
    }

    /* {done, value} | a chunk | nothing-means-finished */
    function asStep(r) {
      if (r === null || typeof r === 'undefined') return { done: true };
      if (r.done === true) return { done: true, value: r.value };
      if (r.value && (r.value.decoded || r.value.heads) && typeof r.done === 'boolean') return r;
      return { done: false, value: r };
    }

    /**
     * Listen to a stream and report chunks.
     * @param {object} opts
     *   stream          a MediaStream from STE's audio engine (optional; the SDK
     *                   can open the microphone itself if omitted)
     *   onChunk(result) called for every chunk that carries content
     *   endOnSilenceMs  silence that ends the take
     * @returns {Promise<{chunks, lastText, endedBy, tokens, phones, startedAt,
     *   endedAt, recited}>}  tokens/phones are the whole take, so a caller can
     *   measure timing without re-reading the model's output
     */
    function finishTakeHeads(session) {
      lastTakeHeads = null;
      lastTakeHeadsError = null;
      if (!session || typeof session.finish !== 'function') {
        lastTakeHeadsError = 'the SDK session has no finish()';
        return Promise.resolve({ present: false, reason: lastTakeHeadsError });
      }
      return Promise.resolve()
        .then(function () { return session.finish(); })
        .then(function (heads) {
          if (!heads) {
            lastTakeHeadsError = 'session.finish() returned nothing';
            return { present: false, reason: lastTakeHeadsError };
          }
          lastTakeHeads = readTakeHeads(heads);
          if (!lastTakeHeads.present) {
            // The 4.x session's finish() gives the take's TajweedHeads. If the
            // two fused heads are not in it, say what the take's keys were.
            var names = [];
            try { names = heads.names || Object.keys(heads); } catch (e) { names = []; }
            lastTakeHeadsError = 'the take carries no log_probs/inter1_log_probs; it has: ' +
              (Array.isArray(names) ? names.join(', ') : '?');
            return { present: false, reason: lastTakeHeadsError };
          }
          return { present: true, heads: lastTakeHeads.heads };
        })
        .catch(function (err) {
          lastTakeHeadsError = (err && (err.code || err.message)) || String(err);
          return { present: false, reason: lastTakeHeadsError };
        });
    }

    function listen(opts) {
      opts = opts || {};
      if (!ready) {
        return Promise.reject(fail('model_not_loaded',
          'call load() first: the model is a ~55 MB download and is never fetched silently'));
      }
      var params = {};
      if (typeof opts.endOnSilenceMs === 'number') params.endOnSilenceMs = opts.endOnSilenceMs;
      if (opts.stream) params.stream = opts.stream;
      /* The documented feedback engine asks for its five heads in the session
         options and reads the whole take from session.finish() — never the
         heads of single chunks while the take runs (sdk.quranlab.ai/docs/engine,
         read 2026-12-14). Ask for them here; a caller may override. */
      params.heads = Array.isArray(opts.heads) ? opts.heads.slice() : TAKE_HEADS_ASKED.slice();
      /* The live check runs on the CPU engine: the accelerators differ by
         tenths of a nat per frame (docs/engine, "Prove it: the vectors"). */
      params.backend = opts.backend || 'cpu';
      /* A clip instead of the microphone. Documented: model.listen({ from:
         model.sampleClips[0] }). Without this the "sample clip" button opened
         the microphone — the opposite of what a machine with no microphone
         needs, and a live run on 2026-12-14 is what proved it. */
      if (typeof opts.from !== 'undefined' && opts.from !== null) {
        params.from = opts.from;
        // A clip plays at the wall clock's pace unless told otherwise; the
        // page's sample run wants the answer now, not in six seconds.
        params.pace = opts.pace || 'fast';
      }

      /* STE knows which ayah the learner chose, so it must TELL the SDK at the end
         of the take (Rules, "Recited ayahs: one search per take"). Building a
         second ayah search of our own is forbidden, and so is omitting this. */
      var recited = opts.recited || null;

      var startedAt = Date.now();
      return Promise.resolve()
        .then(function () { return model.listen(params); })
        .then(function (session) {
          // A session may carry .chunks, or BE the stream. Both are legal shapes
          // in the SDK's own docs; only "neither" is an error.
          if (!session ||
              (!session.chunks && typeof session[Symbol.asyncIterator] !== 'function')) {
            throw fail('model_failed', 'the SDK did not return a chunk stream');
          }
          var count = 0;
          var lastText = '';
          var allTokens = [];
          var allPhones = [];
          var pull = chunkReader(session);

          function report() {
            if (!recited) return { reported: false };
            if (typeof session.reportRecited !== 'function') {
              return { reported: false, reason: 'the SDK session has no reportRecited()' };
            }
            try {
              return { reported: true, result: session.reportRecited(recited.surah, recited.ayah, recited.ayahEnd) };
            } catch (e) {
              return { reported: false, reason: e && e.message };
            }
          }

          function step() {
            return pull().then(function (r) {
              if (r.done) {
                var rep = report();
                /* The whole take's heads. The take has ended (stream end, or
                   the SDK's own silence/source end), so finish() returns the
                   take's Heads without asking for more audio. A session with no
                   finish() is reported as such — never faked. */
                return finishTakeHeads(session).then(function (taken) {
                  return {
                    chunks: count, lastText: lastText, endedBy: 'stream_end',
                    /* What the take produced, in full. A page that wants to measure
                       timing needs the token times, and it must not build a second
                       copy of the model's output to get them. */
                    tokens: allTokens,
                    phones: allPhones,
                    startedAt: startedAt,
                    endedAt: Date.now(),
                    recited: recited ? { surah: recited.surah, ayah: recited.ayah,
                      ayahEnd: recited.ayahEnd, reported: rep.reported,
                      reason: rep.reason || null } : null,
                    headsTake: taken
                  };
                });
              }
              var result = chunkToResult(r.value);
              if (result) {
                count++;
                if (result.text) lastText = result.text;
                if (result.tokens && result.tokens.length) {
                  allTokens = allTokens.concat(result.tokens);
                  allPhones = allPhones.concat(result.phones);
                }
                if (typeof opts.onChunk === 'function') {
                  try { opts.onChunk(result); } catch (e) { /* UI hook */ }
                }
              }
              return step();
            });
          }
          return step();
        });
    }

    /* Download the model ahead of the first recitation, at first launch rather
       than at the first tap. Documented: client.prefetch(). Progress optional. */
    function prefetch(progress) {
      return Promise.resolve()
        .then(function () { return ensureClient(); })
        .then(function (c) {
          if (typeof c.prefetch !== 'function') return { supported: false };
          return Promise.resolve(c.prefetch(function (p) {
            if (typeof progress === 'function') {
              try { progress(p); } catch (e) { /* a UI hook must not break this */ }
            }
          })).then(function () { return { supported: true }; });
        })
        .catch(function (err) {
          if (err && err.code) throw err;
          throw fail('prefetch_failed', (err && err.message) || 'prefetch failed');
        });
    }

    /* The SDK's own report of what works: key accepted, config freshness, model
       verification, SDK version, microphone, last error. Copied verbatim — this
       adapter reads it, it does not interpret it. */
    function diagnose() {
      if (!client || typeof client.diagnose !== 'function') {
        return Promise.reject(fail('sdk_unavailable',
          'diagnose() needs a created client; call load() first'));
      }
      return Promise.resolve(client.diagnose());
    }

    return {
      id: 'quran-lab/tajweedformer-v4',
      version: 'v4',
      load: load,
      prefetch: prefetch,
      diagnose: diagnose,
      listen: listen,
      reference: reference,
      // For the page's probe only: the model object's own keys and its
      // prototype's methods, and the raw reference object. Neither is used by
      // the engine, and neither is a claim about what the reference means.
      shape: function () {
        if (!model) return null;
        var proto = Object.getPrototypeOf(model);
        return {
          ownKeys: Object.keys(model).sort(),
          protoMethods: proto
            ? Object.getOwnPropertyNames(proto)
              .filter(function (k) { return k !== 'constructor'; }).sort()
            : [],
          referenceType: typeof model.reference,
          referenceOwnKeys: model.reference && typeof model.reference === 'object'
            ? Object.keys(model.reference).slice(0, 20) : null
        };
      },
      rawReference: function () { return model ? model.reference : null; },
      expectedUnits: expectedUnits,
      unitIds: unitIds,
      expectedWords: expectedWords,
      crossesAyah: crossesAyah,
      referenceStatus: referenceStatus,
      rawReferenceValue: rawReferenceValue,
      fetchReference: fetchReference,
      maddCalibration: maddCalibration,
      // The model's own vocabulary (ids, names, blank, word bar) and context:
      // the evidence engine reads the token ids from here, never from source.
      tokenInfo: tokenInfo,
      tokenNames: tokenNames,
      tokenCount: tokenCount,
      // The calibration as data (the live wrapper's `.json`), for the evidence
      // engine's thresholds — read at runtime, never copied.
      calibrationJson: calibrationJson,
      // The whole-take heads from the last take's finish(): the five the
      // feedback engine reads. A measurement input, never a score.
      takeHeads: function () { return lastTakeHeads; },
      takeHeadsError: function () { return lastTakeHeadsError; },
      status: function () {
        return {
          sdkPresent: !!QuranLab,
          keyPresent: !!key,
          loaded: ready,
          context: model && typeof model.defaultContext === 'string' ? model.defaultContext : null,
          calibration: calibrationOf()
        };
      },
      // exposed so a test can drive chunkToResult without the SDK
      _chunkToResult: chunkToResult
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create: create, createQuranLabAdapter: createQuranLabAdapter,
      REQUIRED_HEADS: REQUIRED_HEADS };
  } else {
    root.STEAiAdapter = { create: create, createQuranLabAdapter: createQuranLabAdapter,
      REQUIRED_HEADS: REQUIRED_HEADS };
  }
})(typeof window !== 'undefined' ? window : this);
