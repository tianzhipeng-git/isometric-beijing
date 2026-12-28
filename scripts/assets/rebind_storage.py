"""Rebind database asset paths after moving the project directory; run with API stopped."""
import json
import sqlite3
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
import sys
sys.path.insert(0, str(ROOT))
from production.image_assets import checksum as asset_checksum, exists as asset_exists


def rebind(project):
    project = Path(project).resolve()
    updates = []
    databases = sorted((project / "storage").rglob("production.sqlite3"))
    if not databases:
        raise ValueError("没有制作数据库；请先复制完整的 storage、data 和 public 目录")
    # Validate the entire snapshot before changing any database.
    for database in databases:
        storage = database.parent
        relative = storage.relative_to(project / "storage")
        public = project / "public" / relative
        with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as db:
            if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                raise ValueError(f"数据库完整性检查失败：{database}")
            if db.execute("SELECT count(*) FROM tasks WHERE status='running'").fetchone()[0]:
                raise ValueError(f"存在运行中任务，请先停止制作：{database}")
            for table, folder in (("versions", storage / "versions"),
                                  ("reference_photos", storage / "references"),
                                  ("releases", public / "releases")):
                for identifier, old_path in db.execute(f"SELECT id,path FROM {table}"):
                    target = folder / (identifier if table == "releases" else f"{identifier}.png")
                    asset = target / "manifest.json" if table == "releases" else target
                    if not asset_exists(asset):
                        raise ValueError(f"资产缺失，请先补齐本地制作资产链：{asset}")
                    if table == "releases":
                        if json.loads(asset.read_text())["id"] != identifier:
                            raise ValueError(f"发布清单不匹配：{asset}")
                    else:
                        expected = db.execute(f"SELECT sha256 FROM {table} WHERE id=?", (identifier,)).fetchone()[0]
                        actual = asset_checksum(asset)
                        if actual != expected:
                            raise ValueError(f"资产 SHA-256 不匹配：{asset}")
                    if old_path != str(target):
                        updates.append((database, table, identifier, str(target)))
    for database in databases:
        with sqlite3.connect(database) as db:
            for path, table, identifier, target in updates:
                if path == database:
                    db.execute(f"UPDATE {table} SET path=? WHERE id=?", (target, identifier))
            db.commit()
            db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    return {"databases": len(databases), "updatedPaths": len(updates)}


if __name__ == "__main__":
    print(json.dumps(rebind(ROOT), ensure_ascii=False))
