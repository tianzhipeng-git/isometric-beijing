"""Immutable DZI assets and atomic release pointer changes."""
import json
import math
import os
import shutil
import subprocess
from pathlib import Path

from PIL import Image

from .db import now, uid
from .images import checksum
from .image_assets import open_image, materialized


def intersects(a, b):
    return a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1]


def export_pyramid(image_path, output, previous=None, changed_rect=None, engine="auto"):
    """Export 256px, overlap=0 lossless PNG tiles; return engine and tile counts.

    Pillow uses BOX downsampling for deterministic overview pixels. A previous
    Pillow pyramid reuses unaffected tiles, including all unaffected ancestors.
    libvips is used for fresh exports when available; it uses its mean shrinker.
    """
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with open_image(image_path) as source:
        width, height = source.size
    if engine == "vips" and not shutil.which("vips"):
        raise ValueError("未安装 libvips，无法使用 vips 导出")
    use_vips = engine == "vips" or (engine == "auto" and shutil.which("vips") and previous is None)
    if use_vips:
        with materialized(image_path) as source_path:
            subprocess.run(["vips", "dzsave", str(source_path), str(output), "--tile-size", "256",
                            "--overlap", "0", "--suffix", ".png", "--depth", "onepixel"], check=True,
                           capture_output=True, text=True)
        return {"engine": "libvips", "written": len(list(output.with_name(output.name + "_files").rglob("*.png"))), "reused": 0}
    with open_image(image_path) as source:
        image = source.convert("RGB")
    tile_root = output.with_name(output.name + "_files")
    max_level = math.ceil(math.log2(max(width, height)))
    counts = {"engine": "pillow-box", "written": 0, "reused": 0}
    for level in range(max_level, -1, -1):
        factor = 2 ** (max_level - level)
        size = (math.ceil(width / factor), math.ceil(height / factor))
        scaled = image if size == image.size else image.resize(size, Image.Resampling.BOX)
        level_root = tile_root / str(level)
        level_root.mkdir(parents=True, exist_ok=True)
        changed = None
        if changed_rect:
            x, y, w, h = changed_rect
            # BOX support is bounded; one source-pixel padding covers rounding.
            changed = ((x - 1) / factor, (y - 1) / factor,
                       (x + w + 1) / factor, (y + h + 1) / factor)
        for row in range(math.ceil(size[1] / 256)):
            for col in range(math.ceil(size[0] / 256)):
                box = (col * 256, row * 256, min((col + 1) * 256, size[0]), min((row + 1) * 256, size[1]))
                filename = f"{col}_{row}.png"
                target = level_root / filename
                old = Path(previous) / str(level) / filename if previous else None
                if old and old.exists() and changed and not intersects(box, changed):
                    os.link(old, target)
                    counts["reused"] += 1
                else:
                    scaled.crop(box).save(target)
                    counts["written"] += 1
    output.with_suffix(".dzi").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<Image xmlns="http://schemas.microsoft.com/deepzoom/2008" TileSize="256" Overlap="0" Format="png">'
        f'<Size Width="{width}" Height="{height}"/></Image>\n')
    return counts


def validate_release(folder, manifest):
    folder = Path(folder)
    image_width, image_height = manifest["width"], manifest["height"]
    max_level = math.ceil(math.log2(max(image_width, image_height)))
    for level in range(max_level + 1):
        factor = 2 ** (max_level - level)
        width, height = math.ceil(image_width / factor), math.ceil(image_height / factor)
        for row in range(math.ceil(height / 256)):
            for col in range(math.ceil(width / 256)):
                path = folder / "map_files" / str(level) / f"{col}_{row}.png"
                with open_image(path) as image:
                    if image.size != (min(256, width - col * 256), min(256, height - row * 256)):
                        raise ValueError(f"瓦片尺寸错误：{path}")
                    image.verify()
    if not (folder / "map.dzi").exists():
        raise ValueError("缺少 DZI 入口")


def publish(production, notes="", engine="auto"):
    current = production.current()
    if current["status"] != "approved":
        raise ValueError("只有审核通过的美术版本可以发布")
    if checksum(current["path"]) != current["sha256"]:
        raise ValueError("母版校验失败；磁盘资产已被修改")
    ancestors = []
    cursor = current
    while cursor:
        ancestors.append(cursor["id"])
        cursor = production.db.one("versions", cursor["parent_id"]) if cursor["parent_id"] else None
    with production.db.connect() as db:
        dirty = db.execute("SELECT count(*) FROM dependencies WHERE version_id=? AND status!='approved'", (current["id"],)).fetchone()[0]
        issues = db.execute(f"SELECT count(*) FROM issues WHERE version_id IN ({','.join('?' for _ in ancestors)}) AND status='open'", ancestors).fetchone()[0]
    if dirty or issues:
        raise ValueError(f"发布前须完成 {dirty} 项接缝/交点复验并解决 {issues} 个问题")
    scope = production.scope()
    coverage = scope.coverage(production.root / "versions" / f"{current['id']}-coverage.png")
    if coverage["missingPixels"]:
        raise ValueError("母版仍有未制作的结构参考像素；补齐美术覆盖后再发布")
    identifier = uid("release")
    releases_root = production.public / "releases"
    releases_root.mkdir(parents=True, exist_ok=True)
    staging, destination = releases_root / f".{identifier}.partial", releases_root / identifier
    staging.mkdir()
    previous = next((row for row in production.db.all("releases")
                     if row["version_id"] == current["parent_id"] and row["engine"] == "pillow-box"), None)
    previous_tiles = Path(previous["path"]) / "map_files" if previous else None
    if engine == "vips":
        previous_tiles = None
    try:
        # The master remains immutable; only this separate RGB publication input
        # blanks geographic holes and outlying context outside the frozen scope.
        export_image = staging / "export.png"
        scope.export_image(current["path"], export_image)
        scope_metadata = scope.metadata()
        if scope.source_bytes is not None:
            (staging / "scope-mask.png").write_bytes(scope.source_bytes)
            scope_metadata["mask_url"] = f"{production.public_url}/releases/{identifier}/scope-mask.png"
        if previous:
            old_scope = json.loads((Path(previous["path"]) / "manifest.json").read_text()).get("scope", {})
            # Release-specific mask URLs differ; compare immutable geometry.
            old_scope = {key: value for key, value in old_scope.items() if key != "mask_url"}
            if old_scope != scope.metadata():
                previous_tiles = None
        stats = export_pyramid(export_image, staging / "map", previous_tiles,
                               json.loads(current["changed_rect"]), engine)
        width, height = open_image(current["path"]).size
        config = json.loads(production.scene()["config"])
        manifest = {"id": identifier, "version": current["id"], "status": "approved", "created_at": now(),
                    "dzi_url": f"{production.public_url}/releases/{identifier}/map.dzi", "width": width, "height": height,
                    "scene": config, "source_sha256": current["sha256"], "export": stats,
                    "scope": scope_metadata, "coverage": coverage,
                    "export_image_sha256": checksum(export_image),
                    "regions": [{"id": config["id"], "bounds": [0, 0, width, height],
                                 "precision": "sample", "maxZoom": 2}],
                    "notes": notes}
        (staging / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
        validate_release(staging, manifest)
        checksums = {str(path.relative_to(staging)): checksum(path) for path in sorted(staging.rglob("*")) if path.is_file()}
        (staging / "checksums.json").write_text(json.dumps(checksums, indent=2))
        staging.rename(destination)
        with production.db.connect() as db:
            db.execute("INSERT INTO releases VALUES(?,?,?,?,?,?)",
                       (identifier, current["id"], str(destination), notes, now(), stats["engine"]))
        activate(production, identifier)
        return manifest
    except Exception:
        # Partial exports are never reachable through the active manifest.
        shutil.rmtree(staging, ignore_errors=True)
        raise


def activate(production, release_id):
    release = production.db.one("releases", release_id)
    folder = Path(release["path"])
    manifest = json.loads((folder / "manifest.json").read_text())
    checksums = json.loads((folder / "checksums.json").read_text())
    for relative, expected in checksums.items():
        if checksum(folder / relative) != expected:
            raise ValueError(f"发布资产校验失败：{relative}")
    validate_release(folder, manifest)
    pointer = production.public / "data" / "manifest.json"
    pointer.parent.mkdir(parents=True, exist_ok=True)
    temporary = pointer.with_name(f".{uid('manifest')}.json")
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    os.replace(temporary, pointer)
    production.db.event("activate_release", {"release_id": release_id})
    return manifest
