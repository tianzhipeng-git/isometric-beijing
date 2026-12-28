"""Unit tests for scripts/train/{make_config,colab_train,colab_infer}.py."""
from __future__ import annotations

import json
import tarfile
from pathlib import Path

import pytest
from PIL import Image

from scripts.train import colab_infer, colab_train, make_config


def _make_png(path: Path, color: tuple[int, int, int] = (40, 120, 180), size: int = 64) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (size, size), color).save(path, format="PNG")


def _make_fake_dataset(root: Path, n_train: int = 3, n_val: int = 4) -> Path:
    for idx in range(n_train):
        stem = f"c0{idx + 1}_full"
        _make_png(root / "train" / "target" / f"{stem}.png", (20 + idx * 30, 140, 90))
        (root / "train" / "target" / f"{stem}.txt").write_text(
            f"pixel art beijing tile {idx}", encoding="utf-8"
        )
        _make_png(root / "train" / "control" / f"{stem}.png", (100, 100, 100))
    for idx in range(n_val):
        stem = f"v0{idx + 1}-val"
        _make_png(root / "val" / "control" / f"{stem}.png", (60, 160, 200))
        (root / "val" / "control" / f"{stem}.txt").write_text(
            f"val prompt {idx + 1}", encoding="utf-8"
        )
    return root


# --- make_config.py ---


def test_make_config_smoke_and_full_presets(tmp_path: Path) -> None:
    ds = _make_fake_dataset(tmp_path / "ds")
    smoke = make_config.build_config(ds, tmp_path / "out", preset="smoke")
    full = make_config.build_config(ds, tmp_path / "out", preset="full")

    s_proc = smoke["config"]["process"][0]
    f_proc = full["config"]["process"][0]

    assert smoke["job"] == "extension"
    assert s_proc["train"]["steps"] == 250
    assert f_proc["train"]["steps"] == 3000
    assert s_proc["train"]["dtype"] == "bf16"
    assert s_proc["train"]["gradient_checkpointing"] is True
    assert s_proc["train"]["optimizer"] == "adamw8bit"
    assert s_proc["train"]["timestep_type"] == "shift"
    assert s_proc["train"]["cache_text_embeddings"] is True
    assert s_proc["train"]["unload_text_encoder"] is False
    assert s_proc["network"] == {"type": "lora", "linear": 32, "linear_alpha": 32}

    ds_cfg = s_proc["datasets"][0]
    assert ds_cfg["folder_path"] == str(ds / "train" / "target")
    assert ds_cfg["control_path"] == str(ds / "train" / "control")
    assert ds_cfg["resolution"] == [1024]
    assert ds_cfg["cache_latents_to_disk"] is True

    # Val samples auto-discovered
    assert s_proc["train"]["disable_sampling"] is False
    assert len(s_proc["sample"]["samples"]) == 4


def test_make_config_model_switching(tmp_path: Path) -> None:
    ds = _make_fake_dataset(tmp_path / "ds", n_val=0)
    turbo = make_config.build_config(ds, tmp_path / "out", model="qwen-image-2.1-turbo")
    base = make_config.build_config(ds, tmp_path / "out", model="qwen-image-2.1")
    flux = make_config.build_config(ds, tmp_path / "out", model="flux-3-klein")

    t_model = turbo["config"]["process"][0]["model"]
    b_model = base["config"]["process"][0]["model"]
    f_model = flux["config"]["process"][0]["model"]

    assert t_model["arch"] == "qwen_image_2"
    assert t_model["name_or_path"] == (
        "Comfy-Org/Qwen-Image-2.1/diffusion_models/qwen_image_2.1_turbo_int8_convrot.safetensors"
    )
    assert t_model["assistant_lora_path"] == (
        "ostris/qwen_image_2_turbo_training_adapter/qwen_image_2_turbo_training_adapter_v1.safetensors"
    )
    assert t_model["qtype"] == "convrot8"
    assert t_model["qtype_te"] == "convrot8"
    assert t_model["model_kwargs"] == {"turbo": True, "rgba": False}

    # Inference model block omits assistant training adapter
    infer_model = make_config.build_model_block("qwen-image-2.1-turbo", include_assistant=False)
    assert "assistant_lora_path" not in infer_model

    assert b_model["arch"] == "qwen_image_2"
    assert b_model["model_kwargs"] == {"turbo": False, "rgba": False}
    assert "assistant_lora_path" not in b_model

    assert f_model["arch"] == "flux3"
    assert f_model["name_or_path"] == "black-forest-labs/flux-3-image-klein-base"
    assert f_model["model_kwargs"] == {"match_target_res": True}
    assert "assistant_lora_path" not in f_model
    assert turbo["config"]["process"][0]["train"]["disable_sampling"] is True


def test_make_config_cli_writes_yaml(tmp_path: Path) -> None:
    ds = _make_fake_dataset(tmp_path / "ds")
    out_yaml = tmp_path / "cfg" / "train.yaml"
    rc = make_config.main(
        [
            "--dataset-dir",
            str(ds),
            "--output-dir",
            str(tmp_path / "out"),
            "--out",
            str(out_yaml),
            "--preset",
            "smoke",
            "--steps",
            "200",
        ]
    )
    assert rc == 0
    text = out_yaml.read_text(encoding="utf-8")
    assert "job: \"extension\"" in text
    assert "resolution: [1024]" in text
    assert "gradient_checkpointing: true" in text
    assert "cache_latents_to_disk: true" in text
    assert "steps: 200" in text


# --- colab_train.py ---


def test_colab_train_unpack_and_dry_run(tmp_path: Path) -> None:
    ds = _make_fake_dataset(tmp_path / "src_ds")
    tar_path = tmp_path / "dataset.tar.gz"
    with tarfile.open(tar_path, "w:gz") as tf:
        tf.add(ds, arcname="dataset")

    work_dir = tmp_path / "work"
    out_dir = tmp_path / "out"
    rc = colab_train.main(
        [
            "--dataset-tar",
            str(tar_path),
            "--work-dir",
            str(work_dir),
            "--output-dir",
            str(out_dir),
            "--preset",
            "smoke",
            "--dry-run",
        ]
    )
    assert rc == 0
    assert (work_dir / "config.yaml").is_file()
    metrics = json.loads((out_dir / "metrics.json").read_text(encoding="utf-8"))
    assert metrics["dry_run"] is True
    assert metrics["dataset"] == {"train_pairs": 3, "val_inputs": 4}
    assert metrics["steps"] == 250


def test_colab_train_validate_dataset_detects_mismatch(tmp_path: Path) -> None:
    ds = _make_fake_dataset(tmp_path / "bad_ds", n_train=2)
    (ds / "train" / "control" / "c02_full.png").unlink()
    with pytest.raises(ValueError, match="Mismatched train pairs"):
        colab_train.validate_dataset(ds)


def test_colab_train_parse_log_and_package(tmp_path: Path) -> None:
    sample_log = (
        "step 10/250 loss: 0.4123\n"
        "step 125/250 loss=0.2015\n"
        "step 250/250 loss: 0.1180\n"
    )
    stats = colab_train.parse_log_stats(sample_log)
    assert stats["last_step"] == 250
    assert stats["first_loss"] == pytest.approx(0.4123)
    assert stats["last_loss"] == pytest.approx(0.1180)
    assert stats["loss_samples"] == 3

    cfg = tmp_path / "config.yaml"
    log = tmp_path / "train.log"
    met = tmp_path / "metrics.json"
    lora = tmp_path / "beijing_lora.safetensors"
    for p, content in [(cfg, "job: extension\n"), (log, sample_log), (met, "{}\n")]:
        p.write_text(content, encoding="utf-8")
    lora.write_bytes(b"FAKE_SAFETENSORS_BYTES")

    bundle = colab_train.package_artifacts(
        tmp_path / "bundle.tar.gz",
        config_path=cfg,
        log_path=log,
        metrics_path=met,
        lora_files=[lora],
    )
    with tarfile.open(bundle, "r:gz") as tf:
        names = set(tf.getnames())
    assert {"config.yaml", "train.log", "metrics.json", "lora/beijing_lora.safetensors"} == names


# --- colab_infer.py ---


def test_colab_infer_dry_run_and_contact_sheet(tmp_path: Path) -> None:
    ds = _make_fake_dataset(tmp_path / "ds", n_train=1, n_val=4)
    lora = tmp_path / "model.safetensors"
    lora.write_bytes(b"FAKE_LORA")
    out_dir = tmp_path / "infer_out"

    rc = colab_infer.main(
        [
            "--val-dir",
            str(ds / "val"),
            "--lora",
            str(lora),
            "--out-dir",
            str(out_dir),
            "--dry-run",
        ]
    )
    assert rc == 0
    metrics = json.loads((out_dir / "infer_metrics.json").read_text(encoding="utf-8"))
    assert metrics["dry_run"] is True
    assert len(metrics["samples"]) == 4

    # Build contact sheet from synthetic 1024x1024 pairs
    pairs: list[tuple[str, Path, Path]] = []
    for idx in range(1, 5):
        sid = f"v0{idx}"
        ctrl = tmp_path / f"{sid}_ctrl.png"
        out_im = tmp_path / f"{sid}_out.png"
        _make_png(ctrl, (40, 120, 200), size=128)
        _make_png(out_im, (210, 160, 70), size=128)
        pairs.append((sid, ctrl, out_im))

    sheet_path = colab_infer.build_contact_sheet(
        pairs, out_dir / "contact_sheet.png", thumb_size=128, pad=10, header_h=24
    )
    with Image.open(sheet_path) as im:
        assert im.mode == "RGB"
        assert im.size == (10 + 2 * (128 + 10), 10 + 4 * (128 + 24 + 10))


def test_colab_infer_model_kwargs_and_lora_attach() -> None:
    kwargs = colab_infer.build_inference_model_kwargs("qwen-image-2.1-turbo")
    assert kwargs["dtype"] == "bf16"
    assert "assistant_lora_path" not in kwargs

    class FakeTransformer:
        def modules(self):
            return [self]

    class FakeSD:
        is_flux = False
        is_transformer = True
        target_lora_modules = ["QwenImage21Transformer2DModel"]
        text_encoder = ["te"]
        unet = None
        torch_dtype = "bf16"
        network = None

        def __init__(self) -> None:
            self._model = FakeTransformer()

        def get_model_to_train(self):
            return self._model

    class FakeNetworkConfig:
        def __init__(self, **kw) -> None:
            self.type = kw["type"]
            self.linear = kw["linear"]
            self.linear_alpha = kw["linear_alpha"]

    class FakeModelCfg:
        quantize = True
        layer_offloading = False

    captured: dict = {}

    class FakeLoRA:
        def __init__(self, **kw) -> None:
            captured["init"] = kw
            self.unet_loras = ["m0"]
            self.can_merge_in = True
            self.is_active = False
            self.eval_called = False
            self.updated_mult = False

        def apply_to(self, te, unet, *, apply_text_encoder, apply_unet) -> None:
            captured["apply_to"] = (te, unet, apply_text_encoder, apply_unet)

        def force_to(self, device, *, dtype) -> None:
            captured["force_to"] = (device, dtype)

        def load_weights(self, sd_weights) -> None:
            captured["loaded"] = sd_weights

        def _update_torch_multiplier(self) -> None:
            self.updated_mult = True

        def eval(self) -> None:
            self.eval_called = True

    sd = FakeSD()
    net = colab_infer.attach_lora_network(
        sd,
        model_cfg=FakeModelCfg(),
        state_dict={"diffusion_model.blocks.0.lora_A.weight": "w"},
        lora_rank=32,
        lora_scale=0.85,
        device="cuda",
        network_cls=FakeLoRA,
        network_config_cls=FakeNetworkConfig,
    )
    assert sd.network is net
    assert captured["init"]["unet"] is sd.get_model_to_train()
    assert captured["init"]["base_model"] is sd
    assert captured["init"]["is_transformer"] is True
    assert captured["init"]["target_lin_modules"] == ["QwenImage21Transformer2DModel"]
    assert captured["force_to"] == ("cuda", "bf16")
    assert net.can_merge_in is False
    assert net.is_active is True
    assert net.eval_called is True
    assert net.updated_mult is True

    class EmptyLoRA(FakeLoRA):
        def __init__(self, **kw) -> None:
            super().__init__(**kw)
            self.unet_loras = []

    with pytest.raises(RuntimeError, match="matched 0 target modules"):
        colab_infer.attach_lora_network(
            sd,
            model_cfg=FakeModelCfg(),
            state_dict={},
            lora_rank=32,
            lora_scale=1.0,
            device="cuda",
            network_cls=EmptyLoRA,
            network_config_cls=FakeNetworkConfig,
        )
