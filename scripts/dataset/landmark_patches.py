"""Non-destructive landmark refinement patch layer for the Tier 1 fine mosaic.

Patches live independently under `data/city-fine/patches/` and are composited
in-memory at DZI publish time without ever modifying `city-fine-mosaic.png`
or `infer-step2500/quadrants/`.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image
from pyproj import Transformer

from scripts.imagery import DEFAULT_CITY_DIR, REPO_ROOT
from scripts.imagery.reproject import load_grid_origin

DEFAULT_PATCHES_DIR = REPO_ROOT / "data/city-fine/patches"
DEFAULT_QUADRANTS_DIR = REPO_ROOT / "data/city-fine/infer-step2500/quadrants"
DEFAULT_FINE_MANIFEST = REPO_ROOT / "data/city-fine/manifest.json"
FINE_MPP = 1.5625
DEFAULT_FEATHER_PX = 36

# All 27 game landmarks covered by `fine-6th-ring` (1.5625 m/px).
# Each entry: (id, name_zh, lon, lat, size_px, offset_px_xy)
FINE_LANDMARK_SPECS: list[tuple[str, str, float, float, int, tuple[int, int]]] = [
    # Core (8)
    ("forbidden-city",    "故宫",               116.3907, 39.9163, 768, (0, 0)),
    ("tiananmen",         "天安门广场与大剧院", 116.3895, 39.9052, 768, (0, 0)),
    ("drum-tower",        "钟鼓楼",             116.3896, 39.9395, 512, (0, 0)),
    ("temple-of-heaven",  "天坛祈年殿",         116.4065, 39.8825, 512, (0, 0)),
    ("beihai-park",       "北海公园白塔",       116.3845, 39.9250, 512, (0, 0)),
    ("yonghe-temple",     "雍和宫",             116.4112, 39.9472, 512, (0, 0)),
    ("sanlitun",          "三里屯",             116.4494, 39.9351, 512, (0, 0)),
    ("workers-stadium",   "工人体育场",         116.4418, 39.9301, 512, (0, 0)),
    # Mid-Ring (12)
    ("olympic-tower",     "奥林匹克塔",         116.3924, 40.0029, 512, (0, 0)),
    ("birds-nest",        "鸟巢与水立方",       116.3885, 39.9918, 640, (-70, 0)),
    ("cbd-china-zun",     "CBD 央视总部与中国尊", 116.4590, 39.9135, 512, (0, 0)),
    ("chaoyang-park",     "朝阳公园",           116.4765, 39.9438, 640, (0, 0)),
    ("wangjing-soho",     "望京 SOHO",          116.4748, 39.9967, 512, (0, 0)),
    ("798-art-zone",      "798 艺术区",         116.4898, 39.9841, 512, (0, 0)),
    ("summer-palace",     "颐和园佛香阁",       116.2665, 39.9965, 640, (0, 0)),
    ("yuanmingyuan",      "圆明园",             116.3005, 40.0080, 640, (0, 0)),
    ("zhongguancun",      "中关村",             116.3084, 39.9834, 512, (0, 0)),
    ("cctv-tower",        "中央电视塔",         116.3001, 39.9182, 512, (0, 0)),
    ("beijing-west-stn",  "北京西站",           116.3150, 39.8946, 512, (0, 0)),
    ("beijing-south-stn", "北京南站",           116.3730, 39.8650, 512, (0, 0)),
    # 5th-to-6th Ring newly covered by fine-6th-ring (7)
    ("fragrant-hills",    "香山",               116.1825, 39.9915, 512, (0, 0)),
    ("shougang-park",     "首钢园滑雪大跳台",   116.1530, 39.9110, 512, (0, 0)),
    ("lugou-bridge",      "卢沟桥与宛平城",     116.2155, 39.8495, 640, (0, 0)),
    ("capital-airport",   "首都国际机场 T3",    116.6095, 40.0725, 768, (0, 0)),
    ("tongzhou-canal",    "通州大运河",         116.6780, 39.9080, 512, (0, 0)),
    ("universal-beijing", "北京环球影城",       116.6820, 39.8540, 640, (0, 0)),
    ("nanhaizi-park",     "南海子公园",         116.4690, 39.7760, 512, (0, 0)),
]


def make_feather_mask(width: int, height: int, margin: int = DEFAULT_FEATHER_PX) -> np.ndarray:
    """Smoothstep rectangular mask: 0 at outer border, 1 inside margin."""
    if margin <= 0:
        return np.ones((height, width), dtype=np.float32)
    y = np.arange(height, dtype=np.float32)
    x = np.arange(width, dtype=np.float32)
    d = np.minimum(np.minimum(x, width - 1 - x)[None, :], np.minimum(y, height - 1 - y)[:, None])
    t = np.clip(d / float(margin), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def color_match_border(src_arr: np.ndarray, ref_arr: np.ndarray, border_w: int = 28) -> np.ndarray:
    """Align per-channel mean & gentle std on outer ring to eliminate any global tint shift."""
    h, w, _ = src_arr.shape
    ring = np.zeros((h, w), dtype=bool)
    bw = max(4, min(border_w, h // 4, w // 4))
    ring[:bw, :] = ring[-bw:, :] = ring[:, :bw] = ring[:, -bw:] = True
    out = src_arr.copy()
    for c in range(3):
        s_ring = src_arr[:, :, c][ring]
        r_ring = ref_arr[:, :, c][ring]
        s_mean, s_std = float(s_ring.mean()), max(float(s_ring.std()), 1e-3)
        r_mean, r_std = float(r_ring.mean()), max(float(r_ring.std()), 1e-3)
        gain = 1.0 + 0.5 * (r_std / s_std - 1.0)
        out[:, :, c] = np.clip((src_arr[:, :, c] - s_mean) * gain + r_mean, 0.0, 255.0)
    return out


def blend_patch(
    gen_img: Image.Image,
    ref_img: Image.Image,
    *,
    feather_px: int = DEFAULT_FEATHER_PX,
    color_match: bool = True,
) -> tuple[Image.Image, float, float]:
    """Resize generated patch to match ref_img, color-match border, and feather-blend."""
    w, h = ref_img.size
    if gen_img.size != (w, h):
        gen_img = gen_img.resize((w, h), Image.Resampling.LANCZOS)
    ref_arr = np.asarray(ref_img.convert("RGB"), dtype=np.float32)
    gen_arr = np.asarray(gen_img.convert("RGB"), dtype=np.float32)

    ring = np.zeros((h, w), dtype=bool)
    bw = max(4, min(20, h // 4, w // 4))
    ring[:bw, :] = ring[-bw:, :] = ring[:, :bw] = ring[:, -bw:] = True
    raw_l1 = float(np.abs(gen_arr[ring] - ref_arr[ring]).mean())

    matched_arr = color_match_border(gen_arr, ref_arr) if color_match else gen_arr
    matched_l1 = float(np.abs(matched_arr[ring] - ref_arr[ring]).mean())

    mask = make_feather_mask(w, h, margin=feather_px)[:, :, None]
    blended = np.clip(matched_arr * mask + ref_arr * (1.0 - mask), 0.0, 255.0).astype(np.uint8)
    return Image.fromarray(blended, mode="RGB"), raw_l1, matched_l1


def crop_from_quadrants(
    quadrants_dir: Path, x0: int, y0: int, size: int
) -> Image.Image:
    """Assemble a size×size RGB crop from 512px fine quadrants without loading the 1.6GB mosaic."""
    x1, y1 = x0 + size, y0 + size
    canvas = Image.new("RGB", (size, size), (0, 0, 0))
    for qr in range(y0 // 512, (y1 - 1) // 512 + 1):
        for qc in range(x0 // 512, (x1 - 1) // 512 + 1):
            qp = quadrants_dir / f"q{qc:+04d}_{qr:+04d}.png"
            if qp.exists():
                with Image.open(qp) as im:
                    canvas.paste(im.convert("RGB"), (qc * 512 - x0, qr * 512 - y0))
    return canvas


def apply_patches_to_mosaic(
    mosaic_rgb: Image.Image,
    fine_manifest: dict,
    patches_manifest_path: Path,
) -> list[dict]:
    """Composite all enabled patches onto an in-memory copy of mosaic_rgb (mutates mosaic_rgb in memory only)."""
    if not patches_manifest_path.exists():
        return []
    pm = json.loads(patches_manifest_path.read_text(encoding="utf-8"))
    root = patches_manifest_path.parent
    win_size = int(fine_manifest["size"])
    min_col = min(int(w["col"]) for w in fine_manifest["windows"])
    min_row = min(int(w["row"]) for w in fine_manifest["windows"])
    mosaic_origin_x = min_col * win_size
    mosaic_origin_y = min_row * win_size
    mw, mh = mosaic_rgb.size

    applied: list[dict] = []
    for entry in pm.get("patches", []):
        if not entry.get("enabled", True):
            continue
        refined_rel = entry.get("refined")
        if not refined_rel:
            continue
        refined_path = root / refined_rel
        if not refined_path.exists():
            continue
        x0, y0 = int(entry["origin_fine_px"][0]), int(entry["origin_fine_px"][1])
        size = int(entry["size"])
        mx = x0 - mosaic_origin_x
        my = y0 - mosaic_origin_y
        if mx < 0 or my < 0 or mx + size > mw or my + size > mh:
            raise ValueError(f"Patch {entry['id']} out of mosaic bounds: ({mx},{my},{size}) vs ({mw},{mh})")
        ref_crop = mosaic_rgb.crop((mx, my, mx + size, my + size))
        with Image.open(refined_path) as gen_im:
            blended, raw_l1, matched_l1 = blend_patch(
                gen_im,
                ref_crop,
                feather_px=int(entry.get("feather_px", DEFAULT_FEATHER_PX)),
                color_match=bool(entry.get("color_match", True)),
            )
        mosaic_rgb.paste(blended, (mx, my))
        applied.append({"id": entry["id"], "border_l1_raw": round(raw_l1, 2), "border_l1_matched": round(matched_l1, 2)})
    return applied


def cmd_init(
    patches_dir: Path,
    quadrants_dir: Path,
    city_dir: Path = DEFAULT_CITY_DIR,
) -> Path:
    """Extract native before.png crops for all 27 fine landmarks and write manifest.json."""
    patches_dir.mkdir(parents=True, exist_ok=True)
    ox, oy = load_grid_origin(city_dir)
    transformer = Transformer.from_crs("EPSG:4326", "EPSG:32650", always_xy=True)

    manifest_path = patches_dir / "manifest.json"
    existing_by_id: dict[str, dict] = {}
    if manifest_path.exists():
        old = json.loads(manifest_path.read_text(encoding="utf-8"))
        existing_by_id = {e["id"]: e for e in old.get("patches", [])}

    entries: list[dict] = []
    for lid, name_zh, lon, lat, size, (dx, dy) in FINE_LANDMARK_SPECS:
        ex, ny = transformer.transform(lon, lat)
        cx = (ex - ox) / FINE_MPP + dx
        cy = (oy - ny) / FINE_MPP + dy
        x0 = int(round(cx - size / 2))
        y0 = int(round(cy - size / 2))

        ldir = patches_dir / lid
        ldir.mkdir(parents=True, exist_ok=True)
        before_path = ldir / "before.png"
        if not before_path.exists():
            crop_from_quadrants(quadrants_dir, x0, y0, size).save(before_path)

        prev = existing_by_id.get(lid, {})
        refined_path = ldir / "refined.png"
        entries.append({
            "id": lid,
            "name_zh": name_zh,
            "lon": lon,
            "lat": lat,
            "size": size,
            "origin_fine_px": [x0, y0],
            "feather_px": prev.get("feather_px", DEFAULT_FEATHER_PX),
            "color_match": prev.get("color_match", True),
            "enabled": prev.get("enabled", True),
            "before": f"{lid}/before.png",
            "refined": f"{lid}/refined.png",
            "status": "ready" if refined_path.exists() else "pending",
        })

    manifest = {
        "version": 1,
        "mpp": FINE_MPP,
        "non_destructive": True,
        "base_mosaic": "data/city-fine/infer-step2500/city-fine-mosaic.png",
        "patches": entries,
    }
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest_path


def cmd_audit(patches_dir: Path) -> dict:
    """Measure border L1 for all ready patches and update manifest statuses."""
    manifest_path = patches_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    summary = {"total": len(manifest["patches"]), "ready": 0, "pending": 0, "metrics": []}
    for entry in manifest["patches"]:
        before_path = patches_dir / entry["before"]
        refined_path = patches_dir / entry["refined"]
        if not refined_path.exists():
            entry["status"] = "pending"
            summary["pending"] += 1
            continue
        with Image.open(before_path) as ref_im, Image.open(refined_path) as gen_im:
            _, raw_l1, matched_l1 = blend_patch(
                gen_im,
                ref_im,
                feather_px=int(entry.get("feather_px", DEFAULT_FEATHER_PX)),
                color_match=bool(entry.get("color_match", True)),
            )
        entry["status"] = "ready"
        entry["border_l1_raw"] = round(raw_l1, 2)
        entry["border_l1_matched"] = round(matched_l1, 2)
        summary["ready"] += 1
        summary["metrics"].append({
            "id": entry["id"],
            "name_zh": entry["name_zh"],
            "raw_l1": entry["border_l1_raw"],
            "matched_l1": entry["border_l1_matched"],
        })
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return summary


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Manage non-destructive landmark refinement patches.")
    sub = p.add_subparsers(dest="cmd", required=True)
    p_init = sub.add_parser("init", help="Extract native before.png crops and initialize patches/manifest.json.")
    p_init.add_argument("--patches-dir", type=Path, default=DEFAULT_PATCHES_DIR)
    p_init.add_argument("--quadrants-dir", type=Path, default=DEFAULT_QUADRANTS_DIR)

    p_audit = sub.add_parser("audit", help="Compute border L1 metrics for all refined patches.")
    p_audit.add_argument("--patches-dir", type=Path, default=DEFAULT_PATCHES_DIR)

    args = p.parse_args(argv)
    if args.cmd == "init":
        out = cmd_init(args.patches_dir, args.quadrants_dir)
        print(f"Initialized {out}")
    elif args.cmd == "audit":
        print(json.dumps(cmd_audit(args.patches_dir), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
