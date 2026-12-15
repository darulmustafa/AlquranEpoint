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
  var steAdapter = null;
  var steModelReady = false;
  var steBusy = false;
  var steDisabledBeforeTake = [];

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
    if (steBusy && name !== 'reader') { toast('মডেলের take শেষ হওয়া পর্যন্ত এই পাঠেই থাকুন'); return; }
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
    if (steBusy) { toast('মডেলের take শেষ হওয়া পর্যন্ত অপেক্ষা করুন'); return; }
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
      var pages = pagesForPara(n);
      state.current = {
        type: 'para', id: n,
        title: 'পারা ' + n,
        sub: surahBn(p.start[0]) + ' ' + p.start[1] + ' — ' + surahBn(p.end[0]) + ' ' + p.end[1] +
          ' • ' + ayahs.length + ' আয়াত • ' + pages.length + ' পৃষ্ঠা',
        ayahs: ayahs, pages: pages
      };
      afterLoad();
    }).catch(function () {
      // The para text also needs the network (for translation), but the
      // mushaf PAGE itself is local — so never leave the reader empty.
      var pages = pagesForPara(n);
      state.current = {
        type: 'para', id: n, title: 'পারা ' + n,
        sub: pages.length + ' পৃষ্ঠা (মুসহাফ — ইন্টারনেট ছাড়াই)',
        ayahs: [], pages: pages
      };
      afterLoad();
      toast('অনুবাদ লোড হয়নি — মুসহাফ পৃষ্ঠা দেখানো হচ্ছে');
    });
  }
  $('openPageBtn').addEventListener('click', function () {
    var p = parseInt($('pageInput').value, 10);
    if (p >= 1 && p <= 604) openPage(p);
    else toast('পৃষ্ঠা নম্বর ১–৬০৪ এর মধ্যে দিন');
  });

  /* ---------------- Reader ---------------- */
  var trackerWords = [];         // normalized target words, aligned with [data-w] spans
  var trackerTargetWords = [];   // frozen copy of the same, used to bound [data-w]
  var wordAyah = [];       // word index → ayah element index

  var scrollTarget = null;   // ayah number to scroll to after the surah renders

  function openSurah(n, ayah) {
    if (steBusy) { toast('মডেলের take শেষ হওয়া পর্যন্ত অপেক্ষা করুন'); return; }
    if (tracker && tracker.listening) tracker.stop();
    scrollTarget = ayah || null;
    $('readerTitle').textContent = 'লোড হচ্ছে…';
    $('readerSub').textContent = '';
    showView('reader');
    fetchJSON(QURAN_API + '/surah/' + n + '/editions/' + EDITIONS).then(function (data) {
      var ayahs = mergeEditions(data);
      var meta = state.surahList.find(function (s) { return s.number === n; });
      var struct = STRUCT && STRUCT.surahs[n - 1];
      var pages = [];
      if (struct) {
        var first = pageOf(n, 1), last = pageOf(n, struct.ayahs);
        if (first !== null && last !== null) {
          for (var pg = first; pg <= last; pg++) pages.push(pg);
        }
      }
      state.current = {
        type: 'surah', id: n,
        title: (meta ? meta.name + ' ' : '') + '(' + n + ')',
        sub: (meta ? meta.englishName + ' • ' + meta.numberOfAyahs + ' আয়াত' : '') +
          (paraOf(n, 1) ? ' • পারা ' + paraOf(n, 1) : '') +
          (pages.length ? ' • ' + pages.length + ' পৃষ্ঠা' : ''),
        ayahs: ayahs, pages: pages
      };
      afterLoad();
    }).catch(function () { toast('সূরা লোড হয়নি — ইন্টারনেট চেক করুন'); });
  }

  function openPage(p) {
    if (steBusy) { toast('মডেলের take শেষ হওয়া পর্যন্ত অপেক্ষা করুন'); return; }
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

  /* The reader has two modes and only ONE of them may show a microphone:
       - সূরা / পৃষ্ঠা : ayah cards with translation. The user's instruction was
         explicit — no audio tracker here.
       - পারা          : mushaf-page layout, where the tracker lives.
     Everything else about the reader (bookmarks, audio, nav) stays shared. */
  function syncReaderChrome() {
    var isPara = state.current && state.current.type === 'para';
    var bar = $('trackerBar');
    if (bar) bar.hidden = !isPara;
    if (!isPara && tracker && tracker.listening) tracker.stop();
    var fontRow = document.querySelector('.font-row');
    // A mushaf page's type size is fixed by the page itself (see fitMushaf),
    // so a size slider there would only lie. It belongs to the card view.
    if (fontRow) fontRow.hidden = !(state.current && state.current.type === 'page');
    var card = document.getElementById('audioAnalysis');
    if (card) card.hidden = false;              // signal test stays available
  }

  /* ---------------- Mushaf page rendering (পারা tab) ----------------
     The user's instruction: para reading must look like a mushaf PAGE, and that
     is where the microphone tracker belongs. So a para is drawn as the real
     604-page Madinah layout — 15 lines per page, line breaks where the printed
     mushaf breaks them — using data from quran-qcf4 (MIT code, KFGQPC QCF4
     Uthman Taha fonts bundled locally).

     Every word keeps its verse_key, which is what makes highlighting possible
     AT ALL: the tracker matches spoken words, and this maps a matched word back
     to the span on the page. Without verse-keyed words a page could be pretty
     but never follow a recitation. */

  var pageCache = {};      // page number → parsed page JSON
  var pageFontsWanted = {}; // font family → true

  /* Word shards: data/quran/index/words-NNN.js holds the spoken words of 9
     pages each (see tools/build_page_shards.mjs). The tracker needs a whole
     para of words before the reader starts; waiting for 20 page JSONs to load
     would leave the microphone dead for seconds. A shard is a plain <script>,
     so it works from file:// as well — no fetch, no CORS. */
  var shardCache = {};
  var SHARDS_PER_BUNDLE = 9;

  function loadWordShard(shardNo) {
    if (shardCache[shardNo]) return Promise.resolve(shardCache[shardNo]);
    var name = String(shardNo).padStart(3, '0');
    return new Promise(function (resolve) {
      var finish = function () {
        var data = window['QURAN_WORDS_' + name];
        shardCache[shardNo] = data || { pages: [] };
        resolve(shardCache[shardNo]);
      };
      if (window['QURAN_WORDS_' + name]) return finish();
      var base = location.href.replace(/[^/]*$/, '');
      var el = document.createElement('script');
      el.src = base + 'data/quran/index/words-' + name + '.js';
      el.onload = finish;
      // A missing shard must not break the page: the page JSON still has the
      // words, they just arrive later (see buildTrackerTarget).
      el.onerror = function () { shardCache[shardNo] = { pages: [] }; resolve(shardCache[shardNo]); };
      document.head.appendChild(el);
    });
  }

  function loadPageJSON(n) {
    if (pageCache[n]) return Promise.resolve(pageCache[n]);
    var base = location.href.replace(/[^/]*$/, '');
    return fetch(base + 'data/quran/pages/' + String(n).padStart(3, '0') + '.json')
      .then(function (r) {
        if (!r.ok) throw new Error('page ' + n);
        return r.json();
      }).then(function (j) { pageCache[n] = j; return j; });
  }

  /* Did the browser put the first printed word on the RIGHT? If not, reverse
     the words of that line. Runs after layout, and only once per line. */
  function ensureRtlOrder(container) {
    var lines = container.querySelectorAll('.mp-line');
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var span = line.querySelector('.mp-linespan');
      if (!span || line.classList.contains('mp-rtl-checked')) continue;
      var kids = span.children;
      if (kids.length < 2) { line.classList.add('mp-rtl-checked'); continue; }
      var first = kids[0].getBoundingClientRect();
      var last = kids[kids.length - 1].getBoundingClientRect();
      // A hidden or unmeasured line proves nothing; leave it for the next pass.
      if (!first.width || !last.width) continue;
      if (first.left <= last.left) {
        for (var k = kids.length - 1; k >= 0; k--) span.appendChild(kids[k]);
        line.classList.add('mp-rtl-fixed');
      }
      line.classList.add('mp-rtl-checked');
    }
  }

  /* QCF4 sets a printed word as ONE glyph in the Private Use Area, and those
     codepoints are bidi class L (left-to-right, like Latin). Put two of them
     side by side inside a single RTL run and the browser lays the words out
     left-to-right — the whole page reads backwards. That is the bug the reader
     saw: "শব্দ গুলো বাম পাশ থেকে যাইতেছে".
     A Unicode isolate gives every printed word its own direction context, so a
     glyph can never be reordered against its neighbours. Crucially the isolate
     is per WORD, not per line: inside one isolate a single L glyph is drawn
     in normal (LTR) glyph order, which is what these ligatures are designed
     for. Isolating the whole line would flip each glyph's own internals. */
  function isolate(glyph) {
    return '\u2066' + glyph + '\u2069';
  }

  /* The printed basmalah is a single calligraphic ligature (U+F8D7) that every
     QCF4 page font carries — not four separate words. Drawing it from the real
     text in the band font is what produced "الرمن" on screen. */
  var QBSML_BASMALAH = isolate('\uF8D7');

  function escAttr(t) {
    return String(t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function ensureFont(family) {
    if (!family || pageFontsWanted[family]) return;
    pageFontsWanted[family] = true;
    // Absolute URL: a relative one inside an injected <style> resolves against
    // the document, which breaks the moment the app is served from a sub-path
    // (GitHub Pages serves /AlquranEpoint/). Same trap as the API base URL.
    var base = location.href.replace(/[^/]*$/, '');
    var st = document.createElement('style');
    st.textContent = '@font-face{font-family:"' + family + '";src:url("' + base +
      'data/quran/fonts/' + family + '_W.woff2") format("woff2");font-display:swap;}';
    document.head.appendChild(st);
  }

  /* Which printed page does a surah:ayah sit on? From the generated index —
     never guessed, because a wrong page number is a wrong mushaf. */
  function pageOf(surahNo, ayahNo) {
    var idx = window.QURAN_PAGE_INDEX;
    if (!idx) return null;
    var a = idx[surahNo + ':' + ayahNo];
    return a === undefined ? null : a;
  }

  function pagesForPara(n) {
    var p = STRUCT && STRUCT.paras[n - 1];
    if (!p) return [];
    var first = pageOf(p.start[0], p.start[1]);
    var last = pageOf(p.end[0], p.end[1]);
    if (first === null || last === null) return [];
    var out = [];
    for (var i = first; i <= last; i++) out.push(i);
    return out;
  }

  var paraPageCache = {};

  function renderParaPages() { return renderMushafPages('para'); }

  function renderMushafPages(mode) {
    var n = state.current.id;
    var pages = state.current.pages || (mode === 'para' ? pagesForPara(n) : []);
    var container = $('ayahsContainer');
    container.innerHTML = '<p class="muted center">মুসহাফ পৃষ্ঠা লোড হচ্ছে…</p>';
    if (!pages.length) {
      container.innerHTML = '<p class="muted center">পৃষ্ঠা তথ্য লোড হয়নি।</p>';
      return Promise.resolve();
    }
    return Promise.all(pages.map(loadPageJSON)).then(function (pageData) {
      return buildTrackerTarget(pages, mode).then(function () {
        return paintMushafPages(pageData, mode, pages);
      });
    });
  }

  /* Build the tracker's target from the WORD SHARDS, in printed order.
     Only words on a rendered page are trackable — the para's last page may be
     cut short, so the shard's tail is dropped by verse key. */
  function buildTrackerTarget(pages, mode) {
    if (mode !== 'para' || !pages.length) return Promise.resolve();
    var firstShard = Math.floor((pages[0] - 1) / SHARDS_PER_BUNDLE);
    var lastShard = Math.floor((pages[pages.length - 1] - 1) / SHARDS_PER_BUNDLE);
    var wanted = {};
    pages.forEach(function (p) { wanted[p] = true; });
    var loads = [];
    for (var s = firstShard; s <= lastShard; s++) loads.push(loadWordShard(s));
    return Promise.all(loads).then(function (bundles) {
      for (var b = 0; b < bundles.length; b++) {
        var shardPages = bundles[b].pages || [];
        for (var i = 0; i < shardPages.length; i++) {
          var pageNo = (firstShard + b) * SHARDS_PER_BUNDLE + i + 1;
          if (!wanted[pageNo]) continue;
          var words = shardPages[i];
          for (var j = 0; j < words.length; j++) {
            var spoken = QuranText.spokenToken(words[j][0] || '');
            if (!spoken) continue;      // a footnote marker is printed, not read
            trackerWords.push(spoken);
            wordAyah.push(0);
          }
        }
      }
      trackerTargetWords = trackerWords.slice();
    });
  }

  function paintMushafPages(pageData, mode, pages) {
      var container = $('ayahsContainer');
      var html = [];
      var wordIndex = 0;
      pageData.forEach(function (pg) {
        ensureFont(pg.font);
        // The surah band / basmalah have their own face. Without this the band
        // was drawn from a font nobody had loaded — the hollow box the user saw
        // on page 1.
        ensureFont('QCF4_QBSML');
        html.push('<section class="mushaf-page" data-page="' + pg.page +
          '" data-font="' + pg.font + '">');
        html.push('<div class="mp-head"><span class="mp-name">' +
          (pg.surahs && pg.surahs.length ? arabicSurahName(pg.surahs[0].id) : '') +
          '</span><span class="mp-num">' + pg.page + '</span></div>');
        html.push('<div class="mp-body" style="--mp-lines:' + pg.lines.length + '">');
        pg.lines.forEach(function (line) {
          var cls = 'mp-line';
          if (line.words.length && line.words[0].type === 'quarter') cls += ' mp-quarter';
          var inner = line.words.map(function (w) {
            var txt = w.char || '';

            if (w.type === 'end') {
              return '<span class="mp-end" data-vk="' + w.verse_key + '">' +
                isolate(txt) + '</span>';
            }
            if (w.type === 'quarter') {
              return '<span class="mp-quarter-mark">' + txt + '</span>';
            }
            // upstream spells the surah heading both ways; both are a band
            if (w.type === 'surah' || w.type === 'surah_header') {
              return '<span class="mp-surah-band" data-text="' + escAttr(w.text || '') + '">' +
                isolate(txt) + '</span>';
            }
            if (w.type === 'bismillah') {
              // The printed basmalah is ONE ligature glyph; the real text is in
              // data-text, used only if the font is unavailable.
              return '<span class="mp-bismillah" data-text="' + escAttr(w.text || '') +
                '" data-full>' + QBSML_BASMALAH + '</span>';
            }
            // A real word: the ONLY element the tracker can highlight.
            // The index comes from the shard-built target (`wordIndex`), which
            // is in the same printed order and already skips footnote markers
            // — so the two sequences line up word for word.
            var spoken = QuranText.spokenToken(w.text || '');
            var wi = -1;
            // Only the পারা tab has a microphone. In surah mode the attribute
            // stays empty on purpose, so nothing can ever paint there.
            if (spoken && mode === 'para') wi = wordIndex++;
            if (wi > -1 && trackerTargetWords[wi] === undefined) wi = -1;
            // `char` is a private-use glyph: it is ONLY meaningful in its QCF
            // font. `text` is the real word, kept as a data attribute so the
            // page can fall back to readable Arabic if the font fails to load
            // (a phone on a flaky connection would otherwise see empty boxes).
            return '<span class="mp-w" data-w="' + (wi > -1 ? wi : '') +
              '" data-vk="' + (w.verse_key || '') +
              '" data-text="' + escAttr(w.text || '') + '">' +
              isolate(txt) + '</span>';
          }).join(' ');
            // The inner span is what the fitter measures: an inline-block has
            // its content's width, so "how wide is this printed line" becomes
            // an exact number even while the font size is still a guess.
            html.push('<div class="' + cls + '"><span class="mp-linespan">' +
              inner + '</span></div>');
        });
        html.push('</div>');
        html.push('</section>');
      });
      container.innerHTML = html.join('');
      container.querySelectorAll('.mushaf-page').forEach(function (pg) {
        var fam = pg.getAttribute('data-font');
        if (!fam) return;
        pg.style.fontFamily = '"' + fam + '", "Amiri Quran", serif';
        // The printed basmalah ligature lives in the PAGE font, not the band
        // font (QCF4_QBSML has the surah headings only).
        pg.querySelectorAll('.mp-bismillah').forEach(function (b) {
          b.style.fontFamily = '"' + fam + '", "Amiri Quran", serif';
        });
      });
      // Fit before the first paint, and again once the glyph fonts arrive (a
      // font swap changes every width).
      fitMushaf(container);
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(function () {
          fitMushaf(container);
          // A word with no width yet told ensureRtlOrder nothing; now it can
          // be checked properly.
          ensureRtlOrder(container);
        });
      }
      // The glyph isolates (see isolate()) should make every line read right
      // to left. This checks that they DID, and reverses the line if a browser
      // ever lays it out the other way — a wrong word order in the Qur'an is
      // not a cosmetic bug. Painting is keyed by data-w, so reordering the DOM
      // cannot confuse the tracker.
      ensureRtlOrder(container);
      verifyFonts(container);
      if (mode === 'surah') appendSurahTranslations(container);
  }

  /* সূরা tab: the mushaf pages show the Arabic, and this adds the Bengali (and
     English) meaning under it, exactly as the user asked — "সূরা থাকবে আয়াত
     অনুযায়ী অর্থ থাকবে". No microphone classes are emitted here. */
  function appendSurahTranslations(container) {
    var ayahs = (state.current && state.current.ayahs) || [];
    if (!ayahs.length) return;
    var box = document.createElement('div');
    box.className = 'surah-translations';
    box.innerHTML = ayahs.map(function (a) {
      return '<article class="ayah-card trans-only" data-ayah="' + a.surah + ':' + a.numberInSurah + '">' +
        '<div class="ayah-head"><span class="ayah-badge">' + a.surahName.replace('سُورَةُ ', '') +
          ' • ' + a.numberInSurah + '</span>' +
          '<span class="ayah-badges-right"><button data-play-t="' + a.numberInSurah + '">🔊 শুনুন</button>' +
          '<button data-bm-t="' + a.surah + ':' + a.numberInSurah + '" class="' +
            (isBookmarked(a.surah, a.numberInSurah) ? 'bookmarked' : '') + '">🔖</button></span></div>' +
        (a.bn ? '<div class="ayah-bn">' + a.bn + '</div>' : '') +
        (a.en ? '<div class="ayah-bn en">' + a.en + '</div>' : '') +
        '</article>';
    }).join('');
    container.appendChild(box);
    box.querySelectorAll('[data-bm-t]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.dataset.bmT.split(':').map(Number);
        toggleBookmark(p[0], p[1]);
        b.classList.toggle('bookmarked', isBookmarked(p[0], p[1]));
      });
    });
    box.querySelectorAll('[data-play-t]').forEach(function (b) {
      b.addEventListener('click', function () {
        var idx = state.current.ayahs.findIndex(function (a) {
          return a.numberInSurah === +b.dataset.playT;
        });
        if (idx > -1) playAyah(idx);
      });
    });
  }

  function arabicSurahName(n) {
    var s = STRUCT && STRUCT.surahs[n - 1];
    return s ? s.ar : '';
  }

  /* A private-use glyph in the WRONG font is an empty box, and the browser
     reports "font loaded" even for a font that lacks the glyph. So measure:
     if the width of a glyph in its declared font equals the width in a font
     that certainly lacks it, the glyph is not being drawn.
     Crucially, WAIT for the font first. The @font-face rules are injected per
     page, so a check that runs immediately would measure the fallback, call a
     perfectly good page broken, and replace it with plain text — the opposite
     of what was asked. */
  function verifyFonts(container) {
    if (!document.fonts || !document.fonts.load) return;
    var pages = Array.prototype.slice.call(container.querySelectorAll('.mushaf-page'));
    var checks = pages.map(function (pg) {
      var family = pg.getAttribute('data-font') || '';
      if (!family) return null;
      var loaded;
      try { loaded = document.fonts.load('40px "' + family + '"'); } catch (e) { loaded = null; }
      return Promise.resolve(loaded)
        .then(function () { probeFont(pg, family); })
        .catch(function () { /* a probe must never break the page */ });
    });
    Promise.all(checks).then(function () {
      fitMushaf(container);     // sizes change when a font arrives late
    });
  }

  function probeFont(pg, family) {
    var line = pg.querySelector('.mp-line');
    var word = line && line.querySelector('.mp-w');
    if (!word) return;
    var probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;font-size:40px;white-space:pre';
    probe.textContent = (word.textContent || '').replace(/[\u2066-\u2069]/g, '');
    document.body.appendChild(probe);
    probe.style.fontFamily = '"' + family + '"';
    var withFont = probe.getBoundingClientRect().width;
    probe.style.fontFamily = 'NoSuchFontXYZ';
    var without = probe.getBoundingClientRect().width;
    document.body.removeChild(probe);
    if (!(Math.abs(withFont - without) < 1)) return;   // this font draws it

    // Genuinely missing (blocked, offline, 404) → readable Arabic text.
    pg.querySelectorAll('.mp-w, .mp-surah-band, .mp-bismillah').forEach(function (el) {
      if (el.dataset.text) el.textContent = el.dataset.text;
    });
    pg.classList.add('mp-text-fallback');
    if (!verifyFonts._warned) {
      verifyFonts._warned = true;
      toast('মুসহাফ ফন্ট লোড হয়নি — সাধারণ আরবি লেখায় দেখানো হচ্ছে');
    }
  }

  /* Fit a printed page to the phone.
     A mushaf page is a FIXED number of lines (15; pages 1–2 have 8). The type
     size is therefore not a taste setting — it is whatever makes the widest
     printed line fit the card. Choose it any other way and the lines wrap,
     which is exactly what turned the reader's page into scattered words.
     Each page is fitted to its OWN widest line, so a page of short verses still
     fills the width; within a para the pages differ by about a pixel. */
  var MP_MIN = 13;     // below this the harakat stop being legible
  var MP_MAX = 40;
  /* The widest printed line in the whole 604-page mushaf, from the QCF4 font
     metrics: 17.88 em (page 577). Only a fallback for when nothing could be
     measured (a hidden tab reports zero rects). */
  var MP_MAX_LINE_EM = 18;

  function fitMushaf(container) {
    container = container || $('ayahsContainer');
    if (!container) return;
    var pages = Array.prototype.slice.call(container.querySelectorAll('.mushaf-page'));
    if (!pages.length) return;

    var holder = pages[0].parentElement;
    // clientWidth excludes padding; minus the card's own horizontal padding.
    var avail = Math.max(200, (holder ? holder.clientWidth : window.innerWidth) - 24);

    pages.forEach(function (pg) {
      pg.style.width = avail + 'px';
      var spans = Array.prototype.slice.call(pg.querySelectorAll('.mp-linespan'));
      if (!spans.length) return;

      // Measure at one reference size, then scale: width is linear in font size.
      var REF = 100;
      pg.style.setProperty('--mp-size', REF + 'px');
      var widest = 0;
      spans.forEach(function (sp) {
        widest = Math.max(widest, sp.getBoundingClientRect().width || 0);
      });

      // The measurement is the answer: this page's widest printed line exactly
      // filling the card. The 18-em constant only covers a failed measurement —
      // capping every page with it would make a page of short verses tiny.
      var size = widest
        ? Math.floor((avail / widest) * REF)
        : Math.floor(avail / MP_MAX_LINE_EM);
      size = Math.max(MP_MIN, Math.min(MP_MAX, size));
      pg.style.setProperty('--mp-size', size + 'px');

      // Justify like the mushaf: a line that nearly fills the card is spread
      // edge to edge by widening the spaces between its words. A short line
      // stays centred — stretching three words across the page looks broken.
      spans.forEach(function (sp) {
        var natural = sp.getBoundingClientRect().width || 0;
        var gaps = sp.children.length - 1;
        sp.style.wordSpacing = '0px';
        if (gaps > 0 && natural >= avail * 0.85 && natural < avail - 0.5) {
          sp.style.wordSpacing = ((avail - natural) / gaps).toFixed(2) + 'px';
        }
      });
    });
  }

  var fitTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(function () { fitMushaf(); }, 150);
  });

  function afterLoad() {
    refreshSteTargets();
    syncReaderChrome();
    $('readerTitle').textContent = state.current.title;
    $('readerSub').textContent = state.current.sub;
    state.lastReading = {
      type: state.current.type, id: state.current.id,
      title: state.current.title, at: Date.now()
    };
    save('aqk-last', state.lastReading);
    var rendered = renderAyahs();
    updateReaderNav();
    $('ayahsContainer').querySelectorAll('.w, .mp-w').forEach(function (sp) {
      sp.classList.remove('match', 'uncertain', 'current');
    });
    // A mushaf page is fetched asynchronously, so the target list does not
    // exist yet at this point. Setting it now would hand the tracker an EMPTY
    // target — it then silently never matches anything. Wait for the words.
    if (rendered && typeof rendered.then === 'function') {
      rendered.then(function () {
        tracker.setTarget(trackerWords);
        resetTrackerUI();
        refreshSteTargets();
      });
    } else {
      tracker.setTarget(trackerWords);
      resetTrackerUI();
    }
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
    trackerTargetWords = [];
    if (state.current.type === 'para') return renderMushafPages('para');
    if (state.current.type === 'surah') return renderMushafPages('surah');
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
      // Two layouts, one tracker. Ayah cards use .w[data-w]; a mushaf page uses
      // .mp-w[data-w]. Same word index, same class names, so the painting code
      // below is shared — a fork here is how highlighting silently dies.
      // Index the painted spans by their data-w, NOT by document order.
      // A mushaf page contains a few "words" that are not words at all — e.g.
      // page 454 carries a footnote marker ("#1969") whose text has no Arabic
      // letters, so it gets no data-w. Reading spans by position would then
      // shift every highlight after it by one word. Keying by index makes the
      // painter immune to any element that is printed but not trackable.
      var nodes = $('ayahsContainer').querySelectorAll('.w[data-w], .mp-w[data-w]');
      var spans = [];
      for (var k = 0; k < nodes.length; k++) {
        var dw = nodes[k].dataset.w;
        if (dw === '' || dw === undefined) continue;
        spans[+dw] = nodes[k];
      }

      // cls[] comes from the local-window alignment:
      //   'match'     → recognizer matched this Quran word  → green
      //   'uncertain' → word covered by an unmatched/other recognised word
      //   'pending'   → not reached yet → stays neutral
      // A mismatch is NEVER shown as an error; speech output is not proof.
      var current = res.pos;
      if (current === null || current === undefined) current = -1;

      for (var i = 0; i < spans.length; i++) {
        if (!spans[i]) continue;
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
      if (nextSpan && nextSpan.dataset.w !== '') readingAyah = wordAyah[+nextSpan.dataset.w];
      else if (res.matched > 0) {
        var lastMatch = res.cls.lastIndexOf('match');
        if (lastMatch > -1) readingAyah = wordAyah[lastMatch];
      }
      document.querySelectorAll('.ayah').forEach(function (el, i) {
        el.classList.toggle('reading', i === readingAyah);
      });
      if (state.current && state.current.type === 'para') {
        // Page mode: follow the word, not an ayah card, and remember which page
        // the reader is on so the header can name it.
        if (nextSpan) {
          var pageEl = nextSpan.closest('.mushaf-page');
          if (pageEl && pageEl !== tracker._lastPage) {
            tracker._lastPage = pageEl;
            nextSpan.scrollIntoView({ block: 'center', behavior: 'smooth' });
            var pn = pageEl.getAttribute('data-page');
            if (pn) $('readerSub').textContent = 'মুসহাফ পৃষ্ঠা ' + pn + ' • পারা ' + state.current.id;
          }
        }
      } else if (readingAyah > -1 && readingAyah !== tracker._lastAyah) {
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

  // Expose the live tracker for tests and for the platform's own diagnostics.
  // Read-only by convention; nothing in the app depends on it.
  window.__lastTracker = tracker;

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

  /* ---------------- Whole-ayah Quran Lab measurement ---------------- */
  function currentSteAyahs() {
    var ayahs = state.current && Array.isArray(state.current.ayahs) ? state.current.ayahs.slice() : [];
    if (ayahs.length) return ayahs;
    // Offline mushaf mode may render page data without translation/API ayahs.
    // Verse-end markers still provide the exact printed surah:ayah keys.
    var seen = {};
    document.querySelectorAll('#ayahsContainer .mp-end[data-vk]').forEach(function (el) {
      var match = (el.getAttribute('data-vk') || '').match(/^(\d+):(\d+)$/);
      if (!match) return;
      var key = match[1] + ':' + match[2];
      if (seen[key]) return;
      seen[key] = true;
      ayahs.push({ surah: +match[1], numberInSurah: +match[2] });
    });
    return ayahs;
  }

  function refreshSteTargets() {
    var input = $('steMeasureAyah');
    if (!input) return;
    var previous = input.value.trim();
    var ayahs = currentSteAyahs();
    if (!ayahs.length) {
      input.value = '';
      input.disabled = true;
      input.placeholder = 'আগে কুরআনের পাঠ খুলুন';
      $('steStartMeasureBtn').disabled = true;
      return;
    }
    input.disabled = steBusy;
    input.placeholder = 'যেমন ' + ayahs[0].surah + ':' + ayahs[0].numberInSurah;
    var hasPrevious = ayahs.some(function (a) { return (a.surah + ':' + a.numberInSurah) === previous; });
    input.value = hasPrevious ? previous : (ayahs[0].surah + ':' + ayahs[0].numberInSurah);
    $('steStartMeasureBtn').disabled = !steModelReady || steBusy;
  }

  function steStatus(message, isError) {
    var el = $('steMeasureStatus');
    el.textContent = message;
    el.classList.toggle('bad-text', !!isError);
  }

  function loadQuranLabSdk() {
    if (window.QuranLab && window.QuranLab.TajweedClient) return Promise.resolve();
    if (window._steSdkLoading) return window._steSdkLoading;
    window._steSdkLoading = new Promise(function (resolve, reject) {
      var urls = ['https://web.quranlab.ai/4/loader.js', 'https://web2.quranlab.ai/4/loader.js'];
      function tryUrl(index) {
        if (window.QuranLab && window.QuranLab.TajweedClient) { resolve(); return; }
        if (index >= urls.length) { reject(new Error('Quran Lab SDK লোড হয়নি — ইন্টারনেট ও script host যাচাই করুন')); return; }
        var script = document.createElement('script');
        script.src = urls[index];
        script.crossOrigin = 'anonymous';
        script.onload = function () {
          if (window.QuranLab && window.QuranLab.TajweedClient) resolve();
          else { script.remove(); tryUrl(index + 1); }
        };
        script.onerror = function () { script.remove(); tryUrl(index + 1); };
        document.head.appendChild(script);
      }
      tryUrl(0);
    }).finally(function () { window._steSdkLoading = null; });
    return window._steSdkLoading;
  }

  function setSteBusy(busy) {
    steBusy = busy;
    if (busy) {
      if (tracker && tracker.listening) tracker.stop();
      // The legacy signal test owns a separate capture loop. Stop it before the
      // SDK opens its microphone, so this page never requests two mics at once.
      var audioTest = $('audioTestBtn');
      if (audioTest && /বন্ধ করুন/.test(audioTest.textContent)) audioTest.click();
      var ids = ['micBtn', 'audioTestBtn', 'readerBack', 'prevBtn', 'nextBtn', 'steMeasureAyah'];
      ids.forEach(function (id) {
        var el = $(id);
        if (!el) return;
        steDisabledBeforeTake.push({ element: el, disabled: el.disabled });
        el.disabled = true;
      });
      document.querySelectorAll('.bottom-nav button, #ayahsContainer button').forEach(function (el) {
        steDisabledBeforeTake.push({ element: el, disabled: el.disabled });
        el.disabled = true;
      });
    } else {
      steDisabledBeforeTake.forEach(function (item) { item.element.disabled = item.disabled; });
      steDisabledBeforeTake = [];
      if (tracker && !tracker.supported) $('micBtn').disabled = true;
      refreshSteTargets();
    }
  }

  $('steLoadModelBtn').addEventListener('click', function () {
    if (steModelReady) return;
    var key = $('steMeasureKey').value.trim();
    if (!key) { steStatus('নিজের Quran Lab web key দিন; key ছাড়া মডেল চালু করা যাবে না।', true); return; }
    if (!window.isSecureContext) { steStatus('মাইক্রোফোন ও মডেলের জন্য HTTPS আবশ্যক।', true); return; }
    if (!window.confirm('Quran Lab-এর model ও Quran reference ডাউনলোড হবে (প্রথমবার মডেল প্রায় ৫৫ MB)। পরে আপনি নির্বাচিত আয়াত পড়লে SDK মাইক্রোফোন ব্যবহার করবে। এগোবেন?')) return;
    $('steLoadModelBtn').disabled = true;
    steStatus('Quran Lab SDK লোড হচ্ছে…');
    loadQuranLabSdk().then(function () {
      steAdapter = window.STEAiAdapter.createQuranLabAdapter({ QuranLab: window.QuranLab, key: key });
      return steAdapter.load(function (progress) {
        if (progress && progress.stage) steStatus('মডেল প্রস্তুত হচ্ছে…');
      });
    }).then(function () {
      steStatus('মডেল লোড হয়েছে; ক্যালিব্রেশনসহ Quran reference ডাউনলোড হচ্ছে…');
      return steAdapter.fetchReference();
    }).then(function (referenceInfo) {
      if (!referenceInfo.downloaded) throw new Error('Quran reference ডাউনলোড সম্পূর্ণ হয়নি');
      steModelReady = true;
      $('steMeasureKey').value = '';
      $('steMeasureKey').disabled = true;
      $('steLoadModelBtn').textContent = 'মডেল প্রস্তুত ✓';
      $('steLoadModelBtn').disabled = true;
      $('steStartMeasureBtn').disabled = false;
      refreshSteTargets();
      steStatus('প্রস্তুত। নির্বাচিত আয়াতটিই একবার পড়ুন; নীরব বিরতিতে take শেষ হয়ে মাপ দেখাবে।');
    }).catch(function (err) {
      $('steLoadModelBtn').disabled = false;
      var msg = (err && err.code ? err.code + ' — ' : '') + (err && err.message ? err.message : String(err));
      steStatus('প্রস্তুত করা যায়নি: ' + msg, true);
      $('steMeasureKey').value = '';
      steAdapter = null;
    });
  });

  function renderSteMeasurement(result) {
    var box = $('steMeasureResult');
    box.textContent = '';
    box.hidden = false;
    var title = document.createElement('h4');
    title.textContent = 'মডেল–reference তুলনা সম্পন্ন';
    box.appendChild(title);
    var summary = document.createElement('p');
    summary.textContent = 'সূরা ' + result.recited.surah + ' • আয়াত ' + result.recited.ayah +
      ' • context ' + result.context + ' • ' + result.thresholdSet +
      ' preset • ' + result.siteCount + 'টি consonant site মাপা';
    box.appendChild(summary);
    var line = document.createElement('p');
    line.textContent = result.flaggedSiteCount
      ? result.flaggedSiteCount + 'টি site-এ নির্বাচিত calibrated threshold অতিক্রম করেছে। এটি শুধু মডেলের শোনা sequence ও reference-এর তুলনা; তিলাওয়াতের ভুল বা রায় নয়।'
      : result.thresholdSet + ' সেটে কোনো সাইটের ফ্ল্যাগ নেই। এটি শুধু মডেল/reference তুলনা; তিলাওয়াতের রায় নয়।';
    box.appendChild(line);
    var likelihood = document.createElement('p');
    likelihood.textContent = 'CTC path likelihood (nats): log_probs ' + result.llLogProbs +
      ' • inter1_log_probs ' + result.llInter1;
    box.appendChild(likelihood);
    var statuses = document.createElement('p');
    statuses.textContent = 'ক্যালিব্রেশন class status: ' + Object.keys(result.statuses).map(function (key) {
      return key + ' — ' + (result.statuses[key] || 'not reported');
    }).join(' • ');
    box.appendChild(statuses);
    var note = document.createElement('p');
    note.className = 'hint';
    note.textContent = 'মাপ মডেলের live calibration, threshold, fusion weight ও preset থেকে এসেছে। কোনো possible_issue observation বা score তৈরি হয়নি।';
    box.appendChild(note);

    var detailRows = [];
    result.sites.forEach(function (site) {
      (site.classes || []).forEach(function (row) {
        if (!row.flagged) return;
        detailRows.push({
          unitIndex: site.i,
          wordIndex: site.word,
          class: row.class,
          alternative: row.label,
          fusedNats: row.fused,
          thresholdNats: row.threshold,
          status: row.status,
          llrLogProbs: row.llr_log_probs,
          llrInter1: row.llr_inter1
        });
      });
    });
    var details = $('steMeasureDetails');
    var list = $('steMeasureFlagDetails');
    list.textContent = '';
    details.hidden = false;
    if (!detailRows.length) {
      var noFlag = document.createElement('li');
      noFlag.textContent = 'এই preset-এ threshold অতিক্রম করা site নেই।';
      list.appendChild(noFlag);
    } else {
      detailRows.forEach(function (row) {
        var item = document.createElement('li');
        item.textContent = 'unit ' + row.unitIndex + ' • word ' + (row.wordIndex + 1) +
          ' • ' + row.class + ' • বিকল্প ' + row.alternative +
          ' • fused ' + row.fusedNats + ' nats / threshold ' + row.thresholdNats +
          ' • status ' + row.status + ' — model/reference comparison, verdict নয়';
        list.appendChild(item);
      });
    }
    var report = {
      schema: 'ste-main-measurement/1',
      kind: 'model_reference_comparison',
      recited: result.recited,
      context: result.context,
      thresholdSet: result.thresholdSet,
      frames: result.frames,
      siteCount: result.siteCount,
      flaggedSiteCount: result.flaggedSiteCount,
      statuses: result.statuses,
      logLikelihoodNats: { log_probs: result.llLogProbs, inter1_log_probs: result.llInter1 },
      flaggedSites: detailRows,
      note: 'Measurement only. Not a verdict, score, or possible_issue. No audio or key is included.'
    };
    $('steMeasureJson').textContent = JSON.stringify(report, null, 2);
    $('steCopyMeasureJson').onclick = function () {
      var text = $('steMeasureJson').textContent;
      if (!navigator.clipboard || !navigator.clipboard.writeText) {
        $('steMeasureJson').hidden = false;
        details.open = true;
        steStatus('নিরাপদ clipboard API নেই; JSON-টি খুলে কপি করুন।');
        return;
      }
      navigator.clipboard.writeText(text).then(function () {
        steStatus('সাইটভিত্তিক JSON কপি হয়েছে; এতে অডিও বা key নেই।');
      }).catch(function () {
        $('steMeasureJson').hidden = false;
        details.open = true;
        steStatus('কপি করা যায়নি; JSON-টি খুলে হাতে কপি করুন।');
      });
    };
  }

  $('steStartMeasureBtn').addEventListener('click', function () {
    if (!steModelReady || !steAdapter || steBusy) return;
    var match = $('steMeasureAyah').value.trim().match(/^(\d{1,3}):(\d{1,3})$/);
    if (!match) { steStatus('সূরা:আয়াত আকারে দিন, যেমন 1:1।', true); return; }
    var recited = { surah: +match[1], ayah: +match[2], ayahEnd: +match[2] };
    var inCurrentText = currentSteAyahs().some(function (a) {
      return a.surah === recited.surah && a.numberInSurah === recited.ayah;
    });
    if (!inCurrentText) { steStatus('এই আয়াতটি বর্তমান খোলা পাঠে নেই; পাঠের ভেতরের সূরা:আয়াত দিন।', true); return; }
    if (!window.confirm('মাইক্রোফোনে শুধু সূরা ' + recited.surah + ', আয়াত ' + recited.ayah + ' পড়ুন। SDK নীরব বিরতিতে take শেষ করবে। শুরু করবেন?')) return;
    $('steMeasureResult').hidden = true;
    $('steMeasureDetails').hidden = true;
    $('steStartMeasureBtn').disabled = true;
    setSteBusy(true);
    steStatus('SDK মাইক্রোফোন শুনছে — নির্বাচিত আয়াত পড়ুন; শেষ হলে একটু নীরব থাকুন।');
    steAdapter.listen({
      recited: recited,
      endOnSilenceMs: 2500,
      onChunk: function (chunk) {
        steStatus('মডেল take শুনছে… ' + (chunk && chunk.text ? chunk.text : ''));
      }
    }).then(function (summary) {
      steStatus('Take শেষ; whole-take heads ও live calibration দিয়ে তুলনা হচ্ছে…');
      var evidence = window.STEEvidenceEngine.create({ ctc: window.STECtc });
      return window.STETakeMeasurement.measure(summary, recited, steAdapter, evidence);
    }).then(function (result) {
      renderSteMeasurement(result);
      steStatus('মাপ সম্পন্ন। এটি model/reference comparison, রায় নয়।');
    }).catch(function (err) {
      var msg = (err && err.code ? err.code + ' — ' : '') + (err && err.message ? err.message : String(err));
      steStatus('মাপ সম্পন্ন হয়নি: ' + msg, true);
      toast('মডেল মাপ সম্পন্ন হয়নি');
    }).finally(function () {
      setSteBusy(false);
      $('steStartMeasureBtn').disabled = !steModelReady;
    });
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
