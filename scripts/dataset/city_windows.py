"""Plan and export the Phase 1 city-wide 12.5 m/px coarse inference windows (golden-identical preprocessing)."""
from __future__ import annotations

import argparse
import json
import math
import time
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image
from shapely import prepared
from shapely.geometry import Polygon, box

from scripts.imagery import DEFAULT_CACHE_ROOT, DEFAULT_CITY_DIR, PROJECT_CRS, REPO_ROOT, WGS84_CRS
from scripts.imagery.osm_guide import fetch_osm_roads_water
from scripts.imagery.plan_tiles import SIXTH_RING_WGS84, _load_geojson_geometry, _project_geometry, write_tiles_file
from scripts.imagery.reproject import (
    bounds_32650_to_wgs84_bbox,
    export_patch,
    load_grid_origin,
    patch_bounds_32650,
    required_xyz_tiles,
)
from scripts.imagery.tile_cache import TileCache
from scripts.imagery.watermark import load_or_estimate_watermark

MPP = 12.5
ZOOM = 14
SIZE = 1024
RESAMPLING = "average"
DEFAULT_OUT_DIR = REPO_ROOT / "data" / "city-coarse"
DEFAULT_FINE_OUT_DIR = REPO_ROOT / "data" / "city-fine"
DEFAULT_OSM_CACHE_DIR = REPO_ROOT / "data" / "imagery" / "osm-cache" / "city-blocks"
# One Overpass request covers an OSM_BLOCK x OSM_BLOCK group of grid-aligned windows.
OSM_BLOCK = 2

SCALE_SPECS = {
    "coarse": {"mpp": MPP, "zoom": ZOOM, "resampling": RESAMPLING, "osm_guided": True, "out_dir": DEFAULT_OUT_DIR},
    "fine": {"mpp": 1.5625, "zoom": 17, "resampling": "lanczos", "osm_guided": False, "out_dir": DEFAULT_FINE_OUT_DIR},
}


def window_id(col: int, row: int) -> str:
    return f"c{col:+03d}r{row:+03d}"


def plan_windows(city_utm, origin: tuple[float, float], mpp: float = MPP, size: int = SIZE) -> list[dict]:
    """Return grid-aligned windows whose interior intersects the EPSG:32650 city polygon (row-major)."""
    span = mpp * size
    ox, oy = origin
    minx, miny, maxx, maxy = city_utm.bounds
    prep = prepared.prep(city_utm)
    windows = []
    for row in range(math.floor((oy - maxy) / span), math.ceil((oy - miny) / span)):
        for col in range(math.floor((minx - ox) / span), math.ceil((maxx - ox) / span)):
            bounds = patch_bounds_32650(col, row, mpp, size, origin=origin)
            cell = box(*bounds)
            if not prep.intersects(cell):
                continue
            area = city_utm.intersection(cell).area
            if area <= 0.0:  # touching only
                continue
            windows.append(
                {
                    "id": window_id(col, row),
                    "col": col,
                    "row": row,
                    "bounds_32650": [round(v, 3) for v in bounds],
                    "bbox_wgs84": [round(v, 6) for v in bounds_32650_to_wgs84_bbox(bounds)],
                    "city_fraction": round(area / cell.area, 6),
                }
            )
    return windows


def window_tiles(bounds_32650, z: int = ZOOM) -> list[tuple[int, int, int]]:
    """XYZ tiles stitched by reproject.stitch_and_reproject for one window (same pad as export)."""
    x0, x1, y0, y1 = required_xyz_tiles(tuple(bounds_32650), z=z, pad_tiles=1)
    return [(z, x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]


def osm_block_of(col: int, row: int, block: int = OSM_BLOCK) -> tuple[int, int]:
    return (col // block, row // block)


def osm_block_bbox(
    block_col: int, block_row: int, origin: tuple[float, float], block: int = OSM_BLOCK
) -> tuple[float, float, float, float]:
    """WGS84 bbox enclosing a block; it encloses every member window's own bbox."""
    bounds = patch_bounds_32650(block_col, block_row, MPP, SIZE * block, origin=origin)
    return bounds_32650_to_wgs84_bbox(bounds)


def osm_block_path(cache_dir: Path, block_col: int, block_row: int) -> Path:
    return Path(cache_dir) / f"b{OSM_BLOCK}-{window_id(block_col, block_row)}.json"


def prefetch_osm_blocks(
    blocks: list[tuple[int, int]],
    origin: tuple[float, float],
    cache_dir: Path,
    delay_s: float = 5.0,
    retries: int = 4,
    fetch=fetch_osm_roads_water,
    sleep=time.sleep,
) -> int:
    """Serially fill the Overpass cache for blocks; returns number of network fetches."""
    fetched = 0
    for bc, br in blocks:
        path = osm_block_path(cache_dir, bc, br)
        if path.is_file():
            continue
        bbox = osm_block_bbox(bc, br, origin)
        for attempt in range(retries + 1):
            if fetched or attempt:
                sleep(delay_s * (2 ** attempt))
            try:
                fetch(bbox, cache_path=path)
                break
            except (OSError, RuntimeError) as exc:  # urllib errors subclass OSError
                if attempt == retries:
                    raise
                print(f"[city-windows] Overpass block {bc},{br} failed ({exc}); retrying")
        fetched += 1
        print(f"[city-windows] OSM block {bc},{br} cached -> {path.name}")
    return fetched


def missing_by_window(windows: list[dict], cache: TileCache, z: int = ZOOM) -> dict[str, list[tuple[int, int, int]]]:
    return {w["id"]: cache.missing_tiles(window_tiles(w["bounds_32650"], z)) for w in windows}


def black_ratio(png_path: Path) -> float:
    with Image.open(png_path) as img:
        arr = np.asarray(img.convert("RGB"), dtype=np.uint8)
    return float(np.all(arr == 0, axis=2).mean())


def load_city_utm(city_dir: Path = DEFAULT_CITY_DIR):
    return _project_geometry(_load_geojson_geometry(Path(city_dir) / "beijing.geojson"), WGS84_CRS, PROJECT_CRS)


def load_sixth_ring_utm():
    return _project_geometry(Polygon(SIXTH_RING_WGS84), WGS84_CRS, PROJECT_CRS)


def build_manifest(
    windows: list[dict],
    missing: dict[str, list],
    buffer_file: str,
    *,
    scale: str = "coarse",
    mpp: float = MPP,
    zoom: int = ZOOM,
    resampling: str = RESAMPLING,
    osm_guided: bool = True,
) -> dict:
    buffer = {t for tiles in missing.values() for t in tiles}
    for w in windows:
        w["missing_tiles"] = len(missing[w["id"]])
        w["status"] = "incomplete" if missing[w["id"]] else "complete"
    manifest = {
        "scale": scale,
        "crs": PROJECT_CRS,
        "mpp": mpp,
        "zoom": zoom,
        "size": SIZE,
        "resampling": resampling,
        "watermark_removed": True,
        "osm_guided": osm_guided,
        "total": len(windows),
        "interior_count": sum(1 for w in windows if w["city_fraction"] >= 1.0),
        "incomplete_count": sum(1 for w in windows if w["status"] == "incomplete"),
        "buffer_tiles": len(buffer),
        "buffer_tiles_file": buffer_file,
        "windows": windows,
    }
    if osm_guided:
        manifest["osm_block_windows"] = OSM_BLOCK
    return manifest


def run(
    out_dir: Optional[Path] = None,
    cache_dir: Path = DEFAULT_CACHE_ROOT,
    city_dir: Path = DEFAULT_CITY_DIR,
    osm_cache_dir: Path = DEFAULT_OSM_CACHE_DIR,
    export: bool = True,
    delay_s: float = 5.0,
    scale: str = "coarse",
    complete_only: bool = False,
    skip_existing: bool = False,
) -> dict:
    """Plan windows, list missing buffer tiles, and optionally export input PNGs."""
    spec = SCALE_SPECS[scale]
    mpp = float(spec["mpp"])
    zoom = int(spec["zoom"])
    resampling = str(spec["resampling"])
    osm_guided = bool(spec["osm_guided"])
    out_dir = Path(out_dir or spec["out_dir"])

    origin = load_grid_origin(city_dir)
    geom_utm = load_sixth_ring_utm() if scale == "fine" else load_city_utm(city_dir)
    windows = plan_windows(geom_utm, origin, mpp=mpp, size=SIZE)
    buffer_name = f"buffer-tiles-z{zoom}.txt"

    with TileCache(cache_dir, read_only=True) as cache:
        missing = missing_by_window(windows, cache, z=zoom)
        manifest = build_manifest(
            windows, missing, buffer_name, scale=scale, mpp=mpp, zoom=zoom, resampling=resampling, osm_guided=osm_guided
        )
        write_tiles_file(
            out_dir / buffer_name,
            [t for tiles in missing.values() for t in tiles],
            comment=f"z{zoom} tiles missing for {manifest['incomplete_count']} incomplete {scale} windows.\n"
            "Fetch: python -m scripts.imagery.fetch --tiles-file <this file>",
        )
        if export:
            to_export = [w for w in windows if w["status"] == "complete"] if complete_only else windows
            if osm_guided:
                blocks = sorted({osm_block_of(w["col"], w["row"]) for w in to_export})
                prefetch_osm_blocks(blocks, origin, osm_cache_dir, delay_s=delay_s)
            wm_model = load_or_estimate_watermark(cache_dir, z=zoom)
            for idx, w in enumerate(to_export, 1):
                rel = Path("windows") / w["id"]
                out_png = out_dir / rel / "input.png"
                guided_png = out_dir / rel / "input_guided.png"
                already = out_png.is_file() and (not osm_guided or guided_png.is_file())
                if not (skip_existing and already):
                    export_kwargs = dict(
                        tile_source=cache,
                        bounds_32650=tuple(w["bounds_32650"]),
                        z=zoom,
                        output_path=out_png,
                        out_size=(SIZE, SIZE),
                        resampling=resampling,
                        allow_missing=True,
                        watermark_model=wm_model,
                    )
                    if osm_guided:
                        export_kwargs.update(
                            osm_cache_path=osm_block_path(osm_cache_dir, *osm_block_of(w["col"], w["row"])),
                            guided_output_path=guided_png,
                            guide_output_path=out_dir / rel / "guide.png",
                        )
                    export_patch(**export_kwargs)
                w.update(
                    input=str(rel / "input.png"),
                    black_ratio=round(black_ratio(out_png), 6),
                )
                if osm_guided:
                    w.update(guide=str(rel / "guide.png"), input_guided=str(rel / "input_guided.png"))
                if idx % 20 == 0 or idx == len(to_export):
                    print(
                        f"[city-windows] {idx}/{len(to_export)} {w['id']} {w['status']} black={w['black_ratio']}",
                        flush=True,
                    )

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Plan and export coarse (12.5m) or fine (1.5625m) inference windows")
    p.add_argument("--scale", choices=tuple(SCALE_SPECS), default="coarse")
    p.add_argument("--out-dir", type=Path, default=None)
    p.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_ROOT)
    p.add_argument("--city-dir", type=Path, default=DEFAULT_CITY_DIR)
    p.add_argument("--osm-cache-dir", type=Path, default=DEFAULT_OSM_CACHE_DIR)
    p.add_argument("--plan-only", action="store_true", help="Write manifest + buffer tile list without exporting PNGs")
    p.add_argument("--complete-only", action="store_true", help="Export only windows with status == complete")
    p.add_argument("--skip-existing", action="store_true", help="Skip re-exporting windows whose output PNG already exists")
    p.add_argument("--overpass-delay", type=float, default=5.0, help="Seconds between Overpass requests")
    return p


def main(argv: Optional[list[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    res = run(
        out_dir=args.out_dir,
        cache_dir=args.cache_dir,
        city_dir=args.city_dir,
        osm_cache_dir=args.osm_cache_dir,
        export=not args.plan_only,
        delay_s=args.overpass_delay,
        scale=args.scale,
        complete_only=args.complete_only,
        skip_existing=args.skip_existing,
    )
    print(json.dumps({k: v for k, v in res.items() if k != "windows"}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
