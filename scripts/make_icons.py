#!/usr/bin/env python3
"""Рисует иконки приложения (солнце над горизонтом) без внешних библиотек: icons/icon-192.png, icon-512.png, icon.svg."""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BG = (246, 243, 236)
SUN = (194, 88, 26)
SUN2 = (255, 196, 110)
LINE = (60, 52, 40)


def png(path, w, h, pixels):
    raw = b"".join(b"\x00" + bytes(c for px in row for c in px) for row in pixels)

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)))
        f.write(chunk(b"IDAT", zlib.compress(raw, 9)))
        f.write(chunk(b"IEND", b""))


def mix(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def draw(size):
    s = size
    cx, cy, r = s / 2, s * 0.58, s * 0.24
    horizon = s * 0.66
    rows = []
    for y in range(s):
        row = []
        for x in range(s):
            px = BG
            d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
            if y < horizon:
                # лучи
                ang = math.atan2(y + 0.5 - cy, x + 0.5 - cx)
                ray = abs(math.sin(ang * 6)) > 0.93 and r * 1.25 < d < r * 1.65
                if ray:
                    px = SUN
                if d <= r:
                    t = min(1.0, d / r)
                    px = mix(SUN2, SUN, t ** 1.4)
                elif d <= r + s * 0.004:
                    px = mix(SUN, BG, (d - r) / (s * 0.004))
            if horizon <= y < horizon + max(2, s * 0.025):
                px = LINE
            elif y >= horizon + max(2, s * 0.025):
                k = (y - horizon) / (s - horizon)
                stripe = int(k * 6) % 2 == 0 and abs(x - cx) < s * (0.32 - 0.18 * k)
                px = mix(BG, SUN, 0.18) if stripe else BG
            row.append(px)
        rows.append(row)
    return rows


def main():
    os.makedirs(os.path.join(ROOT, "icons"), exist_ok=True)
    for size in (192, 512):
        png(os.path.join(ROOT, "icons", f"icon-{size}.png"), size, size, draw(size))
    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<defs><radialGradient id="g" cx="40%" cy="40%"><stop offset="0" stop-color="#ffc46e"/><stop offset="1" stop-color="#c2581a"/></radialGradient>
<clipPath id="c"><rect width="100" height="66"/></clipPath></defs>
<rect width="100" height="100" rx="22" fill="#f6f3ec"/>
<g clip-path="url(#c)" stroke="#c2581a" stroke-width="4" stroke-linecap="round">
<line x1="50" y1="20" x2="50" y2="12"/><line x1="27" y1="35" x2="20" y2="30"/><line x1="73" y1="35" x2="80" y2="30"/>
<line x1="18" y1="55" x2="10" y2="53"/><line x1="82" y1="55" x2="90" y2="53"/>
<circle cx="50" cy="58" r="24" fill="url(#g)" stroke="none"/></g>
<rect x="8" y="66" width="84" height="3" rx="1.5" fill="#3c3428"/>
<rect x="26" y="75" width="48" height="3" rx="1.5" fill="#e9c9ad"/><rect x="36" y="84" width="28" height="3" rx="1.5" fill="#e9c9ad"/>
</svg>
"""
    with open(os.path.join(ROOT, "icons", "icon.svg"), "w", encoding="utf-8") as f:
        f.write(svg)
    print("icons ok")


if __name__ == "__main__":
    main()
