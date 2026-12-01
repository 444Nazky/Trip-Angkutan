"""Tempel screenshot aplikasi ke template mockup iPhone 13 Pro Max.

Jalankan dari folder "user guide/modul penggunaan":
    python3 make_mockups.py

Template: screenshots/mockup/Device 13PM.png
Hasil: screenshots/mockup/<nama screenshot>.png (file asli tidak diubah).
"""
from pathlib import Path
import numpy as np
from PIL import Image

SRC = Path("screenshots")
OUT = SRC / "mockup"
TEMPLATE = OUT / "Device 13PM.png"

# Area layar pada template: warna abu-abu polos di dalam bodi handset.
X0, Y0, X1, Y1 = 425, 423, 2151, 4166
SW, SH = X1 - X0, Y1 - Y0

template = Image.open(TEMPLATE).convert("RGBA")
pixels = np.asarray(template)
screen_mask = (
    (pixels[:, :, 0] == 196)
    & (pixels[:, :, 1] == 196)
    & (pixels[:, :, 2] == 196)
    & (pixels[:, :, 3] == 255)
).astype(np.uint8) * 255
screen_mask = Image.fromarray(screen_mask, mode="L").crop((X0, Y0, X1, Y1))

for src in sorted(SRC.glob("*")):
    if src.is_dir() or not src.name[:2].isdigit():
        continue
    shot = Image.open(src).convert("RGB").resize((SW, SH), Image.Resampling.LANCZOS)
    result = template.copy()
    result.paste(shot, (X0, Y0), screen_mask)
    result = result.convert("RGB").resize((1200, 2135), Image.Resampling.LANCZOS)
    dest = OUT / (src.stem + ".jpg")
    result.save(dest, quality=90, optimize=True)
    print(dest)
