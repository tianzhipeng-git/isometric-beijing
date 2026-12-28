"""Windowed EPSG:3857 -> EPSG:32650 (Lanczos) stitching and aligned 1024x1024 patch export."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Optional, Union

import numpy as np
from PIL import Image
from pyproj import Transformer
from rasterio.crs import CRS
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject

from . import (
    DEFAULT_CACHE_ROOT,
    DEFAULT_CITY_DIR,
    GRID_ORIGIN_X,
    GRID_ORIGIN_Y,
    MERCATOR_MAX,
    PROJECT_CRS,
    TILE_SIZE,
    WEB_MERCATOR_CRS,
    WGS84_CRS,
)
from .osm_guide import blend_osm_guide, fetch_osm_roads_water, render_osm_guide
from .plan_tiles import DEFAULT_LANDMARK_BBOXES
from .tile_cache import TileCache
from .watermark import WatermarkModel, load_or_estimate_watermark, strip_watermark

RESAMPLING_MAP = {
    "average": Resampling.average,
    "lanczos": Resampling.lanczos,
    "cubic": Resampling.cubic,
    "bilinear": Resampling.bilinear,
    "nearest": Resampling.nearest,
}


def load_grid_origin(city_dir: Path = DEFAULT_CITY_DIR) -> tuple[float, float]:
    """Read frozen EPSG:32650 grid origin from data/city/city-scale.json."""
    scale_path = city_dir / "city-scale.json"
    if scale_path.is_file():
        data = json.loads(scale_path.read_text(encoding="utf-8"))
        origin = data.get("calculation", {}).get("grid_origin")
        if origin and "x" in origin and "y" in origin:
            return float(origin["x"]), float(origin["y"])
    return GRID_ORIGIN_X, GRID_ORIGIN_Y


def patch_bounds_32650(
    col: int,
    row: int,
    meters_per_pixel: float,
    patch_size: int = 1024,
    origin: Optional[tuple[float, float]] = None,
) -> tuple[float, float, float, float]:
    """Return (minx, miny, maxx, maxy) in EPSG:32650 aligned to grid_origin (col east, row south)."""
    ox, oy = origin or load_grid_origin()
    span = meters_per_pixel * patch_size
    minx = ox + col * span
    maxx = minx + span
    maxy = oy - row * span
    miny = maxy - span
    return (minx, miny, maxx, maxy)


def lonlat_to_patch_grid(
    lon: float,
    lat: float,
    meters_per_pixel: float,
    patch_size: int = 1024,
    origin: Optional[tuple[float, float]] = None,
) -> tuple[int, int]:
    """Return aligned (col, row) containing WGS84 (lon, lat) at meters_per_pixel."""
    ox, oy = origin or load_grid_origin()
    transformer = Transformer.from_crs(WGS84_CRS, PROJECT_CRS, always_xy=True)
    x, y = transformer.transform(lon, lat)
    span = meters_per_pixel * patch_size
    col = int(math.floor((x - ox) / span))
    row = int(math.floor((oy - y) / span))
    return (col, row)


def bounds_32650_to_wgs84_bbox(
    bounds_32650: tuple[float, float, float, float],
) -> tuple[float, float, float, float]:
    """Return enclosing WGS84 (west, south, east, north) bbox for bounds_32650."""
    minx, miny, maxx, maxy = bounds_32650
    transformer = Transformer.from_crs(PROJECT_CRS, WGS84_CRS, always_xy=True)
    xs = [minx, maxx, minx, maxx]
    ys = [miny, miny, maxy, maxy]
    lons, lats = transformer.transform(xs, ys)
    return (float(min(lons)), float(min(lats)), float(max(lons)), float(max(lats)))


def required_xyz_tiles(
    bounds_32650: tuple[float, float, float, float], z: int, pad_tiles: int = 1
) -> tuple[int, int, int, int]:
    """Return (x0, x1, y0, y1) inclusive XYZ tile range at zoom z covering bounds_32650."""
    minx, miny, maxx, maxy = bounds_32650
    transformer = Transformer.from_crs(PROJECT_CRS, WEB_MERCATOR_CRS, always_xy=True)
    # Sample perimeter points to handle meridian convergence between UTM 50N and Web Mercator.
    xs_in = np.linspace(minx, maxx, 5)
    ys_in = np.linspace(miny, maxy, 5)
    pts_x = np.concatenate([xs_in, xs_in, np.full(5, minx), np.full(5, maxx)])
    pts_y = np.concatenate([np.full(5, miny), np.full(5, maxy), ys_in, ys_in])
    mx, my = transformer.transform(pts_x, pts_y)

    n = 1 << z
    tile_w = (2.0 * MERCATOR_MAX) / n
    x0 = max(0, int(math.floor((float(np.min(mx)) + MERCATOR_MAX) / tile_w)) - pad_tiles)
    x1 = min(n - 1, int(math.floor((float(np.max(mx)) + MERCATOR_MAX) / tile_w)) + pad_tiles)
    y0 = max(0, int(math.floor((MERCATOR_MAX - float(np.max(my))) / tile_w)) - pad_tiles)
    y1 = min(n - 1, int(math.floor((MERCATOR_MAX - float(np.min(my))) / tile_w)) + pad_tiles)
    return (x0, x1, y0, y1)


def _resolve_tile_path(source: Union[TileCache, Path], z: int, x: int, y: int) -> Path:
    if isinstance(source, TileCache):
        return source.tile_path(z, x, y)
    base = Path(source)
    p = base / str(z) / str(x) / f"{y}.webp"
    if p.is_file():
        return p
    return base / "tiles" / str(z) / str(x) / f"{y}.webp"


def _cache_root(source: Union[TileCache, Path]) -> Path:
    return source.root if isinstance(source, TileCache) else Path(source)


def stitch_and_reproject(
    tile_source: Union[TileCache, Path],
    bounds_32650: tuple[float, float, float, float],
    z: int,
    out_size: tuple[int, int] = (1024, 1024),
    resampling: str = "lanczos",
    pad_tiles: int = 1,
    allow_missing: bool = False,
    remove_watermark: bool = True,
    watermark_model: Optional[WatermarkModel] = None,
) -> np.ndarray:
    """Stitch EPSG:3857 WebP tiles and warp to north-up EPSG:32650 RGB array (H, W, 3)."""
    if resampling not in RESAMPLING_MAP:
        raise ValueError(f"Unsupported resampling '{resampling}'")
    wm_model = watermark_model
    if remove_watermark and wm_model is None:
        wm_model = load_or_estimate_watermark(_cache_root(tile_source), z=z)

    x0, x1, y0, y1 = required_xyz_tiles(bounds_32650, z=z, pad_tiles=pad_tiles)
    cols = x1 - x0 + 1
    rows = y1 - y0 + 1

    mosaic = np.zeros((3, rows * TILE_SIZE, cols * TILE_SIZE), dtype=np.uint8)
    missing: list[tuple[int, int, int]] = []
    for row_idx, y in enumerate(range(y0, y1 + 1)):
        for col_idx, x in enumerate(range(x0, x1 + 1)):
            path = _resolve_tile_path(tile_source, z, x, y)
            if not path.is_file():
                missing.append((z, x, y))
                continue
            with Image.open(path) as img:
                arr = np.asarray(img.convert("RGB"), dtype=np.uint8)
            if arr.shape != (TILE_SIZE, TILE_SIZE, 3):
                raise ValueError(f"Tile {path} has unexpected shape {arr.shape}")
            if wm_model is not None:
                arr = strip_watermark(arr, x=x, y=y, model=wm_model)
            r0 = row_idx * TILE_SIZE
            c0 = col_idx * TILE_SIZE
            mosaic[:, r0 : r0 + TILE_SIZE, c0 : c0 + TILE_SIZE] = arr.transpose(2, 0, 1)

    if missing and not allow_missing:
        sample = ", ".join(f"{tz}/{tx}/{ty}" for tz, tx, ty in missing[:5])
        raise FileNotFoundError(
            f"Missing {len(missing)} required tile(s) at z={z} (e.g. {sample})"
        )

    n = 1 << z
    tile_w = (2.0 * MERCATOR_MAX) / n
    src_minx = -MERCATOR_MAX + x0 * tile_w
    src_maxx = -MERCATOR_MAX + (x1 + 1) * tile_w
    src_maxy = MERCATOR_MAX - y0 * tile_w
    src_miny = MERCATOR_MAX - (y1 + 1) * tile_w
    src_transform = from_bounds(src_minx, src_miny, src_maxx, src_maxy, cols * TILE_SIZE, rows * TILE_SIZE)

    out_w, out_h = out_size
    dst_transform = from_bounds(*bounds_32650, out_w, out_h)
    dst = np.zeros((3, out_h, out_w), dtype=np.uint8)

    reproject(
        source=mosaic,
        destination=dst,
        src_transform=src_transform,
        src_crs=CRS.from_string(WEB_MERCATOR_CRS),
        dst_transform=dst_transform,
        dst_crs=CRS.from_string(PROJECT_CRS),
        resampling=RESAMPLING_MAP[resampling],
    )
    return dst.transpose(1, 2, 0)


def export_patch(
    tile_source: Union[TileCache, Path],
    bounds_32650: tuple[float, float, float, float],
    z: int,
    output_path: Path,
    out_size: tuple[int, int] = (1024, 1024),
    resampling: str = "lanczos",
    allow_missing: bool = False,
    remove_watermark: bool = True,
    watermark_model: Optional[WatermarkModel] = None,
    osm_cache_path: Optional[Path] = None,
    osm_blend_alpha: float = 0.55,
    guided_output_path: Optional[Path] = None,
    guide_output_path: Optional[Path] = None,
) -> dict:
    """Reproject and write a north-up RGB PNG patch (and optional OSM road+water guide)."""
    rgb = stitch_and_reproject(
        tile_source=tile_source,
        bounds_32650=bounds_32650,
        z=z,
        out_size=out_size,
        resampling=resampling,
        allow_missing=allow_missing,
        remove_watermark=remove_watermark,
        watermark_model=watermark_model,
    )
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb, mode="RGB").save(out)
    meta = {
        "output": str(out),
        "crs": PROJECT_CRS,
        "bounds_32650": list(bounds_32650),
        "width": out_size[0],
        "height": out_size[1],
        "meters_per_pixel_x": (bounds_32650[2] - bounds_32650[0]) / out_size[0],
        "meters_per_pixel_y": (bounds_32650[3] - bounds_32650[1]) / out_size[1],
        "source_zoom": z,
        "resampling": resampling,
        "watermark_removed": remove_watermark,
    }
    if guided_output_path is not None or guide_output_path is not None:
        bbox = bounds_32650_to_wgs84_bbox(bounds_32650)
        osm_data = fetch_osm_roads_water(bbox, cache_path=osm_cache_path)
        guide_rgb = render_osm_guide(osm_data, bounds_32650, out_size=out_size)
        if guide_output_path is not None:
            gp = Path(guide_output_path)
            gp.parent.mkdir(parents=True, exist_ok=True)
            Image.fromarray(guide_rgb, mode="RGB").save(gp)
            meta["guide_output"] = str(gp)
        if guided_output_path is not None:
            blended = blend_osm_guide(rgb, guide_rgb, alpha=osm_blend_alpha)
            bp = Path(guided_output_path)
            bp.parent.mkdir(parents=True, exist_ok=True)
            Image.fromarray(blended, mode="RGB").save(bp)
            meta["guided_output"] = str(bp)
    return meta


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Export a grid-aligned north-up EPSG:32650 PNG patch from cached Xingtu tiles."
    )
    p.add_argument("--zoom", "-z", type=int, required=True, help="Source Xingtu zoom level (e.g. 14, 16, 17, 18)")
    p.add_argument("--mpp", type=float, default=1.5625, help="Target meters per pixel (default: 1.5625)")
    p.add_argument("--size", type=int, default=1024, help="Square patch size in pixels (default: 1024)")
    p.add_argument("--landmark", choices=sorted(DEFAULT_LANDMARK_BBOXES.keys()), help="Center patch on named landmark")
    p.add_argument("--lon", type=float, help="WGS84 longitude inside target aligned grid cell")
    p.add_argument("--lat", type=float, help="WGS84 latitude inside target aligned grid cell")
    p.add_argument("--col", type=int, help="Aligned grid column index")
    p.add_argument("--row", type=int, help="Aligned grid row index")
    p.add_argument("--resampling", choices=sorted(RESAMPLING_MAP.keys()), default="lanczos")
    p.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_ROOT)
    p.add_argument("--city-dir", type=Path, default=DEFAULT_CITY_DIR)
    p.add_argument("--output", "-o", type=Path, help="Output PNG path (required unless --print-info)")
    p.add_argument("--allow-missing", action="store_true", help="Fill missing tiles with black instead of raising")
    p.add_argument("--no-remove-watermark", action="store_true", help="Skip periodic Xingtu watermark removal")
    p.add_argument("--guided-output", type=Path, help="Also write satellite + OSM road/water blended PNG")
    p.add_argument("--guide-output", type=Path, help="Also write standalone OSM road/water guide PNG")
    p.add_argument("--osm-cache", type=Path, help="Optional Overpass JSON cache file path")
    p.add_argument("--print-info", action="store_true", help="Print patch grid, WGS84 bbox, and tile count without exporting")
    return p


def main(argv: Optional[list[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    origin = load_grid_origin(args.city_dir)

    if args.landmark:
        w, s, e, n = DEFAULT_LANDMARK_BBOXES[args.landmark]
        col, row = lonlat_to_patch_grid((w + e) / 2.0, (s + n) / 2.0, args.mpp, args.size, origin=origin)
    elif args.lon is not None and args.lat is not None:
        col, row = lonlat_to_patch_grid(args.lon, args.lat, args.mpp, args.size, origin=origin)
    elif args.col is not None and args.row is not None:
        col, row = args.col, args.row
    else:
        raise SystemExit("Specify one of: --landmark, (--lon and --lat), or (--col and --row)")

    bounds = patch_bounds_32650(col, row, args.mpp, args.size, origin=origin)
    bbox_wgs84 = bounds_32650_to_wgs84_bbox(bounds)
    x0, x1, y0, y1 = required_xyz_tiles(bounds, z=args.zoom, pad_tiles=1)
    tile_count = (x1 - x0 + 1) * (y1 - y0 + 1)

    if args.print_info:
        info = {
            "col": col,
            "row": row,
            "mpp": args.mpp,
            "size": args.size,
            "zoom": args.zoom,
            "bounds_32650": list(bounds),
            "bbox_wgs84": [round(v, 6) for v in bbox_wgs84],
            "bbox_cli": ",".join(f"{v:.6f}" for v in bbox_wgs84),
            "xyz_range": {"x0": x0, "x1": x1, "y0": y0, "y1": y1, "count": tile_count},
        }
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0

    if not args.output:
        raise SystemExit("--output is required unless --print-info is set")

    with TileCache(args.cache_dir, read_only=True) as cache:
        meta = export_patch(
            tile_source=cache,
            bounds_32650=bounds,
            z=args.zoom,
            output_path=args.output,
            out_size=(args.size, args.size),
            resampling=args.resampling,
            allow_missing=args.allow_missing,
            remove_watermark=not args.no_remove_watermark,
            osm_cache_path=args.osm_cache,
            guided_output_path=args.guided_output,
            guide_output_path=args.guide_output,
        )
    meta.update({"col": col, "row": row, "bbox_wgs84": [round(v, 6) for v in bbox_wgs84]})
    print(json.dumps(meta, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
