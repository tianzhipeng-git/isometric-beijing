"""Standalone tests for scripts/art/generate_art.py (decoupled from sample_art)."""
import base64
import json
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from production.image_assets import checksum, open_image
from scripts.art import generate_art

SCENE, CANDIDATE = "fixture-scene", "candidate-002"


def png(size, color):
    output = BytesIO()
    Image.new("RGB", size, color).save(output, format="PNG")
    return output.getvalue()


def reply(png_bytes, model="codex/gpt-image-1"):
    return {
        "data": [{"b64_json": base64.b64encode(png_bytes).decode(), "mime_type": "image/png"}],
        "model": model,
        "usage": {"input_tokens": 10, "output_tokens": 20, "total_tokens": 30},
    }


@pytest.fixture
def prepared(tmp_path, monkeypatch):
    for key in ("MAGPIE_API_KEY", "MAGPIE_API", "MAGPIE_IMAGE_MODEL"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(generate_art, "ROOT", tmp_path)
    data = tmp_path / "data/scenes" / SCENE
    folder = data / "art" / CANDIDATE
    folder.mkdir(parents=True)
    scene_path = data / "scene.json"
    scene_path.write_text(json.dumps({"id": SCENE, "name": "Fixture", "width": 32, "height": 32}))
    prompt_path = folder / "prompt.txt"
    prompt_path.write_text("Pixel art fixture; keep input 1 exactly.")
    ref_path = folder / "input-1.png"
    ref_path.write_bytes(png((32, 32), (30, 40, 50)))
    template_path = folder / "input-template.png"
    template_path.write_bytes(png((32, 32), (30, 40, 50)))
    record = {
        "sceneId": SCENE,
        "candidate": CANDIDATE,
        "status": "queued",
        "taskId": "task-fixture",
        "rect": [16, 16, 8, 8],
        "window": [0, 0, 32, 32],
        "sceneSha256": checksum(scene_path),
        "promptSha256": checksum(prompt_path),
        "inputTemplateSha256": checksum(template_path),
        "referencedImages": [{"file": "input-1.png", "sha256": checksum(ref_path)}],
    }
    (folder / "record.json").write_text(json.dumps(record, indent=2))
    return folder


def arguments(**changes):
    values = dict(
        scene=SCENE,
        candidate=CANDIDATE,
        api="http://127.0.0.1:1",
        model="gpt-image-1",
        quality="high",
        image=[],
        mask=None,
        timeout=30,
        dry_run=False,
    )
    values.update(changes)
    return SimpleNamespace(**values)


def test_dry_run_sends_nothing_and_writes_nothing(prepared, monkeypatch):
    before = {p.relative_to(prepared): p.read_bytes() for p in prepared.rglob("*") if p.is_file()}
    monkeypatch.setattr(generate_art, "post_edit", lambda *a, **k: pytest.fail("dry run must not call"))
    generate_art.generate(arguments(dry_run=True), prepared)
    after = {p.relative_to(prepared): p.read_bytes() for p in prepared.rglob("*") if p.is_file()}
    assert after == before
    assert not (prepared / generate_art.GENERATION).exists()
    assert not (prepared / generate_art.OUTPUT).exists()


def test_sends_frozen_references_and_writes_generation_record(prepared, monkeypatch):
    seen = {}

    def capture(api, fields, parts, timeout, key=None):
        seen["request"] = json.loads((prepared / generate_art.REQUEST).read_text())
        seen["fields"], seen["parts"], seen["key"] = fields, parts, key
        return reply(png((32, 32), (90, 100, 110)))

    monkeypatch.setattr(generate_art, "post_edit", capture)
    generate_art.generate(arguments(), prepared)
    assert [Path(name).name for _, name, _ in seen["parts"]] == ["input-1.png"]
    assert seen["request"]["status"] == "in-flight"
    gen = json.loads((prepared / generate_art.GENERATION).read_text())
    assert gen["servedModel"] == "codex/gpt-image-1"
    assert gen["nativeSize"] == [32, 32]
    with open_image(prepared / generate_art.OUTPUT) as img:
        assert img.getpixel((0, 0)) == (90, 100, 110)
    req = json.loads((prepared / generate_art.REQUEST).read_text())
    assert req["status"] == "completed"


def test_aspect_ratio_mismatch_rejects_without_writing_output(prepared, monkeypatch):
    monkeypatch.setattr(generate_art, "post_edit", lambda *a, **k: reply(png((64, 32), (1, 2, 3))))
    with pytest.raises(ValueError, match="Aspect ratio"):
        generate_art.generate(arguments(), prepared)
    assert not (prepared / generate_art.OUTPUT).exists()
    assert (prepared / generate_art.REQUEST).exists()


def test_existing_request_marker_blocks_duplicate_charge(prepared, monkeypatch):
    (prepared / generate_art.REQUEST).write_text(json.dumps({"status": "in-flight"}))
    monkeypatch.setattr(generate_art, "post_edit", lambda *a, **k: pytest.fail("must not retry automatically"))
    with pytest.raises(ValueError, match="already has a recorded generation request"):
        generate_art.generate(arguments(), prepared)


def test_tampered_prompt_rejected(prepared, monkeypatch):
    (prepared / "prompt.txt").write_text("tampered prompt")
    monkeypatch.setattr(generate_art, "post_edit", lambda *a, **k: pytest.fail("must not call"))
    with pytest.raises(ValueError, match="Prompt changed"):
        generate_art.generate(arguments(), prepared)
