"""Unit tests for city-wide seamless 512px-quadrant infill planner and composer."""
from __future__ import annotations

import json
from pathlib import Path

from PIL import Image

from scripts.train import city_infer


def test_plan_infill_schedule_covers_real_city_with_zero_unconditioned_seams():
    manifest = Path("data/city-coarse/manifest.json")
    windows = city_infer.load_window_coords(manifest)
    steps = city_infer.plan_infill_schedule(windows)

    assert len(windows) == 141
    covered = [q for s in steps for q in s.todo_quads]
    assert len(covered) == 141 * 4
    assert len(set(covered)) == 141 * 4
    assert sum(s.unconditioned_seams for s in steps) == 0

    # All masks must be in the trained set (no untrained single-corner masks needed)
    trained = {"full", "br_quadrant", "right_half", "bottom_half", "left_half", "top_half", "l_corner"}
    assert {s.mask_name for s in steps} <= trained


def test_compose_and_stitch_roundtrip(tmp_path: Path):
    windows = [(0, 0), (1, 0), (0, 1), (1, 1)]
    city_dir = tmp_path / "city"
    for col, row in windows:
        wdir = city_dir / "windows" / city_infer.window_id(col, row)
        wdir.mkdir(parents=True)
        Image.new("RGB", (1024, 1024), (10 + col * 40, 20 + row * 40, 100)).save(wdir / "input_guided.png")

    (city_dir / "manifest.json").write_text(
        json.dumps({"windows": [{"col": c, "row": r} for c, r in windows]}),
        encoding="utf-8",
    )

    steps = city_infer.plan_infill_schedule(windows)
    assert sum(s.unconditioned_seams for s in steps) == 0
    assert steps[0].mask_name == "full"

    out_dir = tmp_path / "out"
    quads_dir = out_dir / "quadrants"
    quads_dir.mkdir(parents=True)

    # Simulate step-by-step generation using compose_step_control
    for step in steps:
        ctrl = city_infer.compose_step_control(
            step,
            lambda qx, qy: city_infer.read_sat_quadrant(city_dir, qx, qy),
            lambda qx, qy: Image.open(quads_dir / city_infer.quad_filename(qx, qy)).convert("RGB"),
        )
        assert ctrl.size == (1024, 1024)
        for qx, qy in step.todo_quads:
            dx, dy = qx - step.qx, qy - step.qy
            crop = ctrl.crop((dx * 512, dy * 512, (dx + 1) * 512, (dy + 1) * 512))
            crop.save(quads_dir / city_infer.quad_filename(qx, qy))
        assert city_infer.step_is_done(step, quads_dir)

    mosaic_path = city_infer.stitch_mosaic(quads_dir, windows, out_dir / "mosaic.png")
    with Image.open(mosaic_path) as im:
        assert im.size == (2048, 2048)
        assert im.getpixel((10, 10)) == (10, 20, 100)
        assert im.getpixel((1500, 1500)) == (50, 60, 100)


def test_expand_schedule_from_preexisting_quadrants_and_extract_roundtrip(tmp_path: Path):
    inner = [(0, 0), (1, 0), (0, 1), (1, 1)]
    outer = inner + [(2, 0), (2, 1), (-1, 0), (-1, 1)]
    quads_dir = tmp_path / "quads"
    quads_dir.mkdir()
    for c, r in inner:
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1)):
            qx, qy = 2 * c + dx, 2 * r + dy
            Image.new("RGB", (512, 512), (20, 40, 60)).save(quads_dir / city_infer.quad_filename(qx, qy))

    mosaic = city_infer.stitch_mosaic(quads_dir, inner, tmp_path / "inner.png")
    extracted_dir = tmp_path / "extracted"
    written = city_infer.extract_quadrants_from_mosaic(mosaic, inner, extracted_dir)
    assert written == len(inner) * 4

    existing = city_infer.scan_done_quadrants(extracted_dir)
    steps = city_infer.plan_infill_schedule(outer, initial_done=existing)
    assert sum(s.unconditioned_seams for s in steps) == 0
    assert all(s.mask_name != "full" for s in steps)
    covered = [q for s in steps for q in s.todo_quads]
    assert len(covered) == (len(outer) - len(inner)) * 4
    assert not (set(covered) & existing)


def test_complete_only_load_schedule_and_required_context_quadrants(tmp_path: Path):
    manifest = tmp_path / "manifest.json"
    manifest.write_text(
        json.dumps(
            {
                "scale": "fine",
                "windows": [
                    {"col": 0, "row": 0, "status": "complete"},
                    {"col": 1, "row": 0, "status": "complete"},
                    {"col": 2, "row": 0, "status": "incomplete"},
                ],
            }
        ),
        encoding="utf-8",
    )
    assert city_infer.load_window_coords(manifest, complete_only=True) == [(0, 0), (1, 0)]
    existing = {(0, 0), (1, 0), (0, 1), (1, 1)}
    steps = city_infer.plan_infill_schedule([(0, 0), (1, 0)], initial_done=existing)
    # Only the east boundary quadrants of (0,0) are needed to continue into (1,0)
    ctx = city_infer.required_context_quadrants(steps)
    assert ctx <= existing
    assert (1, 0) in ctx and (1, 1) in ctx
    assert (0, 0) not in ctx and (0, 1) not in ctx

    sched_path = tmp_path / "schedule.json"
    sched_path.write_text(
        json.dumps({"steps": [s.__dict__ for s in steps]}),
        encoding="utf-8",
    )
    assert city_infer.load_schedule(sched_path) == steps
