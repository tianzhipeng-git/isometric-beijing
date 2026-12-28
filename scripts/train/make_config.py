"""Generate ostris/ai-toolkit YAML configs for paired image-editing LoRA training."""
from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class ModelSpec:
    """Base-model specification for ai-toolkit paired image-editing LoRA."""

    arch: str
    name_or_path: str
    assistant_lora_path: str | None = None
    model_kwargs: tuple[tuple[str, Any], ...] = ()
    quantize: bool = True
    qtype: str | None = "convrot8"
    quantize_te: bool = True
    qtype_te: str | None = "convrot8"
    low_vram: bool = True
    default_sample_steps: int = 8
    default_guidance_scale: float = 1.0


# Verified against live ostris/ai-toolkit @ 73c84b0 on Colab.
MODEL_SPECS: dict[str, ModelSpec] = {
    "qwen-image-2.1-turbo": ModelSpec(
        arch="qwen_image_2",
        name_or_path="Comfy-Org/Qwen-Image-2.1/diffusion_models/qwen_image_2.1_turbo_int8_convrot.safetensors",
        assistant_lora_path="ostris/qwen_image_2_turbo_training_adapter/qwen_image_2_turbo_training_adapter_v1.safetensors",
        model_kwargs=(("turbo", True), ("rgba", False)),
        quantize=True,
        qtype="convrot8",
        quantize_te=True,
        qtype_te="convrot8",
        low_vram=True,
        default_sample_steps=8,
        default_guidance_scale=1.0,
    ),
    "qwen-image-2.1": ModelSpec(
        arch="qwen_image_2",
        name_or_path="Comfy-Org/Qwen-Image-2.1",
        assistant_lora_path=None,
        model_kwargs=(("turbo", False), ("rgba", False)),
        quantize=True,
        qtype="convrot8",
        quantize_te=True,
        qtype_te="convrot8",
        low_vram=True,
        default_sample_steps=25,
        default_guidance_scale=3.0,
    ),
    "flux-3-klein": ModelSpec(
        arch="flux3",
        name_or_path="black-forest-labs/flux-3-image-klein-base",
        assistant_lora_path=None,
        model_kwargs=(("match_target_res", True),),
        quantize=True,
        qtype=None,
        quantize_te=True,
        qtype_te=None,
        low_vram=True,
        default_sample_steps=28,
        default_guidance_scale=3.5,
    ),
}

DEFAULT_MODEL = "qwen-image-2.1-turbo"

PRESETS: dict[str, dict[str, Any]] = {
    "smoke": {
        "steps": 250,
        "save_every": 125,
        "sample_every": 125,
        "lr": 1e-4,
        "rank": 32,
        "batch_size": 1,
        "grad_accum": 1,
    },
    "full": {
        "steps": 3000,
        "save_every": 500,
        "sample_every": 500,
        "lr": 1e-4,
        "rank": 32,
        "batch_size": 1,
        "grad_accum": 1,
    },
}


def discover_val_samples(dataset_dir: Path, limit: int = 4) -> list[dict[str, str]]:
    """Collect up to `limit` validation control images and prompts from `val/control`."""
    val_control = dataset_dir / "val" / "control"
    if not val_control.is_dir():
        return []
    samples: list[dict[str, str]] = []
    for png in sorted(val_control.glob("*.png"))[:limit]:
        txt = png.with_suffix(".txt")
        prompt = txt.read_text(encoding="utf-8").strip() if txt.is_file() else ""
        samples.append({"prompt": prompt, "ctrl_img": str(png)})
    return samples


def build_model_block(model: str, *, include_assistant: bool = True) -> dict[str, Any]:
    """Build the ai-toolkit `model` config dict for training or standalone inference."""
    if model not in MODEL_SPECS:
        raise ValueError(f"Unknown model {model!r}. Choices: {', '.join(MODEL_SPECS)}")
    spec = MODEL_SPECS[model]
    block: dict[str, Any] = {
        "name_or_path": spec.name_or_path,
        "arch": spec.arch,
        "quantize": spec.quantize,
        "quantize_te": spec.quantize_te,
        "low_vram": spec.low_vram,
    }
    if spec.qtype:
        block["qtype"] = spec.qtype
    if spec.qtype_te:
        block["qtype_te"] = spec.qtype_te
    if spec.model_kwargs:
        block["model_kwargs"] = dict(spec.model_kwargs)
    if include_assistant and spec.assistant_lora_path:
        block["assistant_lora_path"] = spec.assistant_lora_path
    return block


def build_config(
    dataset_dir: str | Path,
    output_dir: str | Path,
    *,
    run_name: str | None = None,
    model: str = DEFAULT_MODEL,
    preset: str = "smoke",
    steps: int | None = None,
    save_every: int | None = None,
    sample_every: int | None = None,
    rank: int | None = None,
    lr: float | None = None,
    resolution: int = 1024,
    seed: int = 42,
    disable_sampling: bool | None = None,
) -> dict[str, Any]:
    """Build an ostris/ai-toolkit config dict for paired image-editing LoRA training."""
    if model not in MODEL_SPECS:
        raise ValueError(f"Unknown model {model!r}. Choices: {', '.join(MODEL_SPECS)}")
    if preset not in PRESETS:
        raise ValueError(f"Unknown preset {preset!r}. Choices: {', '.join(PRESETS)}")

    spec = MODEL_SPECS[model]
    cfg_preset = PRESETS[preset]
    ds_root = Path(dataset_dir)
    out_root = Path(output_dir)

    final_steps = steps if steps is not None else int(cfg_preset["steps"])
    final_save_every = save_every if save_every is not None else int(cfg_preset["save_every"])
    final_sample_every = sample_every if sample_every is not None else int(cfg_preset["sample_every"])
    final_rank = rank if rank is not None else int(cfg_preset["rank"])
    final_lr = lr if lr is not None else float(cfg_preset["lr"])
    name = run_name or f"beijing-coarse-{model}-{preset}"

    val_samples = discover_val_samples(ds_root)
    sampling_disabled = disable_sampling if disable_sampling is not None else (len(val_samples) == 0)

    model_block = build_model_block(model, include_assistant=True)

    process: dict[str, Any] = {
        "type": "sd_trainer",
        "training_folder": str(out_root),
        "device": "cuda:0",
        "network": {
            "type": "lora",
            "linear": final_rank,
            "linear_alpha": final_rank,
        },
        "save": {
            "dtype": "bf16",
            "save_every": final_save_every,
            "max_step_saves_to_keep": 4,
        },
        "datasets": [
            {
                "folder_path": str(ds_root / "train" / "target"),
                "control_path": str(ds_root / "train" / "control"),
                "caption_ext": "txt",
                "caption_dropout_rate": 0.05,
                "shuffle_tokens": False,
                "cache_latents_to_disk": True,
                "resolution": [resolution],
            }
        ],
        "train": {
            "batch_size": int(cfg_preset["batch_size"]),
            "steps": final_steps,
            "gradient_accumulation": int(cfg_preset["grad_accum"]),
            "train_unet": True,
            "train_text_encoder": False,
            "unload_text_encoder": False,
            "cache_text_embeddings": True,
            "gradient_checkpointing": True,
            "noise_scheduler": "flowmatch",
            "timestep_type": "shift",
            "optimizer": "adamw8bit",
            "lr": final_lr,
            "dtype": "bf16",
            "skip_first_sample": True,
            "disable_sampling": sampling_disabled,
        },
        "model": model_block,
        "sample": {
            "sampler": "flowmatch",
            "sample_every": final_sample_every,
            "width": resolution,
            "height": resolution,
            "samples": val_samples,
            "neg": "",
            "seed": seed,
            "walk_seed": True,
            "guidance_scale": spec.default_guidance_scale,
            "sample_steps": spec.default_sample_steps,
        },
    }

    return {
        "job": "extension",
        "config": {
            "name": name,
            "process": [process],
        },
        "meta": {
            "name": name,
            "version": "1.0",
        },
    }


def _yaml_scalar(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    return json.dumps(str(value), ensure_ascii=False)


def _dump_yaml_lines(obj: Any, indent: int = 0) -> list[str]:
    prefix = " " * indent
    if isinstance(obj, dict):
        if not obj:
            return [f"{prefix}{{}}"]
        lines: list[str] = []
        for k, v in obj.items():
            if isinstance(v, list) and all(not isinstance(x, (dict, list)) for x in v):
                inline = ", ".join(_yaml_scalar(x) for x in v)
                lines.append(f"{prefix}{k}: [{inline}]")
            elif isinstance(v, (dict, list)) and v:
                lines.append(f"{prefix}{k}:")
                lines.extend(_dump_yaml_lines(v, indent + 2))
            elif isinstance(v, dict):
                lines.append(f"{prefix}{k}: {{}}")
            elif isinstance(v, list):
                lines.append(f"{prefix}{k}: []")
            else:
                lines.append(f"{prefix}{k}: {_yaml_scalar(v)}")
        return lines
    if isinstance(obj, list):
        if not obj:
            return [f"{prefix}[]"]
        lines = []
        for item in obj:
            if isinstance(item, dict) and item:
                sub = _dump_yaml_lines(item, indent + 2)
                lines.append(f"{prefix}- {sub[0].lstrip()}")
                lines.extend(sub[1:])
            elif isinstance(item, (dict, list)):
                lines.append(f"{prefix}-")
                lines.extend(_dump_yaml_lines(item, indent + 2))
            else:
                lines.append(f"{prefix}- {_yaml_scalar(item)}")
        return lines
    return [f"{prefix}{_yaml_scalar(obj)}"]


def dump_yaml(data: dict[str, Any]) -> str:
    """Serialize a nested config dict into clean, deterministic YAML."""
    return "\n".join(_dump_yaml_lines(data)) + "\n"


def write_config(config: dict[str, Any], out_path: str | Path) -> Path:
    """Write config YAML to disk and return the output Path."""
    path = Path(out_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(dump_yaml(config), encoding="utf-8")
    return path


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Generate ostris/ai-toolkit LoRA training YAML config.")
    p.add_argument("--dataset-dir", required=True, help="Root dataset dir with train/{target,control}.")
    p.add_argument("--output-dir", required=True, help="Training output directory.")
    p.add_argument("--out", required=True, help="Destination YAML file path.")
    p.add_argument("--model", default=DEFAULT_MODEL, choices=list(MODEL_SPECS), help="Base model key.")
    p.add_argument("--preset", default="smoke", choices=list(PRESETS), help="Training preset.")
    p.add_argument("--name", default=None, help="Override run name.")
    p.add_argument("--steps", type=int, default=None, help="Override total training steps.")
    p.add_argument("--save-every", type=int, default=None, help="Override checkpoint interval.")
    p.add_argument("--sample-every", type=int, default=None, help="Override sample interval.")
    p.add_argument("--rank", type=int, default=None, help="Override LoRA rank/alpha.")
    p.add_argument("--lr", type=float, default=None, help="Override learning rate.")
    p.add_argument("--resolution", type=int, default=1024, help="Training resolution (default: 1024).")
    p.add_argument("--seed", type=int, default=42, help="Sampling seed.")
    p.add_argument("--disable-sampling", action="store_true", help="Disable in-training sampling.")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    cfg = build_config(
        dataset_dir=args.dataset_dir,
        output_dir=args.output_dir,
        run_name=args.name,
        model=args.model,
        preset=args.preset,
        steps=args.steps,
        save_every=args.save_every,
        sample_every=args.sample_every,
        rank=args.rank,
        lr=args.lr,
        resolution=args.resolution,
        seed=args.seed,
        disable_sampling=True if args.disable_sampling else None,
    )
    out = write_config(cfg, args.out)
    print(f"Wrote ai-toolkit config: {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
