"""Manage Phase 0 golden sample patches, flatness checks, and Colab infill training pairs."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image

from scripts.dataset.audit import DEFAULT_NCC_THRESHOLD, DEFAULT_NEON_GREEN_THRESHOLD, audit_dataset
from scripts.imagery import DEFAULT_CACHE_ROOT, DEFAULT_CITY_DIR
from scripts.imagery.reproject import (
    bounds_32650_to_wgs84_bbox,
    export_patch,
    load_grid_origin,
    lonlat_to_patch_grid,
    patch_bounds_32650,
    required_xyz_tiles,
)
from scripts.imagery.plan_tiles import write_tiles_file
from scripts.imagery.tile_cache import TileCache
from scripts.imagery.watermark import load_or_estimate_watermark

# 24 geographically diverse 12.5 m/px (12.8x12.8 km) Beijing coarse samples.
# 20 train + 4 geographically isolated val (marked split="val").
COARSE_SEEDS: list[dict] = [
    # Urban core & ring roads
    {"id": "c01-center-core", "lon": 116.40, "lat": 39.91, "tags": ["historic", "urban-core", "rings"], "split": "train"},
    {"id": "c02-west-core", "lon": 116.32, "lat": 39.91, "tags": ["urban-core", "rings", "rail"], "split": "train"},
    {"id": "c03-north-olympic", "lon": 116.40, "lat": 40.00, "tags": ["parks", "urban", "rings"], "split": "train"},
    {"id": "c04-west-hills-summer-palace", "lon": 116.24, "lat": 39.99, "tags": ["mountain", "lake", "urban"], "split": "train"},
    {"id": "c05-chaoyang-east", "lon": 116.56, "lat": 39.91, "tags": ["suburban", "river", "urban"], "split": "train"},
    {"id": "c06-tongzhou-subcenter", "lon": 116.70, "lat": 39.90, "tags": ["river", "canal", "suburban"], "split": "train"},
    {"id": "c07-yizhuang-industrial", "lon": 116.51, "lat": 39.79, "tags": ["industrial", "highway", "suburban"], "split": "train"},
    {"id": "c08-fengtai-southwest", "lon": 116.28, "lat": 39.81, "tags": ["urban", "river", "rail"], "split": "train"},
    {"id": "c09-shijingshan-yongding", "lon": 116.16, "lat": 39.91, "tags": ["industrial", "river", "foothills"], "split": "train"},
    {"id": "c10-capital-airport", "lon": 116.60, "lat": 40.07, "tags": ["airport", "highway", "suburban"], "split": "train"},
    {"id": "c11-changping-shahe", "lon": 116.28, "lat": 40.14, "tags": ["suburban", "reservoir", "farmland"], "split": "train"},
    {"id": "c12-shunyi-chaobai", "lon": 116.68, "lat": 40.13, "tags": ["river", "farmland", "suburban"], "split": "train"},
    # Farmland, outer towns & Daxing airport
    {"id": "c13-daxing-farmland", "lon": 116.36, "lat": 39.65, "tags": ["farmland", "highway", "town"], "split": "train"},
    {"id": "c14-daxing-airport", "lon": 116.41, "lat": 39.51, "tags": ["airport", "farmland", "river"], "split": "train"},
    {"id": "c15-fangshan-plain", "lon": 116.10, "lat": 39.71, "tags": ["town", "foothills", "farmland"], "split": "train"},
    # Mountains & reservoirs
    {"id": "c16-mentougou-mountains", "lon": 115.90, "lat": 39.95, "tags": ["mountain", "valley", "river"], "split": "train"},
    {"id": "c17-badaling-yanqing", "lon": 116.00, "lat": 40.36, "tags": ["mountain", "highway", "valley"], "split": "train"},
    {"id": "c18-huairou-reservoir", "lon": 116.62, "lat": 40.33, "tags": ["reservoir", "mountain", "town"], "split": "train"},
    {"id": "c19-miyun-reservoir", "lon": 116.92, "lat": 40.48, "tags": ["reservoir", "mountain", "water"], "split": "train"},
    {"id": "c20-pinggu-basin", "lon": 117.12, "lat": 40.15, "tags": ["farmland", "foothills", "town"], "split": "train"},
    # Geographically isolated validation set (4 regions: north-urban, west-mountain, east-water, south-plain)
    {"id": "v01-wangjing-northeast", "lon": 116.54, "lat": 40.01, "tags": ["urban", "interchange", "val"], "split": "val"},
    {"id": "v02-yanqing-guanting", "lon": 115.88, "lat": 40.45, "tags": ["farmland", "basin", "mountain", "val"], "split": "val"},
    {"id": "v03-miyun-east-hills", "lon": 117.08, "lat": 40.42, "tags": ["mountain", "valley", "val"], "split": "val"},
    {"id": "v04-tongzhou-south-farmland", "lon": 116.78, "lat": 39.74, "tags": ["farmland", "canal", "val"], "split": "val"},
]

# Fine-scale style anchors (data/golden/fine/style-anchors/) occupy these 1.5625 m/px grid cells.
FINE_ANCHOR_CELLS: dict[tuple[int, int], str] = {
    (1, 1): "f01-forbidden-city",
    (4, 1): "f02-cbd-guomao",
    (-6, -5): "f03-summer-palace",
    (-4, 2): "f04-lianhuaqiao-interchange",
}


def _fine(sid: str, lon: float, lat: float, tags: str, split: str = "train") -> dict:
    return {"id": sid, "lon": lon, "lat": lat, "tags": tags.split(","), "split": split}


# 49 inside-5th-Ring 1.5625 m/px (1.6x1.6 km) fine samples: 41 train + 8 val.
# Every val cell keeps >= 1 empty cell (Chebyshev distance >= 2) from all train and anchor cells.
FINE_SEEDS: list[dict] = [
    # Historic core & hutong
    _fine("f05-temple-of-heaven", 116.410, 39.882, "historic,park,forest"),
    _fine("f06-qianmen-dashilar", 116.395, 39.897, "hutong,historic,commercial"),
    _fine("f07-xisi-baitasi", 116.362, 39.925, "hutong,historic,old-residential"),
    _fine("f08-dongdan-dengshikou", 116.420, 39.918, "hutong,commercial,historic"),
    _fine("f09-niujie-guanganmen", 116.365, 39.885, "hutong,old-residential"),
    # Old residential
    _fine("f10-hepingli-east", 116.436, 39.966, "old-residential,compound"),
    _fine("f11-fangzhuang", 116.433, 39.865, "old-residential,new-residential"),
    _fine("f12-baiwanzhuang-ganjiakou", 116.338, 39.928, "old-residential,compound"),
    _fine("f13-puhuangyu", 116.398, 39.858, "old-residential,rail"),
    _fine("f14-jinsong-panjiayuan", 116.465, 39.875, "old-residential,new-residential"),
    _fine("f15-fuxing-road-compounds", 116.290, 39.906, "compound,old-residential"),
    # New residential & high-rise
    _fine("f16-wangjing", 116.478, 39.995, "new-residential,highrise"),
    _fine("f17-lize-financial", 116.313, 39.860, "highrise,rail,park"),
    _fine("f18-financial-street", 116.357, 39.914, "highrise,cbd"),
    _fine("f19-zhongguancun", 116.316, 39.976, "highrise,campus"),
    _fine("f20-sanlitun-dongzhimen", 116.447, 39.935, "highrise,commercial,embassy"),
    _fine("f21-liangmaqiao-yansha", 116.465, 39.951, "highrise,river,embassy"),
    # Industrial & warehouse
    _fine("f22-jiuxianqiao-798", 116.495, 39.983, "industrial,warehouse,art-district"),
    _fine("f23-dahongmen-muxiyuan", 116.400, 39.836, "warehouse,market,old-residential"),
    _fine("f24-xiaohongmen-industrial", 116.480, 39.830, "industrial,warehouse"),
    _fine("f25-fengtai-science-park", 116.285, 39.830, "industrial,office-park"),
    _fine("f26-gaobeidian-tonghui", 116.535, 39.905, "river,industrial,new-residential"),
    # Rail stations, yards & interchanges
    _fine("f27-beijing-south-station", 116.379, 39.866, "rail,station"),
    _fine("f28-beijing-railway-station", 116.427, 39.903, "rail,station,historic"),
    _fine("f29-xizhimen-north-station", 116.353, 39.942, "rail,station,interchange"),
    _fine("f30-fengtai-rail-yard", 116.290, 39.850, "rail,station,old-residential"),
    _fine("f31-siyuan-bridge", 116.466, 39.983, "interchange,highway"),
    _fine("f32-sanyuan-bridge", 116.457, 39.962, "interchange,highway,river"),
    _fine("f33-wukesong-arena", 116.274, 39.908, "compound,arena,old-residential"),
    # Water bodies
    _fine("f34-yuyuantan", 116.318, 39.920, "lake,park"),
    _fine("f35-zizhuyuan", 116.318, 39.944, "lake,park,campus"),
    _fine("f36-yuanmingyuan", 116.300, 40.008, "lake,historic,park"),
    _fine("f37-longtan-lake", 116.432, 39.880, "lake,park,old-residential"),
    _fine("f38-taoranting", 116.378, 39.885, "park,lake,old-residential"),
    # Parks, forest & greenbelt
    _fine("f39-chaoyang-park", 116.480, 39.940, "park,lake"),
    _fine("f40-haidian-park", 116.290, 39.988, "park,lake,interchange"),
    _fine("f41-dongba-greenbelt", 116.530, 39.950, "park,forest,greenbelt"),
    _fine("f42-shijingshan-amusement", 116.215, 39.895, "park,old-residential"),
    # Campuses & compounds
    _fine("f43-tsinghua", 116.326, 40.002, "campus"),
    _fine("f44-peking-university", 116.305, 39.990, "campus,historic,lake"),
    _fine("f45-bnu-xueyuan-road", 116.364, 39.963, "campus,compound"),
    # Phase 2 expanded inside-5th-Ring train samples (+60 spatially balanced cells)
    _fine("f046-grid-m5-m6", 116.2886, 40.0161, "urban,expanded"),
    _fine("f047-grid-m1-m6", 116.3635, 40.0165, "urban,expanded"),
    _fine("f048-grid-p3-m5", 116.4387, 40.0025, "urban,expanded"),
    _fine("f049-grid-m7-m4", 116.2514, 39.9870, "urban,expanded"),
    _fine("f050-grid-m1-m4", 116.3638, 39.9877, "urban,expanded"),
    _fine("f051-grid-m8-m3", 116.2328, 39.9725, "urban,expanded"),
    _fine("f052-grid-m3-m3", 116.3265, 39.9731, "urban,expanded"),
    _fine("f053-grid-m2-m3", 116.3452, 39.9732, "urban,expanded"),
    _fine("f054-grid-m1-m3", 116.3639, 39.9733, "urban,expanded"),
    _fine("f055-grid-p3-m3", 116.4389, 39.9737, "urban,expanded"),
    _fine("f056-grid-p7-m3", 116.5138, 39.9740, "urban,expanded"),
    _fine("f057-grid-m4-m2", 116.3079, 39.9586, "urban,expanded"),
    _fine("f058-grid-m3-m2", 116.3266, 39.9587, "urban,expanded"),
    _fine("f059-grid-m2-m2", 116.3454, 39.9588, "urban,expanded"),
    _fine("f060-grid-p6-m2", 116.4952, 39.9595, "urban,expanded"),
    _fine("f061-grid-m4-m1", 116.3080, 39.9441, "urban,expanded"),
    _fine("f062-grid-m1-m1", 116.3642, 39.9445, "urban,expanded"),
    _fine("f063-grid-p3-m1", 116.4391, 39.9449, "urban,expanded"),
    _fine("f064-grid-m8-p0", 116.2333, 39.9293, "urban,expanded"),
    _fine("f065-grid-m4-p0", 116.3082, 39.9297, "urban,expanded"),
    _fine("f066-grid-m3-p0", 116.3269, 39.9298, "urban,expanded"),
    _fine("f067-grid-p4-p0", 116.4580, 39.9305, "urban,expanded"),
    _fine("f068-grid-p7-p0", 116.5141, 39.9308, "urban,expanded"),
    _fine("f069-grid-m4-p1", 116.3083, 39.9153, "urban,expanded"),
    _fine("f070-grid-m2-p1", 116.3458, 39.9155, "urban,expanded"),
    _fine("f071-grid-p0-p1", 116.3832, 39.9157, "urban,expanded"),
    _fine("f072-grid-p3-p1", 116.4394, 39.9160, "urban,expanded"),
    _fine("f073-grid-p6-p1", 116.4955, 39.9163, "urban,expanded"),
    _fine("f074-grid-m3-p2", 116.3272, 39.9010, "urban,expanded"),
    _fine("f075-grid-m2-p2", 116.3459, 39.9011, "urban,expanded"),
    _fine("f076-grid-m1-p2", 116.3646, 39.9012, "urban,expanded"),
    _fine("f077-grid-p0-p2", 116.3833, 39.9013, "urban,expanded"),
    _fine("f078-grid-p3-p2", 116.4395, 39.9016, "urban,expanded"),
    _fine("f079-grid-p5-p2", 116.4769, 39.9018, "urban,expanded"),
    _fine("f080-grid-m7-p3", 116.2525, 39.8861, "urban,expanded"),
    _fine("f081-grid-m3-p3", 116.3273, 39.8866, "urban,expanded"),
    _fine("f082-grid-m2-p3", 116.3460, 39.8867, "urban,expanded"),
    _fine("f083-grid-p2-p3", 116.4209, 39.8871, "urban,expanded"),
    _fine("f084-grid-p6-p3", 116.4957, 39.8875, "urban,expanded"),
    _fine("f085-grid-m5-p4", 116.2900, 39.8720, "urban,expanded"),
    _fine("f086-grid-m1-p4", 116.3649, 39.8724, "urban,expanded"),
    _fine("f087-grid-p1-p4", 116.4023, 39.8726, "urban,expanded"),
    _fine("f088-grid-p2-p4", 116.4210, 39.8727, "urban,expanded"),
    _fine("f089-grid-m2-p5", 116.3463, 39.8579, "urban,expanded"),
    _fine("f090-grid-p5-p5", 116.4772, 39.8585, "urban,expanded"),
    _fine("f091-grid-m3-p6", 116.3277, 39.8434, "urban,expanded"),
    _fine("f092-grid-p0-p6", 116.3838, 39.8437, "urban,expanded"),
    _fine("f093-grid-p2-p6", 116.4212, 39.8439, "urban,expanded"),
    _fine("f094-grid-p4-p6", 116.4587, 39.8440, "urban,expanded"),
    _fine("f095-grid-m2-p7", 116.3466, 39.8290, "urban,expanded"),
    _fine("f096-grid-p3-p7", 116.4401, 39.8295, "urban,expanded"),
    _fine("f097-grid-p7-p7", 116.5149, 39.8299, "urban,expanded"),
    _fine("f098-grid-m7-p8", 116.2533, 39.8141, "urban,expanded"),
    _fine("f099-grid-p0-p8", 116.3841, 39.8148, "urban,expanded"),
    _fine("f100-grid-p2-p8", 116.4215, 39.8150, "urban,expanded"),
    _fine("f101-grid-p4-p8", 116.4589, 39.8152, "urban,expanded"),
    _fine("f102-grid-p6-p8", 116.4963, 39.8154, "urban,expanded"),
    _fine("f103-grid-m2-p9", 116.3469, 39.8002, "urban,expanded"),
    _fine("f104-grid-p5-p9", 116.4777, 39.8009, "urban,expanded"),
    _fine("f105-grid-p3-p10", 116.4404, 39.7863, "urban,expanded"),
    # Geographically isolated validation set
    _fine("fv01-nanluoguxiang-gulou", 116.404, 39.941, "hutong,historic,lake", "val"),
    _fine("fv02-olympic-forest-park", 116.392, 40.018, "park,forest,lake", "val"),
    _fine("fv03-anzhen-datun", 116.410, 39.990, "highrise,new-residential,park", "val"),
    _fine("fv04-sijiqing-wanliu", 116.265, 39.965, "new-residential,compound", "val"),
    _fine("fv05-xiju-lugouqiao", 116.255, 39.855, "industrial,warehouse,old-residential", "val"),
    _fine("fv06-huaxiang-south", 116.305, 39.795, "rail,greenbelt,new-residential", "val"),
    _fine("fv07-nanyuan-airport", 116.389, 39.790, "airfield,industrial,new-residential", "val"),
    _fine("fv08-shibalidian-sifang", 116.510, 39.860, "warehouse,interchange,new-residential", "val"),
]

# Per-scale preprocessing contract (style anchors and prompts are relative to out_dir / repo root).
SCALE_SPECS: dict[str, dict] = {
    "coarse": {
        "seeds": COARSE_SEEDS,
        "mpp": 12.5,
        "zoom": 14,
        "resampling": "average",
        "reserved_cells": {},
        "style_anchor": "c04-west-hills-summer-palace/output.png",
        "prompt_file": "scripts/dataset/prompts/coarse.txt",
    },
    "fine": {
        "seeds": FINE_SEEDS,
        "mpp": 1.5625,
        "zoom": 17,
        "resampling": "lanczos",
        "reserved_cells": FINE_ANCHOR_CELLS,
        "style_anchor": "style-anchors/f01-forbidden-city-output.png",
        "prompt_file": "scripts/dataset/prompts/fine.txt",
    },
}
MISSING_TILES_FILE = "missing-tiles.txt"

# 6 deterministic infill mask templates (white=255 means paint/infill region, black=0 means keep context).
# Strictly NO horizontal/vertical flip or rotation to preserve north-up & fixed sun direction.
INFILL_MASKS = ("top_half", "bottom_half", "left_half", "right_half", "br_quadrant", "l_corner")


def make_infill_mask(name: str, size: int = 1024) -> np.ndarray:
    """Return uint8 mask (H, W) with 255 in regions to repaint and 0 in context regions."""
    half = size // 2
    mask = np.zeros((size, size), dtype=np.uint8)
    if name == "top_half":
        mask[:half, :] = 255
    elif name == "bottom_half":
        mask[half:, :] = 255
    elif name == "left_half":
        mask[:, :half] = 255
    elif name == "right_half":
        mask[:, half:] = 255
    elif name == "br_quadrant":
        mask[half:, half:] = 255
    elif name == "l_corner":
        mask[half:, :] = 255
        mask[:, half:] = 255
    else:
        raise ValueError(f"Unknown mask template '{name}'")
    return mask


def compute_flatness_metrics(image_path: Path) -> dict:
    """Measure pixel-art flatness vs photo-filter noise on an RGB image."""
    with Image.open(image_path) as img:
        arr = np.asarray(img.convert("RGB"), dtype=np.int16)
    # Adjacent pixel difference <= 3 counts as flat color block; > 25 counts as crisp edge.
    dx = np.max(np.abs(np.diff(arr, axis=1)), axis=2)
    dy = np.max(np.abs(np.diff(arr, axis=0)), axis=2)
    flat_ratio = float(((dx <= 3).mean() + (dy <= 3).mean()) / 2.0)
    crisp_edge_ratio = float(((dx >= 25).mean() + (dy >= 25).mean()) / 2.0)
    # 5-bit quantized palette concentration (top-64 bins share)
    q = (arr.astype(np.uint8) >> 3)
    codes = (q[:, :, 0].astype(np.int32) << 10) | (q[:, :, 1].astype(np.int32) << 5) | q[:, :, 2].astype(np.int32)
    counts = np.bincount(codes.ravel())
    top64_share = float(np.sort(counts)[-64:].sum() / codes.size)
    black_ratio = float(np.all(arr == 0, axis=2).mean())
    return {
        "image": str(image_path),
        "flat_ratio": round(flat_ratio, 4),
        "crisp_edge_ratio": round(crisp_edge_ratio, 4),
        "top64_palette_share": round(top64_share, 4),
        "black_ratio": round(black_ratio, 4),
    }


def init_dataset(
    scale: str,
    out_dir: Path,
    cache_dir: Path = DEFAULT_CACHE_ROOT,
    city_dir: Path = DEFAULT_CITY_DIR,
    size: int = 1024,
    resampling: Optional[str] = None,
    allow_missing: bool = False,
    remove_watermark: bool = True,
    with_osm_guide: bool = False,
    osm_cache_dir: Optional[Path] = None,
    seeds: Optional[list[dict]] = None,
) -> dict:
    """Export aligned satellite patches for one scale and write manifest.json.

    Samples whose source tiles are not all cached are skipped with status `missing_tiles` (unless allow_missing); their
    missing tiles are written to `missing-tiles.txt` (`z/x/y` per line, for `fetch --tiles-file`).
    """
    spec = SCALE_SPECS[scale]
    mpp, zoom = spec["mpp"], spec["zoom"]
    resampling = resampling or spec["resampling"]
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    origin = load_grid_origin(city_dir)
    wm_model = load_or_estimate_watermark(cache_dir, z=zoom) if remove_watermark else None
    osm_dir = Path(osm_cache_dir) if osm_cache_dir else (Path(cache_dir).parent / "osm-cache")
    manifest_path = out_dir / "manifest.json"
    existing_status: dict[str, str] = {}
    if manifest_path.is_file():
        prev = json.loads(manifest_path.read_text(encoding="utf-8"))
        existing_status = {s["id"]: s.get("status", "pending") for s in prev.get("samples", [])}
    entries = []
    unexported: list[str] = []
    missing_tiles: set[tuple[int, int, int]] = set()
    seen_cells: set[tuple[int, int]] = set(spec["reserved_cells"])

    with TileCache(cache_dir, read_only=True) as cache:
        for seed in seeds if seeds is not None else spec["seeds"]:
            col, row = lonlat_to_patch_grid(seed["lon"], seed["lat"], mpp, size, origin=origin)
            if (col, row) in seen_cells:
                raise ValueError(f"Duplicate or reserved grid cell {(col, row)} for seed {seed['id']}")
            seen_cells.add((col, row))
            bounds = patch_bounds_32650(col, row, mpp, size, origin=origin)
            bbox = bounds_32650_to_wgs84_bbox(bounds)
            sample_dir = out_dir / seed["id"]
            x0, x1, y0, y1 = required_xyz_tiles(bounds, z=zoom)
            missing = cache.missing_tiles((zoom, x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1))
            blocked = bool(missing) and not allow_missing
            if blocked:
                unexported.append(seed["id"])
                missing_tiles.update(missing)
            elif not (sample_dir / "input.png").is_file() or (with_osm_guide and not (sample_dir / "input_guided.png").is_file()):
                export_patch(
                    tile_source=cache,
                    bounds_32650=bounds,
                    z=zoom,
                    output_path=sample_dir / "input.png",
                    out_size=(size, size),
                    resampling=resampling,
                    allow_missing=allow_missing,
                    remove_watermark=remove_watermark,
                    watermark_model=wm_model,
                    osm_cache_path=(osm_dir / f"{seed['id']}.json") if with_osm_guide else None,
                    guided_output_path=sample_dir / "input_guided.png" if with_osm_guide else None,
                    guide_output_path=sample_dir / "guide.png" if with_osm_guide else None,
                )
            prev_status = existing_status.get(seed["id"])
            status = "missing_tiles" if blocked else (prev_status if prev_status in ("approved", "generated") else "pending")
            entry = {
                "id": seed["id"],
                "scale": scale,
                "mpp": mpp,
                "zoom": zoom,
                "size": size,
                "col": col,
                "row": row,
                "bounds_32650": [round(v, 3) for v in bounds],
                "bbox_wgs84": [round(v, 6) for v in bbox],
                "tags": seed["tags"],
                "split": seed["split"],
                "status": status,
                "input": f"{seed['id']}/input.png",
                "output": f"{seed['id']}/output.png",
            }
            if with_osm_guide:
                entry["input_guided"] = f"{seed['id']}/input_guided.png"
                entry["guide"] = f"{seed['id']}/guide.png"
            entries.append(entry)

    missing_path = out_dir / MISSING_TILES_FILE
    if missing_tiles:
        write_tiles_file(
            missing_path,
            missing_tiles,
            comment=f"{len(missing_tiles)} missing z{zoom} tiles blocking {len(unexported)} {scale} golden samples:\n"
            + " ".join(unexported),
        )
    else:
        missing_path.unlink(missing_ok=True)

    manifest = {
        "scale": scale,
        "mpp": mpp,
        "zoom": zoom,
        "size": size,
        "resampling": resampling,
        "watermark_removed": remove_watermark,
        "osm_guided": with_osm_guide,
        "style_anchor": spec["style_anchor"],
        "prompt_file": spec["prompt_file"],
        "total": len(entries),
        "train_count": sum(1 for e in entries if e["split"] == "train"),
        "val_count": sum(1 for e in entries if e["split"] == "val"),
        "missing_tile_count": len(missing_tiles),
        "samples": entries,
    }
    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest


def build_infill_dataset(manifest_path: Path, out_dir: Path) -> dict:
    """Synthesize 6 infill-mask training items per approved golden pair (no flip/rotate)."""
    manifest_path = Path(manifest_path)
    base_dir = manifest_path.parent
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    rows = []
    approved_count = 0
    for sample in manifest["samples"]:
        if sample.get("status") != "approved":
            continue
        inp_key = "input_guided" if sample.get("input_guided") else "input"
        inp_path = base_dir / sample[inp_key]
        out_path = base_dir / sample["output"]
        if not (inp_path.is_file() and out_path.is_file()):
            raise FileNotFoundError(f"Approved sample {sample['id']} missing input.png or output.png")
        approved_count += 1
        with Image.open(inp_path) as im_in, Image.open(out_path) as im_out:
            sat = np.asarray(im_in.convert("RGB"), dtype=np.uint8)
            art = np.asarray(im_out.convert("RGB"), dtype=np.uint8)
        if sat.shape != art.shape:
            raise ValueError(f"Shape mismatch for {sample['id']}: {sat.shape} vs {art.shape}")
        size = sat.shape[0]
        split_dir = out_dir / sample["split"]
        split_dir.mkdir(parents=True, exist_ok=True)

        # Full-tile style-transfer item + 6 masked infill items
        target_rel = f"{sample['split']}/{sample['id']}_target.png"
        Image.fromarray(art, mode="RGB").save(out_dir / target_rel)
        full_in_rel = f"{sample['split']}/{sample['id']}_full_in.png"
        Image.fromarray(sat, mode="RGB").save(out_dir / full_in_rel)
        rows.append(
            {
                "id": f"{sample['id']}_full",
                "sample_id": sample["id"],
                "split": sample["split"],
                "scale": sample["scale"],
                "mpp": sample["mpp"],
                "mode": "full",
                "condition": full_in_rel,
                "target": target_rel,
                "tags": sample["tags"],
            }
        )

        for mask_name in INFILL_MASKS:
            mask = make_infill_mask(mask_name, size=size)
            # Composite: keep pixel-art context where mask==0, place satellite where mask==255.
            cond = np.where(mask[:, :, None] == 255, sat, art)
            cond_rel = f"{sample['split']}/{sample['id']}_{mask_name}_cond.png"
            mask_rel = f"{sample['split']}/{sample['id']}_{mask_name}_mask.png"
            Image.fromarray(cond, mode="RGB").save(out_dir / cond_rel)
            Image.fromarray(mask, mode="L").save(out_dir / mask_rel)
            rows.append(
                {
                    "id": f"{sample['id']}_{mask_name}",
                    "sample_id": sample["id"],
                    "split": sample["split"],
                    "scale": sample["scale"],
                    "mpp": sample["mpp"],
                    "mode": f"infill:{mask_name}",
                    "condition": cond_rel,
                    "mask": mask_rel,
                    "target": target_rel,
                    "tags": sample["tags"],
                }
            )

    jsonl_path = out_dir / "metadata.jsonl"
    jsonl_path.write_text(
        "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + ("\n" if rows else ""),
        encoding="utf-8",
    )
    return {"approved_samples": approved_count, "total_items": len(rows), "metadata": str(jsonl_path)}


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Golden sample dataset management for Beijing v2 LoRA")
    sub = p.add_subparsers(dest="cmd", required=True)

    for scale, help_text in (
        ("coarse", "Export 24 aligned 12.5 m/px coarse patches from cached tier0 z14 tiles"),
        ("fine", "Export aligned 1.5625 m/px fine patches from cached tier1 z17 tiles"),
    ):
        p_init = sub.add_parser(f"init-{scale}", help=help_text)
        p_init.add_argument("--out-dir", type=Path, default=Path(f"data/golden/{scale}"))
        p_init.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_ROOT)
        p_init.add_argument("--city-dir", type=Path, default=DEFAULT_CITY_DIR)
        p_init.add_argument(
            "--resampling", default=SCALE_SPECS[scale]["resampling"], choices=["average", "lanczos", "cubic", "bilinear", "nearest"]
        )
        p_init.add_argument("--allow-missing", action="store_true")
        p_init.add_argument("--no-remove-watermark", action="store_true")
        p_init.add_argument("--with-osm-guide", action="store_true")
        p_init.add_argument("--osm-cache-dir", type=Path, default=None)

    p_flat = sub.add_parser("check-flatness", help="Check pixel-art flatness metrics on one or more images")
    p_flat.add_argument("images", type=Path, nargs="+")

    p_infill = sub.add_parser("build-infill", help="Synthesize 6 infill mask variants per approved golden sample")
    p_infill.add_argument("--manifest", type=Path, required=True)
    p_infill.add_argument("--out-dir", type=Path, required=True)

    p_audit = sub.add_parser("audit", help="Audit generated outputs for anchor layout leakage and style drift")
    p_audit.add_argument("--manifest", type=Path, required=True)
    p_audit.add_argument("--anchor", type=Path, action="append", default=[], help="Extra anchor images to check against")
    p_audit.add_argument("--ncc-threshold", type=float, default=DEFAULT_NCC_THRESHOLD)
    p_audit.add_argument("--neon-green-threshold", type=float, default=DEFAULT_NEON_GREEN_THRESHOLD)
    return p


def main(argv: Optional[list[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    if args.cmd in ("init-coarse", "init-fine"):
        res = init_dataset(
            scale=args.cmd.removeprefix("init-"),
            out_dir=args.out_dir,
            cache_dir=args.cache_dir,
            city_dir=args.city_dir,
            resampling=args.resampling,
            allow_missing=args.allow_missing,
            remove_watermark=not args.no_remove_watermark,
            with_osm_guide=args.with_osm_guide,
            osm_cache_dir=args.osm_cache_dir,
        )
        print(json.dumps({k: v for k, v in res.items() if k != "samples"}, ensure_ascii=False, indent=2))
        return 0
    if args.cmd == "check-flatness":
        out = [compute_flatness_metrics(p) for p in args.images]
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 0
    if args.cmd == "build-infill":
        res = build_infill_dataset(manifest_path=args.manifest, out_dir=args.out_dir)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0
    if args.cmd == "audit":
        res = audit_dataset(
            manifest_path=args.manifest,
            extra_anchors=args.anchor,
            ncc_threshold=args.ncc_threshold,
            neon_green_threshold=args.neon_green_threshold,
        )
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if res["failed"] == 0 else 2
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
