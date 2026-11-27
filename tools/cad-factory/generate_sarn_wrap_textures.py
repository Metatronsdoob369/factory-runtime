"""
generate_sarn_wrap_textures.py  —  Official SARN+ Brand-Authentic 4K F1 Livery Wrap Generator

Extracts the real SARN+ wide futuristic wordmark and Hex-Helmet Orbital Crest from
tools/cad-factory/brand_assets/ with clean alpha cutouts and synthesizes 3 selectable
4K PBR F1 livery wrap skins:
  1. copper_cyan     (Hero default: Liquid Metallic Copper-Bronze + Electric Ice-Cyan + Exposed Carbon)
  2. obsidian_chrome (Stealth Pre-Preg Carbon + Obsidian + Copper Orange SARN+ + Chrome Crest)
  3. glacier_works   (Satin Pearl White + Liquid Copper + Electric Cyan + Obsidian SARN+)
"""

import json
import os
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
BRAND_DIR = os.path.join(SCRIPT_DIR, "brand_assets")
OUT_DIR = "/tmp/sarn_wrap"
WEB_WRAPS_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "../f1-configurator/wraps"))
FONT_DIR = "/mnt/c/Windows/Fonts"


def load_font(name: str, size: int):
    for cand in [
        os.path.join(FONT_DIR, name),
        os.path.join(FONT_DIR, "bahnschrift.ttf"),
        os.path.join(FONT_DIR, "arialbd.ttf"),
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]:
        if os.path.exists(cand):
            return ImageFont.truetype(cand, size)
    return ImageFont.load_default()


def extract_wordmark_sarn(tint_rgb=None, plus_tint_rgb=None) -> Image.Image:
    """
    Extract the official wide 'SARN+' futuristic wordmark cleanly from wordmark_sarn.png
    (x in [302, 978], y in [0, 144]) using chroma/luminance key so background is 100% transparent.
    Optionally tint the '+' symbol separately (x >= 605 inside crop) in a highlight accent color.
    """
    im = Image.open(os.path.join(BRAND_DIR, "wordmark_sarn.png")).convert("RGB")
    crop = im.crop((302, 0, 978, 144))
    arr = np.asarray(crop, dtype=np.float32)
    # Orange wordmark has high R and brightness; faint ghost backdrop on far right is very dim (<45)
    lum = np.max(arr, axis=-1)
    # Smooth alpha ramp: suppress dim ghosting (<62) cleanly, solid above 125
    alpha = np.clip((lum - 62.0) / (132.0 - 62.0), 0.0, 1.0)
    if tint_rgb is not None:
        r, g, b = tint_rgb
        rgb = np.zeros_like(arr)
        rgb[..., 0] = r
        rgb[..., 1] = g
        rgb[..., 2] = b
    else:
        rgb = arr.copy()
    if plus_tint_rgb is not None:
        # The '+' superscript lives cleanly in the top-right region of the crop (x >= 604, y <= 62)
        pr, pg, pb = plus_tint_rgb
        rgb[:62, 604:, 0] = pr
        rgb[:62, 604:, 1] = pg
        rgb[:62, 604:, 2] = pb
    rgba = np.dstack([rgb, alpha * 255.0]).clip(0, 255).astype(np.uint8)
    out = Image.fromarray(rgba, "RGBA")
    bbox = out.getbbox()
    return out.crop(bbox) if bbox else out


def extract_tagline_sarn(tint_rgb=(255, 255, 255)) -> Image.Image:
    """Extract full 'SOVEREIGN AUTONOMOUS RACING NETWORK' crisp sub-wordmark."""
    im = Image.open(os.path.join(BRAND_DIR, "wordmark_sarn.png")).convert("RGB")
    crop = im.crop((292, 144, 1020, 184))
    arr = np.asarray(crop, dtype=np.float32)
    lum = np.max(arr, axis=-1)
    alpha = np.clip((lum - 48.0) / (115.0 - 48.0), 0.0, 1.0)
    rgb = np.zeros_like(arr)
    rgb[..., 0], rgb[..., 1], rgb[..., 2] = tint_rgb
    rgba = np.dstack([rgb, alpha * 255.0]).clip(0, 255).astype(np.uint8)
    out = Image.fromarray(rgba, "RGBA")
    bbox = out.getbbox()
    return out.crop(bbox) if bbox else out


def extract_crest(kind: str = "chrome", tint_rgb=None) -> Image.Image:
    """
    Extract the Hex-Helmet + Orbital Ring crest with transparent background.
    kind='chrome' uses crest_chrome.jpg (pure black background + crisp metallic lines).
    kind='copper' uses crest_copper.jpg (extracts the raised copper-bronze relief cleanly).
    """
    if kind == "chrome":
        im = Image.open(os.path.join(BRAND_DIR, "crest_chrome.jpg")).convert("RGB")
        arr = np.asarray(im, dtype=np.float32).copy()
        # Mask out tiny sparkle watermark in bottom-right corner
        arr[-90:, -90:] = 0.0
        lum = np.max(arr, axis=-1)
        alpha = np.clip((lum - 26.0) / (72.0 - 26.0), 0.0, 1.0)
        if tint_rgb is not None:
            norm_l = (lum / 255.0)[..., None]
            rgb = np.clip(norm_l * np.array(tint_rgb, dtype=np.float32) * 1.15, 0, 255)
        else:
            rgb = arr
        rgba = np.dstack([rgb, alpha * 255.0]).clip(0, 255).astype(np.uint8)
        out = Image.fromarray(rgba, "RGBA")
        bbox = out.getbbox()
        return out.crop(bbox) if bbox else out
    else:
        im = Image.open(os.path.join(BRAND_DIR, "crest_copper.jpg")).convert("RGB")
        arr = np.asarray(im, dtype=np.float32)
        # Copper relief is strongly warm (R - B > 20) vs cool dark charcoal background
        warmth = arr[..., 0] - arr[..., 2]
        alpha = np.clip((warmth - 18.0) / (58.0 - 18.0), 0.0, 1.0)
        if tint_rgb is not None:
            lum = (arr[..., 0] / 200.0).clip(0, 1.2)[..., None]
            rgb = np.clip(lum * np.array(tint_rgb, dtype=np.float32), 0, 255)
        else:
            # Slightly brighten the rich copper metallic highlight
            rgb = np.clip(arr * 1.28, 0, 255)
        rgba = np.dstack([rgb, alpha * 255.0]).clip(0, 255).astype(np.uint8)
        out = Image.fromarray(rgba, "RGBA")
        bbox = out.getbbox()
        return out.crop(bbox) if bbox else out


def paste_centered(base: Image.Image, overlay: Image.Image, cx: int, cy: int,
                   target_w: int = None, target_h: int = None, angle_deg: float = 0.0, opacity: float = 1.0):
    ov = overlay.copy()
    if target_w and not target_h:
        ratio = target_w / ov.width
        ov = ov.resize((target_w, max(1, int(ov.height * ratio))), Image.Resampling.LANCZOS)
    elif target_h and not target_w:
        ratio = target_h / ov.height
        ov = ov.resize((max(1, int(ov.width * ratio)), target_h), Image.Resampling.LANCZOS)
    elif target_w and target_h:
        ov = ov.resize((target_w, target_h), Image.Resampling.LANCZOS)

    if angle_deg != 0.0:
        ov = ov.rotate(angle_deg, expand=True, resample=Image.Resampling.BICUBIC)
    if opacity < 1.0:
        a = ov.getchannel("A").point(lambda v: int(v * opacity))
        ov.putalpha(a)
    base.paste(ov, (int(cx - ov.width / 2), int(cy - ov.height / 2)), ov)


def make_twill_carbon_tile(size: int = 512, cell: int = 16):
    y, x = np.mgrid[0:size, 0:size]
    ix = (x // cell) % 4
    iy = (y // cell) % 4
    horiz = ((ix + iy) % 4) < 2
    u = (x % cell) / float(cell)
    v = (y % cell) / float(cell)
    h_h = np.sin(np.pi * u) * (0.65 + 0.35 * np.sin(np.pi * v))
    h_v = np.sin(np.pi * v) * (0.65 + 0.35 * np.sin(np.pi * u))
    height = np.where(horiz, h_h, h_v)

    base = np.where(horiz, 20.0 + 26.0 * height, 14.0 + 18.0 * height)
    albedo = np.stack([base * 0.96, base * 0.99, base * 1.07], axis=-1).clip(0, 255).astype(np.uint8)

    gx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 2.4
    gy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 2.4
    nz = np.ones_like(height)
    norm = np.sqrt(gx * gx + gy * gy + nz * nz)
    normal = np.stack([
        ((-gx / norm) * 0.5 + 0.5) * 255.0,
        ((-gy / norm) * 0.5 + 0.5) * 255.0,
        ((nz / norm) * 0.5 + 0.5) * 255.0,
    ], axis=-1).clip(0, 255).astype(np.uint8)
    return Image.fromarray(albedo, "RGB"), Image.fromarray(normal, "RGB")


def tile_carbon(w: int, h: int, carbon_tile: Image.Image) -> Image.Image:
    small = carbon_tile.resize((128, 128), Image.Resampling.BILINEAR)
    bg = Image.new("RGB", (w, h))
    for ty in range(0, h, 128):
        for tx in range(0, w, 128):
            bg.paste(small, (tx, ty))
    return bg


def make_vertical_gradient(w: int, h: int, top_rgb, mid_rgb, bot_rgb) -> Image.Image:
    """Smooth metallic automotive paint tonal gradient (rich copper highlight -> deep bronze belly)."""
    y = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    t1 = np.clip(y * 2.0, 0.0, 1.0)
    t2 = np.clip((y - 0.5) * 2.0, 0.0, 1.0)
    c_top = np.array(top_rgb, dtype=np.float32)
    c_mid = np.array(mid_rgb, dtype=np.float32)
    c_bot = np.array(bot_rgb, dtype=np.float32)
    col = np.where(y < 0.5, c_top * (1 - t1) + c_mid * t1, c_mid * (1 - t2) + c_bot * t2)
    col = np.broadcast_to(col, (h, w, 3)).clip(0, 255).astype(np.uint8)
    return Image.fromarray(col, "RGB")


SKINS = {
    "babyblue_copper": {
        "label": "Baby Blue + Liquid Copper",
        "body_top": (152, 216, 246),               # Crisp Gulf / Ice Baby Blue highlight
        "body_mid": (104, 186, 232),               # Rich Satin Baby Blue core
        "body_bot": (62, 142, 194),                # Deeper sky-blue undercut shade
        "ribbon_primary": (212, 102, 42, 255),     # Liquid Metallic Copper highlights!
        "ribbon_secondary": (255, 255, 255, 220),  # Crisp white accent line
        "wordmark_tint": (16, 24, 38),             # Razor-sharp obsidian 'SARN' on baby blue
        "plus_tint": (224, 106, 40),               # Glowing Liquid Copper '+'
        "rear_wm_tint": (252, 254, 255),
        "tagline_tint": (24, 36, 54),
        "crest_kind": "copper",
        "crest_tint": (188, 78, 24),               # Rich burnished copper crest on baby blue
        "tire_ring": (244, 248, 252),              # Crisp White sidewall ring
        "tire_tick": (224, 108, 44),               # Liquid Copper accent notches
    },
    "teal_copper": {
        "label": "Racing Teal + Liquid Copper",
        "body_top": (26, 178, 172),                # Metallic Racing Teal top sheen
        "body_mid": (12, 134, 136),                # Deep Petronas/Oceanic Teal core
        "body_bot": (6, 82, 90),                   # Deep abyssal teal belly
        "ribbon_primary": (222, 108, 44, 255),     # Liquid Metallic Copper highlights!
        "ribbon_secondary": (190, 248, 245, 220),
        "wordmark_tint": (252, 254, 255),          # Crisp pure white 'SARN' on teal
        "plus_tint": (236, 120, 48),               # Glowing Liquid Copper '+'
        "rear_wm_tint": (252, 254, 255),
        "tagline_tint": (242, 182, 132),           # Warm brushed copper tagline
        "crest_kind": "chrome",
        "crest_tint": (244, 146, 78),              # Crisp luminous brushed copper crest on teal!
        "tire_ring": (224, 112, 46),               # Liquid Copper sidewall ring
        "tire_tick": (56, 232, 224),               # Electric teal accent notches
    },
    "copper_cyan": {
        "label": "Liquid Copper Works",
        "body_top": (212, 118, 56),
        "body_mid": (176, 84, 34),
        "body_bot": (118, 48, 18),
        "ribbon_primary": (62, 232, 242, 255),     # Electric Ice-Cyan (exact Image #2 match!)
        "ribbon_secondary": (255, 255, 255, 220),  # Crisp white pinstripe
        "wordmark_tint": (252, 254, 255),          # Pure crisp white SARN+
        "plus_tint": (62, 232, 242),
        "rear_wm_tint": (252, 254, 255),
        "tagline_tint": (228, 248, 255),
        "crest_kind": "chrome",
        "crest_tint": (255, 224, 188),             # Crisp champagne-copper metallic badge on copper bodywork!
        "tire_ring": (242, 245, 248),              # Crisp White Pirelli-style ring (exact Image #2!)
        "tire_tick": (62, 232, 242),
    },
    "obsidian_chrome": {
        "label": "Obsidian Stealth + Copper",
        "body_top": (22, 25, 32),
        "body_mid": (14, 17, 23),
        "body_bot": (8, 10, 14),
        "ribbon_primary": (235, 108, 28, 255),     # Burnished Liquid Copper ribbon
        "ribbon_secondary": (210, 218, 230, 235),  # Brushed chrome pinstripe
        "wordmark_tint": None,                     # Original glowing SARN+ orange gradient!
        "plus_tint": None,
        "rear_wm_tint": (252, 254, 255),
        "tagline_tint": (245, 145, 55),
        "crest_kind": "chrome",
        "crest_tint": None,                        # Full Chrome Checkered Hex-Helmet Crest!
        "tire_ring": (245, 105, 20),
        "tire_tick": (225, 230, 240),
    },
    "glacier_works": {
        "label": "Glacier Pearl Works",
        "body_top": (240, 244, 248),
        "body_mid": (222, 228, 236),
        "body_bot": (190, 198, 210),
        "ribbon_primary": (196, 88, 30, 255),      # Liquid Copper aero slash
        "ribbon_secondary": (0, 214, 232, 255),    # Electric Cyan trim
        "wordmark_tint": (14, 18, 28),             # Deep obsidian SARN+ on pearl white!
        "plus_tint": (218, 98, 34),
        "rear_wm_tint": (14, 18, 28),
        "tagline_tint": (196, 88, 30),
        "crest_kind": "copper",
        "crest_tint": (196, 88, 30),
        "tire_ring": (0, 214, 232),
        "tire_tick": (240, 96, 20),
    },
}


def build_skin(skin_key: str, carbon_tile: Image.Image):
    cfg = SKINS[skin_key]
    wm = extract_wordmark_sarn(cfg["wordmark_tint"], cfg.get("plus_tint"))
    wm_rear = extract_wordmark_sarn(cfg.get("rear_wm_tint", (252, 254, 255)), cfg.get("plus_tint"))
    tagline = extract_tagline_sarn(cfg["tagline_tint"])
    crest = extract_crest(cfg["crest_kind"], cfg["crest_tint"])

    # ---------------- 1. SIDE WRAP (4096 x 1024) ----------------
    W, H = 4096, 1024
    def pt(u, v):
        return (int(u * W), int((1.0 - v) * H))

    # Base: metallic gradient over painted upper body, raw exposed carbon floor/undercut below!
    paint_grad = make_vertical_gradient(W, H, cfg["body_top"], cfg["body_mid"], cfg["body_bot"]).convert("RGBA")
    carbon_bg = tile_carbon(W, H, carbon_tile).convert("RGBA")

    # Mask: everything above Venturi floor sill (v > 0.16..0.24) is metallic paint; below is raw exposed carbon!
    mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(mask).polygon([
        pt(0.00, 0.34), pt(0.22, 0.24), pt(0.55, 0.22), pt(0.75, 0.20),
        pt(1.00, 0.10), pt(1.00, 1.00), pt(0.00, 1.00),
    ], fill=255)
    img = Image.composite(paint_grad, carbon_bg, mask)
    draw = ImageDraw.Draw(img, "RGBA")

    # Signature Image #2 sweeping Electric Cyan / Accent Ribbons:
    # A. Dorsal engine-cover spine sweeping smoothly down from roll-hoop airbox to rear wing!
    draw.polygon([
        pt(0.16, 0.72), pt(0.28, 0.82), pt(0.46, 0.90), pt(0.46, 0.97),
        pt(0.26, 0.89), pt(0.15, 0.79),
    ], fill=cfg["ribbon_primary"])

    # B. Sleek lower sidepod undercut sweep hugging the carbon floor (exact Image #2 curve!)
    draw.polygon([
        pt(0.21, 0.25), pt(0.32, 0.23), pt(0.56, 0.23), pt(0.68, 0.28),
        pt(0.68, 0.31), pt(0.56, 0.27), pt(0.32, 0.27), pt(0.21, 0.30),
    ], fill=cfg["ribbon_primary"])

    # C. Forward nosecone top shoulder accent stripe flowing smoothly ahead of cockpit to front wing!
    draw.polygon([
        pt(0.64, 0.53), pt(0.78, 0.45), pt(0.99, 0.16), pt(0.99, 0.21),
        pt(0.79, 0.49), pt(0.64, 0.57),
    ], fill=cfg["ribbon_primary"])

    # D. Rear wing endplate vertical leading-edge accent trim + front wing lower lip accent
    draw.polygon([pt(0.085, 0.50), pt(0.108, 0.50), pt(0.108, 0.94), pt(0.085, 0.94)], fill=cfg["ribbon_primary"])
    draw.polygon([pt(0.86, 0.12), pt(1.00, 0.08), pt(1.00, 0.14), pt(0.86, 0.17)], fill=cfg["ribbon_primary"])

    # OFFICIAL BRAND GRAPHICS PLACEMENT (EXACT IMAGE #2 ANATOMY!):
    # 1. MASSIVE, CRISP OFFICIAL 'SARN+' WORDMARK ON THE SIDEPOD FLANK (lifted slightly for clean undercut clearance)
    paste_centered(img, wm, *pt(0.432, 0.436), target_w=510)
    # Crisp 'SOVEREIGN AUTONOMOUS RACING NETWORK' micro-tagline right beneath
    paste_centered(img, tagline, *pt(0.432, 0.358), target_w=455, opacity=0.95)

    # 2. OFFICIAL HEX-HELMET ORBITAL CREST ON FORWARD COCKPIT FLANK (U=0.675, V=0.395)
    paste_centered(img, crest, *pt(0.672, 0.395), target_h=128)

    # 3. OFFICIAL HEX-HELMET ORBITAL CREST ON REAR WING ENDPLATE (U=0.048, V=0.69)
    paste_centered(img, crest, *pt(0.048, 0.69), target_h=142)

    # 4. OFFICIAL HEX-HELMET ORBITAL CREST ON FRONT WING ENDPLATE (U=0.905, V=0.23)
    paste_centered(img, crest, *pt(0.908, 0.24), target_h=96)

    side_out = img.convert("RGB")

    # ---------------- 2. TOP PLAN WRAP (4096 x 1600) ----------------
    WT, HT = 4096, 1600
    def ptt(u, v):
        return (int(u * WT), int(v * HT))

    top_paint = make_vertical_gradient(WT, HT, cfg["body_mid"], cfg["body_top"], cfg["body_mid"]).convert("RGBA")
    top_carbon = tile_carbon(WT, HT, carbon_tile).convert("RGBA")

    # Mask: center fuselage, sidepod decks, nose, front wing flaps, rear wing upper flap painted; outer floor exposed carbon
    tmask = Image.new("L", (WT, HT), 0)
    td = ImageDraw.Draw(tmask)
    td.polygon([
        ptt(0.14, 0.35), ptt(0.30, 0.20), ptt(0.67, 0.20), ptt(0.79, 0.36),
        ptt(0.98, 0.44), ptt(0.98, 0.56), ptt(0.79, 0.64), ptt(0.67, 0.80),
        ptt(0.30, 0.80), ptt(0.14, 0.65),
    ], fill=255)
    # Front wing & rear wing upper aero planes painted
    td.rectangle([ptt(0.84, 0.04), ptt(0.98, 0.96)], fill=255)
    td.rectangle([ptt(0.00, 0.21), ptt(0.12, 0.79)], fill=255)

    timg = Image.composite(top_paint, top_carbon, tmask)
    tdraw = ImageDraw.Draw(timg, "RGBA")

    # Dorsal Cyan/Accent center spine down the engine cover!
    tdraw.polygon([
        ptt(0.15, 0.482), ptt(0.47, 0.472), ptt(0.47, 0.528), ptt(0.15, 0.518),
    ], fill=cfg["ribbon_primary"])

    # Twin sleek Cyan/Accent edge ribbons running down the nose shoulders & front wing leading edge
    for sign in (-1.0, 1.0):
        tdraw.line([
            ptt(0.58, 0.5 + sign * 0.11),
            ptt(0.76, 0.5 + sign * 0.062),
            ptt(0.96, 0.5 + sign * 0.022),
        ], fill=cfg["ribbon_primary"], width=22)
        # Front wing leading edge cyan/accent highlight
        tdraw.line([ptt(0.935, 0.5 + sign * 0.46), ptt(0.975, 0.5 + sign * 0.06)],
                   fill=cfg["ribbon_primary"], width=18)

    # Rear wing upper DRS flap: crisp accent trailing strip + HUGE OFFICIAL 'SARN+' WORDMARK across the span!
    tdraw.rectangle([ptt(0.00, 0.21), ptt(0.022, 0.79)], fill=cfg["ribbon_primary"])
    paste_centered(timg, wm_rear, *ptt(0.068, 0.50), target_w=540, angle_deg=-90)

    # Nosecone top deck: Official Hex-Helmet Crest + crisp SARN+ wordmark!
    paste_centered(timg, crest, *ptt(0.885, 0.50), target_h=120, angle_deg=-90)
    paste_centered(timg, wm, *ptt(0.755, 0.50), target_w=240, angle_deg=-90)

    top_out = timg.convert("RGB")

    # ---------------- 3. TIRE SIDEWALL (1024 x 1024) ----------------
    S = 1024
    y, x = np.mgrid[0:S, 0:S]
    cx, cy = S // 2, S // 2
    r = np.hypot(x - cx, y - cy) / (S * 0.5)
    grain = (14 + 3.0 * np.sin(r * 120.0)).clip(9, 24).astype(np.uint8)
    tire = Image.fromarray(np.stack([grain, grain, (grain * 1.05).clip(0, 255).astype(np.uint8)], axis=-1))
    td2 = ImageDraw.Draw(tire)
    box_out = [int(cx - S * 0.405), int(cy - S * 0.405), int(cx + S * 0.405), int(cy + S * 0.405)]
    td2.arc(box_out, start=-66, end=66, fill=cfg["tire_ring"], width=22)
    td2.arc(box_out, start=114, end=246, fill=cfg["tire_ring"], width=22)
    box_in = [int(cx - S * 0.365), int(cy - S * 0.365), int(cx + S * 0.365), int(cy + S * 0.365)]
    td2.arc(box_in, start=74, end=106, fill=cfg["tire_tick"], width=10)
    td2.arc(box_in, start=254, end=286, fill=cfg["tire_tick"], width=10)

    # Save skin files into web wraps directory
    os.makedirs(WEB_WRAPS_DIR, exist_ok=True)
    side_out.save(os.path.join(WEB_WRAPS_DIR, f"{skin_key}_side.png"))
    top_out.save(os.path.join(WEB_WRAPS_DIR, f"{skin_key}_top.png"))
    tire.save(os.path.join(WEB_WRAPS_DIR, f"{skin_key}_tire.png"))

    # Default hero skin also written to /tmp/sarn_wrap/ for Blender GLB embedding
    default_hero = os.environ.get("SARN_HERO_SKIN", "babyblue_copper")
    if skin_key == default_hero:
        side_out.save(os.path.join(OUT_DIR, "sarn_side_wrap.png"))
        top_out.save(os.path.join(OUT_DIR, "sarn_top_wrap.png"))
        tire.save(os.path.join(OUT_DIR, "tire_sidewall.png"))


def hex_to_rgb(hx: str, fallback=(120, 180, 220)):
    s = str(hx or "").strip().lstrip("#")
    if len(s) == 6:
        try:
            return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
        except ValueError:
            pass
    return fallback


def scale_rgb(rgb, factor: float):
    return tuple(int(max(0, min(255, round(c * factor)))) for c in rgb)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    c_alb, c_nrm = make_twill_carbon_tile(512, 16)
    c_alb.save(os.path.join(OUT_DIR, "carbon_weave_albedo.png"))
    c_nrm.save(os.path.join(OUT_DIR, "carbon_weave_normal.png"))

    if len(sys.argv) >= 3 and sys.argv[1] == "--custom-json":
        spec = json.loads(sys.argv[2])
        key = str(spec["key"])
        body = hex_to_rgb(spec.get("body_hex"), (24, 118, 92))
        hi = hex_to_rgb(spec.get("highlight_hex"), (224, 112, 44))
        lum = 0.299 * body[0] + 0.587 * body[1] + 0.114 * body[2]
        wm_default = (16, 22, 34) if lum > 155 else (252, 254, 255)
        wm = hex_to_rgb(spec.get("wordmark_hex"), wm_default) if spec.get("wordmark_hex") else wm_default
        plus = hex_to_rgb(spec.get("plus_hex"), hi) if spec.get("plus_hex") else hi
        tire = hex_to_rgb(spec.get("tire_hex"), hi) if spec.get("tire_hex") else hi
        SKINS[key] = {
            "label": spec.get("label", key),
            "body_top": scale_rgb(body, 1.24),
            "body_mid": body,
            "body_bot": scale_rgb(body, 0.62),
            "ribbon_primary": (*hi, 255),
            "ribbon_secondary": (255, 255, 255, 220),
            "wordmark_tint": wm,
            "plus_tint": plus,
            "rear_wm_tint": (252, 254, 255) if lum <= 155 else wm,
            "tagline_tint": wm if lum > 155 else scale_rgb(hi, 1.15),
            "crest_kind": "chrome" if lum <= 155 else "copper",
            "crest_tint": scale_rgb(hi, 1.12),
            "tire_ring": tire,
            "tire_tick": scale_rgb(body, 1.25) if lum <= 155 else hi,
        }
        build_skin(key, c_alb)
        print(f"[sarn-brand-wrap] Built CUSTOM 4K skin '{key}' -> {WEB_WRAPS_DIR}")
        return

    for key in SKINS:
        build_skin(key, c_alb)
        print(f"[sarn-brand-wrap] Built 4K skin '{key}' -> {WEB_WRAPS_DIR}")


if __name__ == "__main__":
    main()
