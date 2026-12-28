import pytest
from PIL import Image

from production.image_assets import open_image
from production.images import checksum
from production.scope import BACKGROUND_RGB, load_scope


def islands():
    mask = Image.new("L", (1024, 1024), 0)
    mask.paste(255, (20, 20, 60, 60))
    mask.paste(0, (40, 40, 50, 50))
    mask.paste(255, (700, 700, 740, 740))
    return mask


def make_config(tmp_path, mask):
    ref = tmp_path / "reference"
    ref.mkdir(parents=True, exist_ok=True)
    path = ref / "scope.png"
    mask.save(path)
    config = {
        "id": "fixture-scene",
        "width": 1024,
        "height": 1024,
        "coverageMask": "reference/scope.png",
        "coverageMaskSha256": checksum(path),
    }
    return config, path


def test_scope_counts_holes_and_disconnected_islands(tmp_path):
    mask = islands()
    config, path = make_config(tmp_path, mask)
    scope = load_scope(tmp_path, config)
    assert scope.pixels == 3100
    assert scope.coverage(None) == {
        "scopePixels": 3100,
        "artPixels": 0,
        "missingPixels": 3100,
        "coverageFraction": 0,
    }
    assert scope.coverage(path)["coverageFraction"] == 1
    assert not scope.intersects([40, 40, 10, 10])
    assert scope.intersects([739, 739, 1, 1])
    assert not scope.intersects([740, 740, 1, 1])


def test_scope_export_image_blanks_outside_and_holes(tmp_path):
    mask = islands()
    config, _ = make_config(tmp_path, mask)
    scope = load_scope(tmp_path, config)
    master = tmp_path / "master.png"
    Image.new("RGB", (1024, 1024), (160, 40, 60)).save(master)
    exported = tmp_path / "export.png"
    scope.export_image(master, exported)
    with open_image(exported) as image:
        assert image.mode == "RGB"
        assert image.getpixel((0, 0)) == BACKGROUND_RGB
        assert image.getpixel((45, 45)) == BACKGROUND_RGB
        assert image.getpixel((30, 30)) == (160, 40, 60)
        assert image.getpixel((710, 710)) == (160, 40, 60)


@pytest.mark.parametrize("failure", ["empty", "gray", "size", "rgb", "sha", "path"])
def test_invalid_scope_rejected(tmp_path, failure):
    mask = islands()
    if failure == "empty":
        mask.paste(0, (0, 0, 1024, 1024))
    elif failure == "gray":
        mask.putpixel((5, 5), 128)
    elif failure == "size":
        mask = mask.crop((0, 0, 1000, 1000))
    elif failure == "rgb":
        mask = mask.convert("RGB")
    config, _ = make_config(tmp_path, mask)
    if failure == "sha":
        config["coverageMaskSha256"] = "0" * 64
    elif failure == "path":
        config["coverageMask"] = "../scope.png"
    with pytest.raises(ValueError, match="覆盖范围"):
        load_scope(tmp_path, config)
