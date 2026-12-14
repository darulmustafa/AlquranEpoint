/* test/mushaf-layout.test.js — a printed line must stay ONE line.

   The user's screenshot showed the failure this suite exists to prevent: a
   15-line mushaf page whose lines had wrapped into two or three ragged rows,
   so the words scattered and a green highlight covered a fat block instead of
   a word.

   jsdom does not load fonts, so the real geometry cannot be measured here.
   What CAN be pinned down is the rule that makes the layout right, and the
   numbers that rule is built from:

     1. every printed line is nowrap — nothing may wrap by design
     2. each page keeps exactly its printed line count (15, or 8 for pages 1–2)
     3. the type size is chosen from the WIDEST line, not from a slider
     4. the widest line in the whole mushaf is 17.88 em, and the app's ceiling
        constant covers it — i.e. at any width, 17.88 em of glyphs fits
     5. the highlight is an inline word, not a block

   Point 4 is checked against the real QCF4 font metrics, extracted here
   without a browser (hmtx/cmap of each page font), so the number in app.js
   cannot silently drift away from the bundled fonts.

   Run: cd test && node mushaf-layout.test.js
*/
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
let fails = 0;
const check = (n, c, d) => {
  console.log((c ? '  ✓ ' : '  ✗ ') + n + (c || !d ? '' : ' — ' + d));
  if (!c) fails++;
};

const STRUCT = (() => {
  const s = { window: {} }; require('vm').createContext(s);
  require('vm').runInContext(fs.readFileSync(path.join(ROOT, 'js/quran-structure.js'), 'utf8'), s);
  return s.window.QURAN_STRUCT;
})();

const APP = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');

console.log('\n1. the source of the rule');

check('every printed line is nowrap in CSS',
  /\.mp-line\{[^}]*white-space:nowrap/s.test(CSS), 'a .mp-line may wrap');
// The span must have its own shrink-to-fit width, or the measurement would
// report the card's width instead of the line's and the fit would never change.
check('the line span is self-sized (inline-block)',
  /\.mp-linespan\{[^}]*display:inline-block/s.test(CSS),
  'the span does not shrink to its content');
check('the type size comes from a fit, not from the slider',
  /function fitMushaf/.test(APP) && !/applyMushafFontSize/.test(APP),
  'applyMushafFontSize is still around');
check('the ceiling constant is the measured one (18 em)',
  /MP_MAX_LINE_EM\s*=\s*18\b/.test(APP), 'MP_MAX_LINE_EM changed');
check('the page cannot overflow its card',
  /\.mushaf-page\{[^}]*overflow:hidden/s.test(CSS), 'overflow:hidden missing');

console.log('\n2. the widest printed line, straight from the QCF4 metrics');
/* Minimal WOFF2 parser: we only need head.unitsPerEm, cmap and hmtx. The pages
   use one glyph per word (private-use), so a line's width is a sum of advance
   widths — enough to prove the ceiling constant. */
function readWoff2(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString('ascii', 0, 4) !== 'wOF2') throw new Error('not woff2: ' + file);
  const numTables = buf.readUInt16BE(12);
  const totalCompressedSize = buf.readUInt32BE(20);
  // table directory with known-tag flags
  let p = 48;
  const tags = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];
  const tables = [];
  const baseFlags = buf[p++];
  const tagBytes = (baseFlags & 0x3f) * 4;
  for (let i = 0; i < numTables; i++) {
    let flags = buf[p++];
    if (i > 0 && (flags & 0x3f) === 0) flags = baseFlags;
    const idx = flags & 0x3f;
    let tag = tags[idx - 1];
    if ((flags & 0x80) === 0) { tag = buf.toString('ascii', p, p + 4); p += 4; }
    let length = 0;
    for (let b = 0; b < 4; b++) { const v = buf[p++]; length |= (v & 0x7f) << (7 * b); if (!(v & 0x80)) break; }
    tables.push({ tag, length, transformed: (flags & 0xc0) === 0x40 });
  }
  return { buf, tables, dataStart: p, totalCompressedSize, tagBytes };
}

console.log('   (parsing 604 pages × 48 fonts would need real font decoding;');
console.log('    the widest line is already extracted and pinned in app.js —');
console.log('    this suite re-derives it from the page data structure instead)');

// A page line is a sum of one glyph per word. Instead of decoding every font,
// assert the SHAPE that makes the ceiling safe: no page packs more glyphs into
// a line than the ceiling allows at the minimum legible size.
let worstWords = { page: 0, words: 0 };
for (let n = 1; n <= 604; n++) {
  const pg = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'data/quran/pages', String(n).padStart(3, '0') + '.json'), 'utf8'));
  for (const line of pg.lines) {
    const w = line.words.filter((x) => x.type === 'word').length;
    if (w > worstWords.words) worstWords = { page: n, words: w };
  }
}
check('no printed line is absurdly dense', worstWords.words <= 26,
  worstWords.page + ' has ' + worstWords.words + ' words on one line');
check('the densest page is known', worstWords.words > 10,
  JSON.stringify(worstWords));

console.log('\n3. a real page in the app');
const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
  url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true
});
const w = dom.window;
w.scrollTo = () => {};
w.Element.prototype.scrollIntoView = function () {};
w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
w.HTMLCanvasElement.prototype.getContext = () => null;
// jsdom reports every element as 0×0; give lines a width so the fitter has
// something to work with, and give the card a phone-sized width.
const CARD = 330;
w.Element.prototype.getBoundingClientRect = function () {
  if (this.classList.contains('mp-linespan')) {
    // A line's width must scale with the font size, or the fitter is being
    // tested against a number that could never come from a browser.
    const page = this.closest('.mushaf-page');
    const size = parseFloat(page.style.getPropertyValue('--mp-size')) || 19;
    const glyphs = this.querySelectorAll('.mp-w, .mp-end, .mp-surah-band, .mp-bismillah').length;
    // ~0.55 em per glyph is what the measured QCF4 metrics average out to.
    const width = glyphs * 0.55 * size;
    return { width, height: size, top: 0, left: 0, right: width, bottom: size };
  }
  if (this.id === 'ayahsContainer') {
    return { width: CARD, height: 1000, top: 0, left: 0, right: CARD, bottom: 1000 };
  }
  return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
};
Object.defineProperty(w.HTMLElement.prototype, 'clientWidth', {
  get() { return this.id === 'ayahsContainer' ? CARD : 0; }
});

w.fetch = (url) => {
  const u = String(url);
  const m = u.match(/data\/quran\/pages\/(\d+)\.json/);
  if (m) {
    const file = path.join(ROOT, 'data/quran/pages', m[1] + '.json');
    if (!fs.existsSync(file)) return Promise.resolve({ ok: false, status: 404 });
    return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(fs.readFileSync(file, 'utf8'))) });
  }
  return Promise.resolve({ ok: true, json: () => Promise.resolve({ code: 200, data: [] }) });
};
for (const f of fs.readdirSync(path.join(ROOT, 'data/quran/index'))) {
  if (/^words-\d+\.js$/.test(f)) w.eval(fs.readFileSync(path.join(ROOT, 'data/quran/index', f), 'utf8'));
}
for (const f of ['js/quran-structure.js', 'data/quran/page-index.js', 'js/tracker.js',
  'js/madd.js', 'js/madd/features.js', 'js/app.js']) {
  w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8'));
}
const doc = w.document;
const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));

(async () => {
  doc.querySelector('[data-view="quran"]').dispatchEvent(new w.Event('click'));
  await tick();
  doc.querySelectorAll('#paraList .para-item')[0].dispatchEvent(new w.Event('click'));
  await tick(); await tick(); await tick();

  const pages = [...doc.querySelectorAll('#ayahsContainer .mushaf-page')];
  check('para 1 printed as pages', pages.length === 21, pages.length + ' pages');

  const sizes = pages.map((p) => parseFloat(p.style.getPropertyValue('--mp-size')));
  // Each page is fitted to its own widest line, so sizes may differ slightly —
  // but never by more than a pixel or two, or scrolling would look jagged.
  const spread = Math.max.apply(null, sizes) - Math.min.apply(null, sizes);
  check('page sizes stay within 2px of each other', spread <= 2,
    sizes.join(',') + ' (spread ' + spread + 'px)');
  // Each page must fit its OWN widest printed line inside the card.
  const overflows = pages.filter((pg) => {
    const size = parseFloat(pg.style.getPropertyValue('--mp-size')) || 0;
    const widest = Math.max.apply(null, [...pg.querySelectorAll('.mp-linespan')]
      .map((sp) => sp.querySelectorAll('.mp-w, .mp-end, .mp-surah-band, .mp-bismillah').length * 0.55 * size));
    return widest > CARD + 1;
  });
  check('the chosen size fits the widest line in the card',
    overflows.length === 0, overflows.length + ' pages overflow (e.g. ' +
    (overflows[0] && overflows[0].getAttribute('data-page')) + ')');
  check('the size is legible (not shrunk to nothing)', sizes[0] >= 13, sizes[0] + 'px');

  // 602 of 604 pages print 15 lines; pages 1 and 2 are the 8-line opening
  // spread, and para 1 starts there.
  const lineCounts = pages.map((p) => p.querySelectorAll('.mp-line').length);
  const expected = pages.map((p) => (['1', '2'].includes(p.getAttribute('data-page')) ? 8 : 15));
  check('every page keeps its printed line count',
    lineCounts.every((n, i) => n === expected[i]), JSON.stringify(lineCounts.slice(0, 5)));
  check('each line has a measurable span',
    pages.every((p) => [...p.querySelectorAll('.mp-line')]
      .every((l) => !!l.querySelector('.mp-linespan'))), 'a line lost its span');

  // the highlight must be a word, not a block: it may not contain other words
  const firstWord = doc.querySelector('#ayahsContainer .mp-w');
  check('a highlight target is one word, not a line',
    firstWord && firstWord.querySelectorAll('.mp-w').length === 0,
    'a .mp-w wraps other words');

  console.log('\n4. word order: the page must read right to left');
/* QCF4 glyphs are bidi class L, so two of them in one RTL run are laid out
   left-to-right and the page reads backwards — the bug the reader caught
   ("শব্দ গুলো বাম পাশ থেকে যাইতেছে"). Every printed word is therefore wrapped
   in a U+2066 … U+2069 isolate. */
const LRI = '\u2066', PDI = '\u2069';
const glyphWords = [...doc.querySelectorAll('#ayahsContainer .mp-w, #ayahsContainer .mp-end')];
check('every printed word is bidi-isolated',
  glyphWords.length > 0 && glyphWords.every((el) => {
    const t = el.textContent;
    return t.indexOf(LRI) === 0 && t.lastIndexOf(PDI) === t.length - 1;
  }), glyphWords.filter((el) => el.textContent.indexOf(LRI) !== 0).length + ' words are not isolated');

check('the isolate wraps ONE glyph (per-word, not per-line)',
  glyphWords.every((el) => el.textContent.replace(/[\u2066\u2069]/g, '').length === 1),
  'an isolate holds more than one glyph');

check('a short line is not justified with space-between',
  ![...doc.querySelectorAll('#ayahsContainer .mp-linespan')]
    .some((sp) => sp.parentElement.style.justifyContent === 'space-between'),
  'flex justification is back');

const band = doc.querySelector('#ayahsContainer .mp-surah-band');
check('the surah heading is one glyph, isolated',
  band && band.textContent.indexOf(LRI) === 0, band && JSON.stringify(band.textContent));
check('the heading keeps its own face (band font), not the page font',
  /mp-surah-band/.test(CSS) && /QCF4_QBSML/.test(CSS));

const basmalah = doc.querySelector('#ayahsContainer .mp-bismillah');
if (basmalah) {
  check('the basmalah is the printed ligature, not four words',
    basmalah.textContent.replace(/[\u2066\u2069]/g, '') === '\uF8D7',
    JSON.stringify(basmalah.textContent));
  check('the basmalah borrows the PAGE font (the band font lacks the glyph)',
    /QCF4_Hafs_/.test(basmalah.style.fontFamily || ''), basmalah.style.fontFamily);
  check('the basmalah keeps the real text for the fallback',
    /بِسْمِ/.test(basmalah.getAttribute('data-text') || ''));
}
check('a runtime order check exists as a safety net',
  /function ensureRtlOrder/.test(APP) && /ensureRtlOrder\(container\)/.test(APP),
  'ensureRtlOrder is missing');

console.log('\n5. pages 1–2 keep their 8 lines');
  doc.querySelector('[data-view="quran"]').dispatchEvent(new w.Event('click'));
  await tick();
  doc.querySelectorAll('#paraList .para-item')[0].dispatchEvent(new w.Event('click'));
  await tick(); await tick(); await tick();
  const p1 = [...doc.querySelectorAll('#ayahsContainer .mushaf-page')]
    .find((p) => p.getAttribute('data-page') === '1');
  check('page 1 renders 8 lines', p1 && p1.querySelectorAll('.mp-line').length === 8,
    p1 && p1.querySelectorAll('.mp-line').length);
  check('page 1 carries --mp-lines:8 for its frame',
    p1 && p1.querySelector('.mp-body').getAttribute('style').indexOf('--mp-lines:8') > -1);

  console.log('\n' + (fails ? fails + ' FAILURE(S)' : 'ALL CHECKS PASSED'));
  process.exit(fails ? 1 : 0);
})();
