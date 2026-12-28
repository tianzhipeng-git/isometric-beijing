import hashlib
import json
import shutil

import pytest
from PIL import Image

from production.image_assets import (alias, checksum, depth, descriptor, materialized,
                                     open_image, png_bytes, read_bytes, save_version)
from scripts.assets.policy import category


def test_delta_chain_branch_alias_and_move(tmp_path):
    root = tmp_path / 'source'
    root.mkdir()
    base = root / 'base.png'
    image = Image.new('RGB', (24, 24), 'white')
    image.save(base)
    versions = [base]
    expected = {}
    for number in range(18):
        target = root / f'{number}.png'
        image.putpixel((number, number), (number, 50, 60))
        data = png_bytes(image)
        save_version(image, target, versions[-1], checksum(versions[-1]), [number, number, 1, 1])
        assert read_bytes(target) == data
        assert depth(target) <= 15
        expected[target.name] = data
        versions.append(target)
    assert versions[16].is_file()
    branch = root / 'branch.png'
    with open_image(versions[2]) as pixels:
        pixels.putpixel((20, 20), (100, 0, 0))
        expected[branch.name] = png_bytes(pixels)
        save_version(pixels, branch, versions[2], checksum(versions[2]), [20, 20, 1, 1])
    alias(branch, root / 'master.png', checksum(branch))
    expected['master.png'] = expected[branch.name]
    moved = tmp_path / 'moved'
    shutil.move(root, moved)
    for name, data in expected.items():
        assert read_bytes(moved / name) == data
    with materialized(moved / 'master.png') as actual:
        assert actual.read_bytes() == expected['master.png']
    assert not actual.exists()


def test_corruption_and_encoder_mismatch_preserve_original(tmp_path):
    base, target = tmp_path / 'base.png', tmp_path / 'target.png'
    image = Image.new('RGB', (8, 8), 'white')
    image.save(base)
    image.putpixel((2, 2), (0, 0, 0))
    image.save(target)
    original = target.read_bytes()
    with pytest.raises(ValueError, match='encoder'):
        save_version(image, target, base, checksum(base), [2, 2, 1, 1], expected_sha='wrong')
    assert target.read_bytes() == original
    save_version(image, target, base, checksum(base), [2, 2, 1, 1],
                 expected_sha=hashlib.sha256(original).hexdigest())
    patch = tmp_path / json.loads(descriptor(target).read_text())['patch']
    patch.write_bytes(b'corrupted')
    with pytest.raises(ValueError, match='patch checksum'):
        read_bytes(target)
    assert category(str(descriptor(target))) == 'production-image-recipe'


def test_alias_cycle_rejected(tmp_path):
    a, b = tmp_path / 'a.png', tmp_path / 'b.png'
    alias(a, b, 'same')
    alias(b, a, 'same')
    with pytest.raises(ValueError, match='cycle'):
        read_bytes(a)


def test_migration_preserves_current(tmp_path):
    from production.db import Database
    from scripts.assets.compact_storage import compact_database
    db = Database(tmp_path / 'production.sqlite3')
    v0 = tmp_path / 'v0.png'
    v1 = tmp_path / 'v1.png'
    v2 = tmp_path / 'v2.png'
    img0 = Image.new('RGB', (16, 16), 'white')
    img0.save(v0)
    img1 = img0.copy()
    img1.paste('red', (0, 0, 4, 4))
    img1.save(v1)
    img2 = img1.copy()
    img2.paste('blue', (4, 4, 8, 8))
    img2.save(v2)
    with db.connect() as conn:
        conn.execute("INSERT INTO scenes VALUES('s1', '{}', 'v1')")
        conn.execute("INSERT INTO versions VALUES('v0', NULL, NULL, 'reference', ?, ?, '2026-01-01', '', NULL)", (str(v0), checksum(v0)))
        conn.execute("INSERT INTO versions VALUES('v1', 'v0', NULL, 'approved', ?, ?, '2026-01-02', '', '[0,0,4,4]')", (str(v1), checksum(v1)))
        conn.execute("INSERT INTO versions VALUES('v2', 'v1', NULL, 'pending', ?, ?, '2026-01-03', '', '[4,4,4,4]')", (str(v2), checksum(v2)))
    original = v1.read_bytes()
    rows = compact_database(db.path)
    assert len(rows) == 3
    assert v1.is_file()  # current version stays directly accessible
    assert read_bytes(v1) == original
    assert read_bytes(v2) == png_bytes(img2)


def test_mode_change_is_a_checkpoint(tmp_path):
    base, target = tmp_path / 'base.png', tmp_path / 'target.png'
    Image.new('RGBA', (4, 4), 'white').save(base)
    image = Image.new('RGB', (4, 4), 'white')
    image.putpixel((1, 1), (0, 0, 0))
    save_version(image, target, base, checksum(base), [1, 1, 1, 1])
    assert target.is_file()
    assert read_bytes(target) == png_bytes(image)


def test_migration_wrong_rectangle_leaves_original(tmp_path):
    from production.db import Database
    from scripts.assets.compact_storage import compact_database
    db = Database(tmp_path / 'production.sqlite3')
    v0, v1 = tmp_path / 'v0.png', tmp_path / 'v1.png'
    img0 = Image.new('RGB', (16, 16), 'white')
    img0.save(v0)
    img1 = img0.copy()
    img1.paste('red', (5, 5, 7, 7))
    img1.save(v1)
    data = v1.read_bytes()
    with db.connect() as conn:
        conn.execute("INSERT INTO scenes VALUES('s1', '{}', 'v0')")
        conn.execute("INSERT INTO versions VALUES('v0', NULL, NULL, 'reference', ?, ?, '2026-01-01', '', NULL)", (str(v0), checksum(v0)))
        conn.execute("INSERT INTO versions VALUES('v1', 'v0', NULL, 'pending', ?, ?, '2026-01-02', '', '[0,0,1,1]')", (str(v1), checksum(v1)))
    with pytest.raises(ValueError, match='outside'):
        compact_database(db.path)
    assert v1.read_bytes() == data


def test_alias_preserves_nonstandard_png_encoding(tmp_path):
    base, target = tmp_path / 'base.png', tmp_path / 'master.png'
    Image.new('RGB', (32, 32), 'red').save(base, compress_level=0)
    alias(base, target, checksum(base))
    assert read_bytes(target) == base.read_bytes()


def test_metadata_requires_checkpoint(tmp_path):
    from PIL.PngImagePlugin import PngInfo
    base, target = tmp_path / 'base.png', tmp_path / 'target.png'
    metadata = PngInfo()
    metadata.add_text('source', 'frozen reference')
    Image.new('RGB', (4, 4), 'white').save(base, pnginfo=metadata)
    image = Image.new('RGB', (4, 4), 'red')
    save_version(image, target, base, checksum(base), [0, 0, 1, 1])
    assert target.is_file()
