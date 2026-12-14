/**
 * ste/modules/ai-adapter.js — the seam between STE and any Quran audio model.
 *
 * Phase 5 will plug TajweedFormer V4 (Quran Lab) in here. Phase 1 implements the
 * seam and NOT the model, because:
 *   - the SDK needs a web key issued to the exact https origin. The origin here
 *     is darulmustafa.github.io, which the user must register himself; I cannot
 *     create an account or a key on his behalf.
 *   - the SDK must be verified against the documented API (not guessed), and
 *     the first run downloads ~55 MB. That is a decision for Phase 5, with the
 *     user present.
 *
 * So this adapter does three useful things today:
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

  var REQUIRED_HEADS = [
    'log_probs', 'inter1_log_probs', 'timing_log_probs', 'gem',
    'attr_qalqalah', 'attr_ghunna', 'attr_tafkheem'
  ];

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
      version: '0.1.0',
      phase: 5,
      status: 'no_model_attached',
      capabilities: ['adapter-contract'],
      notImplemented: ['model-inference'],
      isAvailable: isAvailable,
      attach: attach,
      detach: detach,
      listen: listen,
      validateResult: validateResult,
      status: status
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create: create, REQUIRED_HEADS: REQUIRED_HEADS };
  } else {
    root.STEAiAdapter = { create: create, REQUIRED_HEADS: REQUIRED_HEADS };
  }
})(typeof window !== 'undefined' ? window : this);
