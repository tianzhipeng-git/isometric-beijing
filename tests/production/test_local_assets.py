import json
import subprocess

import pytest

from scripts.assets.audit_git_separation import audit_index
from scripts.assets.local_assets import inventory, verify


def test_local_inventory_detects_corruption_and_skips_cache(tmp_path):
    (tmp_path / 'data/raw').mkdir(parents=True)
    (tmp_path / 'data/raw/osm.json').write_text('x' * (1024 * 1024 + 1))
    (tmp_path / 'data/scene.json').write_text('{}')
    (tmp_path / 'data/scenes/sample/validation').mkdir(parents=True)
    (tmp_path / 'data/scenes/sample/validation/evidence.png').write_bytes(b'evidence')
    cache = tmp_path / 'storage/studio-pyramids'
    cache.mkdir(parents=True)
    (cache / 'tile.png').write_bytes(b'cached')
    plan = inventory(tmp_path)
    assert [item['path'] for item in plan['files']] == ['data/raw/osm.json', 'data/scenes/sample/validation/evidence.png']
    assert verify(tmp_path, plan)['verifiedFiles'] == 2
    (tmp_path / 'data/raw/osm.json').write_text('corrupt')
    with pytest.raises(ValueError, match='Hash/size'):
        verify(tmp_path, plan)


def test_index_audit_checks_staged_large_json_not_worktree(tmp_path):
    def git(*args):
        subprocess.run(['git', *args], cwd=tmp_path, check=True, capture_output=True)
    git('init')
    (tmp_path / 'large.json').write_text(json.dumps({'raw': 'x' * (1024 * 1024)}))
    git('add', 'large.json')
    (tmp_path / 'large.json').write_text('{}')
    with pytest.raises(ValueError, match='Local asset'):
        audit_index(tmp_path)
    git('add', 'large.json')
    assert audit_index(tmp_path)['localAssetsAndLfsPointersExcluded']


def test_inventory_contains_delta_recipe_patch_and_checkpoint(tmp_path):
    from PIL import Image
    from production.image_assets import checksum, save_version, descriptor
    folder = tmp_path / 'storage/versions'
    folder.mkdir(parents=True)
    base, target = folder / 'base.png', folder / 'next.png'
    image = Image.new('RGB', (8, 8), 'white')
    image.save(base)
    image.putpixel((1, 1), (0, 0, 0))
    save_version(image, target, base, checksum(base), [1, 1, 1, 1])
    plan = inventory(tmp_path)
    names = {item['path'] for item in plan['files']}
    assert names == {'storage/versions/base.png', 'storage/versions/next.patch.png',
                     'storage/versions/next.png.delta.json'}
    descriptor(target).unlink()
    with pytest.raises(ValueError, match='Hash/size'):
        verify(tmp_path, plan)
