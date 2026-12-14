/* ============================================================
   AL QURAN KAREEM — app.js
   Main application: router, Quran reader, prayer times,
   qibla compass, microphone tracker UI wiring.
   APIs (all free, no key):
     Quran : https://api.alquran.cloud/v1  (quran-uthmani, bn.bengali,
             en.sahih, ar.alafasy)
     Prayer: https://api.aladhan.com/v1/timings
   ============================================================ */
(function () {
  'use strict';

  var QURAN_API = 'https://api.alquran.cloud/v1';
  var EDITIONS = 'quran-uthmani,bn.bengali,en.sahih,ar.alafasy';
  // Only tashkeel / Quranic marks are removed. Hamza forms are KEPT because
  // أ / إ / آ / ؤ / ئ change pronunciation and must count as a difference.
  var TRACKABLE_WORD = function (c) { return /^[\u0621-\u064A]+$/.test(c); };

  /* ---------------- State ---------------- */
  var state = {
    theme: localStorage.getItem('aqk-theme') || 'dark',
    fontSize: parseInt(localStorage.getItem('aqk-font') || '30', 10),
    lastReading: JSON.parse(localStorage.getItem('aqk-last') || 'null'),
    bookmarks: JSON.parse(localStorage.getItem('aqk-bookmarks') || '[]'),
    location: JSON.parse(localStorage.getItem('aqk-loc') || 'null'),
    prayerMethod: parseInt(localStorage.getItem('aqk-method') || '7', 10),
    school: parseInt(localStorage.getItem('aqk-school') || '1', 10), // 1 = Hanafi Asr
    notify: localStorage.getItem('aqk-notify') === '1',
    current: null,          // {type:'surah'|'page', id, title, sub, ayahs:[...]}
    surahList: [],
    timings: null,          // {Fajr:'05:12', ...}
    hijri: '',
    qiblaBearing: null,
    heading: 0,
    sensorOn: false
  };

  /* ---------------- Helpers ---------------- */
  function $(id) { return document.getElementById(id); }
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function fetchJSON(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      if (j.code !== 200) throw new Error(j.data || 'API error');
      return j.data;
    });
  }
  function save(key, val) { localStorage.setItem(key, JSON.stringify(val)); }

  /* ---------------- Theme ---------------- */
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    $('themeToggle').textContent = state.theme === 'dark' ? '☀️' : '🌙';
  }
  $('themeToggle').addEventListener('click', function () {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('aqk-theme', state.theme);
    applyTheme();
  });

  /* ---------------- Router ---------------- */
  function showView(name) {
    if (name !== 'reader' && tracker && tracker.listening) tracker.stop();
    document.querySelectorAll('.view').forEach(function (v) { v.classList.remove('active'); });
    $('view-' + name).classList.add('active');
    document.querySelectorAll('.bottom-nav button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.view === name);
    });
    window.scrollTo({ top: 0 });
    if (name === 'home') renderHome();
    if (name === 'quran') {
      if (!state.surahList.length) loadSurahList();
      renderParaList();          // paras are local, so this always works offline
    }
    if (name === 'qibla') updateQiblaUI();
  }
  document.querySelectorAll('.bottom-nav button').forEach(function (b) {
    b.addEventListener('click', function () { showView(b.dataset.view); });
  });
  document.querySelectorAll('[data-goto]').forEach(function (b) {
    b.addEventListener('click', function () { showView(b.dataset.goto); });
  });
  $('quickTracker').addEventListener('click', function () {
    if (state.current) { showView('reader'); }
    else { showView('quran'); toast('আগে একটি সূরা বা পৃষ্ঠা খুলুন, তারপর Tracker চালান'); }
  });

  /* ---------------- Home ---------------- */
  function renderHome() {
    // Last reading
    var lb = $('homeLastBody');
    if (state.lastReading) {
      var when = state.lastReading.at
        ? ' <span class="muted">• ' + new Date(state.lastReading.at).toLocaleString('bn-BD', { dateStyle: 'medium', timeStyle: 'short' }) + '</span>'
        : '';
      lb.innerHTML = '<b>' + state.lastReading.title + '</b>' + when + '<br>' +
        '<button class="mini-btn" id="resumeBtn" style="margin-top:8px">▶ এখান থেকে পড়ুন</button>';
      $('resumeBtn').addEventListener('click', function () {
        if (state.lastReading.type === 'surah') openSurah(state.lastReading.id);
        else if (state.lastReading.type === 'para') openPara(state.lastReading.id);
        else openPage(state.lastReading.id);
      });
    } else { lb.textContent = 'এখনো কিছু পড়া হয়নি।'; }

    // Bookmarks
    var hb = $('homeBookmarks');
    if (state.bookmarks.length) {
      hb.innerHTML = state.bookmarks.map(function (b, i) {
        return '<div class="bm-item"><span>' + b.label + '</span>' +
          '<button data-bm="' + i + '">খুলুন</button></div>';
      }).join('');
      hb.querySelectorAll('[data-bm]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var b = state.bookmarks[+btn.dataset.bm];
          openSurah(b.surah, b.ayah);
        });
      });
    } else { hb.textContent = 'কোনো বুকমার্ক নেই। রিডারে আয়াতের পাশে 🔖 চাপুন।'; }

    renderHomePrayer();
  }

  /* ---------------- Quran: surah list ---------------- */
  function loadSurahList() {
    var list = $('surahList');
    list.innerHTML = '<p class="muted center">লোড হচ্ছে…</p>';
    fetchJSON(QURAN_API + '/surah').then(function (data) {
      state.surahList = data;
      renderSurahList('');
    }).catch(function () {
      list.innerHTML = '<p class="muted center">সূরা তালিকা লোড হয়নি। ইন্টারনেট চেক করুন।</p>';
    });
  }
  function renderSurahList(q) {
    q = (q || '').trim().toLowerCase();
    var items = state.surahList.filter(function (s) {
      return !q || String(s.number) === q ||
        s.englishName.toLowerCase().indexOf(q) > -1 ||
        s.englishNameTranslation.toLowerCase().indexOf(q) > -1;
    });
    $('surahList').innerHTML = items.map(function (s) {
      return '<button class="surah-item" data-surah="' + s.number + '">' +
        '<span class="surah-num">' + s.number + '</span>' +
        '<span class="surah-meta"><span class="ar-name">' + s.name + '</span><br>' +
        '<span class="en-name">' + s.englishName + ' — ' + s.englishNameTranslation + '</span></span>' +
        '<span class="surah-count">' + s.numberOfAyahs + ' আয়াত</span></button>';
    }).join('') || '<p class="muted center">কোনো সূরা পাওয়া যায়নি।</p>';
    $('surahList').querySelectorAll('[data-surah]').forEach(function (b) {
      b.addEventListener('click', function () { openSurah(+b.dataset.surah); });
    });
  }
  $('quranSearch').addEventListener('input', function (e) { renderSurahList(e.target.value); });

  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () {
      document.querySelectorAll('.tab').forEach(function (x) { x.classList.remove('active'); });
      t.classList.add('active');
      var mode = t.dataset.mode;
      $('paraPane').hidden = mode !== 'para';
      $('surahPane').hidden = mode !== 'surah';
      $('pagePane').hidden = mode !== 'page';
      if (mode === 'para') renderParaList();
    });
  });

  /* ---------------- Paras (৩০) ---------------- */
  // Boundaries come from js/quran-structure.js, generated from quran-meta's
  // ayah→juz map. A hand-typed table here was wrong (para 19 at 25:1, para 30
  // at 24:1), so nothing in this file hard-codes a boundary.
  var STRUCT = window.QURAN_STRUCT || null;

  function surahBn(n) {
    var s = STRUCT && STRUCT.surahs[n - 1];
    return s ? s.bn : ('সূরা ' + n);
  }

  function paraRefs(p) {
    // [[surah, ayah], ...] covered by one para, in reading order
    var out = [];
    if (!STRUCT) return out;
    for (var s = p.start[0]; s <= p.end[0]; s++) {
      var from = s === p.start[0] ? p.start[1] : 1;
      var to = s === p.end[0] ? p.end[1] : STRUCT.surahs[s - 1].ayahs;
      for (var a = from; a <= to; a++) out.push([s, a]);
    }
    return out;
  }

  function paraOf(surahNo, ayahNo) {
    // which para a position belongs to (used by the reader subtitle)
    if (!STRUCT) return null;
    for (var i = 0; i < STRUCT.paras.length; i++) {
      var p = STRUCT.paras[i];
      var after = surahNo > p.start[0] || (surahNo === p.start[0] && ayahNo >= p.start[1]);
      var before = surahNo < p.end[0] || (surahNo === p.end[0] && ayahNo <= p.end[1]);
      if (after && before) return p.n;
    }
    return null;
  }

  function renderParaList() {
    var box = $('paraList');
    if (!STRUCT) {
      box.innerHTML = '<p class="muted center">পারা তথ্য লোড হয়নি (js/quran-structure.js)।</p>';
      return;
    }
    box.innerHTML = STRUCT.paras.map(function (p) {
      var n = paraRefs(p).length;
      return '<button class="para-item" data-para="' + p.n + '">' +
        '<span class="para-num">' + p.n + '</span>' +
        '<span class="para-meta">' +
          '<span class="para-range">' + surahBn(p.start[0]) + ' ' + p.start[1] +
            ' — ' + surahBn(p.end[0]) + ' ' + p.end[1] + '</span>' +
          '<span class="para-sub">' + surahBn(p.start[0]) + ' → ' + surahBn(p.end[0]) +
            ' • ' + n + ' আয়াত</span>' +
        '</span><span class="para-go">→</span></button>';
    }).join('');
    box.querySelectorAll('[data-para]').forEach(function (b) {
      b.addEventListener('click', function () { openPara(+b.dataset.para); });
    });
  }

  /* A whole para is fetched surah-block by surah-block: the API has no single
     call that returns four editions for a juz, and the existing reader already
     knows how to merge four editions for a surah. Blocks are fetched in
     parallel, then ordered, so a para across three surahs takes one round. */
  function openPara(n) {
    if (tracker && tracker.listening) tracker.stop();
    var p = STRUCT && STRUCT.paras[n - 1];
    if (!p) { toast('পারা পাওয়া যায়নি'); return; }
    scrollTarget = null;
    $('readerTitle').textContent = 'পারা ' + n;
    $('readerSub').textContent = 'লোড হচ্ছে…';
    showView('reader');

    var surahs = [];
    for (var s = p.start[0]; s <= p.end[0]; s++) surahs.push(s);
    var jobs = surahs.map(function (s) {
      return fetchJSON(QURAN_API + '/surah/' + s + '/editions/' + EDITIONS)
        .then(function (data) { return { surah: s, ayahs: mergeEditions(data) }; });
    });

    Promise.all(jobs).then(function (blocks) {
      var ayahs = [];
      blocks.forEach(function (b) {
        var from = b.surah === p.start[0] ? p.start[1] : 1;
        var to = b.surah === p.end[0] ? p.end[1] : STRUCT.surahs[b.surah - 1].ayahs;
        b.ayahs.forEach(function (a) {
          if (a.numberInSurah >= from && a.numberInSurah <= to) ayahs.push(a);
        });
      });
      if (!ayahs.length) throw new Error('empty para');
      state.current = {
        type: 'para', id: n,
        title: 'পারা ' + n,
        sub: surahBn(p.start[0]) + ' ' + p.start[1] + ' — ' + surahBn(p.end[0]) + ' ' + p.end[1] +
          ' • ' + ayahs.length + ' আয়াত',
        ayahs: ayahs
      };
      afterLoad();
    }).catch(function () { toast('পারা লোড হয়নি — ইন্টারনেট চেক করুন'); });
  }
  $('openPageBtn').addEventListener('click', function () {
    var p = parseInt($('pageInput').value, 10);
    if (p >= 1 && p <= 604) openPage(p);
    else toast('পৃষ্ঠা নম্বর ১–৬০৪ এর মধ্যে দিন');
  });

  /* ---------------- Reader ---------------- */
  var trackerWords = [];   // normalized target words, aligned with [data-w] spans
  var wordAyah = [];       // word index → ayah element index

  var scrollTarget = null;   // ayah number to scroll to after the surah renders

  function openSurah(n, ayah) {
    if (tracker && tracker.listening) tracker.stop();
    scrollTarget = ayah || null;
    $('readerTitle').textContent = 'লোড হচ্ছে…';
    $('readerSub').textContent = '';
    showView('reader');
    fetchJSON(QURAN_API + '/surah/' + n + '/editions/' + EDITIONS).then(function (data) {
      var ayahs = mergeEditions(data);
      var meta = state.surahList.find(function (s) { return s.number === n; });
      state.current = {
        type: 'surah', id: n,
        title: (meta ? meta.name + ' ' : '') + '(' + n + ')',
        sub: (meta ? meta.englishName + ' • ' + meta.numberOfAyahs + ' আয়াত' : '') +
          (paraOf(n, 1) ? ' • পারা ' + (n === 9 ? paraOf(n, 1) : paraOf(n, 1)) : ''),
        ayahs: ayahs
      };
      afterLoad();
    }).catch(function () { toast('সূরা লোড হয়নি — ইন্টারনেট চেক করুন'); });
  }

  function openPage(p) {
    if (tracker && tracker.listening) tracker.stop();
    scrollTarget = null;
    $('readerTitle').textContent = 'লোড হচ্ছে…';
    $('readerSub').textContent = '';
    showView('reader');
    Promise.all(EDITIONS.split(',').map(function (ed) {
      return fetchJSON(QURAN_API + '/page/' + p + '/' + ed);
    })).then(function (data) {
      var ayahs = mergeEditions(data, true);
      state.current = {
        type: 'page', id: p,
        title: 'পৃষ্ঠা ' + p,
        sub: 'মুসহাফ পৃষ্ঠা • ' + ayahs.length + ' আয়াত' +
          (ayahs.length ? ' • পারা ' + (paraOf(ayahs[0].surah, ayahs[0].numberInSurah) || '—') : ''),
        ayahs: ayahs
      };
      afterLoad();
    }).catch(function () { toast('পৃষ্ঠা লোড হয়নি — ইন্টারনেট চেক করুন'); });
  }

  // Merge 4 edition responses into one ayah list. Validates edition IDs
  // (API silently falls back to Arabic for unknown IDs — we guard against it).
  function mergeEditions(data, isPage) {
    var list = Array.isArray(data) ? data : data.ayahs;
    var byEdition = {};
    list.forEach(function (ed) { byEdition[ed.edition.identifier] = ed; });
    var ar = byEdition['quran-uthmani'];
    if (!ar || Object.keys(byEdition).length !== 4 || !['quran-uthmani','bn.bengali','en.sahih','ar.alafasy'].every(function(id) { return !!byEdition[id]; })) throw new Error('Edition missing or fallback');
    list.forEach(function(ed) {
      if (!Array.isArray(ed.ayahs) || ed.ayahs.length !== ar.ayahs.length || ed.ayahs.some(function(a, i) { return a.number !== ar.ayahs[i].number || a.numberInSurah !== ar.ayahs[i].numberInSurah; })) throw new Error('Ayah mismatch');
    });
    var bn = byEdition['bn.bengali'];
    var en = byEdition['en.sahih'];
    var au = byEdition['ar.alafasy'];
    return ar.ayahs.map(function (a, i) {
      return {
        surah: isPage ? a.surah.number : ar.number,
        // Both shapes must carry a name: surah responses put it on the edition
        // (`ar.name`), page responses on each ayah (`a.surah.name`). An
        // undefined name crashed the badge and silently blanked the whole page.
        surahName: isPage ? a.surah.name : (ar.name || state.surahList.reduce(function (f, x) {
          return f || (x.number === ar.number ? x.name : null);
        }, null) || ('سورة ' + ar.number)),
        numberInSurah: a.numberInSurah,
        page: a.page, juz: a.juz,
        arabic: a.text,
        bn: bn ? bn.ayahs[i].text : '',
        en: en ? en.ayahs[i].text : '',
        audio: au ? au.ayahs[i].audio : ''
      };
    });
  }

  function afterLoad() {
    $('readerTitle').textContent = state.current.title;
    $('readerSub').textContent = state.current.sub;
    state.lastReading = {
      type: state.current.type, id: state.current.id,
      title: state.current.title, at: Date.now()
    };
    save('aqk-last', state.lastReading);
    renderAyahs();
    updateReaderNav();
    $('ayahsContainer').querySelectorAll('.w').forEach(function (sp) {
      sp.classList.remove('match', 'uncertain', 'current');
    });
    tracker.setTarget(trackerWords);
    resetTrackerUI();
    if (scrollTarget && state.current.ayahs.length) {
      var sn = state.current.ayahs[0].surah;
      var target = $('ayahsContainer').querySelector('[data-ayah="' + sn + ':' + scrollTarget + '"]');
      scrollTarget = null;
      if (target) {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        target.classList.add('playing');
        setTimeout(function () { target.classList.remove('playing'); }, 2200);
        var firstSpan = target.querySelector('.w[data-w]');
        if (firstSpan) tracker.setPosition(+firstSpan.dataset.w);
      }
    }
  }

  function renderAyahs() {
    trackerWords = []; wordAyah = [];
    var html = state.current.ayahs.map(function (a, ai) {
      var wordsHtml = a.arabic.split(/\s+/).filter(Boolean).map(function (tok) {
        // Compare in the "spoken" form: tashkeel dropped, long vowels kept.
        var c = QuranText.spokenToken(tok);
        if (c && TRACKABLE_WORD(c)) {
          var idx = trackerWords.length;
          trackerWords.push(c); wordAyah.push(ai);
          return '<span class="w" data-w="' + idx + '">' + tok + '</span>';
        }
        return '<span class="w">' + tok + '</span>';
      }).join(' ');
      var bm = isBookmarked(a.surah, a.numberInSurah);
      return '<article class="ayah" data-ayah="' + a.surah + ':' + a.numberInSurah + '">' +
        '<div class="ayah-ar" dir="rtl">' + wordsHtml + '</div>' +
        (a.bn ? '<div class="ayah-trans">' + a.bn + '</div>' : '') +
        (a.en ? '<div class="ayah-trans en">' + a.en + '</div>' : '') +
        '<div class="ayah-foot">' +
          '<span class="ayah-badge">' + a.surahName.replace('سُورَةُ ', '') + ' : ' + a.numberInSurah + '</span>' +
          '<span class="ayah-actions">' +
            '<button data-play="' + ai + '">🔊 শুনুন</button>' +
            '<button data-bm="' + ai + '" class="' + (bm ? 'bookmarked' : '') + '">🔖</button>' +
          '</span></div></article>';
    }).join('');
    $('ayahsContainer').innerHTML = html;
    $('ayahsContainer').querySelectorAll('[data-play]').forEach(function (b) {
      b.addEventListener('click', function () { playAyah(+b.dataset.play); });
    });
    $('ayahsContainer').querySelectorAll('[data-bm]').forEach(function (b) {
      b.addEventListener('click', function () { toggleBookmark(+b.dataset.bm, b); });
    });
  }

  function updateReaderNav() {
    var c = state.current;
    $('prevBtn').disabled = c.id <= 1;
    $('nextBtn').disabled = c.type === 'surah' ? c.id >= 114 : c.id >= 604;
  }
  $('prevBtn').addEventListener('click', function () {
    var c = state.current; if (c.id > 1) {
      if (c.type === 'surah') openSurah(c.id - 1);
      else if (c.type === 'para') openPara(c.id - 1);
      else openPage(c.id - 1);
    }
  });
  $('nextBtn').addEventListener('click', function () {
    var c = state.current;
    if (c.type === 'surah' && c.id < 114) openSurah(c.id + 1);
    if (c.type === 'para' && c.id < 30) openPara(c.id + 1);
    if (c.type === 'page' && c.id < 604) openPage(c.id + 1);
  });
  $('readerBack').addEventListener('click', function () { showView('quran'); });

  /* Font size */
  function applyFont() {
    document.documentElement.style.setProperty('--ar-size', state.fontSize + 'px');
    $('fontSize').value = state.fontSize;
    $('fontSizeVal').textContent = state.fontSize;
  }
  $('fontSize').addEventListener('input', function (e) {
    state.fontSize = +e.target.value;
    localStorage.setItem('aqk-font', state.fontSize);
    applyFont();
  });

  /* Audio */
  var audioEl = new Audio();
  var playAllQueue = null, playAllIdx = 0;
  function playAyah(i) {
    var a = state.current.ayahs[i];
    if (!a.audio) { toast('এই আয়াতের অডিও পাওয়া যায়নি'); return; }
    document.querySelectorAll('.ayah').forEach(function (el) { el.classList.remove('playing'); });
    var el = $('ayahsContainer').children[i];
    if (el) el.classList.add('playing');
    audioEl.src = a.audio;
    audioEl.play().catch(function () { toast('অডিও চালানো যায়নি'); });
  }
  audioEl.addEventListener('ended', function () {
    if (playAllQueue) {
      playAllIdx++;
      if (playAllIdx < playAllQueue.length) playAyah(playAllQueue[playAllIdx]);
      else { playAllQueue = null; $('playAllBtn').textContent = '▶'; }
    }
  });
  $('playAllBtn').addEventListener('click', function () {
    if (playAllQueue) { playAllQueue = null; audioEl.pause(); $('playAllBtn').textContent = '▶'; return; }
    playAllQueue = state.current.ayahs.map(function (_, i) { return i; });
    playAllIdx = 0;
    $('playAllBtn').textContent = '⏸';
    playAyah(0);
  });

  /* Bookmarks */
  function isBookmarked(surah, ayah) {
    return state.bookmarks.some(function (b) { return b.surah === surah && b.ayah === ayah; });
  }
  function toggleBookmark(i, btn) {
    var a = state.current.ayahs[i];
    var ix = state.bookmarks.findIndex(function (b) { return b.surah === a.surah && b.ayah === a.numberInSurah; });
    if (ix > -1) { state.bookmarks.splice(ix, 1); btn.classList.remove('bookmarked'); toast('বুকমার্ক সরানো হয়েছে'); }
    else {
      state.bookmarks.push({ surah: a.surah, ayah: a.numberInSurah, label: a.surahName + ' — আয়াত ' + a.numberInSurah });
      btn.classList.add('bookmarked'); toast('বুকমার্ক যোগ হয়েছে');
    }
    save('aqk-bookmarks', state.bookmarks);
  }

  /* ---------------- Microphone Tracker UI ---------------- */
  var tracker = new QuranTracker({
    onStatus: function (st, msg) {
      $('trackerStatus').textContent = msg;
      var btn = $('micBtn');
      btn.classList.toggle('listening', st === 'listening');
      btn.textContent = st === 'listening' ? '⏹' : '🎤';
      // A "listening but nothing recognised" state is a device/browser issue,
      // not a recitation issue — surface the help box instead of a silent page.
      var stalled = st === 'listening' && /শনাক্ত হচ্ছে না|শোনা যাচ্ছে না/.test(msg);
      $('trackerHint').hidden = !stalled;
      if (stalled && $('transcriptPanel').hidden) $('transcriptPanel').hidden = false;
      if (st === 'error') { toast(msg); $('trackerHint').hidden = false; }
    },
    onAlign: function (res) {
      var spans = $('ayahsContainer').querySelectorAll('.w[data-w]');

      // cls[] comes from the local-window alignment:
      //   'match'     → recognizer matched this Quran word  → green
      //   'uncertain' → word covered by an unmatched/other recognised word
      //   'pending'   → not reached yet → stays neutral
      // A mismatch is NEVER shown as an error; speech output is not proof.
      var current = res.pos;
      if (current === null || current === undefined) current = -1;

      for (var i = 0; i < spans.length; i++) {
        var c = res.cls[i] || 'pending';
        var cls = spans[i].classList;
        cls.remove('uncertain');
        // Green is sticky within the session: alignment only looks at a local
        // window, so returning green for words outside it would flicker.
        if (c === 'match' || cls.contains('match')) {
          cls.add('match');
        } else if (c === 'uncertain') {
          cls.add('uncertain');
        }
        cls.remove('current');
      }
      var nextSpan = current >= 0 ? spans[current] : null;
      if (nextSpan) nextSpan.classList.add('current');

      var readingAyah = -1;
      if (nextSpan) readingAyah = wordAyah[+nextSpan.dataset.w];
      else if (res.matched > 0) {
        var lastMatch = res.cls.lastIndexOf('match');
        if (lastMatch > -1) readingAyah = wordAyah[lastMatch];
      }
      document.querySelectorAll('.ayah').forEach(function (el, i) {
        el.classList.toggle('reading', i === readingAyah);
      });
      if (readingAyah > -1 && readingAyah !== tracker._lastAyah) {
        tracker._lastAyah = readingAyah;
        var ayahEl = $('ayahsContainer').children[readingAyah];
        if (ayahEl) ayahEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }

      // Numbers we can honestly report: words heard, Quran words matched.
      setText('stHeard', res.heard || 0);
      setText('stMatched', res.matched || 0);
      setText('stAcc', 'যাচাই হয়নি');
      $('extraWords').textContent = res.extra.length
        ? 'অতিরিক্ত/অমিল শোনা শব্দ: ' + res.extra.join(' ') : '';
      if (!res.accepted && res.heard > 0) {
        $('trackerStatus').textContent =
          res.matched === 0
            ? 'শোনা ' + res.heard + ' শব্দের সঙ্গে স্ক্রিনের কোনো শব্দ মেলেনি — আয়াতের শুরু থেকে পড়ুন, ' +
              'নাকি অন্য সূরা/পৃষ্ঠা পড়ছেন দেখুন।'
            : 'শব্দ শুনছি, কিন্তু এই আয়াতের সঙ্গে পুরোপুরি মিলছে না — আয়াতের শুরুর দিক থেকে পড়ুন ' +
              'বা 🔖 বুকমার্ক দিয়ে জায়গা ঠিক করুন।';
        $('trackerHint').hidden = false;
      }
    },
    onProgress: function (p) {
      // Live counter: the recogniser heard this many words (final ones only).
      setText('stHeard', p.heard || 0);
      setText('stLive', p.interim || 0);
    },
    onTranscript: function (all, finalText) {
      $('transcriptText').textContent = all || '—';
      if (!$('transcriptPanel').hidden) $('transcriptPanel').hidden = false;
    }
  });

  function setText(id, val) {
    var el = $(id);
    if (el) el.textContent = val;
  }

  function resetTrackerUI() {
    tracker._lastAyah = -1;
    setText('stHeard', 0); setText('stLive', 0); setText('stMatched', 0); setText('stAcc', 'যাচাই হয়নি');
    $('trackerHint').hidden = true;
    $('transcriptText').textContent = '—'; $('extraWords').textContent = '';
    if (!tracker.supported) {
      $('micBtn').disabled = true;
      $('trackerStatus').textContent = 'এই ব্রাউজারে Speech Recognition নেই — Chrome Android ব্যবহার করুন';
    }
  }

  $('micBtn').addEventListener('click', function () {
    if (tracker.listening) tracker.stop();
    else if (window.confirm('শব্দ মেলানোর জন্য আপনার অডিও ব্রাউজারের স্পিচ-সেবাদাতার সার্ভারে পাঠানো হতে পারে। অ্যাপ অডিও সংরক্ষণ করে না। চালু করবেন?')) tracker.start();
  });
  $('transcriptToggle').addEventListener('click', function () {
    $('transcriptPanel').hidden = !$('transcriptPanel').hidden;
  });

  /* ---------------- Location ---------------- */
  function getLocation() {
    if (!navigator.geolocation) { toast('এই ডিভাইসে Geolocation নেই'); return; }
    $('locStatus').textContent = 'লোকেশন খোঁজা হচ্ছে…';
    navigator.geolocation.getCurrentPosition(function (pos) {
      state.location = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      save('aqk-loc', state.location);
      $('locStatus').textContent = 'লোকেশন: ' + state.location.lat.toFixed(4) + ', ' + state.location.lng.toFixed(4);
      loadPrayerTimes();
      updateQiblaUI();
      toast('লোকেশন পাওয়া গেছে');
    }, function () {
      $('locStatus').textContent = 'লোকেশন পাওয়া যায়নি — অনুমতি দিন বা আবার চেষ্টা করুন।';
    }, { timeout: 10000 });
  }
  $('getLocBtn').addEventListener('click', getLocation);

  /* ---------------- Prayer times ---------------- */
  var PRAYERS = [
    { key: 'Fajr', bn: 'ফজর' }, { key: 'Sunrise', bn: 'সূর্যোদয়' },
    { key: 'Dhuhr', bn: 'যোহর' }, { key: 'Asr', bn: 'আসর' },
    { key: 'Maghrib', bn: 'মাগরিব' }, { key: 'Isha', bn: 'এশা' }
  ];
  var MAIN_PRAYERS = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
  var notified = {};

  function loadPrayerTimes() {
    if (!state.location) return;
    var url = 'https://api.aladhan.com/v1/timings?latitude=' + state.location.lat +
      '&longitude=' + state.location.lng + '&method=' + state.prayerMethod +
      '&school=' + state.school;
    fetch(url).then(function (r) { return r.json(); }).then(function (j) {
      if (j.code !== 200) throw new Error('prayer api');
      state.timings = j.data.timings;
      var h = j.data.date.hijri;
      state.hijri = h.day + ' ' + h.month.en + ' ' + h.year + ' হিজরি';
      renderTimings();
      tickCountdown();
    }).catch(function () {
      $('locStatus').textContent = 'নামাজের সময় লোড হয়নি — ইন্টারনেট চেক করুন।';
    });
  }

  function prayerDate(hhmm) {
    var p = hhmm.split(':');
    var d = new Date(); d.setHours(+p[0], +p[1], 0, 0);
    return d;
  }
  function nextPrayer() {
    if (!state.timings) return null;
    var now = new Date();
    for (var i = 0; i < MAIN_PRAYERS.length; i++) {
      var d = prayerDate(state.timings[MAIN_PRAYERS[i]]);
      if (d > now) return { key: MAIN_PRAYERS[i], date: d };
    }
    var f = prayerDate(state.timings.Fajr); f.setDate(f.getDate() + 1);
    return { key: 'Fajr', date: f };
  }
  function bnPrayerName(key) {
    var p = PRAYERS.find(function (x) { return x.key === key; });
    return p ? p.bn : key;
  }

  function renderTimings() {
    var np = nextPrayer();
    $('timingsList').innerHTML = PRAYERS.map(function (p) {
      var isNext = np && np.key === p.key;
      return '<div class="timing-row' + (isNext ? ' next' : '') + '">' +
        '<span class="t-name">' + p.bn + (isNext ? ' ⏭' : '') + '</span>' +
        '<span class="t-time">' + state.timings[p.key] + '</span></div>';
    }).join('');
    $('hijriDate').textContent = state.hijri;
    renderHomePrayer();
  }

  function tickCountdown() {
    var np = nextPrayer();
    if (!np) return;
    var diff = Math.max(0, np.date - new Date());
    var h = Math.floor(diff / 3600000), m = Math.floor(diff % 3600000 / 60000), s = Math.floor(diff % 60000 / 1000);
    $('countdown').textContent =
      String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    $('nextPrayerName').textContent = bnPrayerName(np.key);
    // Notification check
    if (state.notify && 'Notification' in window && Notification.permission === 'granted') {
      var tag = np.key + np.date.toDateString();
      if (diff < 60000 && !notified[tag]) {
        notified[tag] = true;
        new Notification('🕌 ' + bnPrayerName(np.key) + ' এর সময় হয়েছে', { body: 'নামাজের সময় হয়েছে।' });
      }
    }
  }
  setInterval(tickCountdown, 1000);

  function renderHomePrayer() {
    var el = $('homePrayerBody');
    if (!state.timings) { el.textContent = 'লোকেশন দেওয়ার পর এখানে দেখাবে…'; return; }
    var np = nextPrayer();
    el.innerHTML = '<b>' + bnPrayerName(np.key) + '</b> — ' +
      state.timings[np.key] + ' <span class="muted">(' + state.hijri + ')</span>';
  }

  $('schoolSelect').value = String(state.school);
  $('schoolSelect').addEventListener('change', function (e) {
    state.school = +e.target.value;
    localStorage.setItem('aqk-school', state.school);
    loadPrayerTimes();
  });
  $('methodSelect').value = String(state.prayerMethod);
  $('methodSelect').addEventListener('change', function (e) {
    state.prayerMethod = +e.target.value;
    localStorage.setItem('aqk-method', state.prayerMethod);
    loadPrayerTimes();
  });
  $('notifyToggle').checked = state.notify;
  $('notifyToggle').addEventListener('change', function (e) {
    state.notify = e.target.checked;
    localStorage.setItem('aqk-notify', state.notify ? '1' : '0');
    if (state.notify && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  });

  /* ---------------- Qibla compass ---------------- */
  var KAABA = { lat: 21.422487, lng: 39.826206 };
  function toRad(d) { return d * Math.PI / 180; }
  function qiblaBearing(lat, lng) {
    var phi1 = toRad(lat), phi2 = toRad(KAABA.lat), dl = toRad(KAABA.lng - lng);
    var y = Math.sin(dl) * Math.cos(phi2);
    var x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dl);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function haversine(lat1, lng1, lat2, lng2) {
    var R = 6371, dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
    var a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function updateQiblaUI() {
    if (!state.location) {
      $('qiblaBearing').textContent = '—';
      $('qiblaDist').textContent = '—';
      return;
    }
    state.qiblaBearing = qiblaBearing(state.location.lat, state.location.lng);
    $('qiblaBearing').textContent = state.qiblaBearing.toFixed(1);
    $('qiblaDist').textContent = haversine(state.location.lat, state.location.lng, KAABA.lat, KAABA.lng).toFixed(0);
    $('kaabaArm').style.transform = 'rotate(' + state.qiblaBearing + 'deg)';
  }

  function setHeading(h) {
    state.heading = ((h % 360) + 360) % 360;
    $('dial').style.transform = 'rotate(' + (-state.heading) + 'deg)';
    $('headingReadout').textContent = state.heading.toFixed(0);
  }

  function onOrientation(e) {
    var h = (typeof e.webkitCompassHeading === 'number') ? e.webkitCompassHeading : (360 - (e.alpha || 0));
    // Smooth (shortest-path lerp)
    var diff = ((h - state.heading + 540) % 360) - 180;
    setHeading(state.heading + diff * 0.15);
  }

  $('compassPermBtn').addEventListener('click', function () {
    var start = function () {
      window.addEventListener('deviceorientation', onOrientation);
      state.sensorOn = true;
      $('compassPermBtn').textContent = '🧭 সেন্সর চালু আছে';
      toast('কম্পাস সেন্সর চালু হয়েছে');
    };
    if (typeof DeviceOrientationEvent !== 'undefined' &&
        typeof DeviceOrientationEvent.requestPermission === 'function') {
      DeviceOrientationEvent.requestPermission().then(function (r) {
        if (r === 'granted') start(); else toast('সেন্সর অনুমতি দেওয়া হয়নি');
      }).catch(function () { toast('সেন্সর অনুমতি দেওয়া হয়নি'); });
    } else { start(); }
  });
  $('manualHeading').addEventListener('input', function (e) { setHeading(+e.target.value); });

  window.addEventListener('pagehide', function () { if (tracker.listening) tracker.stop(); });

  /* ---------------- Init ---------------- */
  applyTheme();
  applyFont();
  if (state.location) {
    $('locStatus').textContent = 'লোকেশন: ' + state.location.lat.toFixed(4) + ', ' + state.location.lng.toFixed(4);
    loadPrayerTimes();
    updateQiblaUI();
  }
  resetTrackerUI();
  renderHome();
})();
