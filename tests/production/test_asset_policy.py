from pathlib import Path

import pytest

from scripts.assets.policy import safe_path


def test_snapshot_empty_wal_is_safe_nonempty_wal_blocks(tmp_path):
    import sqlite3
    from scripts.assets.policy import check_snapshot, digest
    path = tmp_path/'archive.sqlite3'
    with sqlite3.connect(path) as db:
        db.execute('create table evidence (id integer)')
    wal = Path(str(path)+'-wal')
    wal.write_bytes(b'')
    check_snapshot(path, digest(path))
    wal.write_bytes(b'pending writes')
    with pytest.raises(ValueError, match='consistent backup'):
        check_snapshot(path, digest(path))
    assert wal.read_bytes() == b'pending writes'


def test_large_geographic_json_is_not_lightweight_git_metadata():
    from scripts.assets.policy import category
    assert category('data/raw/osm.json', 14_000_000) == 'large-data-evidence'
    assert category('data/art/record.json', 2000) == 'git-metadata'
    assert category('src/app.ts', 10000) == 'git-metadata'


def test_secret_configuration_blocked_before_inventory_or_sync():
    from scripts.assets.policy import reject_secret_path
    for name in ['.env', '.env.production', '.aws/credentials', '.ssh/id_ed25519',
                 'data/private.key', 'data/service-account.json', '.rclone.conf', '.netrc', 'data/.git/config']:
        with pytest.raises(ValueError, match='Sensitive'):
            reject_secret_path(name)
    reject_secret_path('.env.example')
    reject_secret_path('docs/guides/local-development.md')


def test_git_separation_checks_every_new_commit_not_only_tip(tmp_path):
    import subprocess
    from scripts.assets.audit_git_separation import audit
    def git(*args):
        return subprocess.check_output(['git', '-c', 'user.name=test', '-c',
            'user.email=test@example.org', *args], cwd=tmp_path).decode().strip()
    git('init', '-q')
    (tmp_path/'README.md').write_text('baseline')
    git('add', '.')
    git('commit', '-qm', 'base')
    base = git('rev-parse', 'HEAD')
    (tmp_path/'image.png').write_bytes(b'asset')
    git('add', '.')
    git('commit', '-qm', 'bad unpublished ancestor')
    git('rm', 'image.png')
    git('commit', '-qm', 'only remove at tip')
    with pytest.raises(ValueError, match='remains tracked'):
        audit(tmp_path, base)
    git('checkout', '-qb', 'clean', base)
    (tmp_path/'README.md').write_text('metadata only')
    git('add', '.')
    git('commit', '-qm', 'clean')
    assert audit(tmp_path, base)['newCommitTreesHaveNoLocalAssetsOrLfsPointers']


def test_asset_paths_reject_traversal_and_symlinks(tmp_path):
    for name in ["../outside", "/absolute", "a/../../outside", "a\\b"]:
        with pytest.raises(ValueError):
            safe_path(tmp_path, name)
    (tmp_path / "link").symlink_to(tmp_path, target_is_directory=True)
    with pytest.raises(ValueError, match="Symlink"):
        safe_path(tmp_path, "link/file.png")
