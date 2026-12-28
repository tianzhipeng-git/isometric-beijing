"""Unit tests for scripts.train.prepare_dataset."""
from __future__ import annotations

import json
import tarfile
from pathlib import Path

import pytest
from PIL import Image

from scripts.train.prepare_dataset import (
    FULL_TILE_PROMPT,
    INFILL_MASKS,
    INFILL_PROMPT,
    main,
    make_infill_mask,
    prepare_dataset,
)


def _write_solid(path: Path, color: tuple[int, int, int], size: int = 32) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (size, size), color).save(path)


def _make_manifest(root: Path, size: int = 32) -> Path:
    samples = [
        {
            "id": "c01-approved",
            "split": "train",
            "status": "approved",
            "input": "c01-approved/input.png",
            "input_guided": "c01-approved/input_guided.png",
            "output": "c01-approved/output.png",
        },
        {
            "id": "c02-pending-ready",
            "split": "train",
            "status": "pending",
            "input": "c02-pending-ready/input.png",
            "input_guided": "c02-pending-ready/input_guided.png",
            "output": "c02-pending-ready/output.png",
        },
        {
            "id": "c03-pending-no-output",
            "split": "train",
            "status": "pending",
            "input": "c03-pending-no-output/input.png",
            "input_guided": "c03-pending-no-output/input_guided.png",
            "output": "c03-pending-no-output/output.png",
        },
        {
            "id": "v01-val",
            "split": "val",
            "status": "pending",
            "input": "v01-val/input.png",
            "input_guided": "v01-val/input_guided.png",
            "output": "v01-val/output.png",
        },
    ]
    _write_solid(root / "c01-approved/input_guided.png", (10, 20, 30), size)
    _write_solid(root / "c01-approved/output.png", (200, 180, 160), size)
    _write_solid(root / "c02-pending-ready/input_guided.png", (40, 50, 60), size)
    _write_solid(root / "c02-pending-ready/output.png", (210, 190, 170), size)
    _write_solid(root / "c03-pending-no-output/input_guided.png", (70, 80, 90), size)
    _write_solid(root / "v01-val/input_guided.png", (100, 110, 120), size)

    manifest = {
        "scale": "coarse",
        "size": size,
        "samples": samples,
    }
    manifest_path = root / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest_path


def test_infill_masks_geometry() -> None:
    size = 32
    expected = {
        # (tl, tr, bl, br) expected mask values
        "top_half": (255, 255, 0, 0),
        "bottom_half": (0, 0, 255, 255),
        "left_half": (255, 0, 255, 0),
        "right_half": (0, 255, 0, 255),
        "br_quadrant": (0, 0, 0, 255),
        "l_corner": (0, 255, 255, 255),
    }
    assert set(INFILL_MASKS) == set(expected)
    for name, (tl, tr, bl, br) in expected.items():
        m = make_infill_mask(name, size=size)
        assert m.size == (size, size) and m.mode == "L"
        assert m.getpixel((4, 4)) == tl
        assert m.getpixel((24, 4)) == tr
        assert m.getpixel((4, 24)) == bl
        assert m.getpixel((24, 24)) == br

    with pytest.raises(ValueError, match="Unknown mask template"):
        make_infill_mask("diagonal", size=size)


def test_prepare_approved_only_and_composites(tmp_path: Path) -> None:
    manifest_path = _make_manifest(tmp_path / "golden")
    out_dir = tmp_path / "out"

    summary = prepare_dataset(manifest_path=manifest_path, out_dir=out_dir, include_existing=False)

    assert summary["selection_mode"] == "approved_only"
    assert summary["train_source_count"] == 1
    assert summary["train_pair_count"] == 7
    assert summary["val_count"] == 1
    assert summary["train_sources"] == ["c01-approved"]
    assert summary["val_samples"] == ["v01-val"]

    target_pngs = sorted(p.stem for p in (out_dir / "train/target").glob("*.png"))
    target_txts = sorted(p.stem for p in (out_dir / "train/target").glob("*.txt"))
    control_pngs = sorted(p.stem for p in (out_dir / "train/control").glob("*.png"))
    assert len(target_pngs) == 7
    assert target_pngs == target_txts == control_pngs

    # Prompt distinction: full vs infill
    assert (out_dir / "train/target/c01-approved__full.txt").read_text(encoding="utf-8").strip() == FULL_TILE_PROMPT
    assert (out_dir / "train/target/c01-approved__top_half.txt").read_text(encoding="utf-8").strip() == INFILL_PROMPT
    assert (out_dir / "val/control/v01-val.txt").read_text(encoding="utf-8").strip() == FULL_TILE_PROMPT

    # Composite verification: top_half keeps art on bottom, satellite on top
    with Image.open(out_dir / "train/control/c01-approved__top_half.png") as cond:
        assert cond.getpixel((4, 4)) == (10, 20, 30)
        assert cond.getpixel((4, 24)) == (200, 180, 160)


def test_include_existing_with_tar_and_no_manifest_mutation(tmp_path: Path) -> None:
    manifest_path = _make_manifest(tmp_path / "golden")
    before = manifest_path.read_text(encoding="utf-8")
    out_dir = tmp_path / "out"
    tar_path = tmp_path / "bundle.tar.gz"

    rc = main(
        [
            "--manifest",
            str(manifest_path),
            "--out-dir",
            str(out_dir),
            "--include-existing",
            "--tar",
            str(tar_path),
        ]
    )
    assert rc == 0
    assert manifest_path.read_text(encoding="utf-8") == before

    summary = json.loads((out_dir / "dataset_summary.json").read_text(encoding="utf-8"))
    assert summary["train_source_count"] == 2
    assert summary["train_pair_count"] == 14
    assert summary["val_count"] == 1

    assert tar_path.is_file()
    with tarfile.open(tar_path, "r:gz") as tf:
        names = set(tf.getnames())
    assert "dataset_summary.json" in names
    assert "train/target/c02-pending-ready__full.png" in names
    assert "train/control/c02-pending-ready__l_corner.png" in names
    assert "val/control/v01-val.png" in names
    assert "val/control/v01-val.txt" in names


def test_dimension_mismatch_raises(tmp_path: Path) -> None:
    manifest_path = _make_manifest(tmp_path / "golden", size=32)
    _write_solid(tmp_path / "golden/c01-approved/output.png", (200, 180, 160), size=16)

    with pytest.raises(ValueError, match="Expected 32x32"):
        prepare_dataset(manifest_path=manifest_path, out_dir=tmp_path / "out", include_existing=False)
