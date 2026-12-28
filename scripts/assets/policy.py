"""File classification and integrity checks for local development assets."""
import hashlib
from pathlib import Path, PurePosixPath
import sqlite3

BINARY = {'.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff', '.blend', '.bin',
          '.pbf', '.db', '.sqlite3', '.geojson', '.zip', '.gz', '.tar', '.bundle'}


def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def safe_path(root, relative):
    """Reject traversal and symlinks even if a symlink resolves inside root."""
    rel = PurePosixPath(relative)
    if not relative or rel.is_absolute() or '..' in rel.parts or '\\' in relative:
        raise ValueError(f'Unsafe relative path: {relative}')
    root = Path(root).resolve()
    target = root
    for part in rel.parts:
        target = target / part
        if target.is_symlink():
            raise ValueError(f'Symlink not allowed: {relative}')
    if target == root:
        raise ValueError('Expected a file path')
    return target


def reject_secret_path(name):
    path = PurePosixPath(name)
    parts = {p.lower() for p in path.parts}
    base = path.name.lower()
    if (parts & {'.aws', '.ssh', '.wrangler', '.codex', '.git'} or
            base in {'credentials', 'credentials.json', 'service-account.json', 'id_rsa', 'id_ed25519', '.rclone.conf', '.netrc'} or
            (base.startswith('.env') and base not in {'.env.example', '.env.template'}) or
            path.suffix.lower() in {'.pem', '.key', '.p12', '.pfx'}):
        raise ValueError(f'Sensitive configuration excluded from asset manifest: {name}')


def category(path, size=0):
    p = PurePosixPath(path)
    if p.name.endswith(".png.delta.json"):
        return "production-image-recipe"
    if p.suffix.lower() not in BINARY:
        if size > 1024*1024 and p.suffix.lower() in {'.json', '.xml', '.csv', '.ndjson', '.jsonl'}:
            return 'large-data-evidence'
        return 'git-metadata'
    if p.suffix in {'.sqlite3', '.db'}:
        return 'database-snapshot' if p.suffix == '.sqlite3' else 'upstream-database'
    if p.parts[0] == 'storage':
        return 'production-asset-chain'
    if p.parts[0] == 'public':
        return 'derived-public-assets'
    if 'art' in p.parts:
        return 'art-input-output-evidence'
    if 'upstream' in p.parts:
        return 'upstream-archive'
    return 'geographic-reference-assets'


def check_snapshot(path, expected_sha):
    def nonempty_sidecar():
        return any(p.exists() and p.stat().st_size for p in
                   (Path(str(path)+suffix) for suffix in ['-wal', '-journal']))
    if nonempty_sidecar():
        raise ValueError(f'Live database requires a consistent backup first: {path}')
    with sqlite3.connect(path.as_uri()+'?mode=ro&immutable=1', uri=True) as db:
        if db.execute('pragma quick_check').fetchone()[0] != 'ok':
            raise ValueError(f'Invalid snapshot: {path}')
    if nonempty_sidecar() or digest(path) != expected_sha:
        raise ValueError(f'Database changed during inventory: {path}')


def check_file(path, item):
    if not path.is_file() or path.stat().st_size != item['bytes'] or digest(path) != item['sha256']:
        raise ValueError(f'Hash/size mismatch: {path}')
