"""Resumable city-wide 512px-quadrant seamless infill inference for Phase 1 coarse map."""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import time
from collections import Counter
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Callable, Iterable

from PIL import Image

try:
    from scripts.train import colab_infer, make_config
except ModuleNotFoundError:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import colab_infer  # type: ignore[no-redef]
    import make_config  # type: ignore[no-redef]

QUAD_SIZE = 512
TILE_SIZE = 1024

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
    if scale == "fine":
        return FINE_FULL_TILE_PROMPT, FINE_INFILL_PROMPT
    return FULL_TILE_PROMPT, INFILL_PROMPT


def input_filename_for_scale(scale: str) -> str:
    return "input.png" if scale == "fine" else "input_guided.png"

# (TL, TR, BL, BR) where 1 = todo (satellite), 0 = done (pixel-art context).
# Ordered by priority: 3-context corners first, then 2-context halves, then 1-context L-corner.
_PATTERNS: dict[tuple[int, int, int, int], tuple[str, int]] = {
    (0, 0, 0, 1): ("br_quadrant", 1),
    (0, 0, 1, 0): ("bl_quadrant", 2),
    (0, 1, 0, 0): ("tr_quadrant", 2),
    (1, 0, 0, 0): ("tl_quadrant", 2),
    (0, 1, 0, 1): ("right_half", 3),
    (0, 0, 1, 1): ("bottom_half", 3),
    (1, 0, 1, 0): ("left_half", 3),
    (1, 1, 0, 0): ("top_half", 3),
    (0, 1, 1, 1): ("l_corner", 4),
}

_QUAD_OFFSETS = ((0, 0), (1, 0), (0, 1), (1, 1))


@dataclass(frozen=True)
class InfillStep:
    """Single 1024x1024 inference step covering a 2x2 block of 512x512 quadrants."""

    index: int
    qx: int
    qy: int
    mask_name: str
    todo_quads: tuple[tuple[int, int], ...]
    unconditioned_seams: int = 0

    def prompt_for(self, scale: str = "coarse") -> str:
        full_prompt, infill_prompt = prompts_for_scale(scale)
        return full_prompt if self.mask_name == "full" else infill_prompt

    @property
    def prompt(self) -> str:
        return self.prompt_for("coarse")


_QUAD_FILE_RE = re.compile(r"^q([+-]\d+)_([+-]\d+)\.png$")


def quad_filename(qx: int, qy: int) -> str:
    return f"q{qx:+04d}_{qy:+04d}.png"


def scan_done_quadrants(quads_dir: Path) -> set[tuple[int, int]]:
    """Return all (qx, qy) coordinates already materialized in quads_dir."""
    if not quads_dir.is_dir():
        return set()
    found: set[tuple[int, int]] = set()
    for path in quads_dir.iterdir():
        m = _QUAD_FILE_RE.match(path.name)
        if m and path.is_file():
            found.add((int(m.group(1)), int(m.group(2))))
    return found


def extract_quadrants_from_mosaic(
    mosaic_path: Path,
    windows: list[tuple[int, int]],
    quads_dir: Path,
) -> int:
    """Losslessly slice an existing aligned mosaic PNG back into 512px quadrant PNGs."""
    all_q = [(2 * c + dx, 2 * r + dy) for c, r in windows for dx, dy in _QUAD_OFFSETS]
    min_qx = min(q[0] for q in all_q)
    max_qx = max(q[0] for q in all_q)
    min_qy = min(q[1] for q in all_q)
    max_qy = max(q[1] for q in all_q)
    expected = ((max_qx - min_qx + 1) * QUAD_SIZE, (max_qy - min_qy + 1) * QUAD_SIZE)
    quads_dir.mkdir(parents=True, exist_ok=True)
    written = 0
    Image.MAX_IMAGE_PIXELS = None
    with Image.open(mosaic_path) as im:
        if im.size != expected:
            raise ValueError(f"Mosaic size {im.size} != expected {expected}")
        rgb = im.convert("RGB")
        for qx, qy in all_q:
            dest = quads_dir / quad_filename(qx, qy)
            if dest.is_file():
                continue
            x0, y0 = (qx - min_qx) * QUAD_SIZE, (qy - min_qy) * QUAD_SIZE
            _save_png_atomic(rgb.crop((x0, y0, x0 + QUAD_SIZE, y0 + QUAD_SIZE)), dest)
            written += 1
    return written


def window_id(col: int, row: int) -> str:
    return f"c{col:+03d}r{row:+03d}"


def _count_unconditioned_seams(
    qx: int, qy: int, todo: list[tuple[int, int]], done: set[tuple[int, int]]
) -> int:
    w_set = {(qx + dx, qy + dy) for dx, dy in _QUAD_OFFSETS}
    bad = 0
    for tx, ty in todo:
        for nx, ny in ((tx - 1, ty), (tx + 1, ty), (tx, ty - 1), (tx, ty + 1)):
            if (nx, ny) in done and (nx, ny) not in w_set:
                bad += 1
    return bad


def plan_infill_schedule(
    windows: list[tuple[int, int]],
    *,
    initial_done: Iterable[tuple[int, int]] | None = None,
) -> list[InfillStep]:
    """Build a deterministic 512px-quadrant sweep with 0 unconditioned seams across all components."""
    win_set = set(windows)
    quads = {(2 * c + dx, 2 * r + dy) for c, r in win_set for dx, dy in _QUAD_OFFSETS}
    valid_2x2 = sorted(
        (qx, qy)
        for (qx, qy) in quads
        if all((qx + dx, qy + dy) in quads for dx, dy in _QUAD_OFFSETS)
    )

    done: set[tuple[int, int]] = (set(initial_done) & quads) if initial_done else set()
    steps: list[InfillStep] = []

    def add_seed() -> bool:
        remaining = [
            w
            for w in sorted(win_set, key=lambda item: (item[1], item[0]))
            if all((2 * w[0] + dx, 2 * w[1] + dy) not in done for dx, dy in _QUAD_OFFSETS)
        ]
        if not remaining:
            return False
        c, r = remaining[0]
        qx, qy = 2 * c, 2 * r
        todo = tuple((qx + dx, qy + dy) for dx, dy in _QUAD_OFFSETS)
        steps.append(InfillStep(index=len(steps), qx=qx, qy=qy, mask_name="full", todo_quads=todo))
        done.update(todo)
        return True

    if not done:
        add_seed()
    while len(done) < len(quads):
        best: tuple[Any, ...] | None = None
        for qx, qy in valid_2x2:
            pat = tuple(0 if (qx + dx, qy + dy) in done else 1 for dx, dy in _QUAD_OFFSETS)
            info = _PATTERNS.get(pat)
            if info is None:
                continue
            name, prio = info
            todo = [(qx + dx, qy + dy) for bit, (dx, dy) in zip(pat, _QUAD_OFFSETS) if bit == 1]
            bad = _count_unconditioned_seams(qx, qy, todo, done)
            key = (bad, prio, qy, qx)
            if best is None or key < best[0]:
                best = (key, qx, qy, name, tuple(todo), bad)
        if best is None:
            if not add_seed():
                break
            continue
        _, qx, qy, name, todo, bad = best
        steps.append(
            InfillStep(
                index=len(steps),
                qx=qx,
                qy=qy,
                mask_name=name,
                todo_quads=todo,
                unconditioned_seams=bad,
            )
        )
        done.update(todo)

    if len(done) != len(quads):
        raise RuntimeError(f"Schedule only covered {len(done)}/{len(quads)} quadrants")
    return steps


def load_window_coords(manifest_path: Path, *, complete_only: bool = False) -> list[tuple[int, int]]:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    return [
        (int(w["col"]), int(w["row"]))
        for w in manifest["windows"]
        if not complete_only or w.get("status", "complete") == "complete"
    ]


def load_schedule(schedule_path: Path) -> list[InfillStep]:
    """Load precomputed InfillStep sequence from a schedule.json file."""
    data = json.loads(schedule_path.read_text(encoding="utf-8"))
    return [
        InfillStep(
            index=int(s["index"]),
            qx=int(s["qx"]),
            qy=int(s["qy"]),
            mask_name=str(s["mask_name"]),
            todo_quads=tuple((int(q[0]), int(q[1])) for q in s["todo_quads"]),
            unconditioned_seams=int(s.get("unconditioned_seams", 0)),
        )
        for s in data["steps"]
    ]


def required_context_quadrants(steps: list[InfillStep]) -> set[tuple[int, int]]:
    """Return preexisting quadrants read as pixel-art context before being produced by `steps`."""
    produced: set[tuple[int, int]] = set()
    needed: set[tuple[int, int]] = set()
    for step in steps:
        todo = set(step.todo_quads)
        for dx, dy in _QUAD_OFFSETS:
            q = (step.qx + dx, step.qy + dy)
            if q not in todo and q not in produced:
                needed.add(q)
        produced.update(todo)
    return needed


def read_sat_quadrant(
    city_dir: Path, qx: int, qy: int, *, input_name: str = "input_guided.png"
) -> Image.Image:
    """Crop a 512x512 quadrant from its parent 1024x1024 window input PNG."""
    col, row = qx // 2, qy // 2
    dx, dy = qx - 2 * col, qy - 2 * row
    win_path = city_dir / "windows" / window_id(col, row) / input_name
    with Image.open(win_path) as im:
        rgb = im.convert("RGB")
        x0, y0 = dx * QUAD_SIZE, dy * QUAD_SIZE
        return rgb.crop((x0, y0, x0 + QUAD_SIZE, y0 + QUAD_SIZE))


def compose_step_control(
    step: InfillStep,
    get_sat_quad: Callable[[int, int], Image.Image],
    get_art_quad: Callable[[int, int], Image.Image],
) -> Image.Image:
    """Assemble the 1024x1024 control image (done quadrants = pixel-art, todo = satellite)."""
    canvas = Image.new("RGB", (TILE_SIZE, TILE_SIZE))
    todo_set = set(step.todo_quads)
    for dx, dy in _QUAD_OFFSETS:
        q = (step.qx + dx, step.qy + dy)
        patch = get_sat_quad(*q) if q in todo_set else get_art_quad(*q)
        canvas.paste(patch, (dx * QUAD_SIZE, dy * QUAD_SIZE))
    return canvas


def _save_png_atomic(img: Image.Image, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".tmp.png")
    img.save(tmp, format="PNG")
    os.replace(tmp, dest)


def step_is_done(step: InfillStep, quads_dir: Path) -> bool:
    return all((quads_dir / quad_filename(qx, qy)).is_file() for qx, qy in step.todo_quads)


def save_overview_preview(
    quads_dir: Path,
    windows: list[tuple[int, int]],
    out_path: Path,
    *,
    quad_thumb: int = 64,
) -> Path:
    """Render a lightweight overview JPEG of all generated quadrants so far."""
    all_q = [(2 * c + dx, 2 * r + dy) for c, r in windows for dx, dy in _QUAD_OFFSETS]
    min_qx = min(q[0] for q in all_q)
    max_qx = max(q[0] for q in all_q)
    min_qy = min(q[1] for q in all_q)
    max_qy = max(q[1] for q in all_q)
    w = (max_qx - min_qx + 1) * quad_thumb
    h = (max_qy - min_qy + 1) * quad_thumb
    canvas = Image.new("RGB", (w, h), (20, 24, 28))
    for qx, qy in all_q:
        p = quads_dir / quad_filename(qx, qy)
        if not p.is_file():
            continue
        with Image.open(p) as im:
            thumb = im.convert("RGB").resize((quad_thumb, quad_thumb), Image.Resampling.LANCZOS)
        canvas.paste(thumb, ((qx - min_qx) * quad_thumb, (qy - min_qy) * quad_thumb))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(".tmp.jpg")
    canvas.save(tmp, format="JPEG", quality=88)
    os.replace(tmp, out_path)
    return out_path


def stitch_mosaic(
    quads_dir: Path,
    windows: list[tuple[int, int]],
    out_path: Path,
) -> Path:
    """Stitch all 512x512 generated quadrants into the full EPSG:32650-aligned city PNG."""
    all_q = [(2 * c + dx, 2 * r + dy) for c, r in windows for dx, dy in _QUAD_OFFSETS]
    missing = [q for q in all_q if not (quads_dir / quad_filename(*q)).is_file()]
    if missing:
        raise FileNotFoundError(f"Missing {len(missing)} quadrants (first: {missing[0]})")
    min_qx = min(q[0] for q in all_q)
    max_qx = max(q[0] for q in all_q)
    min_qy = min(q[1] for q in all_q)
    max_qy = max(q[1] for q in all_q)
    canvas = Image.new(
        "RGB",
        ((max_qx - min_qx + 1) * QUAD_SIZE, (max_qy - min_qy + 1) * QUAD_SIZE),
        (0, 0, 0),
    )
    for qx, qy in all_q:
        with Image.open(quads_dir / quad_filename(qx, qy)) as im:
            canvas.paste(im.convert("RGB"), ((qx - min_qx) * QUAD_SIZE, (qy - min_qy) * QUAD_SIZE))
    _save_png_atomic(canvas, out_path)
    return out_path


def run_city_inference(
    steps: list[InfillStep],
    *,
    city_dir: Path,
    lora_path: Path,
    out_dir: Path,
    windows: list[tuple[int, int]],
    scale: str = "coarse",
    ai_toolkit_dir: Path = Path("/content/ai-toolkit"),
    model: str = make_config.DEFAULT_MODEL,
    seed: int = 42,
    lora_scale: float = 1.0,
    rank: int | None = None,
    limit: int | None = None,
    preview_every: int = 25,
) -> dict[str, Any]:
    """Run resumable sequential 512px-quadrant inference on Colab GPU."""
    quads_dir = out_dir / "quadrants"
    quads_dir.mkdir(parents=True, exist_ok=True)
    pending = [s for s in steps if not step_is_done(s, quads_dir)]
    if limit is not None:
        pending = pending[:limit]
    if not pending:
        print(f"All {len(steps)} steps already complete in {quads_dir}")
        return {"total_steps": len(steps), "ran_steps": 0, "remaining_steps": 0}

    os.environ.setdefault("HF_HUB_ENABLE_HF_TRANSFER", "1")
    os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
    if str(ai_toolkit_dir) not in sys.path:
        sys.path.insert(0, str(ai_toolkit_dir))

    import torch
    from safetensors.torch import load_file
    from toolkit.config_modules import GenerateImageConfig, ModelConfig, NetworkConfig
    from toolkit.lora_special import LoRASpecialNetwork
    from toolkit.util.get_model import get_model_class

    spec = make_config.MODEL_SPECS[model]
    model_kwargs = colab_infer.build_inference_model_kwargs(model, dtype="bf16")
    total_vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024**3)
    if total_vram_gb >= 32.0:
        model_kwargs["low_vram"] = False
        print(f"Detected {total_vram_gb:.1f} GB GPU: disabling low_vram CPU offload for max speed", flush=True)
    model_cfg = ModelConfig(**model_kwargs)
    device = torch.device("cuda")
    model_cls = get_model_class(model_cfg)
    sd = model_cls(device=device, model_config=model_cfg, dtype="bf16")
    sd.load_model()
    if getattr(model_cfg, "low_vram", False):
        if getattr(sd, "vae", None) is not None and hasattr(sd.vae, "enable_tiling"):
            sd.vae.enable_tiling()
        colab_infer._install_low_vram_decode_hook(sd, device, torch)

    state_dict = load_file(str(lora_path))
    lora_rank = rank if rank is not None else colab_infer.infer_lora_rank(state_dict)
    colab_infer.attach_lora_network(
        sd,
        model_cfg=model_cfg,
        state_dict=state_dict,
        lora_rank=lora_rank,
        lora_scale=lora_scale,
        device=device,
        network_cls=LoRASpecialNetwork,
        network_config_cls=NetworkConfig,
    )

    input_name = input_filename_for_scale(scale)

    def get_sat(qx: int, qy: int) -> Image.Image:
        return read_sat_quadrant(city_dir, qx, qy, input_name=input_name)

    def get_art(qx: int, qy: int) -> Image.Image:
        with Image.open(quads_dir / quad_filename(qx, qy)) as im:
            return im.convert("RGB")

    t0 = time.monotonic()
    ran = 0
    with tempfile.TemporaryDirectory(prefix="city_infer_") as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        for step in pending:
            t_step = time.monotonic()
            ctrl_img = compose_step_control(step, get_sat, get_art)
            ctrl_path = tmp_dir / f"ctrl_{step.index:04d}.png"
            out_path = tmp_dir / f"out_{step.index:04d}.png"
            ctrl_img.save(ctrl_path, format="PNG")

            gen_cfg = GenerateImageConfig(
                prompt=step.prompt_for(scale),
                negative_prompt="",
                width=TILE_SIZE,
                height=TILE_SIZE,
                num_inference_steps=spec.default_sample_steps,
                guidance_scale=spec.default_guidance_scale,
                seed=seed + step.index,
                network_multiplier=lora_scale,
                ctrl_img=str(ctrl_path),
                output_path=str(out_path),
                output_ext="png",
            )
            with torch.no_grad():
                sd.generate_images([gen_cfg])

            with Image.open(out_path) as gen_im:
                gen_rgb = gen_im.convert("RGB")
                if gen_rgb.size != (TILE_SIZE, TILE_SIZE):
                    gen_rgb = gen_rgb.resize((TILE_SIZE, TILE_SIZE), Image.Resampling.LANCZOS)
                for qx, qy in step.todo_quads:
                    dx, dy = qx - step.qx, qy - step.qy
                    crop = gen_rgb.crop(
                        (dx * QUAD_SIZE, dy * QUAD_SIZE, (dx + 1) * QUAD_SIZE, (dy + 1) * QUAD_SIZE)
                    )
                    _save_png_atomic(crop, quads_dir / quad_filename(qx, qy))

            ctrl_path.unlink(missing_ok=True)
            out_path.unlink(missing_ok=True)
            ran += 1
            dt = time.monotonic() - t_step
            done_steps = sum(1 for s in steps if step_is_done(s, quads_dir))
            eta_min = ((len(steps) - done_steps) * ((time.monotonic() - t0) / ran)) / 60.0
            print(
                f"[{done_steps:3d}/{len(steps)}] step={step.index:03d} ({step.qx:+03d},{step.qy:+03d}) "
                f"mask={step.mask_name:11s} +{len(step.todo_quads)}q {dt:.1f}s ETA={eta_min:.1f}m",
                flush=True,
            )
            if ran % preview_every == 0 or done_steps == len(steps):
                save_overview_preview(quads_dir, windows, out_dir / "preview_lowres.jpg")
                progress = {
                    "done_steps": done_steps,
                    "total_steps": len(steps),
                    "elapsed_sec": round(time.monotonic() - t0, 1),
                    "sec_per_step": round((time.monotonic() - t0) / ran, 2),
                }
                (out_dir / "progress.json").write_text(json.dumps(progress, indent=2) + "\n")

    remaining = sum(1 for s in steps if not step_is_done(s, quads_dir))
    return {
        "total_steps": len(steps),
        "ran_steps": ran,
        "remaining_steps": remaining,
        "elapsed_sec": round(time.monotonic() - t0, 1),
    }


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="City-wide resumable 512px-quadrant seamless LoRA inference.")
    p.add_argument("--city-dir", type=Path, required=True, help="Directory with manifest.json + windows/.")
    p.add_argument("--out-dir", type=Path, required=True, help="Output directory for quadrants/ and progress.")
    p.add_argument("--lora", type=Path, default=None, help="Path to trained LoRA .safetensors.")
    p.add_argument("--ai-toolkit-dir", type=Path, default=Path("/content/ai-toolkit"))
    p.add_argument("--model", default=make_config.DEFAULT_MODEL, choices=list(make_config.MODEL_SPECS))
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--lora-scale", type=float, default=1.0)
    p.add_argument("--rank", type=int, default=None)
    p.add_argument("--limit", type=int, default=None, help="Run at most N pending steps.")
    p.add_argument("--preview-every", type=int, default=25)
    p.add_argument("--scale", choices=("coarse", "fine"), default=None, help="Override scale (default: read from manifest.json).")
    p.add_argument("--complete-only", action="store_true", help="Include only manifest windows with status == complete.")
    p.add_argument("--schedule", type=Path, default=None, help="Load precomputed steps from schedule.json instead of re-planning.")
    p.add_argument("--dry-run", action="store_true", help="Write schedule.json and print stats only.")
    p.add_argument("--stitch-only", action="store_true", help="Stitch completed quadrants into city mosaic PNG.")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    manifest_path = args.city_dir / "manifest.json"
    manifest_data = json.loads(manifest_path.read_text(encoding="utf-8"))
    scale = args.scale or str(manifest_data.get("scale", "coarse"))
    windows = [
        (int(w["col"]), int(w["row"]))
        for w in manifest_data["windows"]
        if not args.complete_only or w.get("status", "complete") == "complete"
    ]
    args.out_dir.mkdir(parents=True, exist_ok=True)
    quads_dir = args.out_dir / "quadrants"
    existing_done = scan_done_quadrants(quads_dir)
    steps = load_schedule(args.schedule) if args.schedule else plan_infill_schedule(windows, initial_done=existing_done)

    if args.stitch_only:
        mosaic = stitch_mosaic(quads_dir, windows, args.out_dir / f"city-{scale}-mosaic.png")
        preview = save_overview_preview(quads_dir, windows, args.out_dir / "preview_lowres.jpg")
        print(f"Stitched mosaic: {mosaic} + preview: {preview}")
        return 0

    all_quads = {(2 * c + dx, 2 * r + dy) for c, r in windows for dx, dy in _QUAD_OFFSETS}
    summary = {
        "scale": scale,
        "windows": len(windows),
        "quadrants": len(all_quads),
        "preexisting_quadrants": len(existing_done & all_quads),
        "total_steps": len(steps),
        "done_steps": sum(1 for s in steps if step_is_done(s, quads_dir)),
        "unconditioned_seams": sum(s.unconditioned_seams for s in steps),
        "mask_counts": dict(Counter(s.mask_name for s in steps)),
    }
    (args.out_dir / "schedule.json").write_text(
        json.dumps({"summary": summary, "steps": [asdict(s) for s in steps]}, indent=2) + "\n",
        encoding="utf-8",
    )
    if args.dry_run:
        print(json.dumps(summary, indent=2))
        return 0

    if args.lora is None or not args.lora.is_file():
        raise FileNotFoundError(f"LoRA weights not found: {args.lora}")

    res = run_city_inference(
        steps,
        city_dir=args.city_dir,
        lora_path=args.lora,
        out_dir=args.out_dir,
        windows=windows,
        scale=scale,
        ai_toolkit_dir=args.ai_toolkit_dir,
        model=args.model,
        seed=args.seed,
        lora_scale=args.lora_scale,
        rank=args.rank,
        limit=args.limit,
        preview_every=args.preview_every,
    )
    print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
