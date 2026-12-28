"""CLI entry point for resumable, quota-guarded Xingtu Cloud tile acquisition."""
from __future__ import annotations

import argparse
import json
import signal
import sys
import time
from pathlib import Path
from typing import Optional

from . import DEFAULT_CACHE_ROOT, DEFAULT_CITY_DIR, DEFAULT_DAILY_LIMIT, DEFAULT_QPS
from .geovis_client import (
    GeovisClient,
    GeovisError,
    GeovisPermissionError,
    GeovisQuotaError,
)
from .plan_tiles import TIER_SPECS, TierPlan, plan_all_tiers, plan_tier, plan_tiles_file
from .tile_cache import TileCache


def _parse_bbox(raw: str) -> tuple[float, float, float, float]:
    parts = [float(x.strip()) for x in raw.split(",")]
    if len(parts) != 4:
        raise argparse.ArgumentTypeError("bbox must be 'west,south,east,north'")
    w, s, e, n = parts
    if not (w < e and s < n):
        raise argparse.ArgumentTypeError("bbox requires west < east and south < north")
    return (w, s, e, n)


def _format_duration(seconds: float) -> str:
    sec = max(0, int(round(seconds)))
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    if h:
        return f"{h}h{m:02d}m{s:02d}s"
    if m:
        return f"{m}m{s:02d}s"
    return f"{s}s"


def _print_plan_report(
    plans: list[TierPlan], cache: TileCache, daily_limit: int, as_json: bool
) -> None:
    rows = []
    total_tiles = 0
    total_missing = 0
    for p in plans:
        missing = len(cache.missing_tiles(p.tiles))
        cached = p.tile_count - missing
        total_tiles += p.tile_count
        total_missing += missing
        rows.append(
            {
                "tier": p.tier,
                "label": p.label,
                "zoom": p.zoom,
                "target_mpp": p.target_mpp,
                "area_km2": p.area_km2,
                "total_tiles": p.tile_count,
                "cached": cached,
                "missing": missing,
                "days_at_daily_limit": round(missing / max(1, daily_limit), 2),
            }
        )
    summary = cache.summary(daily_limit=daily_limit)
    if as_json:
        print(json.dumps({"plans": rows, "cache": summary}, ensure_ascii=False, indent=2))
        return

    print(
        f"Cache: {summary['cache_root']} | Today ({summary['day_bucket']}): "
        f"{summary['daily_used']}/{daily_limit} used ({summary['daily_remaining']} left)"
    )
    print(f"{'Tier':<7} {'Zoom':>4} {'Area(km²)':>10} {'Total':>8} {'Cached':>8} {'Missing':>8} {'Days':>6}  Label")
    for r in rows:
        print(
            f"{r['tier']:<7} z{r['zoom']:>3} {r['area_km2']:>10.1f} "
            f"{r['total_tiles']:>8,} {r['cached']:>8,} {r['missing']:>8,} "
            f"{r['days_at_daily_limit']:>6.2f}  {r['label']}"
        )
    print(
        f"{'TOTAL':<7} {'':>4} {'':>10} {total_tiles:>8,} "
        f"{total_tiles - total_missing:>8,} {total_missing:>8,} "
        f"{total_missing / max(1, daily_limit):>6.2f}"
    )


def run_fetch(
    plans: list[TierPlan],
    cache: TileCache,
    client: GeovisClient,
    daily_limit: int = DEFAULT_DAILY_LIMIT,
    max_tiles: Optional[int] = None,
) -> dict:
    """Fetch missing tiles across plans with daily quota circuit breaker and Ctrl-C resume."""
    stop_requested = False

    def _handle_sigint(signum, frame):  # noqa: ARG001
        nonlocal stop_requested
        stop_requested = True
        print("\n[fetch] Ctrl-C received — finishing current tile and saving state...", file=sys.stderr)

    prev_handler = signal.getsignal(signal.SIGINT)
    signal.signal(signal.SIGINT, _handle_sigint)

    fetched = 0
    errors = 0
    requests_made = 0
    stop_reason = "completed"
    started = time.monotonic()

    try:
        queue: list[tuple[str, int, int, int]] = []
        for p in plans:
            for z, x, y in cache.missing_tiles(p.tiles):
                queue.append((p.tier, z, x, y))

        if max_tiles is not None:
            queue = queue[: max(0, max_tiles)]

        total_target = len(queue)
        if total_target == 0:
            print("[fetch] All planned tiles are already cached.")
            return {"fetched": 0, "errors": 0, "requests_made": 0, "stop_reason": "already_complete"}

        for idx, (tier, z, x, y) in enumerate(queue, 1):
            if stop_requested:
                stop_reason = "interrupted"
                break
            if cache.remaining_quota(daily_limit) <= 0:
                stop_reason = "daily_quota_reached"
                print(
                    f"[fetch] Daily quota limit ({daily_limit}) reached; "
                    f"resume tomorrow with the same command."
                )
                break

            try:
                data, attempts = client.fetch_tile(z, x, y)
                cache.record_request(attempts)
                requests_made += attempts
                cache.put_tile(z, x, y, data)
                fetched += 1
            except GeovisPermissionError as exc:
                cache.record_request(1)
                requests_made += 1
                cache.mark_error(z, x, y, str(exc))
                errors += 1
                stop_reason = "permission_error"
                print(f"[fetch] Stopping on permission error: {exc}", file=sys.stderr)
                break
            except GeovisQuotaError as exc:
                cache.record_request(1)
                requests_made += 1
                cache.mark_error(z, x, y, str(exc))
                errors += 1
                stop_reason = "remote_quota_error"
                print(f"[fetch] Stopping on remote quota error: {exc}", file=sys.stderr)
                break
            except GeovisError as exc:
                cache.record_request(1)
                requests_made += 1
                cache.mark_error(z, x, y, str(exc))
                errors += 1
                print(f"[fetch] Tile error ({tier} {z}/{x}/{y}): {exc}", file=sys.stderr)

            if idx % 50 == 0 or idx == total_target:
                elapsed = max(0.001, time.monotonic() - started)
                rate = idx / elapsed
                eta = (total_target - idx) / rate if rate > 0 else 0.0
                rem = cache.remaining_quota(daily_limit)
                print(
                    f"[fetch] {idx}/{total_target} ({fetched} ok, {errors} err) | "
                    f"{rate:.1f} tiles/s | ETA {_format_duration(eta)} | "
                    f"quota left today: {rem}/{daily_limit}"
                )
    finally:
        signal.signal(signal.SIGINT, prev_handler)

    return {
        "fetched": fetched,
        "errors": errors,
        "requests_made": requests_made,
        "stop_reason": stop_reason,
    }


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Xingtu Cloud (Geovis Earth 2025) tile fetcher")
    p.add_argument(
        "--tier",
        choices=[*TIER_SPECS.keys(), "all"],
        default="all",
        help="Target tier to plan/fetch (default: all)",
    )
    p.add_argument("--zoom", type=int, default=None, help="Override zoom level for single tier")
    p.add_argument("--pad-tiles", type=int, default=0, help="Extra tile padding around polygon")
    p.add_argument(
        "--bbox",
        type=_parse_bbox,
        action="append",
        default=None,
        help="Custom WGS84 bbox 'west,south,east,north' (repeatable, overrides tier geometry)",
    )
    p.add_argument("--max-tiles", type=int, default=None, help="Cap tiles fetched in this run")
    p.add_argument(
        "--tiles-file",
        type=Path,
        default=None,
        help="Explicit tile list, one 'z/x/y' per line (overrides --tier/--bbox)",
    )
    p.add_argument(
        "--daily-limit",
        type=int,
        default=DEFAULT_DAILY_LIMIT,
        help=f"Hard daily API request limit (default: {DEFAULT_DAILY_LIMIT})",
    )
    p.add_argument(
        "--qps",
        type=float,
        default=DEFAULT_QPS,
        help=f"Max requests per second, <=50 (default: {DEFAULT_QPS})",
    )
    p.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_ROOT)
    p.add_argument("--city-dir", type=Path, default=DEFAULT_CITY_DIR)
    p.add_argument("--dry-run", action="store_true", help="Print plan & counts without fetching")
    p.add_argument("--status", action="store_true", help="Print cache & quota status and exit")
    p.add_argument("--json", action="store_true", help="Output status/plan as JSON")
    return p


def main(argv: Optional[list[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    read_only = bool(args.status or args.dry_run)
    with TileCache(args.cache_dir, read_only=read_only) as cache:
        if args.status:
            summary = cache.summary(daily_limit=args.daily_limit)
            if args.json:
                print(json.dumps(summary, ensure_ascii=False, indent=2))
            else:
                print(
                    f"Cache: {summary['cache_root']}\n"
                    f"Today ({summary['day_bucket']}): {summary['daily_used']}/{summary['daily_limit']} "
                    f"(remaining: {summary['daily_remaining']})\n"
                    f"Tiles cached: {summary['total_ok']:,} ok, {summary['total_error']:,} error, "
                    f"{summary['total_bytes'] / (1024 * 1024):.1f} MB\n"
                    f"By zoom: {summary['by_zoom']}"
                )
            return 0

        if args.tiles_file is not None:
            plans = plan_tiles_file(args.tiles_file)
        elif args.tier == "all":
            plans = plan_all_tiers(city_dir=args.city_dir, pad_tiles=args.pad_tiles)
        else:
            plans = [
                plan_tier(
                    args.tier,
                    city_dir=args.city_dir,
                    pad_tiles=args.pad_tiles,
                    zoom_override=args.zoom,
                    custom_bboxes=args.bbox,
                )
            ]

        if args.dry_run:
            _print_plan_report(plans, cache, daily_limit=args.daily_limit, as_json=args.json)
            return 0

        client = GeovisClient(qps=args.qps)
        try:
            result = run_fetch(
                plans=plans,
                cache=cache,
                client=client,
                daily_limit=args.daily_limit,
                max_tiles=args.max_tiles,
            )
        finally:
            client.close()
        if args.json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
