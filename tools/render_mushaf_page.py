"""tools/render_mushaf_page.py — draw a mushaf page the way the BROWSER lays it
   out, so the result can be looked at without a browser.

   This is not a screenshot tool: it re-implements the two rules that decide
   the layout, using the real QCF4 fonts and the real page data.

     1. QCF4 glyphs are Private Use Area codepoints, bidi class L (like Latin).
        Two of them in one RTL run are therefore laid out LEFT TO RIGHT, which
        makes the page read backwards. The app wraps each printed word in a
        U+2066 … U+2069 isolate; the same isolation is applied here, so the
        rendering shows whether the app's rule actually fixes the order.
     2. A printed line is a FIXED row: the type size is whatever makes the
        widest line fit the card (fitMushaf), never a slider value.

   Usage:
     python3 tools/render_mushaf_page.py --page 2 --width 320 --out /tmp/p2.png
   Requires: pip install fonttools pillow
"""
import argparse
import json
import os
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = os.path.join(ROOT, 'data/quran/pages')
FONTS = os.path.join(ROOT, 'data/quran/fonts')
CACHE = '/tmp/mushaf-fonts'
LINE_HEIGHT = 1.62
LRI, PDI = '\u2066', '\u2069'
BAND_FONT = 'QCF4_QBSML'
BASMALAH = '\uF8D7'          # the printed basmalah ligature, in every page font


def ttf_path(family):
    os.makedirs(CACHE, exist_ok=True)
    out = os.path.join(CACHE, family + '.ttf')
    if not os.path.exists(out):
        f = TTFont(os.path.join(FONTS, family + '_W.woff2'))
        f.flavor = None
        f.save(out)
    return out


_metrics = {}


def metrics(family):
    if family not in _metrics:
        f = TTFont(os.path.join(FONTS, family + '_W.woff2'))
        _metrics[family] = (f['head'].unitsPerEm, f.getBestCmap(), f['hmtx'].metrics)
    return _metrics[family]


def glyph_em(family, ch):
    upem, cmap, hmtx = metrics(family)
    name = cmap.get(ord(ch))
    if name is None:
        return 0.0
    return hmtx[name][0] / upem


def word_em(word, page_font):
    family = word.get('font') or page_font
    return sum(glyph_em(family, c) for c in (word.get('char') or '')) or 0.0


def line_em(line, page_font):
    if not line['words']:
        return 0.0
    return sum(word_em(w, page_font) for w in line['words']) + 0.04 * (len(line['words']) - 1)


class Renderer:
    def __init__(self, scale=2, dark=True, highlight=(None, None), cursor=None):
        self.scale = scale
        self.dark = dark
        self.hl = highlight
        self.cursor = cursor
        self.fonts = {}

    def font(self, family, px):
        key = (family, px)
        if key not in self.fonts:
            self.fonts[key] = ImageFont.truetype(ttf_path(family), px)
        return self.fonts[key]

    def page(self, number, avail):
        pg = json.load(open(os.path.join(PAGES, '%03d.json' % number)))
        page_font = pg['font']
        widest = max(line_em(l, page_font) for l in pg['lines'])
        # fitMushaf: the page's own widest line exactly fills the card
        size = max(13, min(40, int(avail / widest)))
        print('page %d: widest line %.2f em → %d px (card %d px)'
              % (number, widest, size, avail))

        pad = 10
        W = avail * self.scale
        head = 44
        H = pad * 2 + head + int(size * self.scale * LINE_HEIGHT * len(pg['lines'])) + 14
        img = Image.new('RGB', (W + pad * 2, H), '#0b1a12' if self.dark else '#efece2')
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([pad, pad, pad + W, pad + H - 2 * pad], radius=10,
                            fill='#132b1e' if self.dark else '#fffdf6',
                            outline='#c9a227', width=2)
        ink = '#f2f7ee' if self.dark else '#12281c'
        inner_pad = 6 * self.scale
        d.text((pad + inner_pad + 2, pad + 10), pg['surahs'][0]['name_arabic'], fill='#c9a227')
        d.text((pad + W - inner_pad - 26, pad + 10), str(pg['page']), fill='#7d968a')
        d.line([(pad + inner_pad, pad + head - 6), (pad + W - inner_pad, pad + head - 6)],
               fill='#3a6b4c')

        inner = W - 2 * inner_pad
        glyph_px = int(size * self.scale)
        y = pad + head
        index = 0
        for line in pg['lines']:
            words = line['words']
            lem = line_em(line, page_font)
            target = inner / glyph_px               # available width in em
            justify = lem >= target * 0.85
            gaps = max(1, len(words) - 1)
            gap = ((target - lem) / gaps) if (justify and gaps) else 0.04
            total_px = sum(word_em(w, page_font) for w in words) * glyph_px \
                + gap * glyph_px * gaps
            x = (pad + W - inner_pad - total_px) if justify else pad + (W - total_px) / 2

            for word in words:
                kind = word.get('type')
                glyph = word.get('char') or ''
                family = word.get('font') or page_font
                # --- the app's rules, applied here so the picture is honest ---
                if kind == 'bismillah':
                    glyph, family = BASMALAH, page_font
                elif kind == 'surah_header':
                    glyph, family = glyph, BAND_FONT
                # every printed word sits in its own isolate (see isolate() in
                # js/app.js) — one glyph per isolate, so glyph order = LTR
                glyph = LRI + glyph + PDI if glyph else ''

                wpx = word_em(word, page_font) * glyph_px
                if kind == 'bismillah':
                    wpx = glyph_em(page_font, BASMALAH) * glyph_px
                if self.hl[0] is not None and self.hl[0] <= index < self.hl[1]:
                    d.rectangle([x, y + glyph_px * .55, x + wpx, y + glyph_px * 1.3],
                                fill='#1f9d55')
                if self.cursor is not None and index == self.cursor:
                    d.rectangle([x, y + glyph_px * .55, x + wpx, y + glyph_px * 1.3],
                                fill='#c9a227')
                if glyph:
                    d.text((x, y), glyph, font=self.font(family, glyph_px), fill=ink)
                index += 1
                x += wpx + gap * glyph_px
            y += int(size * self.scale * LINE_HEIGHT)
        return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--page', type=int, required=True)
    ap.add_argument('--width', type=int, default=320, help='card width in CSS px')
    ap.add_argument('--out', default='/tmp/mushaf-page.png')
    ap.add_argument('--light', action='store_true')
    ap.add_argument('--highlight', default='', help='a:b — tracker word range')
    ap.add_argument('--cursor', type=int, default=None)
    args = ap.parse_args()

    hl = (None, None)
    if args.highlight:
        a, b = args.highlight.split(':')
        hl = (int(a), int(b))
    r = Renderer(dark=not args.light, highlight=hl, cursor=args.cursor)
    img = r.page(args.page, args.width)
    img.save(args.out)
    print('saved', args.out, img.size)


if __name__ == '__main__':
    main()
