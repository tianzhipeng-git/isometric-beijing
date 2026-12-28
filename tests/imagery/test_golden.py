"""Offline unit tests for scripts/dataset/golden.py."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

from shapely.geometry import Point, Polygon

from scripts.dataset.audit import audit_dataset, build_style_swatch, max_patch_ncc
from scripts.dataset.golden import (
    COARSE_SEEDS,
    FINE_ANCHOR_CELLS,
    FINE_SEEDS,
    INFILL_MASKS,
    MISSING_TILES_FILE,
    build_infill_dataset,
    compute_flatness_metrics,
    init_dataset,
    make_infill_mask,
)
from scripts.imagery.plan_tiles import SIXTH_RING_WGS84, load_tiles_file
from scripts.imagery.reproject import lonlat_to_patch_grid, patch_bounds_32650, required_xyz_tiles


class TestGoldenDataset(unittest.TestCase):
    def test_coarse_seeds_split_and_unique_ids(self) -> None:
        ids = [s["id"] for s in COARSE_SEEDS]
        self.assertEqual(len(ids), len(set(ids)))
        cells = [lonlat_to_patch_grid(s["lon"], s["lat"], 12.5, 1024) for s in COARSE_SEEDS]
        self.assertEqual(len(cells), len(set(cells)))
        vals = [s for s in COARSE_SEEDS if s["split"] == "val"]
        self.assertGreaterEqual(len(vals), 4)

    def test_fine_seeds_inside_6th_ring_and_val_isolated(self) -> None:
        ids = [s["id"] for s in FINE_SEEDS]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertGreaterEqual(len(FINE_SEEDS), 40)
        ring = Polygon(SIXTH_RING_WGS84)
        self.assertTrue(all(ring.contains(Point(s["lon"], s["lat"])) for s in FINE_SEEDS))
        cells = {s["id"]: lonlat_to_patch_grid(s["lon"], s["lat"], 1.5625, 1024) for s in FINE_SEEDS}
        self.assertEqual(len(set(cells.values())), len(cells))
        self.assertFalse(set(cells.values()) & set(FINE_ANCHOR_CELLS))
        vals = [s["id"] for s in FINE_SEEDS if s["split"] == "val"]
        self.assertGreaterEqual(len(vals), 8)
        train_cells = [cells[s["id"]] for s in FINE_SEEDS if s["split"] == "train"] + list(FINE_ANCHOR_CELLS)
        for vid in vals:
            vc, vr = cells[vid]
            gap = min(max(abs(vc - c), abs(vr - r)) for c, r in train_cells)
            self.assertGreaterEqual(gap, 2, f"{vid} touches a train/anchor cell")

    def test_init_fine_exports_complete_samples_and_lists_missing_tiles(self) -> None:
        seeds = [
            {"id": "a", "lon": 116.338, "lat": 39.928, "tags": ["x"], "split": "train"},
            {"id": "b", "lon": 116.290, "lat": 39.850, "tags": ["y"], "split": "val"},
        ]

        def tiles_of(seed: dict) -> set[tuple[int, int, int]]:
            bounds = patch_bounds_32650(*lonlat_to_patch_grid(seed["lon"], seed["lat"], 1.5625, 1024), 1.5625, 1024)
            x0, x1, y0, y1 = required_xyz_tiles(bounds, z=17)
            return {(17, x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)}

        with tempfile.TemporaryDirectory() as tmp:
            cache_dir = Path(tmp) / "cache"
            tile_bytes = Path(tmp) / "t.webp"
            Image.new("RGB", (256, 256), (90, 120, 60)).save(tile_bytes, format="WEBP")
            for z, x, y in tiles_of(seeds[0]):
                dst = cache_dir / "tiles" / str(z) / str(x) / f"{y}.webp"
                dst.parent.mkdir(parents=True, exist_ok=True)
                dst.write_bytes(tile_bytes.read_bytes())

            out_dir = Path(tmp) / "fine"
            manifest = init_dataset("fine", out_dir, cache_dir=cache_dir, remove_watermark=False, seeds=seeds)

            self.assertEqual((manifest["mpp"], manifest["zoom"], manifest["resampling"]), (1.5625, 17, "lanczos"))
            with Image.open(out_dir / "a" / "input.png") as im:
                self.assertEqual(im.size, (1024, 1024))
            self.assertFalse((out_dir / "b").exists())
            expected_missing = tiles_of(seeds[1]) - tiles_of(seeds[0])
            self.assertEqual(set(load_tiles_file(out_dir / MISSING_TILES_FILE)), expected_missing)
            self.assertEqual(manifest["missing_tile_count"], len(expected_missing))
            saved = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual([s["status"] for s in saved["samples"]], ["pending", "missing_tiles"])
            self.assertEqual((saved["train_count"], saved["val_count"]), (1, 1))

    def test_init_dataset_rejects_style_anchor_cells(self) -> None:
        seed = {"id": "dup", "lon": 116.402, "lat": 39.915, "tags": [], "split": "train"}  # f01 cell
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                init_dataset("fine", Path(tmp), cache_dir=Path(tmp), remove_watermark=False, seeds=[seed])

    def test_infill_masks_shapes_and_values(self) -> None:
        for name in INFILL_MASKS:
            m = make_infill_mask(name, size=64)
            self.assertEqual(m.shape, (64, 64))
            self.assertEqual(set(np.unique(m).tolist()), {0, 255})

    def test_flatness_metrics_distinguish_flat_blocks_from_noise(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p_flat = Path(tmp) / "flat.png"
            p_noise = Path(tmp) / "noise.png"
            flat = np.zeros((64, 64, 3), dtype=np.uint8)
            flat[:, :32] = [20, 140, 180]
            flat[:, 32:] = [230, 210, 170]
            Image.fromarray(flat, mode="RGB").save(p_flat)
            rng = np.random.default_rng(42)
            noise = rng.integers(0, 256, size=(64, 64, 3), dtype=np.uint8)
            Image.fromarray(noise, mode="RGB").save(p_noise)

            m_flat = compute_flatness_metrics(p_flat)
            m_noise = compute_flatness_metrics(p_noise)
            self.assertGreater(m_flat["flat_ratio"], 0.9)
            self.assertLess(m_noise["flat_ratio"], 0.05)
            self.assertGreater(m_flat["top64_palette_share"], m_noise["top64_palette_share"])

    def test_build_infill_dataset_synthesizes_7_items_per_approved(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "golden"
            sdir = root / "s01"
            sdir.mkdir(parents=True)
            Image.new("RGB", (64, 64), (10, 20, 30)).save(sdir / "input.png")
            Image.new("RGB", (64, 64), (200, 180, 140)).save(sdir / "output.png")
            manifest = {
                "scale": "coarse",
                "samples": [
                    {
                        "id": "s01",
                        "scale": "coarse",
                        "mpp": 12.5,
                        "split": "train",
                        "status": "approved",
                        "tags": ["urban"],
                        "input": "s01/input.png",
                        "output": "s01/output.png",
                    },
                    {
                        "id": "s02",
                        "scale": "coarse",
                        "mpp": 12.5,
                        "split": "val",
                        "status": "pending",
                        "tags": ["mountain"],
                        "input": "s02/input.png",
                        "output": "s02/output.png",
                    },
                ],
            }
            mpath = root / "manifest.json"
            mpath.write_text(json.dumps(manifest), encoding="utf-8")

            out_dir = Path(tmp) / "packed"
            res = build_infill_dataset(mpath, out_dir)
            self.assertEqual(res["approved_samples"], 1)
            self.assertEqual(res["total_items"], 1 + len(INFILL_MASKS))
            lines = (out_dir / "metadata.jsonl").read_text(encoding="utf-8").strip().splitlines()
            self.assertEqual(len(lines), 7)
            # Check top_half condition actually composited satellite on top and art on bottom
            cond = np.asarray(Image.open(out_dir / "train" / "s01_top_half_cond.png"))
            self.assertEqual(tuple(cond[0, 0]), (10, 20, 30))
            self.assertEqual(tuple(cond[63, 63]), (200, 180, 140))

    def test_audit_flags_anchor_leak_and_style_drift(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            rng = np.random.default_rng(7)
            anchor = rng.integers(40, 210, size=(128, 128, 3), dtype=np.uint8)
            Image.fromarray(anchor, mode="RGB").save(root / "anchor.png")

            # Clean sample: independent random texture
            clean = rng.integers(40, 210, size=(128, 128, 3), dtype=np.uint8)
            # Leaked sample: copies bottom-left 16x16 patch from anchor
            leaked = rng.integers(40, 210, size=(128, 128, 3), dtype=np.uint8)
            leaked[112:128, 0:16] = anchor[112:128, 0:16]
            # Style drift sample: overly saturated neon green
            drifted = np.full((128, 128, 3), (60, 200, 70), dtype=np.uint8)

            for sid, arr in (("s_clean", clean), ("s_leaked", leaked), ("s_drift", drifted)):
                (root / sid).mkdir()
                Image.fromarray(arr, mode="RGB").save(root / sid / "output.png")

            manifest = {
                "scale": "fine",
                "size": 128,
                "style_anchor": "anchor.png",
                "samples": [
                    {"id": sid, "split": "train", "output": f"{sid}/output.png"}
                    for sid in ("s_clean", "s_leaked", "s_drift")
                ],
            }
            mpath = root / "manifest.json"
            mpath.write_text(json.dumps(manifest), encoding="utf-8")

            report = audit_dataset(mpath)
            self.assertEqual((report["checked"], report["passed"], report["failed"]), (3, 1, 2))
            by_id = {r["id"]: r for r in report["flagged"]}
            self.assertIn("s_leaked", by_id)
            self.assertTrue(any(i.startswith("anchor_leak:") for i in by_id["s_leaked"]["issues"]))
            self.assertIn("s_drift", by_id)
            self.assertTrue(any(i.startswith("style_drift_green:") for i in by_id["s_drift"]["issues"]))

            swatch = build_style_swatch([(root / "anchor.png", (0, 0, 32, 32))] * 4, root / "swatch.png")
            with Image.open(swatch) as im:
                self.assertEqual(im.size, (64, 64))
            self.assertGreater(max_patch_ncc(leaked.astype(np.float32), anchor.astype(np.float32))[0], 0.99)


if __name__ == "__main__":
    unittest.main()
