"""Buat ikon garis (vector style) untuk diagram alur pengguna.

Jalankan dari folder "user guide": python3 make_diagram_icons.py
Ikon SVG disimpan di diagram-icons/, lalu dirender ke PNG 48x48 untuk IMG
pada label Graphviz.
"""
from pathlib import Path
import subprocess

OUT = Path("diagram-icons")
OUT.mkdir(exist_ok=True)

PATHS = {
    "phone": '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    "note": '<path d="M6 3h9l3 3v15H6z"/><path d="M9 9h6M9 13h6M9 17h4"/>',
    "check": '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    "camera": '<path d="M4 7h4l2-2h4l2 2h4v12H4z"/><circle cx="12" cy="13" r="3"/>',
    "clock": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    "sync": '<path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M6 9a7 7 0 0 1 12-2M18 15a7 7 0 0 1-12 2"/>',
    "chart": '<path d="M4 20h16"/><rect x="6" y="12" width="3" height="8"/><rect x="11" y="7" width="3" height="13"/><rect x="16" y="10" width="3" height="10"/>',
    "file": '<path d="M6 3h9l3 3v15H6z"/><path d="M9 10h6M9 14h6M9 18h3"/>',
}

COLORS = {
    "blue": "#2563EB", "green": "#059669", "amber": "#D97706",
    "slate": "#475569", "purple": "#7C3AED",
}

VARIANTS = {
    "phone-blue": ("phone", "blue"),
    "camera-green": ("camera", "green"),
    "camera-blue": ("camera", "blue"),
    "note-green": ("note", "green"),
    "check-blue": ("check", "blue"),
    "sync-amber": ("sync", "amber"),
    "clock-slate": ("clock", "slate"),
    "note-purple": ("note", "purple"),
    "chart-purple": ("chart", "purple"),
    "file-purple": ("file", "purple"),
    "check-slate": ("check", "slate"),
}

for name, (shape, color) in VARIANTS.items():
    svg = OUT / (name + ".svg")
    svg.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" '
        f'viewBox="0 0 24 24" fill="none" stroke="{COLORS[color]}" '
        f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
        f'{PATHS[shape]}</svg>'
    )
    subprocess.run(["rsvg-convert", "-w", "110", "-h", "110", str(svg), "-o", str(OUT / (name + ".png"))], check=True)
    print(name)
