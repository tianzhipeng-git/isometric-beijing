"""Export the Tier 1 1.5625 m/px fine mosaic as a feathered-alpha WebP DZI detail region."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from scripts.dataset.landmark_patches import DEFAULT_PATCHES_DIR, apply_patches_to_mosaic
from scripts.dataset.publish_coarse_scene import SCENE_ID, export_dzi_vips
from scripts.imagery import DEFAULT_CITY_DIR, REPO_ROOT
from scripts.imagery.reproject import load_grid_origin

Image.MAX_IMAGE_PIXELS = None

DETAIL_ID = "fine-5th-ring"
DEFAULT_FEATHER_PX = 96


def compute_detail_bounds(
    fine_manifest: dict,
    coarse_scene: dict,
    *,
    city_dir: Path = DEFAULT_CITY_DIR,
) -> tuple[list[int], tuple[int, int]]:
    """Compute exact integer [x, y, w, h] bounds of the fine mosaic inside the coarse host grid."""
    fine_mpp = float(fine_manifest["mpp"])
    win_size = int(fine_manifest["size"])
    cols = [int(w["col"]) for w in fine_manifest["windows"]]
    rows = [int(w["row"]) for w in fine_manifest["windows"]]
    min_col, max_col = min(cols), max(cols)
    min_row, max_row = min(rows), max(rows)
    fine_w = (max_col - min_col + 1) * win_size
    fine_h = (max_row - min_row + 1) * win_size

    origin_x, origin_y = load_grid_origin(city_dir)
    fine_x0 = origin_x + min_col * fine_mpp * win_size
    fine_y0 = origin_y - min_row * fine_mpp * win_size

    coarse_mpp = float(coarse_scene["metersPerPixel"])
    coarse_x0 = float(coarse_scene["origin_32650"]["x0"])
    coarse_y0 = float(coarse_scene["origin_32650"]["y0"])

    raw = [
        (fine_x0 - coarse_x0) / coarse_mpp,
        (coarse_y0 - fine_y0) / coarse_mpp,
        fine_w * fine_mpp / coarse_mpp,
        fine_h * fine_mpp / coarse_mpp,
    ]
    bounds = [int(round(v)) for v in raw]
    for r, b in zip(raw, bounds):
        if abs(r - b) > 1e-2:
            raise ValueError(f"Fine mosaic is not integer-aligned to coarse grid: raw={raw}, rounded={bounds}")
    return bounds, (fine_w, fine_h)


def build_feathered_window_mask(
    fine_manifest: dict,
    *,
    feather_px: int = DEFAULT_FEATHER_PX,
    downsample: int = 8,
) -> Image.Image:
    """Build an L-mode alpha mask covering active windows, feathered inward by feather_px."""
    win_size = int(fine_manifest["size"])
    cols = [int(w["col"]) for w in fine_manifest["windows"]]
    rows = [int(w["row"]) for w in fine_manifest["windows"]]
    min_col, max_col = min(cols), max(cols)
    min_row, max_row = min(rows), max(rows)
    n_cols = max_col - min_col + 1
    n_rows = max_row - min_row + 1
    full_w, full_h = n_cols * win_size, n_rows * win_size

    step = win_size // downsample
    small = np.zeros((n_rows * step, n_cols * step), dtype=np.uint8)
    for w in fine_manifest["windows"]:
        cx = int(w["col"]) - min_col
        cy = int(w["row"]) - min_row
        small[cy * step : (cy + 1) * step, cx * step : (cx + 1) * step] = 255

    mask_small = Image.fromarray(small, mode="L")
    if feather_px > 0:
        half = max(2, feather_px // (2 * downsample))
        pad = half + 2
        padded = np.pad(small, pad, mode="constant", constant_values=0)
        # Erode by half and blur by half - 1 so fade spans ~feather_px strictly inside active windows (including outer bbox edges).
        eroded = Image.fromarray(padded, mode="L").filter(ImageFilter.MinFilter(size=2 * half + 1))
        feathered = eroded.filter(ImageFilter.BoxBlur(radius=half - 1))
        cropped = np.asarray(feathered)[pad:-pad, pad:-pad]
        mask_small = Image.fromarray(np.where(small > 0, cropped, 0).astype(np.uint8), mode="L")

    return mask_small.resize((full_w, full_h), Image.Resampling.BILINEAR)


def apply_alpha_and_save(rgb_image: Image.Image, alpha_mask: Image.Image, out_rgba_png: Path) -> Path:
    rgba = rgb_image.convert("RGB")
    rgba.putalpha(alpha_mask)
    out_rgba_png.parent.mkdir(parents=True, exist_ok=True)
    rgba.save(out_rgba_png, format="PNG", compress_level=1)
    return out_rgba_png


def stitch_fine_reference(manifest_path: Path, size: tuple[int, int]) -> Image.Image:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    root = manifest_path.parent
    win_size = int(manifest["size"])
    cols = [int(w["col"]) for w in manifest["windows"]]
    rows = [int(w["row"]) for w in manifest["windows"]]
    min_col, min_row = min(cols), min(rows)
    canvas = Image.new("RGB", size, (20, 24, 28))
    for w in manifest["windows"]:
        px = (int(w["col"]) - min_col) * win_size
        py = (int(w["row"]) - min_row) * win_size
        with Image.open(root / w["input"]) as im:
            canvas.paste(im.convert("RGB"), (px, py))
    return canvas


def wire_detail_regions(
    public_dir: Path,
    *,
    bounds: list[int],
    source_size: tuple[int, int],
    scene_id: str = SCENE_ID,
    detail_id: str = DETAIL_ID,
    has_reference: bool = False,
    max_zoom: int = 4,
) -> None:
    """Attach detailRegions to published.json (and referenceDetailRegions to scene.json)."""
    scene_dir = public_dir / "scenes" / scene_id
    art_entry = {
        "id": detail_id,
        "bounds": bounds,
        "sourceWidth": source_size[0],
        "sourceHeight": source_size[1],
        "dzi_url": f"/scenes/{scene_id}/details/{detail_id}/art.dzi",
        "maxZoom": max_zoom,
    }
    pub_path = scene_dir / "published.json"
    pub = json.loads(pub_path.read_text(encoding="utf-8"))
    pub["detailRegions"] = [art_entry]
    pub_path.write_text(json.dumps(pub, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if has_reference:
        ref_entry = {
            **art_entry,
            "dzi_url": f"/scenes/{scene_id}/details/{detail_id}/reference.dzi",
        }
        scene_path = scene_dir / "scene.json"
        scene = json.loads(scene_path.read_text(encoding="utf-8"))
        scene["referenceDetailRegions"] = [ref_entry]
        scene_path.write_text(json.dumps(scene, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Export Tier 1 fine mosaic as a feathered-alpha DZI detail region.")
    p.add_argument("--mosaic", type=Path, default=REPO_ROOT / "data/city-fine/infer-step2500/city-fine-mosaic.png")
    p.add_argument("--manifest", type=Path, default=REPO_ROOT / "data/city-fine/manifest.json")
    p.add_argument("--public-dir", type=Path, default=REPO_ROOT / "public")
    p.add_argument("--scene-id", default=SCENE_ID)
    p.add_argument("--detail-id", default=DETAIL_ID)
    p.add_argument("--feather-px", type=int, default=DEFAULT_FEATHER_PX)
    p.add_argument("--max-zoom", type=int, default=4)
    p.add_argument("--patches-manifest", type=Path, default=DEFAULT_PATCHES_DIR / "manifest.json",
                   help="Optional non-destructive landmark patches manifest composited in memory before export.")
    p.add_argument("--no-patches", action="store_true", help="Export raw LoRA mosaic without landmark patches.")
    p.add_argument("--with-reference", action="store_true", help="Also export z17 satellite reference detail DZI.")
    args = p.parse_args(argv)

    fine_manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    scene_path = args.public_dir / "scenes" / args.scene_id / "scene.json"
    coarse_scene = json.loads(scene_path.read_text(encoding="utf-8"))
    bounds, source_size = compute_detail_bounds(fine_manifest, coarse_scene)

    alpha = build_feathered_window_mask(fine_manifest, feather_px=args.feather_px)
    work_dir = args.mosaic.parent
    detail_out = args.public_dir / "scenes" / args.scene_id / "details" / args.detail_id

    art_rgba = work_dir / "city-fine-mosaic-rgba.png"
    applied_patches: list[dict] = []
    with Image.open(args.mosaic) as im:
        if im.size != source_size:
            raise ValueError(f"Mosaic size {im.size} != expected {source_size}")
        rgb_im = im.convert("RGB")
        if not args.no_patches and args.patches_manifest and args.patches_manifest.exists():
            applied_patches = apply_patches_to_mosaic(rgb_im, fine_manifest, args.patches_manifest)
        apply_alpha_and_save(rgb_im, alpha, art_rgba)
    art_dzi = export_dzi_vips(art_rgba, detail_out / "art", suffix=".webp[Q=90]")
    art_rgba.unlink(missing_ok=True)

    result: dict = {
        "detail_id": args.detail_id,
        "bounds": bounds,
        "source_size": list(source_size),
        "applied_patches": len(applied_patches),
        "art_dzi": str(art_dzi),
    }
    if args.with_reference:
        ref_rgba = work_dir / "city-fine-reference-rgba.png"
        ref_im = stitch_fine_reference(args.manifest, source_size)
        apply_alpha_and_save(ref_im, alpha, ref_rgba)
        ref_dzi = export_dzi_vips(ref_rgba, detail_out / "reference", suffix=".webp[Q=90]")
        ref_rgba.unlink(missing_ok=True)
        result["reference_dzi"] = str(ref_dzi)

    wire_detail_regions(
        args.public_dir,
        bounds=bounds,
        source_size=source_size,
        scene_id=args.scene_id,
        detail_id=args.detail_id,
        has_reference=args.with_reference,
        max_zoom=args.max_zoom,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
