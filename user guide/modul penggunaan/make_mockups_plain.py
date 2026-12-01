"""Screenshot di dalam mockup iPhone tanpa background gelap.

Jalankan dari folder "user guide/modul penggunaan":
    python3 make_mockups_plain.py

Template: screenshots/mockup/Device 13PM (2).png (area di luar bodi transparan).
Hasil: screenshots/mockup-no-bg/<nama screenshot>.png dengan background transparan.
"""
from pathlib import Path
from PIL import Image, ImageDraw

SRC = Path("screenshots")
OUT = SRC / "mockup-no-bg"
OUT.mkdir(parents=True, exist_ok=True)
TEMPLATE = SRC / "mockup" / "Device 13PM (2).png"

# Area layar pada template. Bodi handset dan takikan tetap menutupi gambar.
X0, Y0, X1, Y1 = 108, 245, 1851, 3853
SW, SH = X1 - X0, Y1 - Y0
RADIUS = 170

template = Image.open(TEMPLATE).convert("RGBA")
mask = Image.new("L", (SW, SH), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, SW - 1, SH - 1), RADIUS, fill=255)

for src in sorted(SRC.glob("*")):
    if src.is_dir() or not src.name[:2].isdigit():
        continue
    shot = Image.open(src).convert("RGB").resize((SW, SH), Image.Resampling.LANCZOS)

    screen = Image.new("RGBA", template.size, (0, 0, 0, 0))
    screen.paste(shot, (X0, Y0), mask)
    result = Image.alpha_composite(screen, template)

    # Latar putih menyatu dengan halaman dokumen. Tanpa bayangan gelap.
    flat = Image.new("RGB", result.size, "white")
    flat.paste(result, mask=result.getchannel("A"))
    flat = flat.resize((1000, 2017), Image.Resampling.LANCZOS)

    dest = OUT / (src.stem + ".jpg")
    flat.save(dest, quality=90, optimize=True)
    print(dest)
