"""Colab entrypoint to unpack dataset, generate ai-toolkit config, train LoRA, and package artifacts."""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tarfile
import threading
import time
from pathlib import Path
from typing import Any

try:
    from scripts.train import make_config
except ModuleNotFoundError:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import make_config  # type: ignore[no-redef]


STEP_RE = re.compile(r"(\d+)\s*/\s*(\d+)")
LOSS_RE = re.compile(r"loss[:=]\s*([0-9]+(?:\.[0-9]+)?(?:e-?\d+)?)", re.IGNORECASE)


def unpack_dataset(tar_path: Path, dest_dir: Path) -> Path:
    """Extract dataset tarball into `dest_dir` and return the directory containing `train/`."""
    if not tar_path.is_file():
        raise FileNotFoundError(f"Dataset tarball not found: {tar_path}")
    dest_dir.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tar_path, "r:*") as tf:
        tf.extractall(dest_dir, filter="data")
    return resolve_dataset_root(dest_dir)


def resolve_dataset_root(root: Path) -> Path:
    """Return `root` if `root/train/target` exists, else check single nested subdirectory."""
    if (root / "train" / "target").is_dir():
        return root
    children = [p for p in root.iterdir() if p.is_dir() and not p.name.startswith(".")]
    for child in children:
        if (child / "train" / "target").is_dir():
            return child
    raise FileNotFoundError(f"Could not locate train/target inside {root}")


def validate_dataset(dataset_dir: Path) -> dict[str, int]:
    """Verify paired train/target and train/control PNGs match by filename."""
    target_dir = dataset_dir / "train" / "target"
    control_dir = dataset_dir / "train" / "control"
    if not target_dir.is_dir() or not control_dir.is_dir():
        raise FileNotFoundError(f"Expected train/target and train/control in {dataset_dir}")

    targets = {p.name for p in target_dir.glob("*.png")}
    controls = {p.name for p in control_dir.glob("*.png")}
    if not targets:
        raise ValueError(f"No PNG files found in {target_dir}")
    if targets != controls:
        missing_ctrl = sorted(targets - controls)[:5]
        missing_tgt = sorted(controls - targets)[:5]
        raise ValueError(
            f"Mismatched train pairs: missing control={missing_ctrl}, missing target={missing_tgt}"
        )

    val_dir = dataset_dir / "val" / "control"
    val_count = len(list(val_dir.glob("*.png"))) if val_dir.is_dir() else 0
    return {"train_pairs": len(targets), "val_inputs": val_count}


def query_gpu_vram_mb() -> int | None:
    """Return current GPU memory used in MB via nvidia-smi, or None if unavailable."""
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            text=True,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
        values = [int(line.strip()) for line in out.splitlines() if line.strip().isdigit()]
        return max(values) if values else None
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def query_gpu_total_vram_gb() -> float | None:
    """Return GPU 0 total VRAM in GiB via nvidia-smi, or None if unavailable."""
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"],
            text=True,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
        values = [int(line.strip()) for line in out.splitlines() if line.strip().isdigit()]
        return (values[0] / 1024.0) if values else None
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def parse_log_stats(log_text: str) -> dict[str, Any]:
    """Extract last observed step and loss values from ai-toolkit stdout logs."""
    losses = [float(m.group(1)) for m in LOSS_RE.finditer(log_text)]
    steps = [int(m.group(1)) for m in STEP_RE.finditer(log_text)]
    return {
        "last_step": steps[-1] if steps else None,
        "first_loss": losses[0] if losses else None,
        "last_loss": losses[-1] if losses else None,
        "loss_samples": len(losses),
    }


def find_lora_checkpoints(output_dir: Path, run_name: str) -> list[Path]:
    """Find generated .safetensors LoRA checkpoints sorted by modification time."""
    run_dir = output_dir / run_name
    search_root = run_dir if run_dir.is_dir() else output_dir
    return sorted(search_root.rglob("*.safetensors"), key=lambda p: p.stat().st_mtime)


def package_artifacts(
    bundle_path: Path,
    *,
    config_path: Path,
    log_path: Path,
    metrics_path: Path,
    lora_files: list[Path],
) -> Path:
    """Pack final LoRA checkpoint(s), config, log, and metrics into a single tar.gz."""
    bundle_path.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(bundle_path, "w:gz") as tf:
        for path in [config_path, log_path, metrics_path]:
            if path.is_file():
                tf.add(path, arcname=path.name)
        if lora_files:
            latest = lora_files[-1]
            tf.add(latest, arcname=f"lora/{latest.name}")
    return bundle_path


def run_training(
    cmd: list[str],
    *,
    cwd: Path,
    log_path: Path,
    poll_interval_sec: float = 2.0,
) -> tuple[int, float, int | None]:
    """Run training subprocess, tee logs to disk, and track peak GPU VRAM."""
    log_path.parent.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
    env.setdefault("HF_HUB_ENABLE_HF_TRANSFER", "1")
    env.setdefault("PYTHONUNBUFFERED", "1")

    peak_vram: list[int] = []
    stop_event = threading.Event()

    def _monitor_vram() -> None:
        while not stop_event.is_set():
            used = query_gpu_vram_mb()
            if used is not None:
                peak_vram.append(used)
            stop_event.wait(poll_interval_sec)

    monitor = threading.Thread(target=_monitor_vram, daemon=True)
    start = time.monotonic()
    monitor.start()
    try:
        with log_path.open("w", encoding="utf-8") as log_fh:
            proc = subprocess.Popen(
                cmd,
                cwd=str(cwd),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
            )
            assert proc.stdout is not None
            for line in proc.stdout:
                sys.stdout.write(line)
                sys.stdout.flush()
                log_fh.write(line)
            return_code = proc.wait()
    finally:
        stop_event.set()
        monitor.join(timeout=3.0)

    elapsed = time.monotonic() - start
    return return_code, elapsed, (max(peak_vram) if peak_vram else None)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Run ostris/ai-toolkit LoRA training on Colab.")
    src = p.add_mutually_exclusive_group(required=True)
    src.add_argument("--dataset-tar", type=Path, help="Uploaded dataset .tar.gz path.")
    src.add_argument("--dataset-dir", type=Path, help="Already-unpacked dataset directory.")
    p.add_argument("--work-dir", type=Path, default=Path("/content/work"), help="Working directory.")
    p.add_argument("--output-dir", type=Path, default=Path("/content/output"), help="Training output dir.")
    p.add_argument("--ai-toolkit-dir", type=Path, default=Path("/content/ai-toolkit"), help="ai-toolkit repo dir.")
    p.add_argument("--model", default=make_config.DEFAULT_MODEL, choices=list(make_config.MODEL_SPECS))
    p.add_argument("--preset", default="smoke", choices=list(make_config.PRESETS))
    p.add_argument("--name", default=None, help="Override run name.")
    p.add_argument("--steps", type=int, default=None, help="Override total training steps.")
    p.add_argument("--rank", type=int, default=None, help="Override LoRA rank.")
    p.add_argument("--lr", type=float, default=None, help="Override learning rate.")
    p.add_argument("--disable-sampling", action="store_true", help="Disable in-training sampling.")
    p.add_argument("--bundle-out", type=Path, default=None, help="Optional output .tar.gz for artifacts.")
    p.add_argument("--dry-run", action="store_true", help="Prepare config and print command without training.")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    args.work_dir.mkdir(parents=True, exist_ok=True)
    args.output_dir.mkdir(parents=True, exist_ok=True)

    if args.dataset_tar is not None:
        dataset_dir = unpack_dataset(args.dataset_tar, args.work_dir / "dataset")
    else:
        dataset_dir = resolve_dataset_root(args.dataset_dir)

    counts = validate_dataset(dataset_dir)
    cfg = make_config.build_config(
        dataset_dir=dataset_dir,
        output_dir=args.output_dir,
        run_name=args.name,
        model=args.model,
        preset=args.preset,
        steps=args.steps,
        rank=args.rank,
        lr=args.lr,
        disable_sampling=True if args.disable_sampling else None,
    )
    if not args.dry_run:
        total_gb = query_gpu_total_vram_gb()
        if total_gb is not None and total_gb >= 32.0:
            proc = cfg["config"]["process"][0]
            proc["model"]["low_vram"] = False
            print(f"Detected {total_gb:.1f} GB GPU: low_vram=False", flush=True)
    run_name = str(cfg["config"]["name"])
    target_steps = int(cfg["config"]["process"][0]["train"]["steps"])
    config_path = make_config.write_config(cfg, args.work_dir / "config.yaml")

    run_py = args.ai_toolkit_dir / "run.py"
    cmd = [sys.executable, str(run_py), str(config_path)]
    log_path = args.output_dir / "train.log"
    metrics_path = args.output_dir / "metrics.json"

    if args.dry_run:
        metrics = {
            "dry_run": True,
            "run_name": run_name,
            "model": args.model,
            "preset": args.preset,
            "steps": target_steps,
            "dataset": counts,
            "config_path": str(config_path),
            "command": cmd,
        }
        metrics_path.write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8")
        print(f"[dry-run] dataset={counts} config={config_path}")
        print(f"[dry-run] cmd={' '.join(cmd)}")
        return 0

    if not run_py.is_file():
        raise FileNotFoundError(f"ai-toolkit run.py not found at {run_py}")

    return_code, elapsed, peak_vram_mb = run_training(cmd, cwd=args.ai_toolkit_dir, log_path=log_path)
    log_text = log_path.read_text(encoding="utf-8", errors="replace") if log_path.is_file() else ""
    log_stats = parse_log_stats(log_text)
    lora_files = find_lora_checkpoints(args.output_dir, run_name)
    completed_steps = log_stats["last_step"] or target_steps
    sec_per_step = round(elapsed / completed_steps, 3) if completed_steps > 0 else None

    metrics = {
        "dry_run": False,
        "return_code": return_code,
        "run_name": run_name,
        "model": args.model,
        "preset": args.preset,
        "steps": target_steps,
        "dataset": counts,
        "elapsed_sec": round(elapsed, 2),
        "sec_per_step": sec_per_step,
        "peak_vram_mb": peak_vram_mb,
        "log_stats": log_stats,
        "lora_path": str(lora_files[-1]) if lora_files else None,
        "config_path": str(config_path),
        "log_path": str(log_path),
    }
    metrics_path.write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8")
    print(f"Training finished rc={return_code} elapsed={elapsed:.1f}s peak_vram_mb={peak_vram_mb}")

    if args.bundle_out is not None and return_code == 0:
        bundle = package_artifacts(
            args.bundle_out,
            config_path=config_path,
            log_path=log_path,
            metrics_path=metrics_path,
            lora_files=lora_files,
        )
        print(f"Packaged training artifacts: {bundle}")

    return return_code


if __name__ == "__main__":
    raise SystemExit(main())
