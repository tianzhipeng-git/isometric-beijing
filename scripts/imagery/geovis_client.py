"""Geovis Earth 2025 satellite tile HTTP client with strict validation and QPS control."""
from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path
from typing import Optional

import requests

from . import DEFAULT_QPS, GEOVIS_URL_TEMPLATE, MAX_QPS, REPO_ROOT


class GeovisError(RuntimeError):
    """Base error for Geovis Earth tile requests."""


class GeovisPermissionError(GeovisError):
    """Non-retryable permission or invalid-token error (e.g. business code 128)."""


class GeovisQuotaError(GeovisError):
    """Raised when the remote service reports rate/quota exhaustion."""


class GeovisInvalidTileError(GeovisError):
    """Raised when response is not a valid WebP image (e.g. JPEG placeholder)."""


def load_api_key(env_path: Optional[Path] = None) -> str:
    """Read GEOVISEARTH_API_KEY from environment or .env file without logging it."""
    key = os.environ.get("GEOVISEARTH_API_KEY", "").strip()
    if key:
        return key
    dotenv = env_path or (REPO_ROOT / ".env")
    if dotenv.is_file():
        for raw_line in dotenv.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == "GEOVISEARTH_API_KEY":
                val = v.strip().strip('"').strip("'")
                if val:
                    return val
    raise GeovisPermissionError("Missing GEOVISEARTH_API_KEY in environment or .env")


def validate_webp_response(content: bytes, content_type: str) -> bytes:
    """Validate that a Geovis response is a real WebP tile, not JSON error or JPEG stub."""
    ct = (content_type or "").split(";", 1)[0].strip().lower()
    if "json" in ct or (content[:1] == b"{" and content.rstrip().endswith(b"}")):
        try:
            payload = json.loads(content.decode("utf-8", errors="replace"))
        except json.JSONDecodeError as exc:
            raise GeovisError("Geovis returned unreadable JSON error payload") from exc
        code = payload.get("code") or payload.get("status")
        msg = payload.get("msg") or payload.get("message") or str(payload)
        if str(code) == "128" or "权限" in str(msg) or "token" in str(msg).lower():
            raise GeovisPermissionError(f"Geovis API permission error (code={code}): {msg}")
        if str(code) in {"429", "1001"} or "额度" in str(msg) or "上限" in str(msg):
            raise GeovisQuotaError(f"Geovis API quota error (code={code}): {msg}")
        raise GeovisError(f"Geovis API business error (code={code}): {msg}")

    if ct != "image/webp":
        raise GeovisInvalidTileError(
            f"Unexpected Content-Type '{ct or 'empty'}' (expected 'image/webp', {len(content)} bytes)"
        )
    if len(content) < 12 or content[:4] != b"RIFF" or content[8:12] != b"WEBP":
        raise GeovisInvalidTileError(
            f"Invalid WebP header ({len(content)} bytes, magic={content[:12]!r})"
        )
    return content


class RateLimiter:
    """Thread-safe minimum-interval QPS limiter."""

    def __init__(self, qps: float = DEFAULT_QPS) -> None:
        if qps <= 0 or qps > MAX_QPS:
            raise ValueError(f"qps must be in (0, {MAX_QPS}], got {qps}")
        self.qps = float(qps)
        self._interval = 1.0 / self.qps
        self._lock = threading.Lock()
        self._next_allowed = 0.0

    def wait(self) -> None:
        with self._lock:
            now = time.monotonic()
            if now < self._next_allowed:
                sleep_for = self._next_allowed - now
                self._next_allowed += self._interval
            else:
                sleep_for = 0.0
                self._next_allowed = now + self._interval
        if sleep_for > 0:
            time.sleep(sleep_for)


class GeovisClient:
    """Geovis Earth 2025 WebP tile client with QPS limiting and transient retries."""

    def __init__(
        self,
        token: Optional[str] = None,
        qps: float = DEFAULT_QPS,
        timeout: float = 15.0,
        max_retries: int = 3,
        backoff_base: float = 0.5,
        session: Optional[requests.Session] = None,
    ) -> None:
        self._token = token or load_api_key()
        self._limiter = RateLimiter(qps=qps)
        self._timeout = timeout
        self._max_retries = max_retries
        self._backoff_base = backoff_base
        self._session = session or requests.Session()

    def build_url(self, z: int, x: int, y: int) -> str:
        return GEOVIS_URL_TEMPLATE.format(z=z, x=x, y=y, token=self._token)

    def fetch_tile(self, z: int, x: int, y: int) -> tuple[bytes, int]:
        """Fetch one WebP tile. Returns (webp_bytes, http_attempts_made)."""
        if not (1 <= z <= 18):
            raise ValueError(f"Geovis 2025 supports zoom 1..18, got z={z}")
        url = self.build_url(z, x, y)
        attempts = 0
        last_err: Optional[Exception] = None

        for attempt in range(self._max_retries + 1):
            self._limiter.wait()
            attempts += 1
            try:
                resp = self._session.get(url, timeout=self._timeout)
            except requests.RequestException as exc:
                last_err = GeovisError(f"Network error for {z}/{x}/{y}: {type(exc).__name__}")
                if attempt < self._max_retries:
                    time.sleep(self._backoff_base * (2 ** attempt))
                    continue
                raise last_err from exc

            if resp.status_code == 429 or 500 <= resp.status_code < 600:
                last_err = GeovisError(f"Transient HTTP {resp.status_code} for {z}/{x}/{y}")
                if attempt < self._max_retries:
                    time.sleep(self._backoff_base * (2 ** attempt))
                    continue
                if resp.status_code == 429:
                    raise GeovisQuotaError(f"HTTP 429 rate/quota limit for {z}/{x}/{y}")
                raise last_err

            if resp.status_code != 200:
                raise GeovisError(f"HTTP {resp.status_code} for {z}/{x}/{y}")

            # Raises GeovisPermissionError / GeovisQuotaError / GeovisInvalidTileError on bad payload
            return validate_webp_response(resp.content, resp.headers.get("Content-Type", "")), attempts

        raise last_err or GeovisError(f"Failed to fetch {z}/{x}/{y}")

    def close(self) -> None:
        self._session.close()
