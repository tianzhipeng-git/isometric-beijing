"""SQLite audit trail; image blobs remain immutable filesystem assets."""
import fcntl
import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4


def now():
    return datetime.now(timezone.utc).isoformat()


def uid(prefix):
    return f"{prefix}-{uuid4().hex[:12]}"


@contextmanager
def scene_lock(root):
    """Reject concurrent scene operations through one storage-local lock."""
    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    with (root / "scene.lock").open("a+b") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError("Scene operation is already in progress") from error
        yield


SCHEMA = """
CREATE TABLE IF NOT EXISTS scenes (
 id TEXT PRIMARY KEY, config TEXT NOT NULL, current_version TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS versions (
 id TEXT PRIMARY KEY, parent_id TEXT, task_id TEXT, status TEXT NOT NULL,
 path TEXT NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL,
 notes TEXT NOT NULL DEFAULT '', changed_rect TEXT);
CREATE TABLE IF NOT EXISTS tasks (
 id TEXT PRIMARY KEY, input_version TEXT NOT NULL, rect TEXT NOT NULL,
 window TEXT NOT NULL, status TEXT NOT NULL, prompt TEXT NOT NULL,
 model TEXT NOT NULL, created_at TEXT NOT NULL, error TEXT,
 attempts INTEGER NOT NULL DEFAULT 0, cash_cost REAL, manual_minutes REAL,
 currency TEXT NOT NULL DEFAULT 'CNY');
CREATE TABLE IF NOT EXISTS reviews (
 id TEXT PRIMARY KEY, version_id TEXT NOT NULL, decision TEXT NOT NULL,
 reviewer TEXT NOT NULL, notes TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dependencies (
 id TEXT PRIMARY KEY, version_id TEXT NOT NULL, kind TEXT NOT NULL,
 geometry TEXT NOT NULL, status TEXT NOT NULL, reviewer TEXT, notes TEXT,
 reviewed_at TEXT);
CREATE TABLE IF NOT EXISTS issues (
 id TEXT PRIMARY KEY, version_id TEXT NOT NULL, text TEXT NOT NULL,
 status TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS releases (
 id TEXT PRIMARY KEY, version_id TEXT NOT NULL, path TEXT NOT NULL,
 notes TEXT NOT NULL, created_at TEXT NOT NULL, engine TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reference_photos (
 id TEXT PRIMARY KEY, path TEXT NOT NULL, source_url TEXT NOT NULL,
 captured_at TEXT NOT NULL, usage TEXT NOT NULL, notes TEXT NOT NULL,
 region_id TEXT, sha256 TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, payload TEXT NOT NULL,
 created_at TEXT NOT NULL);
"""


class Database:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / "production.sqlite3"
        self.locks = self.root / "task-locks"
        self.locks.mkdir(exist_ok=True)
        with self.connect() as db:
            db.executescript(SCHEMA)
            for task in db.execute("SELECT id FROM tasks WHERE status='running'").fetchall():
                # Older unowned records cannot establish whether their process is alive.
                if not (self.locks / f"{task['id']}.lock").exists():
                    continue
                try:
                    with self.task_lock(task["id"]):
                        db.execute("UPDATE tasks SET status='failed',error='进程中断；可重试，已审核资产未改变' WHERE id=? AND status='running'",
                                   (task["id"],))
                except ValueError:
                    continue

    @contextmanager
    def task_lock(self, task_id):
        with (self.locks / f"{task_id}.lock").open("a+b") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise ValueError("任务正在其他导入操作中执行") from error
            yield

    @contextmanager
    def connect(self):
        connection = sqlite3.connect(self.path, timeout=30)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA journal_mode=WAL")
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def one(self, table, id):
        with self.connect() as db:
            row = db.execute(f"SELECT * FROM {table} WHERE id=?", (id,)).fetchone()
        if row is None:
            raise ValueError(f"找不到 {table}: {id}")
        return dict(row)

    def all(self, table):
        with self.connect() as db:
            return [dict(row) for row in db.execute(f"SELECT * FROM {table} ORDER BY rowid DESC")]

    def event(self, kind, payload):
        with self.connect() as db:
            db.execute("INSERT INTO events(kind,payload,created_at) VALUES(?,?,?)",
                       (kind, json.dumps(payload, ensure_ascii=False), now()))
