import shutil

import pytest
from PIL import Image

from production.image_assets import open_image
from production.images import checksum
from production.releases import export_pyramid, validate_release

pytestmark = pytest.mark.skipif(not shutil.which("vips"), reason="libvips CLI unavailable")


def tile_hashes(root):
    return {str(path.relative_to(root)): checksum(path)
            for path in sorted(root.rglob("*.png"))}


def test_vips_deterministic_export_and_tile_geometry(tmp_path):
    source = tmp_path / "pattern.png"
    image = Image.new("RGB", (1024, 1024))
    image.putdata([(x % 256, y % 256, (x + y) % 256) for y in range(1024) for x in range(1024)])
    image.save(source)
    first, second = tmp_path / "first" / "map", tmp_path / "second" / "map"
    stats = export_pyramid(source, first, engine="vips")
    export_pyramid(source, second, engine="vips")
    assert stats["engine"] == "libvips"
    validate_release(first.parent, {"width": 1024, "height": 1024})
    assert tile_hashes(first.with_name("map_files")) == tile_hashes(second.with_name("map_files"))
    with open_image(first.with_name("map_files") / "10" / "1_2.png") as tile:
        assert tile.tobytes() == image.crop((256, 512, 512, 768)).tobytes()


def test_pillow_export_and_incremental_reuse(tmp_path):
    source = tmp_path / "pattern.png"
    image = Image.new("RGB", (512, 512), (40, 80, 120))
    image.save(source)
    first = tmp_path / "first" / "map"
    stats1 = export_pyramid(source, first, engine="pillow")
    assert stats1["engine"] == "pillow-box"
    validate_release(first.parent, {"width": 512, "height": 512})

    image.paste((200, 10, 10), (10, 10, 30, 30))
    source2 = tmp_path / "pattern2.png"
    image.save(source2)
    second = tmp_path / "second" / "map"
    stats2 = export_pyramid(source2, second, previous=first.with_name("map_files"),
                            changed_rect=[10, 10, 20, 20], engine="pillow")
    assert stats2["reused"] > 0
    validate_release(second.parent, {"width": 512, "height": 512})
