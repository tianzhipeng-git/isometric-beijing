"""Colab validation inference for trained LoRA + side-by-side contact sheet export."""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

try:
    from scripts.train import make_config
except ModuleNotFoundError:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import make_config  # type: ignore[no-redef]


DEFAULT_PROMPT = (
    "Transform this north-up OSM-guided satellite map of Beijing into a 1024x1024 "
    "lush warm indie pixel-art game overworld map with crisp hard-edged pixels."
)


@dataclass(frozen=True)
class ValItem:
    """Single validation sample: ID, control PNG path, and edit prompt."""

    sample_id: str
    control_path: Path
    prompt: str


def discover_val_items(val_dir: Path, fallback_prompt: str = DEFAULT_PROMPT) -> list[ValItem]:
    """Find validation control PNGs and matching `.txt` prompts in `val_dir`."""
    if not val_dir.is_dir():
        raise FileNotFoundError(f"Validation directory not found: {val_dir}")

    # Support either `<dataset>/val/control/*.png` directly or `<dataset>/val/` parent.
    search_dir = val_dir / "control" if (val_dir / "control").is_dir() else val_dir
    pngs = [p for p in sorted(search_dir.glob("*.png")) if not p.name.startswith("._")]
    if not pngs:
        raise FileNotFoundError(f"No control PNGs found in {search_dir}")

    items: list[ValItem] = []
    for png in pngs:
        txt = png.with_suffix(".txt")
        prompt = txt.read_text(encoding="utf-8").strip() if txt.is_file() else fallback_prompt
        items.append(ValItem(sample_id=png.stem, control_path=png, prompt=prompt or fallback_prompt))
    return items


def build_contact_sheet(
    pairs: list[tuple[str, Path, Path]],
    out_path: Path,
    *,
    thumb_size: int = 512,
    pad: int = 12,
    header_h: int = 28,
) -> Path:
    """Render a 2-column (Control | LoRA Output) contact sheet PNG for visual inspection."""
    if not pairs:
        raise ValueError("Cannot build contact sheet from an empty pair list")

    cols = 2
    rows = len(pairs)
    cell_w = thumb_size
    cell_h = thumb_size + header_h
    canvas_w = pad + cols * (cell_w + pad)
    canvas_h = pad + rows * (cell_h + pad)

    sheet = Image.new("RGB", (canvas_w, canvas_h), (24, 26, 30))
    draw = ImageDraw.Draw(sheet)

    for row_idx, (sample_id, ctrl_path, out_img_path) in enumerate(pairs):
        y0 = pad + row_idx * (cell_h + pad)
        for col_idx, (label, img_path) in enumerate(
            [(f"{sample_id} | control", ctrl_path), (f"{sample_id} | lora output", out_img_path)]
        ):
            x0 = pad + col_idx * (cell_w + pad)
            draw.text((x0 + 4, y0 + 6), label, fill=(235, 235, 235))
            with Image.open(img_path) as im:
                rgb = im.convert("RGB")
                if rgb.size != (thumb_size, thumb_size):
                    rgb = rgb.resize((thumb_size, thumb_size), Image.Resampling.LANCZOS)
                sheet.paste(rgb, (x0, y0 + header_h))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, format="PNG")
    return out_path


def infer_lora_rank(state_dict: dict[str, Any], default: int = 32) -> int:
    """Infer LoRA rank from loaded safetensors state_dict weights."""
    for key, tensor in state_dict.items():
        if ("lora_down.weight" in key or "lora_A.weight" in key) and hasattr(tensor, "shape"):
            return int(tensor.shape[0])
    return default


def build_inference_model_kwargs(model: str, *, dtype: str = "bf16") -> dict[str, Any]:
    """Build ModelConfig kwargs for standalone inference (no assistant adapter, explicit dtype)."""
    block = make_config.build_model_block(model, include_assistant=False)
    # ai-toolkit's ModelConfig defaults dtype/vae_dtype/te_dtype to float16 unless set explicitly.
    block["dtype"] = dtype
    return block


def attach_lora_network(
    sd: Any,
    *,
    model_cfg: Any,
    state_dict: dict[str, Any],
    lora_rank: int,
    lora_scale: float,
    device: Any,
    network_cls: Any,
    network_config_cls: Any,
) -> Any:
    """Attach and load a trained LoRA onto an ai-toolkit model using its native target rules."""
    model_to_train = sd.get_model_to_train() if hasattr(sd, "get_model_to_train") else sd.unet
    network_config = network_config_cls(type="lora", linear=lora_rank, linear_alpha=lora_rank)
    network_kwargs: dict[str, Any] = {}
    target_modules = getattr(sd, "target_lora_modules", None)
    if target_modules:
        network_kwargs["target_lin_modules"] = target_modules

    network = network_cls(
        text_encoder=sd.text_encoder,
        unet=model_to_train,
        lora_dim=lora_rank,
        alpha=float(lora_rank),
        multiplier=lora_scale,
        train_unet=True,
        train_text_encoder=False,
        is_flux=getattr(sd, "is_flux", False),
        is_transformer=getattr(sd, "is_transformer", False),
        network_config=network_config,
        network_type=network_config.type,
        base_model=sd,
        **network_kwargs,
    )
    unet_loras = getattr(network, "unet_loras", None)
    if unet_loras is not None and len(unet_loras) == 0:
        raise RuntimeError(
            f"LoRASpecialNetwork matched 0 target modules for {type(sd).__name__} "
            f"(is_transformer={getattr(sd, 'is_transformer', False)}, "
            f"target_lora_modules={target_modules!r})"
        )

    network.apply_to(sd.text_encoder, model_to_train, apply_text_encoder=False, apply_unet=True)
    target_dtype = getattr(sd, "torch_dtype", None)
    if hasattr(network, "force_to"):
        network.force_to(device, dtype=target_dtype)
    else:
        network.to(device, dtype=target_dtype)

    model_is_prequantized = bool(
        model_to_train is not None
        and hasattr(model_to_train, "modules")
        and any(getattr(m, "is_ostris_quantized", False) for m in model_to_train.modules())
    )
    if (
        getattr(model_cfg, "quantize", False)
        or getattr(model_cfg, "layer_offloading", False)
        or model_is_prequantized
    ):
        network.can_merge_in = False

    network.load_weights(state_dict)
    if hasattr(network, "_update_torch_multiplier"):
        network._update_torch_multiplier()
    network.is_active = True
    network.eval()
    sd.network = network
    return network


def _install_low_vram_decode_hook(sd: Any, device: Any, torch_mod: Any) -> None:
    """Temporarily offload TE (and DiT if needed) to CPU during VAE decode on 24 GB GPUs."""
    orig_decode = getattr(sd, "decode_latents", None)
    if orig_decode is None:
        return

    def _modules_of(obj: Any) -> list[Any]:
        if obj is None:
            return []
        return list(obj) if isinstance(obj, (list, tuple)) else [obj]

    def _on_cuda(mod: Any) -> bool:
        try:
            return any(p.is_cuda for p in mod.parameters())
        except Exception:
            return False

    def _wrapped_decode(*args: Any, **kwargs: Any) -> Any:
        moved: list[Any] = []
        try:
            for te in _modules_of(getattr(sd, "text_encoder", None)):
                if _on_cuda(te):
                    te.to("cpu")
                    moved.append(te)
            torch_mod.cuda.empty_cache()
            free_bytes, _ = torch_mod.cuda.mem_get_info()
            if free_bytes < 4 * 1024**3:
                dit = sd.get_model_to_train() if hasattr(sd, "get_model_to_train") else getattr(sd, "unet", None)
                if dit is not None and _on_cuda(dit):
                    dit.to("cpu")
                    moved.append(dit)
                    torch_mod.cuda.empty_cache()
            return orig_decode(*args, **kwargs)
        finally:
            for mod in reversed(moved):
                mod.to(device)
            if moved:
                torch_mod.cuda.empty_cache()

    sd.decode_latents = _wrapped_decode


def run_inference(
    items: list[ValItem],
    *,
    model: str,
    lora_path: Path,
    out_dir: Path,
    ai_toolkit_dir: Path = Path("/content/ai-toolkit"),
    steps: int | None = None,
    guidance: float | None = None,
    seed: int = 42,
    lora_scale: float = 1.0,
    rank: int | None = None,
    resolution: int = 1024,
) -> list[tuple[str, Path, Path]]:
    """Run paired image-editing inference via ai-toolkit's native model loader and LoRA network."""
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
    num_steps = steps if steps is not None else spec.default_sample_steps
    guidance_scale = guidance if guidance is not None else spec.default_guidance_scale

    # Assistant training adapter is OFF during sampling/inference; keep dtype bf16 across VAE/TE/DiT.
    model_cfg = ModelConfig(**build_inference_model_kwargs(model, dtype="bf16"))
    device = torch.device("cuda")
    model_cls = get_model_class(model_cfg)
    sd = model_cls(device=device, model_config=model_cfg, dtype="bf16")
    sd.load_model()
    if getattr(sd, "vae", None) is not None and hasattr(sd.vae, "enable_tiling"):
        sd.vae.enable_tiling()
    if getattr(model_cfg, "low_vram", False):
        _install_low_vram_decode_hook(sd, device, torch)

    state_dict = load_file(str(lora_path))
    lora_rank = rank if rank is not None else infer_lora_rank(state_dict)
    attach_lora_network(
        sd,
        model_cfg=model_cfg,
        state_dict=state_dict,
        lora_rank=lora_rank,
        lora_scale=lora_scale,
        device=device,
        network_cls=LoRASpecialNetwork,
        network_config_cls=NetworkConfig,
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    gen_configs: list[Any] = []
    results: list[tuple[str, Path, Path]] = []

    for idx, item in enumerate(items):
        out_file = out_dir / f"{item.sample_id}.png"
        gen_configs.append(
            GenerateImageConfig(
                prompt=item.prompt,
                negative_prompt="",
                width=resolution,
                height=resolution,
                num_inference_steps=num_steps,
                guidance_scale=guidance_scale,
                seed=seed + idx,
                network_multiplier=lora_scale,
                ctrl_img=str(item.control_path),
                output_path=str(out_file),
                output_ext="png",
            )
        )
        results.append((item.sample_id, item.control_path, out_file))

    with torch.no_grad():
        sd.generate_images(gen_configs)

    for sample_id, _, out_file in results:
        if not out_file.is_file():
            raise RuntimeError(f"Expected inference output missing for {sample_id}: {out_file}")
        with Image.open(out_file) as im:
            rgb = im.convert("RGB")
            if rgb.size != (resolution, resolution):
                rgb = rgb.resize((resolution, resolution), Image.Resampling.LANCZOS)
                rgb.save(out_file, format="PNG")
            elif im.mode != "RGB":
                rgb.save(out_file, format="PNG")
        print(f"Generated {out_file} ({resolution}x{resolution})")

    return results


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Run validation inference with trained LoRA on Colab.")
    p.add_argument("--val-dir", type=Path, required=True, help="Directory with val control PNGs + .txt.")
    p.add_argument("--lora", type=Path, required=True, help="Path to trained LoRA .safetensors.")
    p.add_argument("--out-dir", type=Path, required=True, help="Directory to save outputs & contact sheet.")
    p.add_argument("--ai-toolkit-dir", type=Path, default=Path("/content/ai-toolkit"), help="ai-toolkit repo dir.")
    p.add_argument("--model", default=make_config.DEFAULT_MODEL, choices=list(make_config.MODEL_SPECS))
    p.add_argument("--steps", type=int, default=None, help="Override inference steps.")
    p.add_argument("--guidance", type=float, default=None, help="Override guidance scale.")
    p.add_argument("--seed", type=int, default=42, help="Base random seed.")
    p.add_argument("--lora-scale", type=float, default=1.0, help="Trained LoRA weight scale.")
    p.add_argument("--rank", type=int, default=None, help="Override LoRA rank (auto-inferred if omitted).")
    p.add_argument("--resolution", type=int, default=1024, help="Output resolution (default: 1024).")
    p.add_argument("--thumb-size", type=int, default=512, help="Contact sheet thumbnail size.")
    p.add_argument("--dry-run", action="store_true", help="Validate inputs without loading GPU pipeline.")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    items = discover_val_items(args.val_dir)
    if not args.lora.is_file():
        raise FileNotFoundError(f"LoRA weights not found: {args.lora}")

    args.out_dir.mkdir(parents=True, exist_ok=True)
    spec = make_config.MODEL_SPECS[args.model]
    metrics_path = args.out_dir / "infer_metrics.json"

    if args.dry_run:
        metrics = {
            "dry_run": True,
            "model": args.model,
            "arch": spec.arch,
            "base_repo": spec.name_or_path,
            "lora": str(args.lora),
            "steps": args.steps if args.steps is not None else spec.default_sample_steps,
            "guidance": args.guidance if args.guidance is not None else spec.default_guidance_scale,
            "samples": [i.sample_id for i in items],
        }
        metrics_path.write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8")
        print(f"[dry-run] {len(items)} val items ready for {args.model} + {args.lora.name}")
        return 0

    start = time.monotonic()
    pairs = run_inference(
        items,
        model=args.model,
        lora_path=args.lora,
        out_dir=args.out_dir,
        ai_toolkit_dir=args.ai_toolkit_dir,
        steps=args.steps,
        guidance=args.guidance,
        seed=args.seed,
        lora_scale=args.lora_scale,
        rank=args.rank,
        resolution=args.resolution,
    )
    contact_sheet = build_contact_sheet(
        pairs,
        args.out_dir / "contact_sheet.png",
        thumb_size=args.thumb_size,
    )
    elapsed = time.monotonic() - start
    metrics = {
        "dry_run": False,
        "model": args.model,
        "base_repo": spec.name_or_path,
        "lora": str(args.lora),
        "elapsed_sec": round(elapsed, 2),
        "contact_sheet": str(contact_sheet),
        "outputs": [str(out_p) for _, _, out_p in pairs],
    }
    metrics_path.write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {len(pairs)} outputs + contact sheet {contact_sheet} in {elapsed:.1f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
