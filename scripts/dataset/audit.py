"""Automated quality audit for golden map samples (anchor leakage, style drift, black borders)."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image

DEFAULT_NCC_THRESHOLD = 0.75
DEFAULT_NEON_GREEN_THRESHOLD = 0.16
DEFAULT_BLACK_THRESHOLD = 0.001


def _load_rgb(path: Path) -> np.ndarray:
    with Image.open(path) as im:
        return np.asarray(im.convert("RGB"), dtype=np.float32)


def max_patch_ncc(img: np.ndarray, ref: np.ndarray, grid: int = 8) -> tuple[float, tuple[int, int]]:
    """Return max normalized cross-correlation across grid x grid equal patches."""
    if img.shape != ref.shape:
        return 0.0, (0, 0)
    h, w, _ = img.shape
    ph, pw = h // grid, w // grid
    if ph == 0 or pw == 0:
        return 0.0, (0, 0)

    best_r = -1.0
    best_pos = (0, 0)
    for r in range(grid):
        for c in range(grid):
            a = img[r * ph : (r + 1) * ph, c * pw : (c + 1) * pw].reshape(-1)
            b = ref[r * ph : (r + 1) * ph, c * pw : (c + 1) * pw].reshape(-1)
            if float(a.std()) < 5.0 or float(b.std()) < 5.0:
                continue
            a = a - a.mean()
            b = b - b.mean()
            corr = float(np.dot(a, b) / ((np.linalg.norm(a) * np.linalg.norm(b)) + 1e-6))
            if corr > best_r:
                best_r = corr
                best_pos = (r, c)
    return (max(best_r, 0.0), best_pos)


def _hsv_hist(arr: np.ndarray) -> np.ndarray:
    hsv = np.asarray(Image.fromarray(arr.astype(np.uint8)).convert("HSV"))
    parts = [np.histogram(hsv[:, :, ch], bins=16, range=(0, 256), density=True)[0] for ch in range(3)]
    return np.concatenate(parts)


def audit_sample(
    output_path: Path,
    anchors: dict[str, np.ndarray],
    primary_anchor_hist: Optional[np.ndarray] = None,
    expected_size: int = 1024,
    ncc_threshold: float = DEFAULT_NCC_THRESHOLD,
    neon_green_threshold: float = DEFAULT_NEON_GREEN_THRESHOLD,
    black_threshold: float = DEFAULT_BLACK_THRESHOLD,
) -> dict:
    """Audit a single generated output image for size, black borders, anchor leakage, and style drift."""
    arr = _load_rgb(output_path)
    issues: list[str] = []

    if arr.shape != (expected_size, expected_size, 3):
        issues.append(f"bad_size:{arr.shape[1]}x{arr.shape[0]}")

    black_ratio = float(((arr[:, :, 0] < 3) & (arr[:, :, 1] < 3) & (arr[:, :, 2] < 3)).mean())
    if black_ratio > black_threshold:
        issues.append(f"black_border:{black_ratio:.4f}")

    neon_green = float(
        ((arr[:, :, 1] > 140) & ((arr[:, :, 1] - arr[:, :, 0]) > 45) & ((arr[:, :, 1] - arr[:, :, 2]) > 60)).mean()
    )
    if neon_green > neon_green_threshold:
        issues.append(f"style_drift_green:{neon_green:.4f}")

    worst_anchor = ""
    worst_ncc = 0.0
    worst_cell = (0, 0)
    for name, ref in anchors.items():
        ncc, cell = max_patch_ncc(arr, ref)
        if ncc > worst_ncc:
            worst_ncc = ncc
            worst_anchor = name
            worst_cell = cell
    if worst_ncc > ncc_threshold:
        issues.append(f"anchor_leak:{worst_anchor}@{worst_cell[0]},{worst_cell[1]}={worst_ncc:.3f}")

    hsv_dist = float(np.abs(_hsv_hist(arr) - primary_anchor_hist).sum()) if primary_anchor_hist is not None else 0.0
    return {
        "ok": len(issues) == 0,
        "issues": issues,
        "max_anchor_ncc": round(worst_ncc, 4),
        "max_anchor": worst_anchor,
        "max_anchor_cell": list(worst_cell),
        "neon_green_ratio": round(neon_green, 4),
        "black_ratio": round(black_ratio, 6),
        "hsv_l1_dist": round(hsv_dist, 4),
    }


def audit_dataset(
    manifest_path: Path,
    extra_anchors: Optional[list[Path]] = None,
    ncc_threshold: float = DEFAULT_NCC_THRESHOLD,
    neon_green_threshold: float = DEFAULT_NEON_GREEN_THRESHOLD,
) -> dict:
    """Audit all existing outputs in a golden manifest.json."""
    manifest_path = Path(manifest_path)
    base_dir = manifest_path.parent
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    expected_size = int(manifest.get("size", 1024))

    anchors: dict[str, np.ndarray] = {}
    primary_hist: Optional[np.ndarray] = None
    style_anchor_rel = manifest.get("style_anchor")
    if style_anchor_rel:
        anchor_path = base_dir / style_anchor_rel
        if anchor_path.is_file():
            arr = _load_rgb(anchor_path)
            anchors[anchor_path.stem] = arr
            primary_hist = _hsv_hist(arr)
    for extra in extra_anchors or []:
        p = Path(extra)
        if p.is_file():
            anchors[p.stem] = _load_rgb(p)

    results = []
    flagged = []
    missing = 0
    for sample in manifest["samples"]:
        sid = sample["id"]
        out_path = base_dir / sample["output"]
        if not out_path.is_file():
            missing += 1
            continue
        metrics = audit_sample(
            out_path,
            anchors=anchors,
            primary_anchor_hist=primary_hist,
            expected_size=expected_size,
            ncc_threshold=ncc_threshold,
            neon_green_threshold=neon_green_threshold,
        )
        row = {"id": sid, "split": sample.get("split", "train"), **metrics}
        results.append(row)
        if not metrics["ok"]:
            flagged.append(row)

    return {
        "manifest": str(manifest_path),
        "total": len(manifest["samples"]),
        "checked": len(results),
        "missing": missing,
        "passed": len(results) - len(flagged),
        "failed": len(flagged),
        "flagged": flagged,
    }


def build_style_swatch(
    crops: list[tuple[Path, tuple[int, int, int, int]]],
    out_path: Path,
    border: int = 0,
) -> Path:
    """Build a 2x2 non-1024x1024 micro-texture swatch to prevent same-coordinate layout leakage."""
    if len(crops) != 4:
        raise ValueError("build_style_swatch requires exactly 4 (path, box) crops")
    patches = []
    for path, box in crops:
        with Image.open(path) as im:
            patches.append(im.convert("RGB").crop(box))
    w, h = patches[0].size
    canvas = Image.new("RGB", (w * 2 + border, h * 2 + border), (24, 24, 28))
    positions = [(0, 0), (w + border, 0), (0, h + border), (w + border, h + border)]
    for patch, pos in zip(patches, positions):
        canvas.paste(patch, pos)
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    return out_path
