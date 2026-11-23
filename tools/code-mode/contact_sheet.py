#!/usr/bin/env python3
"""Render a compact labeled contact sheet PNG from 1..16 images for multimodal Code Mode reduction.

Usage:
  /home/themachinist/.venvs/flyover/bin/python contact_sheet.py --spec spec.json
  or pipe spec JSON on stdin with --stdin.
"""
import argparse
import json
import math
import os
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps


def load_font(size: int):
    for candidate in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if os.path.exists(candidate):
            try:
                return ImageFont.truetype(candidate, size)
            except Exception:
                pass
    return ImageFont.load_default()


def build_contact_sheet(spec: dict) -> dict:
    tiles = spec.get("tiles") or []
    if not tiles:
        raise ValueError("contact_sheet requires at least one tile")

    out_path = Path(spec["outPath"])
    out_path.parent.mkdir(parents=True, exist_ok=True)

    title = str(spec.get("title") or "Code Mode Proof Contact Sheet")
    cols = int(spec.get("cols") or min(len(tiles), max(1, math.ceil(math.sqrt(len(tiles))))))
    rows = math.ceil(len(tiles) / cols)
    tile_w = int(spec.get("tileWidth") or 640)
    tile_h = int(spec.get("tileHeight") or 400)
    pad = int(spec.get("padding") or 16)
    header_h = 56
    label_h = 34

    canvas_w = pad + cols * (tile_w + pad)
    canvas_h = header_h + pad + rows * (tile_h + label_h + pad)

    bg = (15, 19, 26)
    card_bg = (24, 30, 41)
    border = (52, 63, 82)
    text_primary = (238, 242, 248)
    text_muted = (156, 170, 194)
    badge_bg = (34, 94, 168)
    err_bg = (74, 24, 30)

    canvas = Image.new("RGB", (canvas_w, canvas_h), bg)
    draw = ImageDraw.Draw(canvas)

    font_title = load_font(22)
    font_label = load_font(16)
    font_badge = load_font(13)

    # Header bar
    draw.rectangle([0, 0, canvas_w, header_h], fill=(20, 26, 36))
    draw.line([0, header_h - 1, canvas_w, header_h - 1], fill=border, width=1)
    draw.text((pad, 15), title, fill=text_primary, font=font_title)
    count_txt = f"{len(tiles)} views"
    draw.text((canvas_w - pad - 85, 19), count_txt, fill=text_muted, font=font_label)

    loaded = 0
    missing = []

    for idx, tile in enumerate(tiles):
        r = idx // cols
        c = idx % cols
        x0 = pad + c * (tile_w + pad)
        y0 = header_h + pad + r * (tile_h + label_h + pad)
        x1 = x0 + tile_w
        y1 = y0 + tile_h + label_h

        draw.rectangle([x0, y0, x1, y1], fill=card_bg, outline=border, width=1)

        img_path = Path(tile.get("path", ""))
        label = str(tile.get("label") or img_path.name or f"Tile {idx + 1}")
        badge = str(tile.get("badge") or "")

        if img_path.exists():
            try:
                with Image.open(img_path) as im:
                    im = im.convert("RGB")
                    fitted = ImageOps.contain(im, (tile_w - 4, tile_h - 4), Image.Resampling.LANCZOS)
                    ox = x0 + 2 + (tile_w - 4 - fitted.width) // 2
                    oy = y0 + 2 + (tile_h - 4 - fitted.height) // 2
                    canvas.paste(fitted, (ox, oy))
                    loaded += 1
            except Exception as exc:
                draw.rectangle([x0 + 2, y0 + 2, x1 - 2, y0 + tile_h - 2], fill=err_bg)
                draw.text((x0 + 14, y0 + 20), f"LOAD ERROR: {exc}"[:70], fill=text_primary, font=font_badge)
                missing.append(str(img_path))
        else:
            draw.rectangle([x0 + 2, y0 + 2, x1 - 2, y0 + tile_h - 2], fill=err_bg)
            draw.text((x0 + 14, y0 + 20), f"MISSING: {img_path.name}", fill=text_primary, font=font_label)
            missing.append(str(img_path))

        # Footer label strip
        fy0 = y0 + tile_h
        draw.line([x0, fy0, x1, fy0], fill=border, width=1)
        draw.text((x0 + 10, fy0 + 8), f"{idx + 1}. {label}", fill=text_primary, font=font_label)

        if badge:
            bbox = draw.textbbox((0, 0), badge, font=font_badge)
            bw = (bbox[2] - bbox[0]) + 14
            bh = 20
            bx0 = x1 - bw - 8
            by0 = fy0 + 7
            draw.rounded_rectangle([bx0, by0, bx0 + bw, by0 + bh], radius=4, fill=badge_bg)
            draw.text((bx0 + 7, by0 + 3), badge, fill=text_primary, font=font_badge)

    canvas.save(out_path, format="PNG", optimize=True)
    return {
        "outPath": str(out_path),
        "width": canvas_w,
        "height": canvas_h,
        "tilesRequested": len(tiles),
        "tilesLoaded": loaded,
        "missing": missing,
        "bytes": out_path.stat().st_size,
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--spec", help="Path to JSON spec file")
    p.add_argument("--stdin", action="store_true", help="Read JSON spec from stdin")
    args = p.parse_args()
    if args.stdin:
        spec = json.load(sys.stdin)
    elif args.spec:
        spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    else:
        raise SystemExit("Provide --spec <file> or --stdin")
    res = build_contact_sheet(spec)
    print(json.dumps(res))


if __name__ == "__main__":
    main()
