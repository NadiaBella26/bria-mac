#!/usr/bin/env python3
"""Build the BRIA app icon files (build/icon.png and build/icon.icns).

The icon is the live BRIA Christmas logo from the web app: a white letter B
inside violet headphones with a red Santa hat and holly on a deep violet
rounded square. The white corners are cut to a transparent background.

Run on a Mac or on the GitHub Actions macOS runner:

    python3 -m venv .icon-venv
    .icon-venv/bin/python -m pip install pillow
    .icon-venv/bin/python scripts/make-icon.py

The script does nothing when build/icon.icns is already in the repo.
Set BRIA_REBUILD_ICON=1 to force a rebuild.
"""

import io
import os
import struct
import sys
import urllib.request

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
BUILD = os.path.join(ROOT, 'build')
PNG_PATH = os.path.join(BUILD, 'icon.png')
ICNS_PATH = os.path.join(BUILD, 'icon.icns')
SOURCE_URL = 'https://bria-b3fquh.freebuff.site/icons/icon-512.png'
SIZE = 1024
RADIUS = 160

# ICNS chunk tags with their pixel sizes (PNG data, macOS 10.7+).
CHUNKS = [
    (b'icp4', 16), (b'icp5', 32), (b'icp6', 64),
    (b'ic07', 128), (b'ic08', 256), (b'ic09', 512), (b'ic10', 1024),
    (b'ic11', 32), (b'ic12', 64), (b'ic13', 256), (b'ic14', 512),
]


def load_source():
    req = urllib.request.Request(SOURCE_URL, headers={'User-Agent': 'BRIA-icon-builder'})
    with urllib.request.urlopen(req, timeout=120) as res:
        data = res.read()
    img = Image.open(io.BytesIO(data)).convert('RGB')
    print('Source art downloaded (%d bytes).' % len(data))
    return img


def rounded_icon(img):
    w, h = img.size
    side = min(w, h)
    img = img.crop(((w - side) // 2, (h - side) // 2, (w + side) // 2, (h + side) // 2))
    img = img.resize((SIZE, SIZE), Image.LANCZOS).convert('RGBA')

    # Anti-aliased rounded rectangle mask, transparent outside.
    ss = 4
    mask_big = Image.new('L', (SIZE * ss, SIZE * ss), 0)
    draw = ImageDraw.Draw(mask_big)
    draw.rounded_rectangle([0, 0, SIZE * ss - 1, SIZE * ss - 1], radius=RADIUS * ss, fill=255)
    img.putalpha(mask_big.resize((SIZE, SIZE), Image.LANCZOS))
    return img


def png_bytes(img, size):
    buf = io.BytesIO()
    img.resize((size, size), Image.LANCZOS).save(buf, format='PNG', optimize=True)
    return buf.getvalue()


def main():
    os.makedirs(BUILD, exist_ok=True)
    if os.path.exists(ICNS_PATH) and os.environ.get('BRIA_REBUILD_ICON') != '1':
        print('build/icon.icns already exists; nothing to do.')
        return

    icon = rounded_icon(load_source())
    icon.save(PNG_PATH, format='PNG', optimize=True)

    iconset = os.path.join(BUILD, 'icon.iconset')
    os.makedirs(iconset, exist_ok=True)
    for name, size in {
        'icon_16x16.png': 16, 'icon_16x16@2x.png': 32,
        'icon_32x32.png': 32, 'icon_32x32@2x.png': 64,
        'icon_128x128.png': 128, 'icon_128x128@2x.png': 256,
        'icon_256x256.png': 256, 'icon_256x256@2x.png': 512,
        'icon_512x512.png': 512, 'icon_512x512@2x.png': 1024,
    }.items():
        with open(os.path.join(iconset, name), 'wb') as f:
            f.write(png_bytes(icon, size))

    body = b''
    for tag, size in CHUNKS:
        data = png_bytes(icon, size)
        body += tag + struct.pack('>I', len(data) + 8) + data
    with open(ICNS_PATH, 'wb') as f:
        f.write(b'icns' + struct.pack('>I', len(body) + 8) + body)

    print('Wrote build/icon.png and build/icon.icns (%d bytes).' % (len(body) + 8))


if __name__ == '__main__':
    sys.exit(main())
