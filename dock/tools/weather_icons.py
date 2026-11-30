"""Weather pictures for the clock and weather over the launcher background (fork addition, 2026-11-30).

Open-Meteo sends WMO weather codes, no pictures, so the dock draws its own: soft, slightly coloured glyphs with a faint shadow
that read on any photo. InfoText.Icon (dock/src/Core/WeatherInfo.cs) picks one per code. Also the dark band behind the text at
the top of the screen (info_shade.png). Drawn at 4x on a 160 grid and reduced, no assets.

    python3 dock/tools/weather_icons.py          # writes dock/res/weather/*.png and dock/res/info_shade.png
"""
import math
import os

from PIL import Image, ImageChops, ImageDraw, ImageFilter

GRID = 160
SS = 4
OUT = 160
HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "..", "res")

SUN = (255, 200, 72, 255)
MOON = (232, 238, 250, 255)
CLOUD = (244, 247, 252, 255)
CLOUD_DARK = (196, 204, 218, 255)
RAIN = (110, 196, 255, 255)
BOLT = (255, 214, 64, 255)


def p(v):
    return int(round(v * SS))


def layer():
    return Image.new("RGBA", (GRID * SS, GRID * SS), (0, 0, 0, 0))


def sun(img, cx, cy, r, rays=True):
    d = ImageDraw.Draw(img)
    d.ellipse([p(cx - r), p(cy - r), p(cx + r), p(cy + r)], fill=SUN)
    if rays:
        for i in range(8):
            a = i * math.pi / 4
            x0, y0 = cx + math.cos(a) * (r + 9), cy + math.sin(a) * (r + 9)
            x1, y1 = cx + math.cos(a) * (r + 21), cy + math.sin(a) * (r + 21)
            d.line([p(x0), p(y0), p(x1), p(y1)], fill=SUN, width=p(7))
            for x, y in ((x0, y0), (x1, y1)):
                d.ellipse([p(x - 3.5), p(y - 3.5), p(x + 3.5), p(y + 3.5)], fill=SUN)


def moon(img, cx, cy, r):
    disc = Image.new("L", img.size, 0)
    ImageDraw.Draw(disc).ellipse([p(cx - r), p(cy - r), p(cx + r), p(cy + r)], fill=255)
    bite = Image.new("L", img.size, 0)
    ImageDraw.Draw(bite).ellipse([p(cx - r + r * 0.62), p(cy - r - r * 0.38), p(cx + r + r * 0.62), p(cy + r - r * 0.38)], fill=255)
    mask = ImageChops.subtract(disc, bite)
    img.paste(Image.new("RGBA", img.size, MOON), (0, 0), mask)


def cloud(img, cx, cy, w, colour=CLOUD):
    """A cloud w wide, its flat base at cy + w * 0.2."""
    d = ImageDraw.Draw(img)
    s = w / 100.0
    parts = [(-28, 4, 22), (2, -10, 30), (30, 6, 20)]   # (dx, dy, r) on a 100-wide cloud
    for dx, dy, r in parts:
        d.ellipse([p(cx + (dx - r) * s), p(cy + (dy - r) * s), p(cx + (dx + r) * s), p(cy + (dy + r) * s)], fill=colour)
    d.rounded_rectangle([p(cx - 50 * s), p(cy + 2 * s), p(cx + 50 * s), p(cy + 26 * s)], radius=p(12 * s), fill=colour)


def drops(img, xs, y, length, colour, slant=6, width=6):
    d = ImageDraw.Draw(img)
    for x in xs:
        d.line([p(x), p(y), p(x - slant), p(y + length)], fill=colour, width=p(width))
        for px_, py_ in ((x, y), (x - slant, y + length)):
            d.ellipse([p(px_ - width / 2), p(py_ - width / 2), p(px_ + width / 2), p(py_ + width / 2)], fill=colour)


def flakes(img, centres, r):
    d = ImageDraw.Draw(img)
    for cx, cy in centres:
        for i in range(3):
            a = i * math.pi / 3 + math.pi / 2
            dx, dy = math.cos(a) * r, math.sin(a) * r
            d.line([p(cx - dx), p(cy - dy), p(cx + dx), p(cy + dy)], fill=CLOUD, width=p(4.5))
        d.ellipse([p(cx - 3), p(cy - 3), p(cx + 3), p(cy + 3)], fill=CLOUD)


def bolt(img, x, y):
    d = ImageDraw.Draw(img)
    pts = [(x + 6, y), (x - 10, y + 26), (x + 1, y + 26), (x - 6, y + 48), (x + 16, y + 18), (x + 5, y + 18), (x + 14, y)]
    d.polygon([(p(a), p(b)) for a, b in pts], fill=BOLT)


def fog_lines(img, y0):
    d = ImageDraw.Draw(img)
    for i, (x0, x1) in enumerate(((34, 126), (24, 110), (44, 132))):
        y = y0 + i * 15
        d.line([p(x0), p(y), p(x1), p(y)], fill=CLOUD_DARK, width=p(7))
        for x in (x0, x1):
            d.ellipse([p(x - 3.5), p(y - 3.5), p(x + 3.5), p(y + 3.5)], fill=CLOUD_DARK)


def draw(name):
    img = layer()
    if name == "sun":
        sun(img, 80, 80, 27)
    elif name == "moon":
        moon(img, 82, 78, 38)
    elif name == "partly":
        sun(img, 60, 58, 22)
        cloud(img, 92, 92, 96)
    elif name == "partly_night":
        moon(img, 64, 56, 28)
        cloud(img, 92, 92, 96)
    elif name == "cloud":
        cloud(img, 80, 74, 124)
    elif name == "fog":
        cloud(img, 80, 58, 108)
        fog_lines(img, 104)
    elif name == "drizzle":
        cloud(img, 80, 58, 112)
        drops(img, [58, 82, 106], 108, 10, RAIN, slant=3, width=6)
        drops(img, [70, 94], 128, 8, RAIN, slant=3, width=6)
    elif name == "rain":
        cloud(img, 80, 58, 112)
        drops(img, [56, 80, 104], 106, 30, RAIN)
    elif name == "snow":
        cloud(img, 80, 58, 112)
        flakes(img, [(56, 118), (82, 132), (106, 116)], 11)
    elif name == "thunder":
        cloud(img, 80, 58, 112, CLOUD_DARK)
        bolt(img, 76, 98)
    else:
        raise ValueError(name)
    # A faint shadow under the glyph, so a white cloud still reads on a pale sky photo.
    alpha = img.split()[3]
    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    shadow.putalpha(alpha.point(lambda a: a * 90 // 255))
    shadow = shadow.filter(ImageFilter.GaussianBlur(p(4)))
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    out.alpha_composite(shadow, (0, p(3)))
    out.alpha_composite(img)
    return out.resize((OUT, OUT), Image.LANCZOS)


NAMES = ["sun", "moon", "partly", "partly_night", "cloud", "fog", "drizzle", "rain", "snow", "thunder"]


def shade():
    """8 x 256: black, 170 alpha at the top easing to nothing, stretched over the top of the screen by InfoOverlay."""
    img = Image.new("RGBA", (8, 256), (0, 0, 0, 0))
    for y in range(256):
        t = y / 255.0
        a = int(round(170 * (1 - t) ** 2))
        for x in range(8):
            img.putpixel((x, y), (0, 0, 0, a))
    return img


def main():
    out_dir = os.path.join(RES, "weather")
    os.makedirs(out_dir, exist_ok=True)
    for n in NAMES:
        draw(n).save(os.path.join(out_dir, n + ".png"), optimize=True)
    shade().save(os.path.join(RES, "info_shade.png"), optimize=True)
    print("wrote %d weather pictures and info_shade.png" % len(NAMES))


if __name__ == "__main__":
    main()
