/*
 * Main-app bridge for one finished Quran Lab take.
 *
 * This module deliberately only returns a model/reference comparison. It does
 * not create STE observations, possible_issue records, a verdict, or a score.
 * Calibration, preset, context, vocabulary and thresholds are read from the
 * loaded adapter/model at runtime.
 */
(function (root) {
  'use strict';

  function measure(summary, recited, adapter, evidenceEngine) {
    if (!summary || !summary.headsTake || summary.headsTake.present !== true) {
      return Promise.reject(fail('take_heads_missing', 'whole-take heads were not returned by session.finish()'));
    }
    if (!recited || !Number.isInteger(recited.surah) || !Number.isInteger(recited.ayah)) {
      return Promise.reject(fail('reference_missing', 'select one Quran ayah before measuring'));
    }
    if (!adapter || typeof adapter.reference !== 'function' || typeof adapter.status !== 'function') {
      return Promise.reject(fail('adapter_unavailable', 'the live model adapter is unavailable'));
    }
    if (!evidenceEngine || typeof evidenceEngine.measureSites !== 'function') {
      return Promise.reject(fail('measurement_unavailable', 'the evidence measurement engine is unavailable'));
    }

    if (summary.recited && (summary.recited.surah !== recited.surah || summary.recited.ayah !== recited.ayah)) {
      return Promise.reject(fail('recited_mismatch', 'the SDK take reports a different ayah than the selected reference'));
    }
    var live = adapter.status();
    var calibration = live && live.calibration;
    var calibrationJson = calibration && calibration.json ? calibration.json : calibration;
    if (!calibrationJson || !calibrationJson.contexts) {
      return Promise.reject(fail('calibration_missing', 'the loaded model did not provide calibration data'));
    }
    var context = (live && live.context) || calibrationJson.default_context || null;
    var tokenInfo = typeof adapter.tokenInfo === 'function' ? adapter.tokenInfo() : null;
    var blank = tokenInfo && typeof tokenInfo.blank === 'number' ? tokenInfo.blank : null;
    var wordBar = tokenInfo && typeof tokenInfo.wordBar === 'number' ? tokenInfo.wordBar : null;
    if (blank === null || wordBar === null) {
      return Promise.reject(fail('vocabulary_missing', 'the model did not provide blank and word-boundary token ids'));
    }

    var heads = summary.headsTake.heads || {};
    var main = heads.log_probs;
    var early = heads.inter1_log_probs;
    if (!main || !early || !main.values || !early.values) {
      return Promise.reject(fail('fused_heads_missing', 'the finished take is missing one of the calibrated CTC heads'));
    }
    if (main.frames !== early.frames || main.classes !== early.classes) {
      return Promise.reject(fail('head_shape_mismatch', 'the two calibrated CTC heads have different shapes'));
    }

    return Promise.resolve(adapter.reference(recited.surah, recited.ayah)).then(function (reference) {
      if (!reference || !Array.isArray(reference.units) || !reference.units.length) {
        throw fail('reference_unavailable', 'the live model reference has no units for the selected ayah');
      }
      var result = evidenceEngine.measureSites({
        finished: true,
        reference: reference,
        heads: { log_probs: main.values, inter1_log_probs: early.values },
        frames: main.frames,
        classes: main.classes,
        blank: blank,
        wordBar: wordBar,
        vocab: typeof adapter.tokenNames === 'function' ? adapter.tokenNames() : null,
        calibration: calibration,
        context: context
        // Do not pass a preset: measureSites reads the loaded calibration's
        // current default_preset, and thresholds/weights/statuses from it too.
      });
      if (!result || result.skipped || result.measured !== true) {
        throw fail('measurement_skipped', result && result.skipped ? result.skipped : 'the model/reference comparison did not run');
      }
      return {
        recited: { surah: recited.surah, ayah: recited.ayah },
        context: result.context,
        thresholdSet: result.thresholdSet,
        frames: result.frames,
        siteCount: result.siteCount,
        flaggedSiteCount: result.mustFlag.length,
        statuses: result.statuses,
        llLogProbs: result.llLogProbs,
        llInter1: result.llInter1,
        sites: result.sites,
        note: result.note,
        measurement: result
      };
    });
  }

  function fail(code, message) {
    var error = new Error(message);
    error.code = code;
    return error;
  }

  var api = { measure: measure };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.STETakeMeasurement = api;
})(typeof window !== 'undefined' ? window : this);
