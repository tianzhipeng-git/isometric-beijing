"""Atomic registration of published scene manifests for the static viewer."""
import fcntl
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile


def register_publication(public_dir, scene_id, manifest_url, lock_dir=None):
    """Atomically update public/data/scenes.json with a scene's published manifest."""
    public_dir = Path(public_dir)
    path = public_dir / "data" / "scenes.json"
    if not path.is_file():
        return
    lock_root = Path(lock_dir) if lock_dir else path.parent
    lock_root.mkdir(parents=True, exist_ok=True)
    with (lock_root / "catalog.lock").open("a+b") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        catalog = json.loads(path.read_text())
        entry = next((item for item in catalog["scenes"] if item["id"] == scene_id), None)
        if entry is None:
            raise ValueError(f"发布场景尚未登记到浏览目录: {scene_id}")
        entry["publishedManifestUrl"] = manifest_url
        with NamedTemporaryFile(mode="w", dir=path.parent, prefix=".scenes-", suffix=".json", delete=False) as out:
            temporary = Path(out.name)
            json.dump(catalog, out, ensure_ascii=False, indent=2)
            out.write("\n")
        try:
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)
