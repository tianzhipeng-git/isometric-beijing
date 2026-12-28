"""Offline unit tests for Xingtu watermark removal and OSM road+water guide rendering."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

from scripts.imagery.osm_guide import BG_RGB, WATER_RGB, blend_osm_guide, render_osm_guide
from scripts.imagery.watermark import (
    estimate_watermark_model,
    load_or_estimate_watermark,
    strip_watermark,
)


class TestWatermarkRemoval(unittest.TestCase):
    def test_estimate_and_strip_periodic_watermark(self) -> None:
        rng = np.random.default_rng(42)
        alpha = np.zeros((256, 256, 1), dtype=np.float32)
        alpha[40:70, 50:120, 0] = 0.35
        wm_color = np.array([255.0, 255.0, 255.0], dtype=np.float32)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            z_dir = root / "tiles" / "14"
            # Generate 40 tiles in the (x%4==0, y%4==0) bucket
            clean_ref = None
            wm_ref = None
            for idx in range(40):
                x, y = idx * 4, 0
                base = rng.integers(30, 150, size=(256, 256, 3), dtype=np.uint8)
                blended = np.clip(
                    np.round((1.0 - alpha) * base + alpha * wm_color), 0, 255
                ).astype(np.uint8)
                if idx == 0:
                    clean_ref, wm_ref = base, blended
                p = z_dir / str(x) / f"{y}.webp"
                p.parent.mkdir(parents=True, exist_ok=True)
                Image.fromarray(blended, mode="RGB").save(p, format="WEBP", lossless=True)

            model = load_or_estimate_watermark(root, z=14)
            self.assertIsNotNone(model)
            assert model is not None
            self.assertEqual(model.sample_count, 40)
            self.assertTrue((root / "watermark_z14.npz").is_file())

            # Reload from cached npz
            reloaded = load_or_estimate_watermark(root, z=14)
            self.assertIsNotNone(reloaded)

            # Verify watermark region MAE drops drastically after stripping
            assert clean_ref is not None and wm_ref is not None
            recovered = strip_watermark(wm_ref, x=0, y=0, model=reloaded)
            mae_before = float(np.abs(wm_ref[40:70, 50:120].astype(float) - clean_ref[40:70, 50:120]).mean())
            mae_after = float(np.abs(recovered[40:70, 50:120].astype(float) - clean_ref[40:70, 50:120]).mean())
            self.assertGreater(mae_before, 40.0)
            self.assertLess(mae_after, 6.0)

            # Unaffected tile coordinate is untouched
            untouched = strip_watermark(wm_ref, x=1, y=0, model=reloaded)
            np.testing.assert_array_equal(untouched, wm_ref)

    def test_returns_none_with_insufficient_samples(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(estimate_watermark_model(Path(tmp), z=14))


class TestOsmGuide(unittest.TestCase):
    def test_render_water_and_road_and_blend(self) -> None:
        # Small synthetic Overpass payload centered near (116.3, 40.0)
        osm = {
            "elements": [
                {"type": "node", "id": 1, "lon": 116.28, "lat": 39.98},
                {"type": "node", "id": 2, "lon": 116.32, "lat": 39.98},
                {"type": "node", "id": 3, "lon": 116.32, "lat": 40.02},
                {"type": "node", "id": 4, "lon": 116.28, "lat": 40.02},
                {"type": "node", "id": 5, "lon": 116.25, "lat": 40.00},
                {"type": "node", "id": 6, "lon": 116.35, "lat": 40.00},
                {
                    "type": "way",
                    "id": 10,
                    "nodes": [1, 2, 3, 4, 1],
                    "tags": {"natural": "water"},
                },
                {
                    "type": "way",
                    "id": 11,
                    "nodes": [5, 6],
                    "tags": {"highway": "motorway"},
                },
            ]
        }
        # Rough UTM 50N bounds around (116.3, 40.0)
        bounds = (434000.0, 4422000.0, 446800.0, 4434800.0)
        guide = render_osm_guide(osm, bounds_32650=bounds, out_size=(256, 256))
        self.assertEqual(guide.shape, (256, 256, 3))
        # Center should contain water cyan and motorway warm gold
        water_pixels = np.all(guide == np.array(WATER_RGB, dtype=np.uint8), axis=2).sum()
        self.assertGreater(int(water_pixels), 500)

        sat = np.full((256, 256, 3), 100, dtype=np.uint8)
        blended = blend_osm_guide(sat, guide, alpha=0.5)
        # Background pixels remain untouched (100, 100, 100)
        bg_mask = np.all(guide == np.array(BG_RGB, dtype=np.uint8), axis=2)
        self.assertTrue(np.all(blended[bg_mask] == 100))
        # Feature pixels changed
        self.assertFalse(np.all(blended[~bg_mask] == 100))


if __name__ == "__main__":
    unittest.main()
