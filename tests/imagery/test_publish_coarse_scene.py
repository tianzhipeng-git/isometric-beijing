"""Unit tests for coarse scene display-clip inclusions and viewer metadata preservation."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from pyproj import Transformer
from shapely.geometry import Point, Polygon, mapping

from scripts.dataset.publish_coarse_scene import (
    CLIP_INCLUSIONS_FILENAME,
    load_clip_geometry_utm,
    write_viewer_scene,
)
from scripts.imagery import DEFAULT_CITY_DIR, PROJECT_CRS, WGS84_CRS


class TestPublishCoarseScene(unittest.TestCase):
    def test_clip_geometry_unions_inclusions_and_fills_union_pocket(self) -> None:
        # C-shaped base polygon + closing bar on the right creates an enclosed pocket in the middle.
        base = Polygon([
            (116.0, 39.0),
            (116.3, 39.0),
            (116.3, 39.1),
            (116.1, 39.1),
            (116.1, 39.2),
            (116.3, 39.2),
            (116.3, 39.3),
            (116.0, 39.3),
        ])
        bar = Polygon([
            (116.25, 39.05),
            (116.35, 39.05),
            (116.35, 39.25),
            (116.25, 39.25),
        ])
        with tempfile.TemporaryDirectory() as tmp:
            city_dir = Path(tmp)
            (city_dir / "beijing.geojson").write_text(
                json.dumps({"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": mapping(base)}]}),
                encoding="utf-8",
            )
            (city_dir / CLIP_INCLUSIONS_FILENAME).write_text(
                json.dumps({"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": mapping(bar)}]}),
                encoding="utf-8",
            )
            clip_utm = load_clip_geometry_utm(city_dir)

        to_utm = Transformer.from_crs(WGS84_CRS, PROJECT_CRS, always_xy=True).transform
        # Point in the right bar (added by inclusion) and point in the enclosed pocket must both be covered.
        self.assertTrue(clip_utm.contains(Point(*to_utm(116.32, 39.15))))
        self.assertTrue(clip_utm.contains(Point(*to_utm(116.18, 39.15))))
        self.assertEqual(len(clip_utm.interiors), 0)

    def test_real_city_clip_covers_daxing_airport_without_holes(self) -> None:
        if not (DEFAULT_CITY_DIR / "beijing.geojson").is_file():
            self.skipTest("data/city/beijing.geojson not present")
        clip_utm = load_clip_geometry_utm(DEFAULT_CITY_DIR)
        to_utm = Transformer.from_crs(WGS84_CRS, PROJECT_CRS, always_xy=True).transform
        # Starfish terminal center + eastern runway + northern east-west runway
        for lon, lat in [
            (116.410556, 39.509722),
            (116.4255, 39.4850),
            (116.4600, 39.5125),
        ]:
            self.assertTrue(clip_utm.contains(Point(*to_utm(lon, lat))), f"Expected ({lon}, {lat}) inside clip mask")
        for poly in getattr(clip_utm, "geoms", [clip_utm]):
            self.assertEqual(len(poly.interiors), 0)

    def test_write_viewer_scene_preserves_detail_regions(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            pub_dir = Path(tmp)
            scene_dir = pub_dir / "scenes" / "demo"
            scene_dir.mkdir(parents=True)
            detail = [{"id": "fine-5th-ring", "bounds": [1, 2, 3, 4], "dzi_url": "/x.dzi"}]
            (scene_dir / "scene.json").write_text(json.dumps({"referenceDetailRegions": detail}), encoding="utf-8")
            (scene_dir / "published.json").write_text(json.dumps({"detailRegions": detail}), encoding="utf-8")

            write_viewer_scene(
                pub_dir,
                {"width": 1000, "height": 1000, "mpp": 12.5, "x0": 400000.0, "y0": 4500000.0},
                scene_id="demo",
                has_reference=True,
                has_guided=True,
            )
            scene = json.loads((scene_dir / "scene.json").read_text(encoding="utf-8"))
            pub = json.loads((scene_dir / "published.json").read_text(encoding="utf-8"))
            self.assertEqual(scene["referenceDetailRegions"], detail)
            self.assertEqual(pub["detailRegions"], detail)


if __name__ == "__main__":
    unittest.main()
