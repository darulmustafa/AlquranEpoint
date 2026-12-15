'use strict';
const assert = require('assert');
const bridge = require('../modules/take-measurement.js');

(async function () {
  const calibration = { json: { default_context: 'cal_default', default_preset: 'runtime_set', contexts: { live_ctx: {}, cal_default: {} } } };
  const heads = {
    log_probs: { values: new Float32Array(12), frames: 3, classes: 4 },
    inter1_log_probs: { values: new Float32Array(12), frames: 3, classes: 4 }
  };
  const reference = { units: [2, 3, 4], words: [0, 0, 1] };
  const adapter = {
    status: () => ({ calibration, context: 'live_ctx' }),
    tokenInfo: () => ({ blank: 0, wordBar: 1 }),
    tokenNames: () => ['blank', '|', 'ب', 'ا'],
    reference: async (s, a) => { assert.deepStrictEqual([s, a], [1, 1]); return reference; }
  };
  let received;
  const measurement = {
    measured: true, context: 'live_ctx', thresholdSet: 'runtime_set', frames: 3,
    siteCount: 2, mustFlag: [[1, 'cons_sub']], statuses: { cons_sub: 'experimental' },
    llLogProbs: -1.2, llInter1: -2.3, sites: []
  };
  const engine = { measureSites(input) { received = input; return measurement; } };
  const result = await bridge.measure({ headsTake: { present: true, heads } },
    { surah: 1, ayah: 1 }, adapter, engine);

  assert.strictEqual(received.calibration, calibration, 'pass through live calibration, do not copy fixture thresholds');
  assert.strictEqual(received.context, 'live_ctx');
  assert.strictEqual(received.thresholdSet, undefined, 'let evidence engine use calibration default preset');
  assert.deepStrictEqual(received.reference, reference);
  assert.deepStrictEqual(received.heads, { log_probs: heads.log_probs.values, inter1_log_probs: heads.inter1_log_probs.values });
  assert.deepStrictEqual([received.frames, received.classes, received.blank, received.wordBar], [3, 4, 0, 1]);
  assert.strictEqual(result.thresholdSet, 'runtime_set');
  assert.strictEqual(result.flaggedSiteCount, 1);
  for (const forbidden of ['score', 'verdict', 'possible_issue']) {
    assert.strictEqual(forbidden in result, false, forbidden + ' must never be produced');
  }

  await assert.rejects(() => bridge.measure({ headsTake: { present: false } },
    { surah: 1, ayah: 1 }, adapter, engine), /whole-take heads/);
  await assert.rejects(() => bridge.measure({ headsTake: { present: true, heads }, recited: { surah: 1, ayah: 2 } },
    { surah: 1, ayah: 1 }, adapter, engine), /different ayah/);
  await assert.rejects(() => bridge.measure({ headsTake: { present: true, heads } },
    { surah: 1, ayah: 1 }, adapter, { measureSites: () => ({ skipped: 'no frames' }) }), /no frames/);
  console.log('Main-app take integration: 15 checks passed');
})().catch((err) => { console.error(err); process.exitCode = 1; });
