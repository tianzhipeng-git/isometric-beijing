import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

from scripts.dataset.landmark_patches import apply_patches_to_mosaic
from scripts.dataset.publish_fine_detail import (
    build_feathered_window_mask,
    compute_detail_bounds,
    wire_detail_regions,
)
from scripts.imagery.reproject import load_grid_origin


class TestPublishFineDetail(unittest.TestCase):
    def test_compute_detail_bounds_exact_alignment(self):
        ox, oy = load_grid_origin()
        coarse_scene = {
            "metersPerPixel": 12.5,
            "origin_32650": {"x0": round(ox - 7 * 12.5 * 1024, 3), "y0": round(oy + 10 * 12.5 * 1024, 3)},
        }
        fine_manifest = {
            "mpp": 1.5625,
            "size": 1024,
            "windows": [{"col": -9, "row": -7}, {"col": 9, "row": 11}],
        }
        bounds, size = compute_detail_bounds(fine_manifest, coarse_scene)
        self.assertEqual(bounds, [6016, 9344, 2432, 2432])
        self.assertEqual(size, (19456, 19456))

    def test_feathered_mask_transparent_outside_and_opaque_inside(self):
        manifest = {
            "size": 64,
            "windows": [{"col": 0, "row": 0}, {"col": 1, "row": 0}, {"col": 0, "row": 1}],
        }
        mask = build_feathered_window_mask(manifest, feather_px=16, downsample=4)
        arr = np.asarray(mask)
        self.assertEqual(arr.shape, (128, 128))
        # Empty bottom-right corner window must be strictly 0
        self.assertEqual(int(arr[64:, 64:].max()), 0)
        # Deep interior of active top-left window must be 255
        self.assertEqual(int(arr[32, 32]), 255)
        # Edge inside active window must be feathered (< 255)
        self.assertLess(int(arr[0, 32]), 255)

    def test_wire_detail_regions_updates_published_and_scene(self):
        with tempfile.TemporaryDirectory() as tmp:
            pub_dir = Path(tmp)
            scene_dir = pub_dir / "scenes" / "demo"
            scene_dir.mkdir(parents=True)
            (scene_dir / "published.json").write_text(json.dumps({"status": "approved"}), encoding="utf-8")
            (scene_dir / "scene.json").write_text(json.dumps({"id": "demo"}), encoding="utf-8")

            wire_detail_regions(
                pub_dir,
                bounds=[100, 200, 300, 300],
                source_size=(2400, 2400),
                scene_id="demo",
                detail_id="fine-5th-ring",
                has_reference=True,
                max_zoom=4,
            )
            pub = json.loads((scene_dir / "published.json").read_text(encoding="utf-8"))
            sc = json.loads((scene_dir / "scene.json").read_text(encoding="utf-8"))
            self.assertEqual(pub["detailRegions"][0]["dzi_url"], "/scenes/demo/details/fine-5th-ring/art.dzi")
            self.assertEqual(sc["referenceDetailRegions"][0]["dzi_url"], "/scenes/demo/details/fine-5th-ring/reference.dzi")
            self.assertEqual(pub["detailRegions"][0]["bounds"], [100, 200, 300, 300])

    def test_apply_patches_to_mosaic_non_destructive_and_respects_enabled(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mosaic = Image.new("RGB", (256, 256), (40, 80, 120))
            fine_manifest = {"size": 128, "windows": [{"col": 1, "row": 2}, {"col": 2, "row": 3}]}
            # Patch 1 enabled at fine_px (128+64, 256+64) -> mosaic (64, 64), size 64
            (root / "p1").mkdir()
            Image.new("RGB", (128, 128), (220, 40, 40)).save(root / "p1/refined.png")
            # Patch 2 disabled
            (root / "p2").mkdir()
            Image.new("RGB", (64, 64), (20, 220, 20)).save(root / "p2/refined.png")
            pm_path = root / "manifest.json"
            pm_path.write_text(json.dumps({
                "patches": [
                    {"id": "p1", "origin_fine_px": [192, 320], "size": 64, "feather_px": 8, "color_match": False, "enabled": True, "refined": "p1/refined.png"},
                    {"id": "p2", "origin_fine_px": [128, 256], "size": 64, "feather_px": 0, "color_match": False, "enabled": False, "refined": "p2/refined.png"},
                ]
            }), encoding="utf-8")

            applied = apply_patches_to_mosaic(mosaic, fine_manifest, pm_path)
            self.assertEqual([a["id"] for a in applied], ["p1"])
            # Center of p1 (64+32, 64+32) updated to red
            self.assertEqual(mosaic.getpixel((96, 96)), (220, 40, 40))
            # Outer corner of p1 (64, 64) feathered to 0 -> stays original blue
            self.assertEqual(mosaic.getpixel((64, 64)), (40, 80, 120))
            # Disabled p2 area untouched
            self.assertEqual(mosaic.getpixel((10, 10)), (40, 80, 120))


if __name__ == "__main__":
    unittest.main()
