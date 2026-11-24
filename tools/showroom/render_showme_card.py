#!/usr/bin/env python3
"""
Render a crisp, high-contrast 1280x720 visual Show-Me card PNG for Factory Showroom
(http://127.0.0.1:8795) and Telegram DM pings.

Supports three modes automatically from the JSON payload:
  1. Single visual hero (`imagePath`): frames a real Playwright UI screenshot, Blender/CAD
     render, or video frame cleanly inside the 1280x720 Showroom header/footer frame.
  2. Visual Before -> After (`beforeImagePath` + `afterImagePath`): stitches two real
     screenshots/renders side-by-side inside labeled panels.
  3. Text Before -> After (`beforeText` + `afterText`): renders crisp side-by-side cards
     for CLI / backend / enforceable-rules tickets with no visual surface.
"""

import argparse
import json
import os
import textwrap
from PIL import Image, ImageDraw, ImageFont, ImageOps


def load_font(size: int, bold: bool = False, mono: bool = False):
    candidates = []
    if mono:
        candidates = [
            "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
        ]
    else:
        candidates = [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        ]
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def draw_wrapped(draw, text: str, x: int, y: int, font, fill, max_chars: int, line_h: int, max_lines: int = 12):
    lines = []
    for raw_line in text.splitlines():
        if not raw_line.strip():
            lines.append("")
        else:
            lines.extend(textwrap.wrap(raw_line, width=max_chars) or [""])
    truncated = len(lines) > max_lines
    shown = lines[:max_lines]
    if truncated and shown:
        shown[-1] = shown[-1][: max(0, max_chars - 3)] + "..."
    cur_y = y
    for ln in shown:
        draw.text((x, cur_y), ln, font=font, fill=fill)
        cur_y += line_h
    return cur_y


def paste_contained(canvas: Image.Image, img_path: str, box: tuple[int, int, int, int]):
    x0, y0, x1, y1 = box
    bw, bh = x1 - x0, y1 - y0
    with Image.open(img_path) as raw:
        im = ImageOps.exif_transpose(raw).convert("RGB")
        im.thumbnail((bw, bh), Image.Resampling.LANCZOS)
        px = x0 + (bw - im.width) // 2
        py = y0 + (bh - im.height) // 2
        canvas.paste(im, (px, py))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True, help="Path to JSON payload")
    ap.add_argument("--out", required=True, help="Output PNG path")
    args = ap.parse_args()

    with open(args.input, "r", encoding="utf-8") as f:
        data = json.load(f)

    W, H = 1280, 720
    img = Image.new("RGB", (W, H), (14, 17, 23))
    draw = ImageDraw.Draw(img)

    f_badge = load_font(17, bold=True)
    f_title = load_font(24, bold=True)
    f_sub = load_font(17, bold=False)
    f_sec = load_font(16, bold=True)
    f_mono = load_font(16, mono=True)
    f_foot = load_font(15, bold=False)

    status = str(data.get("status", "AWAITING SIGN-OFF")).upper()
    badge_bg = (34, 139, 94) if "SHIP" in status else ((217, 119, 6) if "AWAIT" in status else (59, 130, 246))

    # Top header bar
    draw.rectangle([0, 0, W, 118], fill=(22, 27, 36))
    draw.line([(0, 118), (W, 118)], fill=(45, 55, 72), width=2)

    ticket_id = data.get("ticketId", "TKT")
    headline = str(data.get("headline", "Completed leg of work"))
    goal_line = str(data.get("goalImpact", ""))

    draw.rounded_rectangle([36, 22, 168, 54], radius=8, fill=(37, 99, 235))
    draw.text((52, 28), ticket_id, font=f_badge, fill=(255, 255, 255))

    pill_w = max(210, int(draw.textlength(status, font=f_badge)) + 36)
    pill_x0 = W - 36 - pill_w
    draw.rounded_rectangle([pill_x0, 22, W - 36, 54], radius=8, fill=badge_bg)
    draw.text((pill_x0 + 18, 28), status, font=f_badge, fill=(255, 255, 255))

    def fit_text(text: str, font, max_px: int) -> str:
        if draw.textlength(text, font=font) <= max_px:
            return text
        out = text
        while len(out) > 4 and draw.textlength(out + "...", font=font) > max_px:
            out = out[:-1]
        return out.rstrip() + "..."

    title_fit = fit_text(headline, f_title, pill_x0 - 205)
    goal_fit = fit_text(f"Goal impact: {goal_line}", f_sub, W - 72)
    draw.text((186, 24), title_fit, font=f_title, fill=(248, 250, 252))
    draw.text((36, 74), goal_fit, font=f_sub, fill=(148, 163, 184))

    before_img = data.get("beforeImagePath")
    after_img = data.get("afterImagePath")
    hero_img = data.get("imagePath")

    if before_img and after_img and os.path.exists(before_img) and os.path.exists(after_img):
        # Mode 2: Side-by-side visual Before -> After screenshots/renders
        left_box = (36, 142, 622, 646)
        right_box = (658, 142, 1244, 646)
        draw.rounded_rectangle(left_box, radius=12, fill=(21, 25, 34), outline=(51, 65, 85), width=2)
        draw.rounded_rectangle(right_box, radius=12, fill=(18, 30, 28), outline=(34, 197, 94), width=2)
        draw.text((56, 156), data.get("beforeTitle", "BEFORE"), font=f_sec, fill=(148, 163, 184))
        draw.text((678, 156), data.get("afterTitle", "AFTER — LIVE VISUAL PROOF"), font=f_sec, fill=(74, 222, 128))
        paste_contained(img, before_img, (48, 190, 610, 634))
        paste_contained(img, after_img, (670, 190, 1232, 634))
    elif hero_img and os.path.exists(hero_img):
        # Mode 1: Full-width visual proof frame (UI screenshot, Blender/CAD render, video frame)
        hero_box = (36, 138, 1244, 648)
        draw.rounded_rectangle(hero_box, radius=12, fill=(18, 24, 32), outline=(34, 197, 94), width=2)
        paste_contained(img, hero_img, (48, 148, 1232, 638))
    else:
        # Mode 3: Text Before -> After (CLI / backend / enforceable rules)
        left_box = (36, 142, 622, 646)
        right_box = (658, 142, 1244, 646)
        draw.rounded_rectangle(left_box, radius=12, fill=(21, 25, 34), outline=(51, 65, 85), width=2)
        draw.rounded_rectangle(right_box, radius=12, fill=(18, 30, 28), outline=(34, 197, 94), width=2)

        draw.text((56, 158), data.get("beforeTitle", "BEFORE / INPUT"), font=f_sec, fill=(148, 163, 184))
        draw.line([(56, 186), (602, 186)], fill=(45, 55, 72), width=1)
        draw_wrapped(draw, data.get("beforeText", ""), 56, 202, f_mono, (203, 213, 225), max_chars=54, line_h=24, max_lines=17)

        draw.text((678, 158), data.get("afterTitle", "LIVE RESULT (VERIFIED NOW)"), font=f_sec, fill=(74, 222, 128))
        draw.line([(678, 186), (1224, 186)], fill=(30, 70, 56), width=1)
        draw_wrapped(draw, data.get("afterText", ""), 678, 202, f_mono, (220, 252, 231), max_chars=54, line_h=24, max_lines=17)

    # Footer bar
    draw.rectangle([0, 668, W, H], fill=(22, 27, 36))
    draw.line([(0, 668), (W, 668)], fill=(45, 55, 72), width=1)
    footer = data.get("footer", "Factory Showroom: http://127.0.0.1:8795")
    draw.text((36, 684), footer[:125], font=f_foot, fill=(148, 163, 184))

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    img.save(args.out, format="PNG")
    print(f"Rendered Show-Me card: {args.out}")


if __name__ == "__main__":
    main()
