/* ============================================================
   কুরআন পাঠ — platform.js

   THE POINT OF THIS PLATFORM (the user's words):
     "মাইক্রোফোন ট্র্যাকার আর আয়াত বায় আয়াতের অনুবাদ আলাদায় নিয়ে যায়"
     "মাইক্রোফোনের সাহায্যে যেখানে পাঠ করবে যেইটা আলাদা করো"
     "পারা অনুযায়ী করো"  +  "মাইক্রোফোনের সিস্টেমটা ঠিকই রাখবে"

   So the app is split into two screens that never fight for space:

     READ screen   — Arabic + Bengali per ayah, bookmark, listen to audio.
                     No microphone anywhere on this screen.
     LISTEN screen — microphone only. Shows what was heard, which word matched,
                     and how long the held vowel was. No translation clutter.

   Both screens share ONE tracker instance (js/tracker.js) and one madd engine
   (js/madd.js) — copied in by tools/sync_shared.sh so the microphone behaviour
   cannot drift from the main app. The user asked for exactly that.

   Data is local (js/quran-data.js) so a para opens with no network.
   ============================================================ */
(function () {
  'use strict';

  var Q = window.QURAN;
  if (!Q) {
    document.body.innerHTML = '<p style="padding:24px">ডেটা ফাইল লোড হয়নি। quran/js/quran-data.js আছে কি না দেখুন।</p>';
    return;
  }

  var $ = function (id) { return document.getElementById(id); };
  var LS = {
    theme: 'qp-theme', font: 'qp-font', last: 'qp-last',
    read: 'qp-read', bookmarks: 'qp-bookmarks', voice: 'qp-voice'
  };

  var state = {
    theme: localStorage.getItem(LS.theme) || 'dark',
    font: parseInt(localStorage.getItem(LS.font) || '30', 10),
    voice: localStorage.getItem(LS.voice) === '1',
    // what is open: {kind:'para'|'surah', id:n, scrollAyah:number|null}
    current: null,
    readAyahs: [],          // [[surah, ayah], ...] currently on the read screen
    doneParas: JSON.parse(localStorage.getItem(LS.read) || '{}'),
    bookmarks: JSON.parse(localStorage.getItem(LS.bookmarks) || '[]')
  };

  /* ---------------- helpers ---------------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function ayahText(s, a) {
    var ch = Q.chapters[s - 1];
    if (!ch || !ch.v[a - 1]) return ['', ''];
    return ch.v[a - 1];
  }
  function surahMeta(n) { return Q.surahs[n - 1]; }
  function paraMeta(n) { return Q.paras[n - 1]; }
  function bnNum(n) {
    var d = '০১২৩৪৫৬৭৮৯';
    return String(n).replace(/\d/g, function (c) { return d[+c]; });
  }
  var PLATFORM_DEBUG = /[?&]debug=1/.test(location.search);
  var toastTimer = null;
  function toast(msg) {
    var el = $('pToast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  /* ---------------- theme / font ---------------- */
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    document.documentElement.style.setProperty('--ar-size', state.font + 'px');
  }

  /* ---------------- routing ---------------- */
  var tracking = false;   // is the mic active (listen screen opened it)

  function show(view) {
    ['paras', 'surahs', 'read', 'listen'].forEach(function (v) {
      var el = $('view-' + v);
      if (el) el.classList.toggle('active', v === view);
    });
    document.querySelectorAll('.p-nav button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.nav === view);
    });
    // Leaving the LISTEN screen stops the microphone. It is deliberate: the
    // browser keeps the mic light on otherwise, and the user has no audio of
    // their own recording to fall back on.
    if (view !== 'listen') stopMic('view change → ' + view);
    window.scrollTo(0, 0);
  }

  /* ---------------- PARA list ---------------- */
  function renderParas() {
    var grid = $('paraGrid');
    grid.innerHTML = Q.paras.map(function (p) {
      var done = !!state.doneParas[p.n];
      var s1 = surahMeta(p.start[0]), s2 = surahMeta(p.end[0]);
      var span = s1.n === s2.n ? s1.bn : (s1.bn + ' → ' + s2.bn);
      return '<button class="para-card' + (done ? ' done' : '') + '" role="listitem" data-para="' + p.n + '">' +
        '<span class="pc-num">' + bnNum(p.n) + '</span>' +
        '<div class="pc-range">' + esc(s1.bn) + ' ' + bnNum(p.start[1]) +
        ' — ' + esc(s2.bn) + ' ' + bnNum(p.end[1]) + '</div>' +
        '<div class="pc-span">' + esc(span) + '</div>' +
        '</button>';
    }).join('');
    grid.querySelectorAll('[data-para]').forEach(function (b) {
      b.addEventListener('click', function () { openPara(+b.dataset.para); });
    });
  }

  /* ---------------- SURAH list ---------------- */
  function renderSurahs(filter) {
    var f = (filter || '').trim().toLowerCase();
    var rows = Q.surahs.filter(function (s) {
      if (!f) return true;
      return s.bn.toLowerCase().indexOf(f) > -1 ||
        s.ar.indexOf(f) > -1 ||
        String(s.n) === f;
    });
    $('surahList').innerHTML = rows.map(function (s) {
      return '<button class="surah-row" data-surah="' + s.n + '">' +
        '<span class="sr-num">' + bnNum(s.n) + '</span>' +
        '<span class="sr-body">' +
          '<span class="sr-bn">' + esc(s.bn) + '</span>' +
          '<span class="sr-meta">' + bnNum(s.ayahs) + ' আয়াত • পারা ' + bnNum(s.juz) +
            ' • পৃষ্ঠা ' + bnNum(s.page) + '</span>' +
        '</span>' +
        '<span class="sr-ar">' + esc(s.ar) + '</span></button>';
    }).join('') || '<p class="p-muted">কিছু পাওয়া যায়নি।</p>';
    $('surahList').querySelectorAll('[data-surah]').forEach(function (b) {
      b.addEventListener('click', function () { openSurah(+b.dataset.surah); });
    });
  }

  /* ---------------- opening a para / surah ---------------- */
  function openPara(n) {
    var p = paraMeta(n);
    if (!p) return;
    var refs = [];
    for (var s = p.start[0]; s <= p.end[0]; s++) {
      var from = s === p.start[0] ? p.start[1] : 1;
      var to = s === p.end[0] ? p.end[1] : surahMeta(s).ayahs;
      for (var a = from; a <= to; a++) refs.push([s, a]);
    }
    state.current = { kind: 'para', id: n, refs: refs };
    $('readTitle').textContent = 'পারা ' + bnNum(n);
    $('readSub').textContent = surahMeta(p.start[0]).bn + ' ' + bnNum(p.start[1]) +
      ' — ' + surahMeta(p.end[0]).bn + ' ' + bnNum(p.end[1]) +
      ' • ' + bnNum(refs.length) + ' আয়াত';
    state.doneParas[n] = true;
    localStorage.setItem(LS.read, JSON.stringify(state.doneParas));
    location.hash = '#/read';
    renderRead();
    show('read');
  }

  function openSurah(n) {
    var s = surahMeta(n);
    if (!s) return;
    var refs = [];
    for (var a = 1; a <= s.ayahs; a++) refs.push([n, a]);
    state.current = { kind: 'surah', id: n, refs: refs };
    $('readTitle').textContent = s.bn;
    $('readSub').textContent = s.ar + ' • ' + bnNum(s.ayahs) + ' আয়াত • পারা ' + bnNum(s.juz);
    location.hash = '#/read';
    renderRead();
    show('read');
  }

  /* ---------------- READ screen ---------------- */
  function renderRead() {
    var cur = state.current;
    if (!cur) return;
    var html = [];
    var lastSurah = 0;
    cur.refs.forEach(function (ref) {
      var s = ref[0], a = ref[1];
      if (s !== lastSurah) {
        var sm = surahMeta(s);
        html.push('<div class="surah-divider"><div class="sd-name">' + esc(sm.ar) + '</div>' +
          '<div class="sd-bn">' + esc(sm.bn) + ' • ' + bnNum(sm.ayahs) + ' আয়াত</div>' +
          '<div class="sd-rule"></div></div>');
        // Every surah opens with the basmala except at-Tawbah (9) and al-Fatiha,
        // which already contains it as ayah 1.
        if (s !== 1 && s !== 9) {
          html.push('<div class="bismillah">بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ</div>');
        }
        lastSurah = s;
      }
      var t = ayahText(s, a);
      var bm = isBookmarked(s, a);
      html.push('<article class="ayah-card" id="ay-' + s + '-' + a + '" data-ayah="' + s + ':' + a + '">' +
        '<div class="ayah-head">' +
          '<span class="ayah-badge">' + esc(surahMeta(s).bn) + ' • ' + bnNum(a) + '</span>' +
          '<span class="ayah-badges-right"></span>' +
        '</div>' +
        '<div class="ayah-ar" dir="rtl">' + esc(t[0]) + '</div>' +
        '<div class="ayah-bn">' + esc(t[1]) + '</div>' +
        '<div class="ayah-foot">' +
          '<button data-bm="' + s + ':' + a + '" class="' + (bm ? 'bookmarked' : '') + '">' +
            (bm ? '🔖 বুকমার্ক করা' : '🔖 বুকমার্ক') + '</button>' +
          '<button data-listen-this="' + s + ':' + a + '">🎤 এই আয়াত শুনে মিলান</button>' +
          '<button data-voice="' + s + ':' + a + '">🔊 শুনুন</button>' +
        '</div></article>');
    });
    var c = $('readContainer');
    c.innerHTML = html.join('');
    $('readProgress').textContent = bnNum(cur.refs.length) + ' আয়াত';

    c.querySelectorAll('[data-bm]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.dataset.bm.split(':').map(Number);
        toggleBookmark(p[0], p[1]);
        b.textContent = isBookmarked(p[0], p[1]) ? '🔖 বুকমার্ক করা' : '🔖 বুকমার্ক';
        b.classList.toggle('bookmarked', isBookmarked(p[0], p[1]));
      });
    });
    c.querySelectorAll('[data-listen-this]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.dataset.listenThis.split(':').map(Number);
        openListen(p[0], p[1]);
      });
    });
    c.querySelectorAll('[data-voice]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.dataset.voice.split(':').map(Number);
        speak(surahMeta(p[0]).bn);
      });
    });
    saveLast();
  }

  function isBookmarked(s, a) {
    return state.bookmarks.some(function (b) { return b.s === s && b.a === a; });
  }
  function toggleBookmark(s, a) {
    var i = state.bookmarks.findIndex(function (b) { return b.s === s && b.a === a; });
    if (i > -1) { state.bookmarks.splice(i, 1); toast('বুকমার্ক সরানো হয়েছে'); }
    else {
      state.bookmarks.push({ s: s, a: a, label: surahMeta(s).bn + ' • ' + bnNum(a) });
      toast('বুকমার্ক যোগ হয়েছে');
    }
    localStorage.setItem(LS.bookmarks, JSON.stringify(state.bookmarks));
  }
  function saveLast() {
    if (!state.current) return;
    localStorage.setItem(LS.last, JSON.stringify({
      kind: state.current.kind, id: state.current.id, at: Date.now()
    }));
  }

  function speak(text) {
    if (!window.speechSynthesis) { toast('এই ব্রাউজারে ভয়েস নেই'); return; }
    var u = new SpeechSynthesisUtterance(text);
    u.lang = 'bn-BD';
    u.rate = 0.92;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }

  /* ---------------- LISTEN screen ---------------- */
  // One tracker for the whole platform (same file as the main app).
  var tracker = null;
  var listenLineByWord = {};     // word index → DOM line
  var listenRefs = [];           // refs shown on the listen screen

  function openListen(surahNo, ayahNo) {
    // If nothing is open yet, use the last reading position.
    if (!surahNo) {
      var last = JSON.parse(localStorage.getItem(LS.last) || 'null');
      if (last) {
        var refs = last.kind === 'para'
          ? refsOfPara(last.id)
          : refsOfSurah(last.id);
        var first = refs[0];
        return openListen(first[0], first[1]);
      }
      surahNo = 1; ayahNo = 1;
    }
    // Listen to a window that starts at the chosen ayah and covers ~20 ayahs of
    // the same surah, so the reader is never forced to finish a whole para
    // before the screen reacts.
    var sm = surahMeta(surahNo);
    var refs = [];
    for (var a = ayahNo; a <= Math.min(sm.ayahs, ayahNo + 19); a++) refs.push([surahNo, a]);
    listenRefs = refs;

    $('listenTitle').textContent = sm.bn + ' • আয়াত ' + bnNum(ayahNo) +
      (refs.length > 1 ? '–' + bnNum(refs[refs.length - 1][1]) : '');
    $('listenSub').textContent = 'এখানে শুধু মাইক — অনুবাদ পাঠের স্ক্রিনে';
    renderListenLines();
    updateNow(0);
    listenKey = surahNo + ':' + ayahNo;
    // The URL has to follow, otherwise the next hashchange (back button, a nav
    // tap, a browser echo) re-routes to the reading screen and kills the mic
    // while the reader is mid-ayah. This was a real bug in testing.
    if (location.hash !== '#/listen') location.hash = '#/listen';
    show('listen');
  }

  function refsOfPara(n) {
    var p = paraMeta(n), out = [];
    for (var s = p.start[0]; s <= p.end[0]; s++) {
      var from = s === p.start[0] ? p.start[1] : 1;
      var to = s === p.end[0] ? p.end[1] : surahMeta(s).ayahs;
      for (var a = from; a <= to; a++) out.push([s, a]);
    }
    return out;
  }
  function refsOfSurah(n) {
    var out = [];
    for (var a = 1; a <= surahMeta(n).ayahs; a++) out.push([n, a]);
    return out;
  }

  function renderListenLines() {
    var html = listenRefs.map(function (ref, i) {
      var t = ayahText(ref[0], ref[1]);
      return '<button class="l-line" data-ref="' + ref[0] + ':' + ref[1] + '" data-i="' + i + '">' +
        '<span class="l-badge">' + esc(surahMeta(ref[0]).bn) + '<br>' + bnNum(ref[1]) + '</span>' +
        '<span>' + esc(t[0]) + '</span></button>';
    }).join('');
    $('listenLines').innerHTML = html;
    $('listenLines').querySelectorAll('[data-ref]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var r = btn.dataset.ref.split(':').map(Number);
        // Manual override: the reader knows better than the recogniser where
        // they are. Re-anchor the tracker from that ayah.
        var idx = (btn.dataset.i | 0);
        openListen(r[0], r[1]);
        toast('কার্সর বসানো হয়েছে: ' + surahMeta(r[0]).bn + ' ' + bnNum(r[1]));
        if (idx >= 0) window.__pendingAnchor = idx;
      });
    });
  }

  function buildTrackerIfNeeded() {
    if (tracker) return tracker;
    tracker = new window.QuranTracker({
      onStatus: function (st, msg) {
        $('listenStatus').textContent = msg;
        var b = $('listenMic');
        b.classList.toggle('listening', st === 'listening');
        b.textContent = st === 'listening' ? '⏹' : '🎤';
        // A recogniser that dies on its own (onend without a final result) is a
        // real state on Android; never keep showing "শুনছি…" for it.
        tracking = st === 'listening';
        $('listenHint').hidden = !(st === 'listening' && /শনাক্ত হচ্ছে না|শোনা যাচ্ছে না/.test(msg));
      },
      onAlign: function (res) {
        paintAlignment(res);
        $('lsMatched').textContent = bnNum(res.matched || 0);
        $('lsHeard').textContent = bnNum(res.heard || 0);
      },
      onProgress: function (p) {
        $('lsHeard').textContent = bnNum(p.heard || 0);
        $('lsLive').textContent = bnNum(p.interim || 0);
      },
      onTranscript: function () { /* the listen screen shows words, not a wall of text */ }
    });
    return tracker;
  }

  /* The tracker emits one target-word array for the whole page. On this screen
     each "line" is one ayah, so we need to know which ayah a word belongs to. */
  var listenKey = '';   // 'surah:ayah' currently on the listen screen
  var wordRef = [];     // word index → listenRefs index
  var wordText = [];

  function setListenTarget() {
    // Keep EVERY word, in order, exactly like the main app does. Filtering out
    // short words here broke alignment: 36:1 is "يس", the tracker then started
    // counting from 36:2 and green landed one ayah early. A word that is not
    // tracked is still a problem for a filter — it is a word the reader says.
    var words = [];
    wordRef = [];
    listenRefs.forEach(function (ref, i) {
      var t = ayahText(ref[0], ref[1]);
      window.QuranText.tokenizeSpoken(t[0]).forEach(function (c) {
        if (!c) return;
        words.push(c);
        wordRef.push(i);
      });
    });
    var tr = buildTrackerIfNeeded();
    if (PLATFORM_DEBUG) console.log('[platform] target words', words.length, words.slice(0, 5));
    tr.setTarget(words);
  }

  function paintAlignment(res) {
    var lines = $('listenLines').querySelectorAll('.l-line');
    var active = -1;
    lines.forEach(function (el, i) {
      el.classList.remove('current', 'match', 'past');
    });
    if (res.pos !== null && res.pos !== undefined && wordRef[res.pos] !== undefined) {
      active = wordRef[res.pos];
    } else if (res.matched > 0 && res.cls) {
      for (var k = res.cls.length - 1; k >= 0; k--) {
        if (res.cls[k] === 'match' && wordRef[k] !== undefined) { active = wordRef[k]; break; }
      }
    }
    // mark matched lines green, everything before the cursor as past
    var seen = {};
    (res.cls || []).forEach(function (c, wk) {
      if (c === 'match' && wordRef[wk] !== undefined) seen[wordRef[wk]] = true;
    });
    lines.forEach(function (el, i) {
      if (seen[i]) el.classList.add('match');
      else if (active > -1 && i < active) el.classList.add('past');
      if (i === active) el.classList.add('current');
    });
    if (active > -1) {
      updateNow(active);
      var el = lines[active];
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function updateNow(i) {
    var ref = listenRefs[i] || listenRefs[0];
    if (!ref) return;
    var t = ayahText(ref[0], ref[1]);
    $('listenNow').hidden = false;
    $('listenNowAr').textContent = t[0];
    $('listenNowBn').textContent = t[1];
    $('listenNowBn').style.direction = 'ltr';
  }

  function _logStack(tag) {
    if (!PLATFORM_DEBUG) return;
    console.log('[quran] ' + tag, (new Error()).stack.split('\n').slice(2, 6).join(' ⏎ '));
  }

  function _log() {
    if (PLATFORM_DEBUG && window.console) console.log.apply(console, ['[quran]'].concat([].slice.call(arguments)));
  }

  function startMic() {
    if (!tracker) buildTrackerIfNeeded();
    if (listenKey) setListenTarget();
    if (!tracker.supported) {
      $('listenStatus').textContent = 'এই ব্রাউজারে Speech Recognition নেই — Chrome Android ব্যবহার করুন।';
      $('listenHint').hidden = false;
      return;
    }
    var ok = window.confirm('শব্দ মেলানোর জন্য আপনার অডিও ব্রাউজারের স্পিচ-সেবাদাতার সার্ভারে পাঠানো হতে পারে। অ্যাপ অডিও সংরক্ষণ করে না। চালু করবেন?');
    if (!ok) return;
    tracking = true;
    tracker.start();
    startMaddMeter();
  }
  function stopMic(why) {
    _log('stopMic', why || '');
    if (PLATFORM_DEBUG && why !== 'back to reading') _logStack('who called stopMic');
    if (!tracking) return;
    tracking = false;
    if (tracker) tracker.stop();
    var b = $('listenMic');
    if (b) { b.classList.remove('listening'); b.textContent = '🎤'; }
    stopMaddMeter();
  }

  /* ---- madd length meter (separate from the recogniser, like the main app) ----
     It reads the microphone directly and reports the held-vowel length in
     harakat. This is a real DSP measurement; the trained classifier is shown
     only when it is confident, and it says loudly that the shipped checkpoint
     is synthetic. */
  var madd = null;
  function startMaddMeter() {
    if (madd || !window.QuranMadd) return;
    madd = new window.QuranMadd.MaddSession({
      onEvent: function (ev) {
        if (ev.harakat === null) return;
        $('lsMadd').textContent = ev.harakat.toFixed(1) + ' হরকত';
        var status = ev.status === 'close' ? 'ঠিক আছে' : (ev.status === 'short' ? 'ছোট' : 'বেশি');
        $('listenStatus').textContent = 'মদ্দ: ' + ev.harakat.toFixed(1) + ' হরকত — ' + status;
      },
      onReference: function (ms) { /* learned per reader, nothing to show */ }
    });
    madd.start().catch(function () { madd = null; });
  }
  function stopMaddMeter() {
    if (madd) { madd.stop(); madd = null; }
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    document.querySelectorAll('.p-nav button').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.dataset.nav;
        if (v === 'read') {
          if (!state.current) { show('paras'); return; }
          renderRead(); show('read');
        } else if (v === 'listen') {
          if (listenKey) { location.hash = '#/listen'; show('listen'); }
          else openListen();
        } else {
          if (v === 'surahs') renderSurahs($('surahSearch').value);
          show(v);
        }
        location.hash = '#/' + v;
      });
    });
    document.querySelectorAll('[data-back]').forEach(function (b) {
      b.addEventListener('click', function () {
        var inListen = $('view-listen').classList.contains('active');
        if (inListen && state.current) {
          // From listening back to the same passage — not to the para index.
          stopMic('back to reading');
          renderRead();
          show('read');
          location.hash = '#/read';
          return;
        }
        show('paras');
        location.hash = '#/paras';
      });
    });

    $('surahSearch').addEventListener('input', function (e) {
      renderSurahs(e.target.value);
    });

    $('readToListen').addEventListener('click', function () {
      if (!state.current) return;
      var first = state.current.refs[0];
      openListen(first[0], first[1]);
      location.hash = '#/listen';
    });
    $('listenToRead').addEventListener('click', function () {
      if (!state.current) { show('paras'); return; }
      renderRead(); show('read');
      location.hash = '#/read';
    });
    $('listenMic').addEventListener('click', function () {
      // Ask the tracker, not our own flag: a recogniser that ends by itself
      // (common on Android after a few seconds) leaves `tracking` stale, and
      // the button then "stops" a microphone that is already off.
      if (tracker && tracker.listening) stopMic();
      else startMic();
    });

    $('jumpAyahBtn').addEventListener('click', function () {
      var raw = window.prompt('আয়াত নম্বর লিখুন (যেমন ৩৬:২)', '');
      if (!raw) return;
      var m = raw.replace(/[০-৯]/g, function (d) { return '০১২৩৪৫৬৭৮৯'.indexOf(d); })
        .match(/^\s*(\d+)\s*[:.]\s*(\d+)\s*$/);
      if (!m) { toast('ফরম্যাট: সূরা:আয়াত — যেমন 36:2'); return; }
      var s = +m[1], a = +m[2];
      if (!surahMeta(s) || a < 1 || a > surahMeta(s).ayahs) { toast('এই আয়াত নেই'); return; }
      var onScreen = state.current.refs.some(function (r) { return r[0] === s && r[1] === a; });
      if (!onScreen) { openSurah(s); setTimeout(function () { scrollToAyah(s, a); }, 60); }
      else scrollToAyah(s, a);
    });

    $('settingsBtn').addEventListener('click', function () {
      var themeNow = state.theme === 'dark' ? 'লাইট' : 'ডার্ক';
      var size = window.prompt('আরবি ফন্টের আকার (২০–৫০)', String(state.font));
      if (size !== null) {
        var n = Math.max(20, Math.min(50, parseInt(size, 10) || state.font));
        state.font = n; localStorage.setItem(LS.font, String(n)); applyTheme();
      }
      if (window.confirm('থিম বদলে ' + themeNow + ' মোড করবেন?')) {
        state.theme = state.theme === 'dark' ? 'light' : 'dark';
        localStorage.setItem(LS.theme, state.theme); applyTheme();
      }
    });

    window.addEventListener('hashchange', route);
    window.addEventListener('pagehide', function () { if (tracking) stopMic(); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && tracking) stopMic();
    });
  }

  function scrollToAyah(s, a) {
    var el = $('ay-' + s + '-' + a);
    if (!el) return;
    document.querySelectorAll('.ayah-card.current').forEach(function (x) { x.classList.remove('current'); });
    el.classList.add('current');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function route() {
    var h = (location.hash || '#/paras').replace(/^#\/?/, '');
    if (h.indexOf('para/') === 0) { openPara(+h.split('/')[1]); return; }
    if (h.indexOf('surah/') === 0) { openSurah(+h.split('/')[1]); return; }
    if (h === 'read' && state.current) { renderRead(); show('read'); return; }
    if (h === 'listen') {
      if (listenKey || listenRefs.length) show('listen');
      else openListen();
      return;
    }
    if (h === 'surahs') { renderSurahs($('surahSearch').value); show('surahs'); return; }
    show('paras');
  }

  /* ---------------- boot ---------------- */
  applyTheme();
  renderParas();
  renderSurahs('');
  wire();

  var last = JSON.parse(localStorage.getItem(LS.last) || 'null');
  if (last) $('parasSummary').textContent =
    'শেষ পড়েছিলেন: ' + (last.kind === 'para' ? 'পারা ' + bnNum(last.id) : surahMeta(last.id).bn);

  route();
})();
