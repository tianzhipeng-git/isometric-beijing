"""Offline unit tests for scripts/imagery (zero real API calls)."""
from __future__ import annotations

import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock

import numpy as np
from PIL import Image

from scripts.imagery import GRID_ORIGIN_X, GRID_ORIGIN_Y, REPO_ROOT
from scripts.imagery.fetch import main as fetch_main, run_fetch
from scripts.imagery.geovis_client import (
    GeovisClient,
    GeovisInvalidTileError,
    GeovisPermissionError,
    GeovisQuotaError,
    RateLimiter,
    load_api_key,
    validate_webp_response,
)
from scripts.imagery.plan_tiles import TierPlan, plan_tier
from scripts.imagery.reproject import (
    bounds_32650_to_wgs84_bbox,
    export_patch,
    load_grid_origin,
    lonlat_to_patch_grid,
    main as reproject_main,
    patch_bounds_32650,
    required_xyz_tiles,
    stitch_and_reproject,
)
from scripts.imagery.tile_cache import TileCache


def _make_webp_bytes(color: tuple[int, int, int] = (40, 120, 200), size: int = 256) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (size, size), color).save(buf, format="WEBP", lossless=True)
    return buf.getvalue()


class TestGeovisClient(unittest.TestCase):
    def test_validate_webp_accepts_valid_tile(self) -> None:
        raw = _make_webp_bytes()
        self.assertEqual(validate_webp_response(raw, "image/webp; charset=binary"), raw)

    def test_validate_webp_rejects_business_code_128(self) -> None:
        payload = json.dumps({"code": 128, "msg": "当前token未配置该接口权限"}).encode()
        with self.assertRaises(GeovisPermissionError):
            validate_webp_response(payload, "application/json")

    def test_validate_webp_rejects_quota_json(self) -> None:
        payload = json.dumps({"code": 1001, "msg": "今日免费额度已达上限"}).encode()
        with self.assertRaises(GeovisQuotaError):
            validate_webp_response(payload, "application/json")

    def test_validate_webp_rejects_jpeg_placeholder(self) -> None:
        with self.assertRaises(GeovisInvalidTileError):
            validate_webp_response(b"\xff\xd8\xff\xe0fakejpeg", "image/jpeg")

    def test_validate_webp_rejects_bad_magic(self) -> None:
        with self.assertRaises(GeovisInvalidTileError):
            validate_webp_response(b"NOT_A_WEBP_HEADER", "image/webp")

    def test_rate_limiter_bounds(self) -> None:
        with self.assertRaises(ValueError):
            RateLimiter(qps=0)
        with self.assertRaises(ValueError):
            RateLimiter(qps=51.0)
        self.assertEqual(RateLimiter(qps=50.0).qps, 50.0)

    def test_fetch_tile_retries_transient_503(self) -> None:
        webp = _make_webp_bytes()
        resp_503 = MagicMock(status_code=503, content=b"", headers={})
        resp_ok = MagicMock(status_code=200, content=webp, headers={"Content-Type": "image/webp"})
        session = MagicMock()
        session.get.side_effect = [resp_503, resp_ok]

        client = GeovisClient(token="dummy", qps=50.0, max_retries=2, backoff_base=0.001, session=session)
        data, attempts = client.fetch_tile(14, 13488, 6200)
        self.assertEqual(data, webp)
        self.assertEqual(attempts, 2)

    def test_fetch_tile_rejects_z19(self) -> None:
        client = GeovisClient(token="dummy", qps=50.0, session=MagicMock())
        with self.assertRaises(ValueError):
            client.fetch_tile(19, 0, 0)

    def test_load_api_key_from_dotenv(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env"
            env_file.write_text("# comment\nGEOVISEARTH_API_KEY='test-secret-123'\n", encoding="utf-8")
            # Temporarily bypass os.environ by passing env_path when env var is unset
            import os
            old = os.environ.pop("GEOVISEARTH_API_KEY", None)
            try:
                self.assertEqual(load_api_key(env_file), "test-secret-123")
            finally:
                if old is not None:
                    os.environ["GEOVISEARTH_API_KEY"] = old


class TestTileCache(unittest.TestCase):
    def test_put_resume_and_quota_accounting(self) -> None:
        webp = _make_webp_bytes()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "cache"
            # Read-only on missing dir must not create files
            with TileCache(root, read_only=True) as ro:
                self.assertEqual(ro.daily_used("2026-11-20"), 0)
                self.assertFalse(root.exists())

            with TileCache(root) as cache:
                self.assertFalse(cache.has_tile(14, 10, 20))
                cache.put_tile(14, 10, 20, webp, day_bucket="2026-11-20")
                cache.record_request(1, day_bucket="2026-11-20")
                self.assertTrue(cache.has_tile(14, 10, 20))
                self.assertEqual(cache.missing_tiles([(14, 10, 20), (14, 10, 21)]), [(14, 10, 21)])
                self.assertEqual(cache.remaining_quota(daily_limit=3, day_bucket="2026-11-20"), 2)
                cache.record_request(5, day_bucket="2026-11-20")
                self.assertEqual(cache.remaining_quota(daily_limit=3, day_bucket="2026-11-20"), 0)

    def test_adopts_preexisting_disk_tile(self) -> None:
        webp = _make_webp_bytes()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "cache"
            tile_file = root / "tiles" / "14" / "1" / "2.webp"
            tile_file.parent.mkdir(parents=True, exist_ok=True)
            tile_file.write_bytes(webp)
            with TileCache(root) as cache:
                self.assertTrue(cache.has_tile(14, 1, 2))
                self.assertEqual(cache.summary()["total_ok"], 1)


class TestPlanTiles(unittest.TestCase):
    def test_canonical_tier_counts(self) -> None:
        t0 = plan_tier("tier0")
        self.assertEqual(t0.zoom, 14)
        self.assertEqual(t0.tile_count, 5063)

        t1 = plan_tier("tier1")
        self.assertEqual(t1.zoom, 17)
        self.assertGreater(t1.tile_count, 35000)

        t2 = plan_tier("tier2")
        self.assertEqual(t2.zoom, 18)
        self.assertGreater(t2.tile_count, 7000)

    def test_custom_bbox_and_padding(self) -> None:
        bbox = [(116.39, 39.91, 116.40, 39.92)]
        base = plan_tier("tier2", zoom_override=16, custom_bboxes=bbox, pad_tiles=0)
        padded = plan_tier("tier2", zoom_override=16, custom_bboxes=bbox, pad_tiles=1)
        self.assertGreater(base.tile_count, 0)
        self.assertGreater(padded.tile_count, base.tile_count)


class TestReproject(unittest.TestCase):
    def test_grid_origin_and_patch_alignment(self) -> None:
        ox, oy = load_grid_origin()
        self.assertAlmostEqual(ox, GRID_ORIGIN_X, places=6)
        self.assertAlmostEqual(oy, GRID_ORIGIN_Y, places=6)
        minx, miny, maxx, maxy = patch_bounds_32650(0, 0, meters_per_pixel=1.5625, patch_size=1024)
        self.assertAlmostEqual(maxx - minx, 1600.0, places=6)
        self.assertAlmostEqual(maxy - miny, 1600.0, places=6)

    def test_lonlat_to_patch_grid_and_cli_info(self) -> None:
        col, row = lonlat_to_patch_grid(116.391, 39.917, meters_per_pixel=1.5625, patch_size=1024)
        bounds = patch_bounds_32650(col, row, meters_per_pixel=1.5625, patch_size=1024)
        w, s, e, n = bounds_32650_to_wgs84_bbox(bounds)
        self.assertLessEqual(w, 116.391)
        self.assertGreaterEqual(e, 116.391)
        self.assertLessEqual(s, 39.917)
        self.assertGreaterEqual(n, 39.917)
        rc = reproject_main(["--landmark", "forbidden-city", "--zoom", "17", "--print-info"])
        self.assertEqual(rc, 0)

    def test_synthetic_stitch_and_reproject(self) -> None:
        bounds = patch_bounds_32650(0, 0, meters_per_pixel=1.5625, patch_size=256)
        x0, x1, y0, y1 = required_xyz_tiles(bounds, z=17, pad_tiles=1)
        webp = _make_webp_bytes(color=(30, 180, 90))
        with tempfile.TemporaryDirectory() as tmp:
            with TileCache(Path(tmp) / "cache") as cache:
                for x in range(x0, x1 + 1):
                    for y in range(y0, y1 + 1):
                        cache.put_tile(17, x, y, webp)
                out_png = Path(tmp) / "patch.png"
                meta = export_patch(cache, bounds, z=17, output_path=out_png, out_size=(256, 256))
                self.assertEqual(meta["width"], 256)
                self.assertAlmostEqual(meta["meters_per_pixel_x"], 1.5625, places=6)
                arr = np.asarray(Image.open(out_png))
                self.assertEqual(arr.shape, (256, 256, 3))
                # Interior pixels should closely match the constant synthetic color
                center = arr[128, 128]
                self.assertTrue(np.allclose(center, [30, 180, 90], atol=2))

    def test_offline_geovis_palace_sample_if_present(self) -> None:
        sample_dir = REPO_ROOT / "data" / "research" / "geovis-palace-z18" / "tiles"
        if not sample_dir.is_dir():
            self.skipTest("data/research/geovis-palace-z18/tiles not present")
        # 512x512 patch inside the Forbidden City sample (1.5625 m/px = 800m x 800m)
        bounds = (447685.609853025, 4418187.65754997, 448485.609853025, 4418987.65754997)
        rgb = stitch_and_reproject(sample_dir, bounds, z=18, out_size=(256, 256), resampling="lanczos")
        self.assertEqual(rgb.shape, (256, 256, 3))
        self.assertGreater(float(rgb.mean()), 10.0)


class TestFetchWorkflow(unittest.TestCase):
    def test_quota_circuit_breaker_and_resume(self) -> None:
        webp = _make_webp_bytes()
        tiles = [(14, 100, 200), (14, 100, 201), (14, 100, 202), (14, 100, 203)]
        plan = TierPlan("tier0", "test", 14, 12.5, 10.0, tiles)
        client = MagicMock()
        client.fetch_tile.return_value = (webp, 1)

        with tempfile.TemporaryDirectory() as tmp:
            with TileCache(Path(tmp) / "cache") as cache:
                # Run 1: daily limit 2 -> fetches 2 and stops cleanly
                res1 = run_fetch([plan], cache, client, daily_limit=2)
                self.assertEqual(res1["fetched"], 2)
                self.assertEqual(res1["stop_reason"], "daily_quota_reached")

                # Run 2: higher limit -> resumes and fetches only the remaining 2
                res2 = run_fetch([plan], cache, client, daily_limit=10)
                self.assertEqual(res2["fetched"], 2)
                self.assertEqual(res2["stop_reason"], "completed")
                self.assertEqual(client.fetch_tile.call_count, 4)

                # Run 3: already complete -> zero calls
                res3 = run_fetch([plan], cache, client, daily_limit=10)
                self.assertEqual(res3["stop_reason"], "already_complete")
                self.assertEqual(client.fetch_tile.call_count, 4)

    def test_cli_dry_run_and_status_no_side_effects(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_dir = Path(tmp) / "fresh-cache"
            rc = fetch_main([
                "--tier", "tier2",
                "--bbox", "116.39,39.91,116.40,39.92",
                "--cache-dir", str(cache_dir),
                "--dry-run",
                "--json",
            ])
            self.assertEqual(rc, 0)
            self.assertFalse(cache_dir.exists())

            rc2 = fetch_main(["--status", "--cache-dir", str(cache_dir), "--json"])
            self.assertEqual(rc2, 0)
            self.assertFalse(cache_dir.exists())


if __name__ == "__main__":
    unittest.main()
