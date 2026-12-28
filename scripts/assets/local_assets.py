"""Inventory or verify local development assets. Stop the API before inventorying."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path

from scripts.assets.policy import category, check_file, check_snapshot, digest, safe_path


def inventory(root):
    root = Path(root).resolve()
    files = []
    for folder in ('data', 'public', 'storage'):
        for parent, directories, names in os.walk(root / folder):
            directories[:] = sorted(d for d in directories if d not in
                                     {'__pycache__', 'studio-pyramids', 'task-locks'})
            for name in sorted(names):
                path = Path(parent) / name
                relative = path.relative_to(root).as_posix()
                if name.endswith(('-wal', '-shm', '.lock')):
                    continue
                if category(relative, path.stat().st_size) == 'git-metadata':
                    continue
                path = safe_path(root, relative)
                sha = digest(path)
                if path.suffix == '.sqlite3':
                    check_snapshot(path, sha)
                files.append({'path': relative, 'bytes': path.stat().st_size, 'sha256': sha})
    return {'schemaVersion': 1, 'storage': 'local',
            'checkedAt': datetime.now(timezone.utc).isoformat(),
            'scope': 'Local assets, including SQLite at this checkpoint; excludes runtime caches.',
            'files': files}


def verify(root, manifest):
    if manifest.get('schemaVersion') != 1 or manifest.get('storage') != 'local':
        raise ValueError('Expected a local asset manifest')
    for item in manifest['files']:
        check_file(safe_path(root, item['path']), item)
    return {'verifiedFiles': len(manifest['files']),
            'bytes': sum(item['bytes'] for item in manifest['files'])}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['inventory', 'verify'])
    parser.add_argument('--root', type=Path, default=Path.cwd())
    parser.add_argument('--manifest', type=Path, required=True)
    args = parser.parse_args()
    if args.command == 'inventory':
        manifest = inventory(args.root)
        args.manifest.parent.mkdir(parents=True, exist_ok=True)
        args.manifest.write_text(json.dumps(manifest, separators=(',', ':'))+'\n')
        print(json.dumps({'assetPaths': len(manifest['files']), 'manifest': str(args.manifest)}))
    else:
        print(json.dumps(verify(args.root, json.loads(args.manifest.read_text()))))
