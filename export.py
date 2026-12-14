#!/usr/bin/env python3
"""Export every slide of wrapped_2026.html as a 1080×1920 PNG (Instagram story size) into story/.

Each story PNG shows the slide as an inset card over a blurred, enlarged copy of itself,
so the background always picks up that slide's own colors. The plain full-bleed slides
are kept in story/flat/.

Usage: python3 export.py [wrapped_2026.html] [--slides 1,3,8] [--card 0.84] [--blur 60]
Needs Google Chrome in /Applications and Pillow (pip install pillow).
"""
import argparse, glob, os, re, subprocess, sys, tempfile
from PIL import Image, ImageEnhance, ImageFilter

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
W, H = 1080, 1920

ap = argparse.ArgumentParser()
ap.add_argument("html", nargs="?", default=None, help="report HTML (default: newest wrapped_*.html)")
ap.add_argument("--slides", help="comma-separated slide numbers (default: all)")
ap.add_argument("--out", default="story")
ap.add_argument("--card", type=float, default=0.84, help="card width as a share of the story width")
ap.add_argument("--blur", type=float, default=60, help="background blur radius in px")
args = ap.parse_args()


def compose(flat_path, out_path):
    slide = Image.open(flat_path).convert("RGB")

    # background: the slide itself, enlarged, heavily blurred and slightly dimmed
    zoom = 1.25
    bg = slide.resize((int(W * zoom), int(H * zoom)), Image.LANCZOS)
    left, top = (bg.width - W) // 2, (bg.height - H) // 2
    bg = bg.crop((left, top, left + W, top + H))
    bg = bg.filter(ImageFilter.GaussianBlur(args.blur))
    bg = ImageEnhance.Brightness(bg).enhance(0.78)
    bg = ImageEnhance.Color(bg).enhance(1.25)

    # card: the sharp slide, scaled down and centered, with a soft drop shadow
    cw, ch = round(W * args.card), round(H * args.card)
    card = slide.resize((cw, ch), Image.LANCZOS)
    x, y = (W - cw) // 2, (H - ch) // 2

    shadow = Image.new("L", (W, H), 0)
    shadow.paste(255, (x, y + 18, x + cw, y + ch + 18))
    shadow = shadow.filter(ImageFilter.GaussianBlur(36)).point(lambda v: int(v * 0.55))
    bg = Image.composite(Image.new("RGB", (W, H), (0, 0, 0)), bg, shadow)

    bg.paste(card, (x, y))
    bg.save(out_path, optimize=True)


html = os.path.abspath(args.html or max(glob.glob("wrapped_*.html"), key=os.path.getmtime))
dom = subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--virtual-time-budget=1500", "--dump-dom",
                      f"file://{html}?export=1"], capture_output=True, text=True, check=True).stdout
count = int(re.search(r'data-slides="(\d+)"', dom).group(1))
wanted = [int(x) for x in args.slides.split(",")] if args.slides else range(1, count + 1)
flat_dir = os.path.join(args.out, "flat")
os.makedirs(flat_dir, exist_ok=True)

with tempfile.TemporaryDirectory() as profile:
    for n in wanted:
        flat = os.path.abspath(os.path.join(flat_dir, f"{n:02d}.png"))
        out = os.path.abspath(os.path.join(args.out, f"{n:02d}.png"))
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars",
                        f"--user-data-dir={profile}", f"--window-size={W},{H}",
                        "--force-device-scale-factor=1", "--virtual-time-budget=1500",
                        f"--screenshot={flat}", f"file://{html}?export={n}"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        compose(flat, out)
        print(f"slide {n:2d} -> {os.path.relpath(out)}", file=sys.stderr)
