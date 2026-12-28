"""Offline unit tests for Phase 1 city-wide coarse windows, tile-list files, and Overpass error handling."""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from PIL import Image
from shapely.geometry import box

from scripts.dataset.city_windows import (
    build_manifest,
    load_city_utm,
    missing_by_window,
    osm_block_bbox,
    osm_block_of,
    osm_block_path,
    plan_windows,
    prefetch_osm_blocks,
    window_tiles,
)
from scripts.imagery import DEFAULT_CITY_DIR
from scripts.imagery.fetch import main as fetch_main
from scripts.imagery.osm_guide import fetch_osm_roads_water
from scripts.imagery.plan_tiles import load_tiles_file, plan_tiles_file, write_tiles_file
from scripts.imagery.reproject import load_grid_origin
from scripts.imagery.tile_cache import TileCache

ORIGIN = (446485.609853025, 4420987.65754997)
SPAN = 12800.0


def _webp() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (256, 256), (40, 120, 200)).save(buf, format="WEBP", lossless=True)
    return buf.getvalue()


class TestPlanWindows(unittest.TestCase):
    def test_synthetic_polygon_intersection_and_fraction(self) -> None:
        ox, oy = ORIGIN
        # Covers col 0 fully and half of col 1 for row 0; touches row -1 edge only.
        city = box(ox, oy - SPAN, ox + 1.5 * SPAN, oy)
        wins = plan_windows(city, ORIGIN)
        self.assertEqual([(w["col"], w["row"]) for w in wins], [(0, 0), (1, 0)])
        self.assertEqual(wins[0]["city_fraction"], 1.0)
        self.assertAlmostEqual(wins[1]["city_fraction"], 0.5, places=6)
        self.assertEqual(wins[0]["id"], "c+00r+00")
        self.assertEqual(wins[0]["bounds_32650"], [round(v, 3) for v in (ox, oy - SPAN, ox + SPAN, oy)])
        w, s, e, n = wins[0]["bbox_wgs84"]
        self.assertTrue(w < e and s < n)

    def test_real_city_window_count_matches_city_scale(self) -> None:
        if not (DEFAULT_CITY_DIR / "beijing.geojson").is_file():
            self.skipTest("data/city/beijing.geojson not present")
        scale = json.loads((DEFAULT_CITY_DIR / "city-scale.json").read_text(encoding="utf-8"))
        expected = next(s for s in scale["scales"] if s["meters_per_pixel"] == 12.5)["windows_1024"]
        wins = plan_windows(load_city_utm(DEFAULT_CITY_DIR), load_grid_origin(DEFAULT_CITY_DIR))
        self.assertEqual(len(wins), expected["intersecting_cells"])
        self.assertEqual(sum(1 for w in wins if w["city_fraction"] >= 1.0), expected["interior_cells"])
        c0, r0, c1, r1 = expected["index_bounds_exclusive"]
        self.assertTrue(all(c0 <= w["col"] < c1 and r0 <= w["row"] < r1 for w in wins))


class TestOsmBlocks(unittest.TestCase):
    def test_block_bbox_encloses_member_windows(self) -> None:
        ox, oy = ORIGIN
        city = box(ox - 2 * SPAN, oy - 2 * SPAN, ox + 2 * SPAN, oy + 2 * SPAN)
        for w in plan_windows(city, ORIGIN):
            bw, bs, be, bn = osm_block_bbox(*osm_block_of(w["col"], w["row"]), origin=ORIGIN)
            ww, ws, we, wn = w["bbox_wgs84"]
            self.assertTrue(bw <= ww + 1e-6 and bs <= ws + 1e-6 and be >= we - 1e-6 and bn >= wn - 1e-6)
        self.assertEqual(osm_block_of(-1, -3), (-1, -2))
        self.assertEqual(osm_block_of(1, 3), (0, 1))

    def test_prefetch_is_serial_cached_and_retries(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_dir = Path(tmp)
            osm_block_path(cache_dir, 0, 0).write_text("{}", encoding="utf-8")
            calls: list[Path] = []

            def fake_fetch(bbox, cache_path):
                calls.append(cache_path)
                if len(calls) == 1:
                    raise RuntimeError("Overpass query failed: runtime error")
                Path(cache_path).write_text("{}", encoding="utf-8")
                return {}

            sleeps: list[float] = []
            with contextlib.redirect_stdout(io.StringIO()):
                n = prefetch_osm_blocks(
                    [(0, 0), (1, 0), (0, 1)], ORIGIN, cache_dir, delay_s=1.0, fetch=fake_fetch, sleep=sleeps.append
                )
            self.assertEqual(n, 2)
            # Block (0,0) cached: skipped. (1,0) fails once then succeeds; (0,1) fetched once.
            self.assertEqual(calls, [osm_block_path(cache_dir, 1, 0)] * 2 + [osm_block_path(cache_dir, 0, 1)])
            self.assertEqual(sleeps, [2.0, 1.0])

    def test_prefetch_raises_after_retries(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            fetch = MagicMock(side_effect=OSError("HTTP 429"))
            with self.assertRaises(OSError), contextlib.redirect_stdout(io.StringIO()):
                prefetch_osm_blocks([(0, 0)], ORIGIN, Path(tmp), retries=2, fetch=fetch, sleep=lambda s: None)
            self.assertEqual(fetch.call_count, 3)


class TestMissingTilesAndManifest(unittest.TestCase):
    def test_incomplete_windows_and_buffer_tiles(self) -> None:
        ox, oy = ORIGIN
        wins = plan_windows(box(ox, oy - SPAN, ox + 2 * SPAN, oy), ORIGIN)
        needed_a = window_tiles(wins[0]["bounds_32650"])
        needed_b = window_tiles(wins[1]["bounds_32650"])
        self.assertTrue(all(z == 14 for z, _, _ in needed_a))
        webp = _webp()
        with tempfile.TemporaryDirectory() as tmp:
            with TileCache(Path(tmp) / "cache") as cache:
                for z, x, y in needed_a:
                    cache.put_tile(z, x, y, webp)
                missing = missing_by_window(wins, cache)
            manifest = build_manifest(wins, missing, "buffer-tiles-z14.txt")
            self.assertEqual(missing[wins[0]["id"]], [])
            self.assertEqual(set(missing[wins[1]["id"]]), set(needed_b) - set(needed_a))
            self.assertEqual([w["status"] for w in manifest["windows"]], ["complete", "incomplete"])
            self.assertEqual(manifest["incomplete_count"], 1)
            self.assertEqual(manifest["buffer_tiles"], len(set(needed_b) - set(needed_a)))


class TestTilesFile(unittest.TestCase):
    def test_roundtrip_and_plan_grouping(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "list.txt"
            write_tiles_file(path, [(17, 5, 6), (14, 1, 2), (14, 1, 2), (14, 0, 9)], comment="two\nlines")
            text = path.read_text(encoding="utf-8")
            self.assertTrue(text.startswith("# two\n# lines\n14/0/9\n"))
            self.assertEqual(load_tiles_file(path), [(14, 0, 9), (14, 1, 2), (17, 5, 6)])
            plans = plan_tiles_file(path)
            self.assertEqual([(p.zoom, p.tile_count) for p in plans], [(14, 2), (17, 1)])
            self.assertTrue(all(p.tier == "file" and p.label == "list.txt" for p in plans))

    def test_rejects_malformed_line(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "bad.txt"
            path.write_text("14/1/2\n14,1,3\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "bad.txt:2"):
                load_tiles_file(path)

    def test_fetch_cli_dry_run_reports_missing_from_tiles_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_dir = Path(tmp) / "cache"
            with TileCache(cache_dir) as cache:
                cache.put_tile(14, 1, 2, _webp())
            path = Path(tmp) / "list.txt"
            write_tiles_file(path, [(14, 1, 2), (14, 1, 3), (17, 5, 6)])
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                rc = fetch_main(["--tiles-file", str(path), "--cache-dir", str(cache_dir), "--dry-run", "--json"])
            self.assertEqual(rc, 0)
            rows = json.loads(out.getvalue())["plans"]
            self.assertEqual([(r["zoom"], r["total_tiles"], r["missing"]) for r in rows], [(14, 2, 1), (17, 1, 1)])


class TestOverpassRuntimeError(unittest.TestCase):
    def test_runtime_error_remark_raises_and_is_not_cached(self) -> None:
        payload = json.dumps({"elements": [], "remark": "runtime error: Query timed out"}).encode("utf-8")
        resp = MagicMock()
        resp.__enter__.return_value.read.return_value = payload
        with tempfile.TemporaryDirectory() as tmp:
            cache_path = Path(tmp) / "osm.json"
            with patch("urllib.request.urlopen", return_value=resp):
                with self.assertRaisesRegex(RuntimeError, "timed out"):
                    fetch_osm_roads_water((116.0, 39.0, 116.1, 39.1), cache_path=cache_path)
            self.assertFalse(cache_path.exists())


if __name__ == "__main__":
    unittest.main()
