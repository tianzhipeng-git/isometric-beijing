"""Fetch and rasterize lightweight OSM road + water guides aligned to EPSG:32650 patches."""
from __future__ import annotations

import json
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from shapely.geometry import LineString
from shapely.ops import polygonize

from . import PROJECT_CRS, WGS84_CRS

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
BG_RGB = (24, 28, 32)
WATER_RGB = (0, 210, 235)

# Draw order: minor roads first, highways on top.
ROAD_STYLES: list[tuple[str, tuple[int, int, int], int]] = [
    ("tertiary", (185, 170, 125), 2),
    ("secondary_link", (215, 195, 130), 2),
    ("secondary", (220, 200, 135), 3),
    ("primary_link", (240, 215, 130), 3),
    ("primary", (245, 220, 135), 4),
    ("trunk_link", (255, 225, 120), 4),
    ("trunk", (255, 230, 125), 5),
    ("motorway_link", (255, 210, 90), 4),
    ("motorway", (255, 205, 80), 6),
]


def build_overpass_query(bbox_wgs84: tuple[float, float, float, float]) -> str:
    """Build Overpass QL query for major roads, waterbodies, and waterways inside bbox."""
    w, s, e, n = bbox_wgs84
    return (
        "[out:json][timeout:60];\n"
        "(\n"
        f'  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary)$"]({s:.6f},{w:.6f},{n:.6f},{e:.6f});\n'
        f'  way["natural"="water"]({s:.6f},{w:.6f},{n:.6f},{e:.6f});\n'
        f'  relation["natural"="water"]({s:.6f},{w:.6f},{n:.6f},{e:.6f});\n'
        f'  way["waterway"~"^(river|canal|stream)$"]({s:.6f},{w:.6f},{n:.6f},{e:.6f});\n'
        ");\n"
        "out body;\n>;\nout skel qt;\n"
    )


def fetch_osm_roads_water(
    bbox_wgs84: tuple[float, float, float, float],
    cache_path: Optional[Path] = None,
    endpoint: str = OVERPASS_URL,
    timeout: float = 90.0,
) -> dict:
    """Load cached Overpass JSON or fetch major roads and water features for bbox_wgs84."""
    if cache_path is not None and Path(cache_path).is_file():
        return json.loads(Path(cache_path).read_text(encoding="utf-8"))

    query = build_overpass_query(bbox_wgs84)
    req = urllib.request.Request(
        endpoint,
        data=urllib.parse.urlencode({"data": query}).encode("utf-8"),
        headers={"User-Agent": "isometric_mapv2/0.2"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
    data = json.loads(raw)
    # Overpass reports timeouts/memory exhaustion as HTTP 200 with truncated elements.
    remark = data.get("remark") or ""
    if "runtime error" in remark:
        raise RuntimeError(f"Overpass query failed: {remark}")
    if cache_path is not None:
        cp = Path(cache_path)
        cp.parent.mkdir(parents=True, exist_ok=True)
        cp.write_bytes(raw)
    return data


def render_osm_guide(
    osm_data: dict,
    bounds_32650: tuple[float, float, float, float],
    out_size: tuple[int, int] = (1024, 1024),
) -> np.ndarray:
    """Rasterize Overpass JSON roads and water onto a north-up EPSG:32650 RGB array."""
    out_w, out_h = out_size
    minx, miny, maxx, maxy = bounds_32650
    guide = Image.new("RGB", (out_w, out_h), BG_RGB)
    elements = osm_data.get("elements") or []
    if not elements:
        return np.asarray(guide, dtype=np.uint8)

    nodes: dict[int, tuple[float, float]] = {}
    ways: dict[int, dict] = {}
    rels: list[dict] = []
    for el in elements:
        t = el.get("type")
        if t == "node":
            nodes[el["id"]] = (float(el["lon"]), float(el["lat"]))
        elif t == "way":
            ways[el["id"]] = el
        elif t == "relation":
            rels.append(el)

    if not nodes:
        return np.asarray(guide, dtype=np.uint8)

    tf = Transformer.from_crs(WGS84_CRS, PROJECT_CRS, always_xy=True)
    nids = list(nodes.keys())
    lons = np.array([nodes[i][0] for i in nids], dtype=np.float64)
    lats = np.array([nodes[i][1] for i in nids], dtype=np.float64)
    xs, ys = tf.transform(lons, lats)
    pxs = (xs - minx) / (maxx - minx) * out_w
    pys = (maxy - ys) / (maxy - miny) * out_h
    n2px = {nid: (float(px), float(py)) for nid, px, py in zip(nids, pxs, pys)}

    draw = ImageDraw.Draw(guide)

    # 1. Water way polygons
    for w in ways.values():
        if (w.get("tags") or {}).get("natural") == "water":
            pts = [n2px[i] for i in w.get("nodes", []) if i in n2px]
            if len(pts) >= 3:
                draw.polygon(pts, fill=WATER_RGB)

    # 2. Water multipolygon relations (fill outer rings, punch inner islands)
    for r in rels:
        if (r.get("tags") or {}).get("natural") != "water":
            continue
        outer_lines, inner_lines = [], []
        for m in r.get("members", []):
            if m.get("type") == "way" and m.get("ref") in ways:
                pts = [n2px[i] for i in ways[m["ref"]].get("nodes", []) if i in n2px]
                if len(pts) >= 2:
                    target = inner_lines if m.get("role") == "inner" else outer_lines
                    target.append(LineString(pts))
        for poly in polygonize(outer_lines):
            draw.polygon(list(poly.exterior.coords), fill=WATER_RGB)
        for poly in polygonize(inner_lines):
            draw.polygon(list(poly.exterior.coords), fill=BG_RGB)

    # 3. Linear waterways
    for w in ways.values():
        ww = (w.get("tags") or {}).get("waterway")
        if ww in ("river", "canal", "stream"):
            pts = [n2px[i] for i in w.get("nodes", []) if i in n2px]
            if len(pts) >= 2:
                width = 3 if ww == "river" else (2 if ww == "canal" else 1)
                draw.line(pts, fill=WATER_RGB, width=width)

    # 4. Hierarchical roads
    by_cls: dict[str, list[list[tuple[float, float]]]] = {cls: [] for cls, _, _ in ROAD_STYLES}
    for w in ways.values():
        hw = (w.get("tags") or {}).get("highway")
        if hw in by_cls:
            pts = [n2px[i] for i in w.get("nodes", []) if i in n2px]
            if len(pts) >= 2:
                by_cls[hw].append(pts)

    for cls, color, width in ROAD_STYLES:
        for pts in by_cls[cls]:
            draw.line(pts, fill=color, width=width)

    return np.asarray(guide, dtype=np.uint8)


def blend_osm_guide(
    satellite_rgb: np.ndarray,
    guide_rgb: np.ndarray,
    alpha: float = 0.55,
) -> np.ndarray:
    """Overlay non-background OSM guide pixels onto satellite RGB."""
    sat = satellite_rgb.astype(np.float32)
    g = guide_rgb.astype(np.float32)
    bg = np.array(BG_RGB, dtype=np.float32)
    is_feat = np.abs(g - bg).sum(axis=2) > 15.0
    out = sat.copy()
    out[is_feat] = sat[is_feat] * (1.0 - alpha) + g[is_feat] * alpha
    return np.clip(np.round(out), 0, 255).astype(np.uint8)
