"""Clip the Phase 1 12.5 m/px city mosaic to beijing.geojson, export DZI, and publish viewer metadata."""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from shapely.geometry import MultiPolygon, Polygon
from shapely.ops import unary_union

from scripts.dataset.city_windows import load_city_utm
from scripts.imagery import DEFAULT_CITY_DIR, PROJECT_CRS, REPO_ROOT, WGS84_CRS
from scripts.imagery.plan_tiles import _load_geojson_geometry, _project_geometry
from scripts.imagery.reproject import load_grid_origin

Image.MAX_IMAGE_PIXELS = None

SCENE_ID = "beijing-coarse-v2"
SCENE_NAME = "北京全市（12.5 m/px 基底）"
VERSION = "v2-coarse-step1000"
BG_RGB = (20, 24, 28)

LANDMARKS: list[tuple[str, str, str, float, float, str]] = [
    ("forbidden-city", "故宫博物院", "historic", 116.397026, 39.918058, "北京中轴线核心，紫禁城古建群。"),
    ("temple-of-heaven", "天坛公园", "historic", 116.410886, 39.882242, "明清皇家祭天建筑群与古柏林。"),
    ("summer-palace", "颐和园", "park", 116.275544, 39.999982, "昆明湖与万寿山皇家园林。"),
    ("olympic-park", "奥林匹克公园", "landmark", 116.391349, 40.002892, "鸟巢、水立方与奥林匹克森林公园。"),
    ("cbd-guomao", "国贸 CBD", "business", 116.461665, 39.908722, "北京东部中央商务区超高层群。"),
    ("capital-airport", "首都国际机场", "transit", 116.597504, 40.079944, "北京东北方向大型国际航空枢纽。"),
    ("daxing-airport", "大兴国际机场", "transit", 116.410556, 39.509722, "北京南部海星形国际航空枢纽。"),
    ("miyun-reservoir", "密云水库", "water", 116.920000, 40.495000, "华北地区最大水库与燕山山水屏障。"),
    ("guanting-reservoir", "官厅水库", "water", 115.720000, 40.250000, "永定河上游大型水库与延庆盆地。"),
    ("tongzhou-canal", "通州大运河", "water", 116.682000, 39.908000, "北京城市副中心与京杭大运河北起点。"),
    ("fragrant-hills", "西山香山", "nature", 116.188900, 39.991200, "京西太行余脉与西山森林带。"),
    ("qinghe-exclave", "清河农场飞地", "district", 117.710000, 39.320000, "北京市位于天津宁河境内的行政飞地。"),
]


def _polygons_of(geom) -> list[Polygon]:
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, MultiPolygon):
        return list(geom.geoms)
    return [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon)]


CLIP_INCLUSIONS_FILENAME = "clip-inclusions.json"


def load_clip_geometry_utm(city_dir: Path = DEFAULT_CITY_DIR):
    """Return EPSG:32650 display clip geometry: beijing.geojson unioned with optional clip-inclusions.json.

    Any enclosed interior pockets created solely by unioning cross-border inclusions
    (e.g. between Beijing's jagged border and Daxing Airport's aerodrome polygon) are filled,
    while any pre-existing interiors of beijing.geojson are preserved.
    """
    city_utm = load_city_utm(city_dir)
    inclusions_path = Path(city_dir) / CLIP_INCLUSIONS_FILENAME
    if not inclusions_path.is_file():
        return city_utm

    inc_utm = _project_geometry(_load_geojson_geometry(inclusions_path), WGS84_CRS, PROJECT_CRS)
    combined = unary_union([city_utm, inc_utm])

    original_holes = [Polygon(ring) for poly in _polygons_of(city_utm) for ring in poly.interiors]
    filled_parts: list[Polygon] = []
    for poly in _polygons_of(combined):
        kept_holes = [
            ring for ring in poly.interiors
            if any(Polygon(ring).intersects(h) for h in original_holes)
        ]
        filled_parts.append(Polygon(poly.exterior, kept_holes))
    return filled_parts[0] if len(filled_parts) == 1 else MultiPolygon(filled_parts)


def rasterize_city_mask(
    city_utm,
    *,
    width: int,
    height: int,
    x0: float,
    y0: float,
    mpp: float,
) -> Image.Image:
    """Rasterize the EPSG:32650 city MultiPolygon onto the mosaic pixel grid."""
    mask = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(mask)

    def to_px(coords) -> list[tuple[float, float]]:
        return [((x - x0) / mpp, (y0 - y) / mpp) for x, y in coords]

    for poly in _polygons_of(city_utm):
        draw.polygon(to_px(poly.exterior.coords), fill=255)
        for interior in poly.interiors:
            draw.polygon(to_px(interior.coords), fill=0)
    return mask


def stitch_and_clip_window_layer(
    manifest_path: Path,
    field: str,
    mask: Image.Image,
    out_clipped_path: Path,
) -> Path:
    """Stitch a 141-window input layer ('input' or 'input_guided') and clip with city mask."""
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    city_root = manifest_path.parent
    win_size = int(manifest["size"])
    cols = [int(w["col"]) for w in manifest["windows"]]
    rows = [int(w["row"]) for w in manifest["windows"]]
    min_col, min_row = min(cols), min(rows)

    canvas = Image.new("RGB", mask.size, BG_RGB)
    for w in manifest["windows"]:
        px = (int(w["col"]) - min_col) * win_size
        py = (int(w["row"]) - min_row) * win_size
        with Image.open(city_root / w[field]) as im:
            canvas.paste(im.convert("RGB"), (px, py))

    bg = Image.new("RGB", mask.size, BG_RGB)
    clipped = Image.composite(canvas, bg, mask)
    out_clipped_path.parent.mkdir(parents=True, exist_ok=True)
    clipped.save(out_clipped_path, format="PNG")
    return out_clipped_path


def clip_mosaic_to_city(
    mosaic_path: Path,
    manifest_path: Path,
    out_clipped_path: Path,
    *,
    city_dir: Path = DEFAULT_CITY_DIR,
    preview_path: Path | None = None,
) -> tuple[dict, Image.Image]:
    """Clip full-city mosaic to beijing.geojson and return (georef metadata, mask)."""
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    mpp = float(manifest["mpp"])
    win_size = int(manifest["size"])
    cols = [int(w["col"]) for w in manifest["windows"]]
    rows = [int(w["row"]) for w in manifest["windows"]]
    min_col, min_row = min(cols), min(rows)
    origin_x, origin_y = load_grid_origin(city_dir)
    x0 = origin_x + min_col * mpp * win_size
    y0 = origin_y - min_row * mpp * win_size

    with Image.open(mosaic_path) as src:
        rgb = src.convert("RGB")
        width, height = rgb.size

    clip_utm = load_clip_geometry_utm(city_dir)
    mask = rasterize_city_mask(clip_utm, width=width, height=height, x0=x0, y0=y0, mpp=mpp)

    bg = Image.new("RGB", (width, height), BG_RGB)
    clipped = Image.composite(rgb, bg, mask)
    out_clipped_path.parent.mkdir(parents=True, exist_ok=True)
    clipped.save(out_clipped_path, format="PNG")

    if preview_path is not None:
        prev = clipped.resize((2048, 2048), Image.Resampling.LANCZOS)
        prev.save(preview_path, format="JPEG", quality=90)

    inside_ratio = float((np.asarray(mask) > 0).mean())
    meta = {
        "width": width,
        "height": height,
        "mpp": mpp,
        "x0": x0,
        "y0": y0,
        "inside_ratio": round(inside_ratio, 4),
    }
    return meta, mask


def export_dzi_vips(source_png: Path, output_base: Path, *, suffix: str = ".webp[Q=92]") -> Path:
    """Export a Deep Zoom Image pyramid via libvips dzsave."""
    output_base.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "vips",
        "dzsave",
        str(source_png),
        str(output_base),
        "--tile-size",
        "256",
        "--overlap",
        "1",
        "--suffix",
        suffix,
    ]
    subprocess.run(cmd, check=True)
    return output_base.with_suffix(".dzi")


def build_places(x0: float, y0: float, mpp: float, width: int, height: int) -> list[dict]:
    to_utm = Transformer.from_crs(WGS84_CRS, PROJECT_CRS, always_xy=True)
    places: list[dict] = []
    for pid, name, category, lon, lat, desc in LANDMARKS:
        ux, uy = to_utm.transform(lon, lat)
        px = round((ux - x0) / mpp, 2)
        py = round((y0 - uy) / mpp, 2)
        if 0 <= px <= width and 0 <= py <= height:
            places.append(
                {
                    "id": pid,
                    "name": name,
                    "category": category,
                    "longitude": lon,
                    "latitude": lat,
                    "anchor": {"x": px, "y": py},
                    "description": desc,
                }
            )
    return places


def write_viewer_scene(
    public_dir: Path,
    meta: dict,
    *,
    scene_id: str = SCENE_ID,
    scene_name: str = SCENE_NAME,
    version: str = VERSION,
    has_reference: bool = False,
    has_guided: bool = False,
) -> None:
    """Write scene.json, places.json, published.json, preview.json, and public/data/scenes.json."""
    scene_dir = public_dir / "scenes" / scene_id
    scene_dir.mkdir(parents=True, exist_ok=True)
    art_dzi_url = f"/scenes/{scene_id}/art.dzi"
    ref_dzi_url = f"/scenes/{scene_id}/reference.dzi" if has_reference else art_dzi_url
    guided_dzi_url = f"/scenes/{scene_id}/guided.dzi"

    scene_doc = {
        "id": scene_id,
        "name": scene_name,
        "width": meta["width"],
        "height": meta["height"],
        "metersPerPixel": meta["mpp"],
        "crs": PROJECT_CRS,
        "center": {"longitude": 116.397026, "latitude": 39.918058},
        "version": version,
        "origin_32650": {"x0": round(meta["x0"], 3), "y0": round(meta["y0"], 3)},
    }
    places_doc = {
        "sceneId": scene_id,
        "places": build_places(meta["x0"], meta["y0"], meta["mpp"], meta["width"], meta["height"]),
    }
    published_doc = {
        "id": version,
        "version": version,
        "status": "approved",
        "sceneId": scene_id,
        "dzi_url": art_dzi_url,
        "maxZoom": 4,
    }
    scene_path = scene_dir / "scene.json"
    if scene_path.is_file():
        prev_scene = json.loads(scene_path.read_text(encoding="utf-8"))
        if "referenceDetailRegions" in prev_scene:
            scene_doc["referenceDetailRegions"] = prev_scene["referenceDetailRegions"]

    published_path = scene_dir / "published.json"
    if published_path.is_file():
        prev_pub = json.loads(published_path.read_text(encoding="utf-8"))
        if "detailRegions" in prev_pub:
            published_doc["detailRegions"] = prev_pub["detailRegions"]

    scene_path.write_text(json.dumps(scene_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (scene_dir / "places.json").write_text(json.dumps(places_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    published_path.write_text(
        json.dumps(published_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    entry: dict = {
        "id": scene_id,
        "name": scene_name,
        "category": "city-overview",
        "status": "ready",
        "sceneUrl": f"/scenes/{scene_id}/scene.json",
        "placesUrl": f"/scenes/{scene_id}/places.json",
        "referenceDziUrl": ref_dzi_url,
        "publishedManifestUrl": f"/scenes/{scene_id}/published.json",
    }
    if has_guided:
        preview_doc = {
            "sceneId": scene_id,
            "name": "星图卫星 + OSM 引导",
            "version": "geovis-2025-z14-osm",
            "dzi_url": guided_dzi_url,
            "maxZoom": 4,
        }
        (scene_dir / "preview.json").write_text(
            json.dumps(preview_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        entry["previewManifestUrl"] = f"/scenes/{scene_id}/preview.json"

    catalog_path = public_dir / "data" / "scenes.json"
    catalog_path.parent.mkdir(parents=True, exist_ok=True)
    catalog = {"defaultSceneId": scene_id, "scenes": [entry]}
    catalog_path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    p = argparse.ArgumentParser(description="Clip coarse city mosaic, export DZI, and wire static viewer.")
    p.add_argument("--mosaic", type=Path, default=REPO_ROOT / "data/city-coarse/infer-step1000/city-coarse-mosaic.png")
    p.add_argument("--manifest", type=Path, default=REPO_ROOT / "data/city-coarse/manifest.json")
    p.add_argument(
        "--clipped-out",
        type=Path,
        default=REPO_ROOT / "data/city-coarse/infer-step1000/city-coarse-beijing-clipped.png",
    )
    p.add_argument(
        "--preview-out",
        type=Path,
        default=REPO_ROOT / "data/city-coarse/infer-step1000/preview_clipped.jpg",
    )
    p.add_argument("--public-dir", type=Path, default=REPO_ROOT / "public")
    p.add_argument("--with-references", action="store_true", help="Also export real satellite & OSM-guided DZI layers.")
    args = p.parse_args()

    meta, mask = clip_mosaic_to_city(
        args.mosaic,
        args.manifest,
        args.clipped_out,
        preview_path=args.preview_out,
    )
    scene_out = args.public_dir / "scenes" / SCENE_ID
    dzi_path = export_dzi_vips(args.clipped_out, scene_out / "art")
    extra: dict[str, str] = {}
    if args.with_references:
        ref_png = stitch_and_clip_window_layer(
            args.manifest, "input", mask, args.clipped_out.with_name("city-coarse-sat-clipped.png")
        )
        extra["reference_dzi"] = str(export_dzi_vips(ref_png, scene_out / "reference"))
        guided_png = stitch_and_clip_window_layer(
            args.manifest, "input_guided", mask, args.clipped_out.with_name("city-coarse-guided-clipped.png")
        )
        extra["guided_dzi"] = str(export_dzi_vips(guided_png, scene_out / "guided"))

    write_viewer_scene(
        args.public_dir,
        meta,
        has_reference=args.with_references,
        has_guided=args.with_references,
    )
    print(json.dumps({**meta, "dzi": str(dzi_path), **extra}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
