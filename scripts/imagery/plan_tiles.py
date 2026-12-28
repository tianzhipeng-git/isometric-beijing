"""Multi-LOD / multi-region tile planning for Beijing v2 Xingtu Cloud acquisition."""
from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Optional

import numpy as np
from pyproj import Transformer
from shapely import prepared, transform as shapely_transform
from shapely.geometry import Polygon, box, shape
from shapely.ops import unary_union

from . import (
    DEFAULT_CITY_DIR,
    DEFAULT_DAILY_LIMIT,
    MERCATOR_MAX,
    PROJECT_CRS,
    WEB_MERCATOR_CRS,
    WGS84_CRS,
)

# Approximate Beijing 6th Ring Road polygon (WGS84 lon/lat, ~2,141 km² enclosed area),
# smoothly covering the Urban Six Districts plus Capital Airport, Huitian, Sub-Center, and Yizhuang.
SIXTH_RING_WGS84 = [
    (116.11, 39.92),
    (116.12, 40.02),
    (116.20, 40.12),
    (116.38, 40.14),
    (116.58, 40.13),
    (116.69, 40.06),
    (116.72, 39.92),
    (116.68, 39.78),
    (116.55, 39.71),
    (116.35, 39.70),
    (116.18, 39.74),
    (116.12, 39.83),
    (116.11, 39.92),
]

# Default Tier 2 landmark bboxes (west, south, east, north) in WGS84 (~3.2x3.2 km each).
DEFAULT_LANDMARK_BBOXES: dict[str, tuple[float, float, float, float]] = {
    "forbidden-city": (116.374, 39.903, 116.412, 39.932),
    "cbd-guomao": (116.442, 39.898, 116.480, 39.927),
    "olympic-park": (116.372, 39.985, 116.410, 40.014),
    "summer-palace": (116.255, 39.985, 116.293, 40.014),
    "capital-airport-t3": (116.592, 40.058, 116.630, 40.087),
    "wangjing": (116.458, 39.982, 116.496, 40.011),
    "zhongguancun": (116.298, 39.968, 116.336, 39.997),
    "shougang-park": (116.140, 39.896, 116.178, 39.925),
    "temple-of-heaven": (116.391, 39.868, 116.429, 39.897),
    "subcenter-tongzhou": (116.678, 39.890, 116.716, 39.919),
}

TIER_SPECS = {
    "tier0": {"label": "全市基底 (beijing.geojson)", "zoom": 14, "target_mpp": 12.5},
    "tier1": {"label": "六环内精细 (6th Ring)", "zoom": 17, "target_mpp": 1.5625},
    "tier2": {"label": "可选超精地标 (0.78m, 按需启用)", "zoom": 18, "target_mpp": 0.78125},
}

BASELINE_TIERS = ("tier0", "tier1")


@dataclass(frozen=True)
class TierPlan:
    tier: str
    label: str
    zoom: int
    target_mpp: Optional[float]
    area_km2: float
    tiles: list[tuple[int, int, int]]

    @property
    def tile_count(self) -> int:
        return len(self.tiles)

    def days_needed(self, daily_limit: int = DEFAULT_DAILY_LIMIT) -> float:
        return round(self.tile_count / max(1, daily_limit), 2)


def _project_geometry(geom, src_crs: str, dst_crs: str):
    transformer = Transformer.from_crs(src_crs, dst_crs, always_xy=True)

    def _fn(coords: np.ndarray) -> np.ndarray:
        xs, ys = transformer.transform(coords[:, 0], coords[:, 1])
        return np.column_stack((xs, ys))

    return shapely_transform(geom, _fn)


def tiles_for_geometry(
    geom_3857, z: int, pad_tiles: int = 0
) -> list[tuple[int, int, int]]:
    """Return sorted (z, x, y) XYZ Web Mercator tiles intersecting geom_3857."""
    n = 1 << z
    tile_w = (2.0 * MERCATOR_MAX) / n
    minx, miny, maxx, maxy = geom_3857.bounds
    x0 = max(0, int(math.floor((minx + MERCATOR_MAX) / tile_w)))
    x1 = min(n - 1, int(math.floor((maxx + MERCATOR_MAX) / tile_w)))
    y0 = max(0, int(math.floor((MERCATOR_MAX - maxy) / tile_w)))
    y1 = min(n - 1, int(math.floor((MERCATOR_MAX - miny) / tile_w)))

    prep = prepared.prep(geom_3857)
    matched: set[tuple[int, int]] = set()
    for x in range(x0, x1 + 1):
        tx0 = -MERCATOR_MAX + x * tile_w
        tx1 = tx0 + tile_w
        for y in range(y0, y1 + 1):
            ty1 = MERCATOR_MAX - y * tile_w
            ty0 = ty1 - tile_w
            if prep.intersects(box(tx0, ty0, tx1, ty1)):
                matched.add((x, y))

    if pad_tiles > 0:
        padded: set[tuple[int, int]] = set()
        for x, y in matched:
            for dx in range(-pad_tiles, pad_tiles + 1):
                nx = x + dx
                if not (0 <= nx < n):
                    continue
                for dy in range(-pad_tiles, pad_tiles + 1):
                    ny = y + dy
                    if 0 <= ny < n:
                        padded.add((nx, ny))
        matched = padded

    return [(z, x, y) for x, y in sorted(matched)]


def _load_geojson_geometry(path: Path, district_filter: Optional[Iterable[str]] = None):
    payload = json.loads(path.read_text(encoding="utf-8"))
    if "features" in payload:
        allowed = set(district_filter) if district_filter is not None else None
        geoms = []
        for feat in payload["features"]:
            name = (feat.get("properties") or {}).get("name")
            if allowed is not None and name not in allowed:
                continue
            geoms.append(shape(feat["geometry"]))
        if not geoms:
            raise ValueError(f"No matching features found in {path}")
        return unary_union(geoms)
    return shape(payload["geometry"])


def _tier_geometry_wgs84(
    tier: str,
    city_dir: Path = DEFAULT_CITY_DIR,
    custom_bboxes: Optional[list[tuple[float, float, float, float]]] = None,
):
    if custom_bboxes:
        return unary_union([box(*b) for b in custom_bboxes])
    if tier == "tier0":
        return _load_geojson_geometry(city_dir / "beijing.geojson")
    if tier == "tier1":
        return Polygon(SIXTH_RING_WGS84)
    if tier == "tier2":
        return unary_union([box(*b) for b in DEFAULT_LANDMARK_BBOXES.values()])
    raise ValueError(f"Unknown tier '{tier}'. Expected one of: {', '.join(TIER_SPECS)}")


def plan_tier(
    tier: str,
    city_dir: Path = DEFAULT_CITY_DIR,
    pad_tiles: int = 0,
    zoom_override: Optional[int] = None,
    custom_bboxes: Optional[list[tuple[float, float, float, float]]] = None,
) -> TierPlan:
    """Compute exact tile list, projected area (EPSG:32650), and metadata for a tier."""
    if tier not in TIER_SPECS:
        raise ValueError(f"Unknown tier '{tier}'. Expected one of: {', '.join(TIER_SPECS)}")
    spec = TIER_SPECS[tier]
    zoom = int(zoom_override if zoom_override is not None else spec["zoom"])
    geom_wgs84 = _tier_geometry_wgs84(tier, city_dir=city_dir, custom_bboxes=custom_bboxes)
    geom_utm = _project_geometry(geom_wgs84, WGS84_CRS, PROJECT_CRS)
    geom_3857 = _project_geometry(geom_wgs84, WGS84_CRS, WEB_MERCATOR_CRS)
    tiles = tiles_for_geometry(geom_3857, zoom, pad_tiles=pad_tiles)
    return TierPlan(
        tier=tier,
        label=spec["label"],
        zoom=zoom,
        target_mpp=float(spec["target_mpp"]),
        area_km2=round(geom_utm.area / 1e6, 2),
        tiles=tiles,
    )


def plan_all_tiers(
    city_dir: Path = DEFAULT_CITY_DIR, pad_tiles: int = 0
) -> list[TierPlan]:
    return [plan_tier(t, city_dir=city_dir, pad_tiles=pad_tiles) for t in BASELINE_TIERS]


def write_tiles_file(path: Path, tiles: Iterable[tuple[int, int, int]], comment: str = "") -> None:
    """Write sorted unique tiles as one `z/x/y` per line (optional leading `#` comment)."""
    lines = [f"# {line}" for line in comment.splitlines()]
    lines += [f"{z}/{x}/{y}" for z, x, y in sorted(set(tiles))]
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text("\n".join(lines) + "\n", encoding="utf-8")


def load_tiles_file(path: Path) -> list[tuple[int, int, int]]:
    """Parse a `z/x/y`-per-line tile list (blank lines and `#` comments ignored)."""
    tiles: set[tuple[int, int, int]] = set()
    for lineno, raw in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), 1):
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        parts = line.split("/")
        if len(parts) != 3 or not all(p.isdigit() for p in parts):
            raise ValueError(f"{path}:{lineno}: expected 'z/x/y', got {raw!r}")
        tiles.add((int(parts[0]), int(parts[1]), int(parts[2])))
    return sorted(tiles)


def plan_tiles_file(path: Path) -> list[TierPlan]:
    """Build one TierPlan per zoom level from an explicit tile list file."""
    by_zoom: dict[int, list[tuple[int, int, int]]] = {}
    for tile in load_tiles_file(path):
        by_zoom.setdefault(tile[0], []).append(tile)
    return [
        TierPlan(tier="file", label=Path(path).name, zoom=z, target_mpp=None, area_km2=0.0, tiles=tiles)
        for z, tiles in sorted(by_zoom.items())
    ]
