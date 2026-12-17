#!/usr/bin/env python3
"""python3 tools/art/cut-bot.py <candidate.png> <out.png>

Cuts a bot's creature out of the flat background Gemini drew it on: the background is found from the edges
inward (pale areas inside the creature stay), the picture is cropped to the creature with a small margin and
saved as a 256 px square PNG with transparency. Needs Pillow.
"""
import sys
from PIL import Image, ImageDraw, ImageFilter

src, out = sys.argv[1:3]
im = Image.open(src).convert("RGB")
w, h = im.size
key = (255, 0, 255)
work = im.copy()
for xy in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1), (w // 2, 0), (w // 2, h - 1), (0, h // 2), (w - 1, h // 2)]:
    if work.getpixel(xy) != key:
        ImageDraw.floodfill(work, xy, key, thresh=38)
alpha = Image.new("L", (w, h), 255)
px, ap = work.load(), alpha.load()
for y in range(h):
    for x in range(w):
        if px[x, y] == key:
            ap[x, y] = 0
# A soft edge that is pulled in a little, so no pale rim of the background is left.
alpha = alpha.filter(ImageFilter.GaussianBlur(1.2)).point(lambda v: 0 if v < 110 else min(255, int((v - 110) * 255 / 120)))
cut = im.convert("RGBA")
cut.putalpha(alpha)
cut = cut.crop(alpha.getbbox())
side = max(cut.size)
pad = int(side * 0.06)
square = Image.new("RGBA", (side + 2 * pad, side + 2 * pad), (0, 0, 0, 0))
square.paste(cut, ((side + 2 * pad - cut.size[0]) // 2, (side + 2 * pad - cut.size[1]) // 2))
square.resize((256, 256), Image.LANCZOS).save(out, optimize=True)
