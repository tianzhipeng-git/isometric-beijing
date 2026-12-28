"""Deterministic alpha-blend watermark estimation and removal for Xingtu Cloud tiles."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image

from . import TILE_SIZE

DEFAULT_PERIOD = 4
MIN_SAMPLES = 24
ROI_H, ROI_W = 220, 230
BG_SLICE = slice(160, TILE_SIZE)
DIFF_THRESHOLD = 4.0
MIN_ONE_MINUS_ALPHA = 0.25


@dataclass(frozen=True)
class WatermarkModel:
    zoom: int
    period: int
    one_minus_alpha: np.ndarray  # (256, 256, 1) float32
    offset: np.ndarray  # (256, 256, 3) float32
    sample_count: int


def _resolve_tiles_root(cache_root: Path) -> Path:
    tiles = cache_root / "tiles"
    return tiles if tiles.is_dir() else cache_root


def estimate_watermark_model(
    cache_root: Path,
    z: int,
    period: int = DEFAULT_PERIOD,
    min_samples: int = MIN_SAMPLES,
) -> Optional[WatermarkModel]:
    """Estimate periodic (x % period == 0, y % period == 0) watermark blend parameters."""
    z_dir = _resolve_tiles_root(Path(cache_root)) / str(z)
    if not z_dir.is_dir():
        return None

    samples: list[np.ndarray] = []
    for p in sorted(z_dir.glob("*/*.webp")):
        try:
            x, y = int(p.parent.name), int(p.stem)
        except ValueError:
            continue
        if x % period == 0 and y % period == 0:
            with Image.open(p) as img:
                arr = np.asarray(img.convert("RGB"), dtype=np.float64)
            if arr.shape == (TILE_SIZE, TILE_SIZE, 3):
                samples.append(arr)

    if len(samples) < min_samples:
        return None

    stack = np.stack(samples, axis=0)
    mean_img = stack.mean(axis=0)
    std_img = stack.std(axis=0)

    bg_mean = np.median(mean_img[BG_SLICE, BG_SLICE], axis=(0, 1))
    bg_std = np.maximum(np.median(std_img[BG_SLICE, BG_SLICE], axis=(0, 1)), 1e-3)

    diff_mag = np.linalg.norm(mean_img - bg_mean, axis=2)
    roi = np.zeros((TILE_SIZE, TILE_SIZE), dtype=bool)
    roi[:ROI_H, :ROI_W] = True
    mask = roi & (diff_mag > DIFF_THRESHOLD)
    if not np.any(mask):
        return None

    alpha_est = np.clip(1.0 - (std_img / bg_std).mean(axis=2), 0.0, 1.0 - MIN_ONE_MINUS_ALPHA)
    alpha_map = np.where(mask, alpha_est, 0.0)
    one_minus_a = np.clip(1.0 - alpha_map[:, :, None], MIN_ONE_MINUS_ALPHA, 1.0)
    offset = np.where(mask[:, :, None], mean_img - one_minus_a * bg_mean, 0.0)

    return WatermarkModel(
        zoom=z,
        period=period,
        one_minus_alpha=one_minus_a.astype(np.float32),
        offset=offset.astype(np.float32),
        sample_count=len(samples),
    )


def load_or_estimate_watermark(
    cache_root: Path,
    z: int,
    period: int = DEFAULT_PERIOD,
    force: bool = False,
) -> Optional[WatermarkModel]:
    """Load cached watermark parameters from cache_root/watermark_z{z}.npz or estimate them."""
    root = Path(cache_root)
    npz_path = root / f"watermark_z{z}.npz"
    if npz_path.is_file() and not force:
        with np.load(npz_path) as data:
            return WatermarkModel(
                zoom=int(data["zoom"]),
                period=int(data["period"]),
                one_minus_alpha=data["one_minus_alpha"].astype(np.float32),
                offset=data["offset"].astype(np.float32),
                sample_count=int(data["sample_count"]),
            )

    model = estimate_watermark_model(root, z=z, period=period)
    if model is not None and root.is_dir():
        np.savez_compressed(
            npz_path,
            zoom=np.int32(model.zoom),
            period=np.int32(model.period),
            one_minus_alpha=model.one_minus_alpha,
            offset=model.offset,
            sample_count=np.int32(model.sample_count),
        )
    return model


def strip_watermark(arr: np.ndarray, x: int, y: int, model: Optional[WatermarkModel]) -> np.ndarray:
    """Invert alpha-blended watermark on affected tiles; no-op on unaffected tiles."""
    if model is None or (x % model.period != 0) or (y % model.period != 0):
        return arr
    cleaned = (arr.astype(np.float32) - model.offset) / model.one_minus_alpha
    return np.clip(np.round(cleaned), 0, 255).astype(np.uint8)
