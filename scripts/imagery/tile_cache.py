"""Immutable local WebP tile cache + SQLite index with daily quota circuit breaker."""
from __future__ import annotations

import hashlib
import os
import sqlite3
import tempfile
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Iterable, Optional

from . import DEFAULT_CACHE_ROOT, DEFAULT_DAILY_LIMIT

SHANGHAI_TZ = timezone(timedelta(hours=8))

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS tiles (
    z INTEGER NOT NULL,
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    status TEXT NOT NULL,
    sha256 TEXT,
    bytes INTEGER,
    fetched_at TEXT NOT NULL,
    day_bucket TEXT NOT NULL,
    error TEXT,
    PRIMARY KEY (z, x, y)
);

CREATE TABLE IF NOT EXISTS daily_requests (
    day_bucket TEXT PRIMARY KEY,
    request_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_tiles_status ON tiles (z, status);
"""


def today_bucket(now: Optional[datetime] = None) -> str:
    """Return YYYY-MM-DD in Asia/Shanghai (matching Chinese API daily reset convention)."""
    dt = now or datetime.now(SHANGHAI_TZ)
    return dt.astimezone(SHANGHAI_TZ).strftime("%Y-%m-%d")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_valid_webp_file(path: Path) -> bool:
    if not path.is_file():
        return False
    try:
        with path.open("rb") as fh:
            header = fh.read(12)
        return len(header) == 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP"
    except OSError:
        return False


class TileCache:
    """Manages immutable WebP files at {root}/tiles/{z}/{x}/{y}.webp and SQLite state."""

    def __init__(self, root: Path = DEFAULT_CACHE_ROOT, read_only: bool = False) -> None:
        self.root = Path(root)
        self.tiles_dir = self.root / "tiles"
        self.db_path = self.root / "index.sqlite3"
        self.read_only = read_only
        self._conn: Optional[sqlite3.Connection] = None

        if read_only:
            if self.db_path.is_file():
                self._conn = sqlite3.connect(f"file:{self.db_path}?mode=ro", uri=True)
            return

        self.tiles_dir.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(self.db_path)
        self._conn.execute("PRAGMA journal_mode=WAL;")
        self._conn.execute("PRAGMA synchronous=NORMAL;")
        self._conn.executescript(SCHEMA_SQL)
        self._conn.commit()

    def close(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None

    def __enter__(self) -> "TileCache":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def tile_path(self, z: int, x: int, y: int) -> Path:
        return self.tiles_dir / str(z) / str(x) / f"{y}.webp"

    def has_tile(self, z: int, x: int, y: int) -> bool:
        path = self.tile_path(z, x, y)
        if self._conn is not None:
            row = self._conn.execute(
                "SELECT status FROM tiles WHERE z=? AND x=? AND y=?", (z, x, y)
            ).fetchone()
            if row and row[0] == "ok" and path.is_file():
                return True
        if _is_valid_webp_file(path):
            if not self.read_only and self._conn is not None:
                raw = path.read_bytes()
                sha = hashlib.sha256(raw).hexdigest()
                self._conn.execute(
                    """
                    INSERT INTO tiles (z, x, y, status, sha256, bytes, fetched_at, day_bucket, error)
                    VALUES (?, ?, ?, 'ok', ?, ?, ?, ?, NULL)
                    ON CONFLICT(z, x, y) DO UPDATE SET
                        status='ok', sha256=excluded.sha256, bytes=excluded.bytes,
                        fetched_at=excluded.fetched_at, error=NULL
                    """,
                    (z, x, y, sha, len(raw), _utc_now_iso(), today_bucket()),
                )
                self._conn.commit()
            return True
        return False

    def missing_tiles(self, tiles: Iterable[tuple[int, int, int]]) -> list[tuple[int, int, int]]:
        tile_list = list(tiles)
        if not tile_list:
            return []
        ok_set: set[tuple[int, int, int]] = set()
        if self._conn is not None:
            zooms = sorted({z for z, _, _ in tile_list})
            placeholders = ",".join("?" for _ in zooms)
            ok_set = set(
                self._conn.execute(
                    f"SELECT z, x, y FROM tiles WHERE status='ok' AND z IN ({placeholders})",
                    zooms,
                ).fetchall()
            )
        missing: list[tuple[int, int, int]] = []
        for z, x, y in tile_list:
            if (z, x, y) in ok_set and self.tile_path(z, x, y).is_file():
                continue
            if self.has_tile(z, x, y):
                continue
            missing.append((z, x, y))
        return missing

    def daily_used(self, day_bucket: Optional[str] = None) -> int:
        if self._conn is None:
            return 0
        bucket = day_bucket or today_bucket()
        row = self._conn.execute(
            "SELECT request_count FROM daily_requests WHERE day_bucket=?", (bucket,)
        ).fetchone()
        return int(row[0]) if row else 0

    def remaining_quota(
        self, daily_limit: int = DEFAULT_DAILY_LIMIT, day_bucket: Optional[str] = None
    ) -> int:
        return max(0, int(daily_limit) - self.daily_used(day_bucket))

    def record_request(self, count: int = 1, day_bucket: Optional[str] = None) -> int:
        bucket = day_bucket or today_bucket()
        self._conn.execute(
            """
            INSERT INTO daily_requests (day_bucket, request_count)
            VALUES (?, ?)
            ON CONFLICT(day_bucket) DO UPDATE SET
                request_count = request_count + excluded.request_count
            """,
            (bucket, int(count)),
        )
        self._conn.commit()
        return self.daily_used(bucket)

    def put_tile(
        self, z: int, x: int, y: int, data: bytes, day_bucket: Optional[str] = None
    ) -> Path:
        bucket = day_bucket or today_bucket()
        target = self.tile_path(z, x, y)
        target.parent.mkdir(parents=True, exist_ok=True)
        # Atomic write so Ctrl-C never leaves a truncated WebP on disk.
        fd, tmp_name = tempfile.mkstemp(dir=target.parent, prefix=f".{y}.", suffix=".tmp")
        try:
            with os.fdopen(fd, "wb") as fh:
                fh.write(data)
            os.replace(tmp_name, target)
        except Exception:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
            raise

        sha = hashlib.sha256(data).hexdigest()
        self._conn.execute(
            """
            INSERT INTO tiles (z, x, y, status, sha256, bytes, fetched_at, day_bucket, error)
            VALUES (?, ?, ?, 'ok', ?, ?, ?, ?, NULL)
            ON CONFLICT(z, x, y) DO UPDATE SET
                status='ok', sha256=excluded.sha256, bytes=excluded.bytes,
                fetched_at=excluded.fetched_at, day_bucket=excluded.day_bucket, error=NULL
            """,
            (z, x, y, sha, len(data), _utc_now_iso(), bucket),
        )
        self._conn.commit()
        return target

    def mark_error(
        self, z: int, x: int, y: int, error: str, day_bucket: Optional[str] = None
    ) -> None:
        bucket = day_bucket or today_bucket()
        self._conn.execute(
            """
            INSERT INTO tiles (z, x, y, status, sha256, bytes, fetched_at, day_bucket, error)
            VALUES (?, ?, ?, 'error', NULL, NULL, ?, ?, ?)
            ON CONFLICT(z, x, y) DO UPDATE SET
                status='error', fetched_at=excluded.fetched_at,
                day_bucket=excluded.day_bucket, error=excluded.error
            """,
            (z, x, y, _utc_now_iso(), bucket, error[:500]),
        )
        self._conn.commit()

    def summary(self, daily_limit: int = DEFAULT_DAILY_LIMIT) -> dict:
        bucket = today_bucket()
        by_zoom: dict[int, dict[str, int]] = {}
        if self._conn is not None:
            rows = self._conn.execute(
                """
                SELECT z,
                       SUM(CASE WHEN status='ok' THEN 1 ELSE 0 END) AS ok_count,
                       SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS err_count,
                       COALESCE(SUM(CASE WHEN status='ok' THEN bytes ELSE 0 END), 0) AS total_bytes
                FROM tiles
                GROUP BY z
                ORDER BY z
                """
            ).fetchall()
            by_zoom = {
                int(z): {"ok": int(ok), "error": int(err), "bytes": int(b)}
                for z, ok, err, b in rows
            }
        used = self.daily_used(bucket)
        return {
            "cache_root": str(self.root),
            "day_bucket": bucket,
            "daily_used": used,
            "daily_limit": daily_limit,
            "daily_remaining": max(0, daily_limit - used),
            "total_ok": sum(v["ok"] for v in by_zoom.values()),
            "total_error": sum(v["error"] for v in by_zoom.values()),
            "total_bytes": sum(v["bytes"] for v in by_zoom.values()),
            "by_zoom": by_zoom,
        }
