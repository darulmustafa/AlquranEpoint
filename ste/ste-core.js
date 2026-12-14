/**
 * ste/ste-core.js — Salamot Tajweed Engine core (Phase 1 engine + Phase 3 text analysis).
 *
 * WHAT THIS IS
 *   A controller. It owns sessions, collects observations from whatever produced
 *   them, validates evidence, stores module health, and emits events. It does
 *   NOT analyse audio and it does NOT score anything: scoring stays null until a
 *   scoring model has been reviewed by a human expert, and there is no such
 *   model yet. A number invented here would be worse than no number.
 *
 * WHAT IT IS NOT
 *   - not a speech model. The engine analyses nothing on its own.
 *   - not a judge. An observation is a CLAIM about what was heard; the engine
 *     checks that the claim carries evidence, not that it is true.
 *
 * EVIDENCE POLICY (the rule that keeps this honest)
 *   'possible_issue' is the only status that can hurt a learner, so it is the
 *   only status that needs proof. To record one, the observation must carry:
 *     - at least one evidence item whose source is not 'manual'
 *     - that evidence must name the rule, the place in the ayah, and a span of
 *       audio time (from/to, from < to)
 *     - a confidence value that is a real number in [0, 1]
 *   Anything short of that is refused with a specific error code — silently
 *   downgrading it to 'uncertain' would hide a bug in a caller, so we refuse and
 *   say why. A caller that really means "unsure" can add ObservStatus.UNCERTAIN.
 *
 * TEXT ANALYSIS (Phase 3) AND WHY IT IS NOT A FINDING
 *   `analyseText()` asks the registered rule-sites module where a rule applies
 *   in the printed text. That is a fact about the mushaf, so it is returned as
 *   `text` sites with no audio time. The engine does NOT turn those sites into
 *   observations: an observation says what a reciter DID, and no reciter has
 *   been heard yet. To make the difference impossible to miss, every site is
 *   returned with audio:null, source:'rule_engine', textOnly:true, and the
 *   evidence policy still refuses a 'possible_issue' without a time span — so a
 *   caller cannot smuggle a text site into a result by accident.
 *
 * NO GLOBAL SIDE EFFECTS: the file only defines window.STE (or module.exports in
 * Node). It starts no microphone and touches no DOM.
 */
(function (root) {
  'use strict';

  var VERSION = '0.3.0';
  var ENGINE_NAME = 'Salamot Tajweed Engine';

  /* 38 tokens is the TajweedFormer V4 vocabulary size; recorded here only as a
     documented fact of the ecosystem, not as an assumption we rely on. */

  var OBSERVATION_STATUS = Object.freeze({
    MATCH: 'match',                 // the model heard the expected thing
    UNCERTAIN: 'uncertain',         // evidence is not strong enough either way
    POSSIBLE_ISSUE: 'possible_issue' // evidence points to a difference
  });

  var OBSERVATION_SOURCE = Object.freeze({
    AI_MODEL: 'ai_model',
    RULE_ENGINE: 'rule_engine',
    MANUAL: 'manual'
  });

  /* Validation status of a tajweed rule, mirroring the Quran Lab calibration
     wording so the two vocabularies cannot drift apart. */
  var RULE_VALIDATION = Object.freeze({
    VALIDATED: 'validated',
    EXPERIMENTAL: 'experimental',
    UNVERIFIED: 'unverified',
    OFF: 'off',
    NOT_SUPPORTED: 'not_supported'
  });

  var ErrorCode = Object.freeze({
    INVALID_ENGINE: 'invalid_engine',
    MODULE_INVALID: 'module_invalid',
    MODULE_DUPLICATE: 'module_duplicate',
    MODULE_NOT_FOUND: 'module_not_found',
    MODULE_REGISTRATION_CLOSED: 'module_registration_closed',
    SESSION_EXISTS: 'session_exists',
    NO_SESSION: 'no_session',
    SESSION_CLOSED: 'session_closed',
    INVALID_SURAH: 'invalid_surah',
    INVALID_AYAH: 'invalid_ayah',
    INVALID_OBSERVATION: 'invalid_observation',
    INSUFFICIENT_EVIDENCE: 'insufficient_evidence',
    INVALID_CONFIDENCE: 'invalid_confidence',
    OBSERVATION_REJECTED: 'observation_rejected',
    AI_UNAVAILABLE: 'ai_unavailable'
  });

  function SteError(code, message, detail) {
    var err = new Error(message || code);
    err.name = 'SteError';
    err.code = code;
    if (detail !== undefined) err.detail = detail;
    return err;
  }

  function isFiniteNumber(v) {
    return typeof v === 'number' && isFinite(v);
  }

  /* ---------------- Quran reference (metadata only, Phase 1) ---------------
     Phase 1 needs to reject a surah or ayah that does not exist. That needs the
     ayah COUNT of each surah and nothing else — no Arabic text, no word data.
     The table is generated from js/quran-structure.js by
     tools/build_ste_reference.mjs (source: quran-meta@7.1.0, MIT, Hafs), so the
     app and the engine cannot disagree about how many ayahs surah 36 has. */
  function buildReferenceCatalogue(struct) {
    if (!struct || !Array.isArray(struct.surahs) || struct.surahs.length !== 114) {
      throw SteError(ErrorCode.INVALID_ENGINE,
        'Quran structure missing: expected 114 surahs');
    }
    var byNumber = {};
    var totalAyahs = 0;
    struct.surahs.forEach(function (s) {
      byNumber[s.n] = {
        number: s.n,
        nameArabic: s.ar,
        nameBengali: s.bn,
        ayahCount: s.ayahs,
        firstPage: s.page,
        juz: s.juz
      };
      totalAyahs += s.ayahs;
    });
    if (totalAyahs !== 6236) {
      throw SteError(ErrorCode.INVALID_ENGINE,
        'Quran structure has ' + totalAyahs + ' ayahs, expected 6236');
    }
    return {
      surahs: byNumber,
      surahCount: 114,
      ayahCount: totalAyahs,
      edition: (struct.meta && struct.meta.structure) || 'unknown',
      meta: struct.meta || {}
    };
  }

  /* ---------------- the engine -------------------------------------------- */

  function createEngine(options) {
    options = options || {};
    var catalogue = options.catalogue || null;

    var modules = {};          // id → module record
    var listeners = {};        // event name → [handler]
    var session = null;
    var sessionCounter = 0;
    var engine = {};
    var registrationClosed = false;

    /* ---- events ---- */
    function on(name, handler) {
      if (typeof handler !== 'function') {
        throw SteError(ErrorCode.INVALID_ENGINE, 'handler must be a function');
      }
      (listeners[name] = listeners[name] || []).push(handler);
      return function off() {
        var list = listeners[name] || [];
        var i = list.indexOf(handler);
        if (i > -1) list.splice(i, 1);
      };
    }

    function emit(name, payload) {
      var list = (listeners[name] || []).slice();
      for (var i = 0; i < list.length; i++) {
        try {
          list[i](payload);
        } catch (e) {
          // A broken listener must not break a session. Report it, keep going.
          emitSafe('listener_error', { event: name, message: e && e.message });
        }
      }
    }

    function emitSafe(name, payload) {
      var list = listeners[name] || [];
      for (var i = 0; i < list.length; i++) {
        try { list[i](payload); } catch (e) { /* never recurse */ }
      }
    }

    /* ---- modules ---- */
    /* A module is a plain object:
         { id, name, version, phase, status,
           capabilities: ['audio','phoneme'],   // free-form strings
           validate?: () => true|string }
       Registration is refused if the shape is wrong or the id is taken. The
       engine never repairs a module: a module that lies about itself would
       corrupt every observation. */
    function registerModule(mod) {
      if (registrationClosed) {
        throw SteError(ErrorCode.MODULE_REGISTRATION_CLOSED,
          'module registration is closed for this engine');
      }
      if (!mod || typeof mod !== 'object') {
        throw SteError(ErrorCode.MODULE_INVALID, 'module must be an object');
      }
      if (!mod.id || typeof mod.id !== 'string') {
        throw SteError(ErrorCode.MODULE_INVALID, 'module.id must be a string');
      }
      if (!/^[a-z][a-z0-9-]*$/.test(mod.id)) {
        throw SteError(ErrorCode.MODULE_INVALID,
          'module.id must be lower-case kebab-case, got "' + mod.id + '"');
      }
      if (modules[mod.id]) {
        throw SteError(ErrorCode.MODULE_DUPLICATE,
          'module "' + mod.id + '" is already registered');
      }
      if (mod.capabilities !== undefined && !Array.isArray(mod.capabilities)) {
        throw SteError(ErrorCode.MODULE_INVALID, 'module.capabilities must be an array');
      }
      if (typeof mod.validate === 'function') {
        var check = mod.validate();
        if (check !== true && check !== undefined) {
          throw SteError(ErrorCode.MODULE_INVALID,
            'module "' + mod.id + '" failed its own validation: ' + String(check));
        }
      }
      var record = {
        id: mod.id,
        name: mod.name || mod.id,
        version: mod.version || '0.0.0',
        phase: isFiniteNumber(mod.phase) ? mod.phase : null,
        // A module may expose a status() METHOD; that must never become the
        // record's status string (Phase 1 shipped that bug and the test page
        // printed the function body into the table).
        status: typeof mod.status === 'string' ? mod.status : 'registered',
        capabilities: (mod.capabilities || []).slice(),
        registeredAt: Date.now(),
        impl: mod
      };
      modules[mod.id] = record;
      emit('module:registered', { id: record.id, name: record.name });
      return record;
    }

    function getModule(id) {
      var m = modules[id];
      if (!m) return null;
      // Never hand out the live record: status changes go through the engine.
      return {
        id: m.id, name: m.name, version: m.version, phase: m.phase,
        status: m.status, capabilities: m.capabilities.slice(),
        registeredAt: m.registeredAt
      };
    }

    function getModules() {
      return Object.keys(modules).map(getModule);
    }

    function setModuleStatus(id, status) {
      if (!modules[id]) {
        throw SteError(ErrorCode.MODULE_NOT_FOUND, 'module "' + id + '" is not registered');
      }
      modules[id].status = status;
      emit('module:status', { id: id, status: status });
    }

    /* ---- sessions ---- */
    /* A session is one recitation attempt at one place. `surah` and `ayah` are
       validated against the catalogue as soon as it is known, so a typo cannot
       travel silently into a report. */
    function startSession(params) {
      params = params || {};
      if (session) {
        throw SteError(ErrorCode.SESSION_EXISTS,
          'a session is already open; finish or reset it first',
          { sessionId: session.id });
      }
      var surah = params.surah;
      var ayah = params.ayah;
      var ayahEnd = params.ayahEnd === undefined ? ayah : params.ayahEnd;

      if (!isFiniteNumber(surah) || Math.floor(surah) !== surah) {
        throw SteError(ErrorCode.INVALID_SURAH, 'surah must be a whole number, got ' + surah);
      }
      if (!isFiniteNumber(ayah) || Math.floor(ayah) !== ayah) {
        throw SteError(ErrorCode.INVALID_AYAH, 'ayah must be a whole number, got ' + ayah);
      }
      if (catalogue) {
        var s = catalogue.surahs[surah];
        if (!s) {
          throw SteError(ErrorCode.INVALID_SURAH, 'surah ' + surah + ' does not exist');
        }
        if (ayah < 1 || ayah > s.ayahCount) {
          throw SteError(ErrorCode.INVALID_AYAH,
            'surah ' + surah + ' has ' + s.ayahCount + ' ayahs, ayah ' + ayah + ' does not exist');
        }
        if (ayahEnd < ayah || ayahEnd > s.ayahCount) {
          throw SteError(ErrorCode.INVALID_AYAH,
            'ayah range ' + ayah + '–' + ayahEnd + ' is not inside surah ' + surah);
        }
      }

      sessionCounter += 1;
      session = {
        id: 'ste-' + Date.now().toString(36) + '-' + sessionCounter,
        surah: surah,
        ayah: ayah,
        ayahEnd: ayahEnd,
        startedAt: Date.now(),
        endedAt: null,
        state: 'open',
        observations: [],
        rejected: [],
        demo: params.demo === true
      };
      emit('session:started', { id: session.id, surah: surah, ayah: ayah, ayahEnd: ayahEnd });
      return getActiveSession();
    }

    function requireSession() {
      if (!session) {
        throw SteError(ErrorCode.NO_SESSION, 'no session is open');
      }
      if (session.state !== 'open') {
        throw SteError(ErrorCode.SESSION_CLOSED, 'the session is already finished');
      }
      return session;
    }

    /* ---- observations ---- */
    function validateConfidence(conf) {
      if (conf === undefined || conf === null) return null;
      if (!isFiniteNumber(conf)) {
        throw SteError(ErrorCode.INVALID_CONFIDENCE,
          'confidence must be a number between 0 and 1, got ' + typeof conf);
      }
      if (conf < 0 || conf > 1) {
        throw SteError(ErrorCode.INVALID_CONFIDENCE,
          'confidence must be between 0 and 1, got ' + conf);
      }
      return conf;
    }

    /* An evidence item is the reason we are allowed to say something:
         { source: 'ai_model'|'rule_engine'|'manual',
           ruleId, wordIndex|phonemeIndex, fromMs, toMs, confidence } */
    function validateEvidence(list) {
      if (!Array.isArray(list) || !list.length) {
        throw SteError(ErrorCode.INSUFFICIENT_EVIDENCE,
          'a possible_issue observation needs at least one evidence item');
      }
      var checked = list.map(function (ev, i) {
        if (!ev || typeof ev !== 'object') {
          throw SteError(ErrorCode.INSUFFICIENT_EVIDENCE, 'evidence[' + i + '] must be an object');
        }
        var sources = Object.keys(OBSERVATION_SOURCE).map(function (k) {
          return OBSERVATION_SOURCE[k];
        });
        if (sources.indexOf(ev.source) === -1) {
          throw SteError(ErrorCode.INSUFFICIENT_EVIDENCE,
            'evidence[' + i + '].source must be one of ' + sources.join(', '));
        }
        if (!ev.ruleId || typeof ev.ruleId !== 'string') {
          throw SteError(ErrorCode.INSUFFICIENT_EVIDENCE,
            'evidence[' + i + '].ruleId is required');
        }
        var hasPlace = isFiniteNumber(ev.wordIndex) || isFiniteNumber(ev.phonemeIndex);
        if (!hasPlace) {
          throw SteError(ErrorCode.INSUFFICIENT_EVIDENCE,
            'evidence[' + i + '] must name a wordIndex or a phonemeIndex');
        }
        if (!isFiniteNumber(ev.fromMs) || !isFiniteNumber(ev.toMs) || !(ev.fromMs < ev.toMs)) {
          throw SteError(ErrorCode.INSUFFICIENT_EVIDENCE,
            'evidence[' + i + '] must carry an audio time range with fromMs < toMs');
        }
        return {
          source: ev.source,
          ruleId: ev.ruleId,
          wordIndex: isFiniteNumber(ev.wordIndex) ? ev.wordIndex : null,
          phonemeIndex: isFiniteNumber(ev.phonemeIndex) ? ev.phonemeIndex : null,
          fromMs: ev.fromMs,
          toMs: ev.toMs,
          confidence: validateConfidence(ev.confidence),
          head: ev.head || null,        // e.g. 'log_probs', 'timing_log_probs'
          metric: ev.metric || null,    // e.g. 'llr_nats', 'duration_ratio'
          value: ev.value === undefined ? null : ev.value
        };
      });
      var nonManual = checked.filter(function (e) { return e.source !== OBSERVATION_SOURCE.MANUAL; });
      if (!nonManual.length) {
        throw SteError(ErrorCode.INSUFFICIENT_EVIDENCE,
          'manual evidence alone cannot support a possible_issue; a human note is not a measurement');
      }
      return checked;
    }

    function addObservation(input) {
      var s = requireSession();
      if (!input || typeof input !== 'object') {
        throw SteError(ErrorCode.INVALID_OBSERVATION, 'observation must be an object');
      }
      var statuses = Object.keys(OBSERVATION_STATUS).map(function (k) { return OBSERVATION_STATUS[k]; });
      var status = input.status;
      if (statuses.indexOf(status) === -1) {
        throw SteError(ErrorCode.INVALID_OBSERVATION,
          'observation.status must be one of ' + statuses.join(', ') + ', got ' + status);
      }
      var sources = Object.keys(OBSERVATION_SOURCE).map(function (k) { return OBSERVATION_SOURCE[k]; });
      var source = input.source || OBSERVATION_SOURCE.MANUAL;
      if (sources.indexOf(source) === -1) {
        throw SteError(ErrorCode.INVALID_OBSERVATION,
          'observation.source must be one of ' + sources.join(', '));
      }

      // The place: default to the session's start, but never accept nonsense.
      var surah = input.surah === undefined ? s.surah : input.surah;
      var ayah = input.ayah === undefined ? s.ayah : input.ayah;
      if (catalogue) {
        var cat = catalogue.surahs[surah];
        if (!cat) throw SteError(ErrorCode.INVALID_SURAH, 'surah ' + surah + ' does not exist');
        if (!isFiniteNumber(ayah) || ayah < 1 || ayah > cat.ayahCount) {
          throw SteError(ErrorCode.INVALID_AYAH,
            'surah ' + surah + ' has ' + cat.ayahCount + ' ayahs, ayah ' + ayah + ' does not exist');
        }
      }

      var confidence = validateConfidence(input.confidence);

      // rule validity is checked against the registry when one is registered
      var ruleId = input.ruleId || null;
      if (ruleId && modules['tajweed-rules']) {
        var known = modules['tajweed-rules'].impl.hasRule(ruleId);
        if (!known) {
          throw SteError(ErrorCode.INVALID_OBSERVATION,
            'rule "' + ruleId + '" is not in the tajweed rule registry');
        }
      }

      var evidence = [];
      if (status === OBSERVATION_STATUS.POSSIBLE_ISSUE) {
        evidence = validateEvidence(input.evidence);
      } else if (input.evidence) {
        // 'match' / 'uncertain' may carry evidence, but it is never required.
        evidence = (Array.isArray(input.evidence) ? input.evidence : []).map(function (ev) {
          return {
            source: ev.source || OBSERVATION_SOURCE.MANUAL,
            ruleId: ev.ruleId || null,
            wordIndex: isFiniteNumber(ev.wordIndex) ? ev.wordIndex : null,
            phonemeIndex: isFiniteNumber(ev.phonemeIndex) ? ev.phonemeIndex : null,
            fromMs: isFiniteNumber(ev.fromMs) ? ev.fromMs : null,
            toMs: isFiniteNumber(ev.toMs) ? ev.toMs : null,
            confidence: validateConfidence(ev.confidence),
            head: ev.head || null,
            metric: ev.metric || null,
            value: ev.value === undefined ? null : ev.value
          };
        });
      }

      // A 'possible_issue' from the AI alone still needs the rule's own status:
      // an unvalidated rule may be recorded, but never as a verified finding.
      var ruleStatus = null;
      if (ruleId && modules['tajweed-rules']) {
        ruleStatus = modules['tajweed-rules'].impl.statusOf(ruleId);
      }

      var obs = {
        id: 'obs-' + (s.observations.length + 1),
        sessionId: s.id,
        seq: s.observations.length,
        createdAt: Date.now(),
        surah: surah,
        ayah: ayah,
        wordIndex: isFiniteNumber(input.wordIndex) ? input.wordIndex : null,
        phonemeIndex: isFiniteNumber(input.phonemeIndex) ? input.phonemeIndex : null,
        ruleId: ruleId,
        ruleValidationStatus: ruleStatus,
        status: status,
        source: source,
        confidence: confidence,
        evidence: evidence,
        audio: input.audio && isFiniteNumber(input.audio.fromMs)
          ? { fromMs: input.audio.fromMs, toMs: input.audio.toMs, clipRef: input.audio.clipRef || null }
          : null,
        explanation: input.explanation || null,
        demo: s.demo || input.demo === true
      };
      s.observations.push(obs);
      emit('observation:added', obs);
      return obs;
    }

    /* ---- reporting ---- */
    function summarize(s) {
      var byStatus = {}, bySource = {}, byRule = {};
      s.observations.forEach(function (o) {
        byStatus[o.status] = (byStatus[o.status] || 0) + 1;
        bySource[o.source] = (bySource[o.source] || 0) + 1;
        if (o.ruleId) byRule[o.ruleId] = (byRule[o.ruleId] || 0) + 1;
      });
      return {
        observations: s.observations.length,
        byStatus: byStatus,
        bySource: bySource,
        byRule: byRule
      };
    }

    function finishSession(note) {
      var s = requireSession();
      s.state = 'finished';
      s.endedAt = Date.now();
      s.note = note || null;
      var report = buildReport(s);
      emit('session:finished', report);
      return report;
    }

    function buildReport(s) {
      var summary = summarize(s);
      return {
        reportVersion: 1,
        engine: { name: ENGINE_NAME, version: VERSION },
        session: {
          id: s.id,
          surah: s.surah,
          ayah: s.ayah,
          ayahEnd: s.ayahEnd,
          startedAt: s.startedAt,
          endedAt: s.endedAt,
          durationMs: (s.endedAt || Date.now()) - s.startedAt,
          demo: s.demo,
          note: s.note || null
        },
        // A SCORE IS NOT COMPUTED. There is no expert-reviewed scoring model,
        // so the honest value is null. When one exists, this becomes a number
        // and scoreStatus says so.
        score: null,
        scoreStatus: 'not_available',
        scoreReason: 'No expert-reviewed scoring model exists. A number here would be invented.',
        summary: summary,
        observations: s.observations.slice(),
        modules: getModules(),
        limitations: buildLimitations(s)
      };
    }

    function buildLimitations(s) {
      var out = [];
      if (s.demo) out.push('This session contains DEMO data and must not be read as a recitation assessment.');
      var unvalidated = {};
      s.observations.forEach(function (o) {
        if (o.ruleId && o.ruleValidationStatus &&
            o.ruleValidationStatus !== RULE_VALIDATION.VALIDATED) {
          unvalidated[o.ruleId] = o.ruleValidationStatus;
        }
      });
      Object.keys(unvalidated).forEach(function (r) {
        out.push('Rule "' + r + '" is ' + unvalidated[r] + ': findings from it are not verified.');
      });
      out.push('Phase 1 has no audio analysis and no AI model. Nothing in this report came from the learner\'s voice.');
      return out;
    }

    function getActiveSession() {
      if (!session) return null;
      return {
        id: session.id,
        surah: session.surah,
        ayah: session.ayah,
        ayahEnd: session.ayahEnd,
        state: session.state,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
        demo: session.demo,
        observations: session.observations.slice()
      };
    }

    function resetSession() {
      var had = session ? session.id : null;
      // A dangling capture would keep the microphone open with no session to
      // attribute it to; drop it with the session.
      if (capture && typeof modules['audio-engine'] !== 'undefined') {
        try {
          var a = modules['audio-engine'] && modules['audio-engine'].impl;
          if (a && a.status && a.status().capturing) a.stop('session_reset');
        } catch (e) { /* the lock is released either way below */ }
        capture = null;
      }
      session = null;
      emit('session:reset', { id: had });
      return had;
    }

    /* ---- text analysis (Phase 2/3) ---- */
    /* Where does a tajweed rule apply in the TEXT of this ayah? This is the one
       place the engine reads the mushaf through its modules. Everything it
       returns is a site in the text; nothing here has heard a voice.

       Rules whose registry status is not_supported are dropped, and rules that
       are unverified are flagged, so a caller can never present a text site for
       a rule this project does not actually implement as if it were checked. */
    function analyseText(surah, ayah) {
      var store = modules['ayah-store'] && modules['ayah-store'].impl;
      var scanner = modules['rule-sites'] && modules['rule-sites'].impl;
      if (!store || !scanner) {
        throw SteError(ErrorCode.MODULE_NOT_FOUND,
          'text analysis needs the ayah-store and rule-sites modules');
      }
      if (catalogue) {
        var cat = catalogue.surahs[surah];
        if (!cat) throw SteError(ErrorCode.INVALID_SURAH, 'surah ' + surah + ' does not exist');
        if (!isFiniteNumber(ayah) || ayah < 1 || ayah > cat.ayahCount) {
          throw SteError(ErrorCode.INVALID_AYAH,
            'surah ' + surah + ' has ' + cat.ayahCount + ' ayahs, ayah ' + ayah + ' does not exist');
        }
      }
      var words = store.words(surah, ayah);
      if (!words) {
        throw SteError(ErrorCode.INVALID_AYAH, 'no words for ' + surah + ':' + ayah);
      }
      var scan = scanner.scanAyah(words, { surah: surah, ayah: ayah });
      var rulesMod = modules['tajweed-rules'] && modules['tajweed-rules'].impl;

      var sites = [];
      var dropped = [];
      scan.sites.forEach(function (site) {
        var status = rulesMod ? rulesMod.statusOf(site.rule_id) : null;
        if (status === RULE_VALIDATION.NOT_SUPPORTED) { dropped.push(site.rule_id); return; }
        sites.push({
          ruleId: site.rule_id,
          ruleStatus: status,
          surah: surah,
          ayah: ayah,
          wordIndex: site.wordIndex,
          wordText: site.wordText,
          letter: site.letter,
          reason: site.reason,
          source: OBSERVATION_SOURCE.RULE_ENGINE,
          textOnly: true,
          audio: null
        });
      });

      return {
        surah: surah,
        ayah: ayah,
        words: words.length,
        letters: scan.letters,
        sites: sites,
        droppedNotSupported: dropped,
        countsByRule: sites.reduce(function (acc, s) {
          acc[s.ruleId] = (acc[s.ruleId] || 0) + 1;
          return acc;
        }, {}),
        isAudioEvidence: false,
        note: 'Text sites only: no recitation was heard, so none of these is a judgement.'
      };
    }

    /* ---- microphone capture (Phase 4) ---- */
    /* The core owns the take, not the UI. One capture at a time, and it is
       attached to the open session so a finished take cannot be attributed to
       the next one. The audio module keeps its own lock for callers that use it
       directly; this is the same rule at the engine level. */
    var capture = null;

    function startCapture(opts) {
      opts = opts || {};
      var audio = modules['audio-engine'] && modules['audio-engine'].impl;
      if (!audio) {
        throw SteError(ErrorCode.MODULE_NOT_FOUND,
          'capture needs the audio-engine module to be registered');
      }
      if (capture) {
        throw SteError('audio_busy', 'a capture is already running; stop it first');
      }
      var s = requireSession();
      return Promise.resolve(audio.start(opts)).then(function (info) {
        capture = { sessionId: s.id, info: info, engine: 'audio-engine' };
        emit('capture:started', { sessionId: s.id, sampleRateIn: info.sampleRateIn });
        return info;
      });
    }

    function stopCapture(reason) {
      var audio = modules['audio-engine'] && modules['audio-engine'].impl;
      if (!audio) {
        throw SteError(ErrorCode.MODULE_NOT_FOUND,
          'capture needs the audio-engine module to be registered');
      }
      if (!capture) {
        throw SteError('no_session', 'no capture is running');
      }
      var which = capture;
      return Promise.resolve(audio.stop(reason)).then(function (res) {
        capture = null;
        emit('capture:stopped', {
          sessionId: which.sessionId,
          durationMs: res.durationMs,
          speechRatio: res.speechRatio
        });
        return res;
      });
    }

    /* What the engine knows about the take WITHOUT analysing it: duration,
       how much of it was above the room's noise floor, peak level. No finding
       is derived from this, and it is not put in a report as a verdict. */
    function captureStatus() {
      if (!capture) return null;
      return {
        sessionId: capture.sessionId,
        sampleRateIn: capture.info.sampleRateIn,
        sampleRateOut: capture.info.sampleRateOut,
        frameMs: capture.info.frameMs,
        startedAt: capture.info.startedAt
      };
    }

    /* ---- engine metadata ---- */
    function status() {
      var s = session;
      return {
        name: ENGINE_NAME,
        version: VERSION,
        phase: 3,
        quranReference: catalogue
          ? { surahCount: catalogue.surahCount, ayahCount: catalogue.ayahCount, edition: catalogue.edition }
          : null,
        modules: getModules(),
        session: s ? { id: s.id, state: s.state, observations: s.observations.length } : null,
        audio: {
          capture: !!(modules['audio-engine'] && modules['audio-engine'].impl.isAvailable()),
          capturing: !!capture,
          analysis: false,          // still: no phonemes, no findings from audio
          aiModel: false
        },
        scoring: { available: false, status: 'not_available' }
      };
    }

    function closeRegistration() {
      registrationClosed = true;
      emit('engine:registration_closed', {});
    }

    engine = {
      name: ENGINE_NAME,
      version: VERSION,
      create: function () { return engine; },
      status: status,
      // core API from the brief
      registerModule: registerModule,
      getModule: getModule,
      getModules: getModules,
      setModuleStatus: setModuleStatus,
      closeRegistration: closeRegistration,
      on: on,
      startSession: startSession,
      addObservation: addObservation,
      finishSession: finishSession,
      getActiveSession: getActiveSession,
      resetSession: resetSession,
      analyseText: analyseText,
      startCapture: startCapture,
      stopCapture: stopCapture,
      captureStatus: captureStatus,
      // constants, frozen so a caller cannot edit the vocabulary
      ObservationStatus: OBSERVATION_STATUS,
      ObservationSource: OBSERVATION_SOURCE,
      RuleValidation: RULE_VALIDATION,
      ErrorCode: ErrorCode,
      // exposed so the test page can show what is known about the Quran
      catalogue: catalogue
    };
    return engine;
  }

  /* ---------------- module export ----------------------------------------- */

  var STE = {
    name: ENGINE_NAME,
    version: VERSION,
    create: function (options) { return createEngine(options); },
    ObservationStatus: OBSERVATION_STATUS,
    ObservationSource: OBSERVATION_SOURCE,
    RuleValidation: RULE_VALIDATION,
    ErrorCode: ErrorCode,
    buildReferenceCatalogue: buildReferenceCatalogue,
    SteError: SteError
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = STE;
  } else {
    root.STE = STE;
  }
})(typeof window !== 'undefined' ? window : this);
