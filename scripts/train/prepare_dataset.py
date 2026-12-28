"""Export paired image-editing datasets in ostris/ai-toolkit format."""
from __future__ import annotations

import argparse
import json
import shutil
import tarfile
from pathlib import Path
from typing import Optional

from PIL import Image

# 6 deterministic infill mask templates matching scripts/dataset/golden.py.
# Strictly NO horizontal/vertical flip or rotation to preserve north-up & fixed sun direction.
INFILL_MASKS = ("top_half", "bottom_half", "left_half", "right_half", "br_quadrant", "l_corner")

FULL_TILE_PROMPT = (
    "Convert this north-up OSM-guided Beijing satellite map into a lush warm indie "
    "pixel-art game overworld map with crisp square pixel clusters, subtle 2.5D rooftops, "
    "northwest afternoon sunlight, turquoise-teal water, sandstone-cream roads, and strict "
    "1:1 spatial fidelity."
)

INFILL_PROMPT = (
    "Seamlessly continue the lush warm indie pixel-art game overworld map into the "
    "satellite-guided regions, matching the existing pixel-art palette, granularity, "
    "subtle 2.5D rooftops, northwest afternoon sunlight, turquoise-teal water, "
    "sandstone-cream roads, and strict 1:1 spatial fidelity."
)

FINE_FULL_TILE_PROMPT = (
    "Convert this north-up 1.5625m Beijing street-level satellite map into a lush warm indie "
    "pixel-art game city map with crisp square pixel clusters, proportional 2.5D rooftops "
    "and south-facing facades, northwest afternoon sunlight, turquoise-teal water, "
    "sandstone-cream roads, and strict 1:1 spatial fidelity."
)

FINE_INFILL_PROMPT = (
    "Seamlessly continue the lush warm indie pixel-art game city map into the 1.5625m "
    "satellite regions, matching the existing pixel-art palette, granularity, 2.5D rooftops "
    "and facades, northwest afternoon sunlight, turquoise-teal water, sandstone-cream roads, "
    "and strict 1:1 spatial fidelity."
)


def prompts_for_scale(scale: str) -> tuple[str, str]:
    """Return (full_tile_prompt, infill_prompt) for coarse or fine scale."""
    if scale == "fine":
        return FINE_FULL_TILE_PROMPT, FINE_INFILL_PROMPT
    return FULL_TILE_PROMPT, INFILL_PROMPT


def make_infill_mask(name: str, size: int = 1024) -> Image.Image:
    """Return L-mode mask (255 in regions to repaint, 0 in pixel-art context regions)."""
    half = size // 2
    mask = Image.new("L", (size, size), 0)
    if name == "top_half":
        mask.paste(255, (0, 0, size, half))
    elif name == "bottom_half":
        mask.paste(255, (0, half, size, size))
    elif name == "left_half":
        mask.paste(255, (0, 0, half, size))
    elif name == "right_half":
        mask.paste(255, (half, 0, size, size))
    elif name == "br_quadrant":
        mask.paste(255, (half, half, size, size))
    elif name == "l_corner":
        mask.paste(255, (0, half, size, size))
        mask.paste(255, (half, 0, size, size))
    else:
        raise ValueError(f"Unknown mask template '{name}'")
    return mask


def _control_path(base_dir: Path, sample: dict) -> Path:
    key = "input_guided" if sample.get("input_guided") else "input"
    return base_dir / sample[key]


def _load_rgb(path: Path, expected_size: int) -> Image.Image:
    with Image.open(path) as img:
        rgb = img.convert("RGB")
        if rgb.size != (expected_size, expected_size):
            raise ValueError(
                f"Expected {expected_size}x{expected_size} image at {path}, got {rgb.size}"
            )
        return rgb


def _reset_dir(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True, exist_ok=True)


def _pack_tarball(src_dir: Path, tar_path: Path) -> int:
    tar_path.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tar_path, "w:gz") as tf:
        for file_path in sorted(p for p in src_dir.rglob("*") if p.is_file()):
            tf.add(file_path, arcname=file_path.relative_to(src_dir).as_posix())
    return tar_path.stat().st_size


def prepare_dataset(
    manifest_path: Path,
    out_dir: Path,
    include_existing: bool = False,
    tar_path: Optional[Path] = None,
) -> dict:
    """Export paired train (1 full + 6 infill per sample) and val inputs for ai-toolkit."""
    manifest_path = Path(manifest_path)
    base_dir = manifest_path.parent
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    scale = str(manifest.get("scale", "coarse"))
    full_prompt, infill_prompt = prompts_for_scale(scale)
    expected_size = int(manifest.get("size", 1024))

    out_dir = Path(out_dir)
    train_target_dir = out_dir / "train" / "target"
    train_control_dir = out_dir / "train" / "control"
    val_control_dir = out_dir / "val" / "control"
    for d in (train_target_dir, train_control_dir, val_control_dir):
        _reset_dir(d)

    train_source_ids: list[str] = []
    train_item_ids: list[str] = []
    val_ids: list[str] = []

    for sample in manifest["samples"]:
        sid = sample["id"]
        split = sample.get("split", "train")
        ctrl_path = _control_path(base_dir, sample)

        if split == "val":
            if not ctrl_path.is_file():
                continue
            sat = _load_rgb(ctrl_path, expected_size)
            sat.save(val_control_dir / f"{sid}.png")
            (val_control_dir / f"{sid}.txt").write_text(full_prompt + "\n", encoding="utf-8")
            val_ids.append(sid)
            continue

        if split != "train":
            continue

        out_path = base_dir / sample["output"]
        if include_existing:
            if not (ctrl_path.is_file() and out_path.is_file()):
                continue
        else:
            if sample.get("status") != "approved":
                continue
            if not (ctrl_path.is_file() and out_path.is_file()):
                raise FileNotFoundError(f"Approved sample {sid} missing {ctrl_path} or {out_path}")

        sat = _load_rgb(ctrl_path, expected_size)
        art = _load_rgb(out_path, expected_size)
        train_source_ids.append(sid)

        # 1) Full-tile style transfer pair
        full_id = f"{sid}__full"
        art.save(train_target_dir / f"{full_id}.png")
        (train_target_dir / f"{full_id}.txt").write_text(full_prompt + "\n", encoding="utf-8")
        sat.save(train_control_dir / f"{full_id}.png")
        train_item_ids.append(full_id)

        # 2) 6 deterministic infill-continuation pairs (no flip/rotate)
        for mask_name in INFILL_MASKS:
            mask = make_infill_mask(mask_name, size=expected_size)
            # Keep pixel-art context where mask==0, place satellite where mask==255.
            cond = Image.composite(sat, art, mask)
            item_id = f"{sid}__{mask_name}"
            art.save(train_target_dir / f"{item_id}.png")
            (train_target_dir / f"{item_id}.txt").write_text(infill_prompt + "\n", encoding="utf-8")
            cond.save(train_control_dir / f"{item_id}.png")
            train_item_ids.append(item_id)

    summary = {
        "scale": scale,
        "size": expected_size,
        "selection_mode": "include_existing" if include_existing else "approved_only",
        "infill_masks": list(INFILL_MASKS),
        "train_source_count": len(train_source_ids),
        "train_pair_count": len(train_item_ids),
        "val_count": len(val_ids),
        "train_sources": train_source_ids,
        "val_samples": val_ids,
        "prompts": {
            "full": full_prompt,
            "infill": infill_prompt,
        },
        "out_dir": str(out_dir),
    }
    (out_dir / "dataset_summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    if tar_path is not None:
        tar_path = Path(tar_path)
        tar_bytes = _pack_tarball(out_dir, tar_path)
        summary["tar_path"] = str(tar_path)
        summary["tar_bytes"] = tar_bytes

    return summary


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Export golden map pairs into ostris/ai-toolkit image-editing dataset format"
    )
    p.add_argument(
        "--manifest",
        type=Path,
        default=Path("data/golden/coarse/manifest.json"),
        help="Path to golden dataset manifest.json",
    )
    p.add_argument(
        "--out-dir",
        type=Path,
        required=True,
        help="Output directory for train/ and val/ folders",
    )
    mode = p.add_mutually_exclusive_group()
    mode.add_argument(
        "--approved-only",
        action="store_true",
        help="Export only train samples with status=='approved' (default)",
    )
    mode.add_argument(
        "--include-existing",
        action="store_true",
        help="Export any train sample whose control input and output.png both exist on disk",
    )
    p.add_argument(
        "--tar",
        type=Path,
        default=None,
        help="Optional output .tar.gz path to pack the exported dataset",
    )
    return p


def main(argv: Optional[list[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    summary = prepare_dataset(
        manifest_path=args.manifest,
        out_dir=args.out_dir,
        include_existing=args.include_existing,
        tar_path=args.tar,
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
