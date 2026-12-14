/**
 * ste/modules/tajweed-rules.js — the rule REGISTRY as an STE module.
 *
 * Phase 1 scope, stated plainly:
 *   DONE   — load the registry, answer "does this rule exist", report each
 *            rule's validation status, refuse to promote a rule, list the rules
 *            that may be checked by a given method.
 *   NOT    — apply rules to a recitation. Applying a rule needs to know WHERE
 *            in the ayah it applies (Phase 2 phoneme/word reference) and to
 *            measure the audio (Phases 4-7). Neither exists, so evaluate()
 *            returns an empty list and says why. An empty list is a fact; a
 *            guessed finding would be a defamation of a correct reciter.
 */
(function (root) {
  'use strict';

  function create(options) {
    options = options || {};
    var registry = options.registry || root.STE_TAJWEED_RULES;
    if (!registry || !Array.isArray(registry.rules)) {
      throw new Error('tajweed rule registry missing (ste/data/ste-tajweed-rules.js)');
    }
    if (typeof options.makeError !== 'function') {
      throw new Error('create() needs the engine\'s makeError');
    }
    var makeError = options.makeError;

    var byId = {};
    registry.rules.forEach(function (r) { byId[r.rule_id] = r; });

    function hasRule(id) { return Object.prototype.hasOwnProperty.call(byId, id); }

    function getRule(id) {
      var r = byId[id];
      return r ? JSON.parse(JSON.stringify(r)) : null;
    }

    function statusOf(id) {
      var r = byId[id];
      return r ? r.validation_status : null;
    }

    /* Never allow a caller to "turn on" a rule by writing into the registry.
       Promotion happens by measurement + review, and it shows up in a commit. */
    function setValidationStatus(id, status, evidenceNote) {
      throw makeError('module_invalid',
        'validation_status is not settable at runtime (rule "' + id + '" → "' + status + '"). ' +
        'A rule is promoted only by a measurement recorded in docs/TEST-REPORT.md.');
    }

    function list(filter) {
      filter = filter || {};
      return registry.rules.filter(function (r) {
        if (filter.category && r.category !== filter.category) return false;
        if (filter.validationStatus && r.validation_status !== filter.validationStatus) return false;
        if (filter.method && r.validation_method !== filter.method) return false;
        return true;
      }).map(function (r) { return r.rule_id; });
    }

    /* Rules whose stated method is one we could measure TODAY, if an audio
       engine existed. Used by the test page to show the shape of Phase 3. */
    function byMethod() {
      var out = {};
      registry.rules.forEach(function (r) {
        (out[r.validation_method] = out[r.validation_method] || []).push(r.rule_id);
      });
      return out;
    }

    /* Phase 1: no evaluation. Returns what it can prove — nothing. */
    function evaluate() {
      return {
        findings: [],
        evaluated: false,
        reason: 'no audio analysis in Phase 1: a rule cannot be applied to a recitation ' +
          'the engine has not heard, and applying it to an assumption would be a false accusation'
      };
    }

    function summary() {
      var counts = {};
      registry.rules.forEach(function (r) {
        counts[r.validation_status] = (counts[r.validation_status] || 0) + 1;
      });
      return {
        rules: registry.rules.length,
        byStatus: counts,
        byMethod: byMethod(),
        categories: registry.rules.reduce(function (acc, r) {
          acc[r.category] = (acc[r.category] || 0) + 1;
          return acc;
        }, {})
      };
    }

    return {
      id: 'tajweed-rules',
      name: 'Tajweed Rules (registry)',
      version: '0.1.0',
      phase: 3,
      status: 'registry_only',
      capabilities: ['rule-lookup', 'validation-status'],
      hasRule: hasRule,
      getRule: getRule,
      statusOf: statusOf,
      setValidationStatus: setValidationStatus,
      list: list,
      byMethod: byMethod,
      evaluate: evaluate,
      summary: summary,
      validate: function () {
        var ids = {};
        for (var i = 0; i < registry.rules.length; i++) {
          var r = registry.rules[i];
          if (!r.rule_id) return 'rule ' + i + ' has no rule_id';
          if (ids[r.rule_id]) return 'duplicate rule_id ' + r.rule_id;
          ids[r.rule_id] = true;
          if (!r.description_bn) return r.rule_id + ' has no Bengali description';
          if (registry.meta.statusVocabulary.indexOf(r.validation_status) === -1) {
            return r.rule_id + ' has unknown status ' + r.validation_status;
          }
        }
        return true;
      }
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create: create };
  } else {
    root.STETajweedRules = { create: create };
    // Phase 1 shipped this module under the (misspelled) global
    // STEWajweedRules. Keep the old name as an alias so an older page that
    // loads only this file does not break, but new code uses STETajweedRules.
    root.STEWajweedRules = root.STETajweedRules;
  }
})(typeof window !== 'undefined' ? window : this);
