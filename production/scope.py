"""Frozen geographic scope shared by coverage, review and RGB publication."""
import hashlib
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageChops


from .image_assets import open_image

BACKGROUND_RGB = (238, 235, 226)
SCOPE_KEYS = ("coverageMask", "coverageMaskSha256")


def binary_image(image, size, label):
    if image.size != size or image.mode not in ("1", "L"):
        raise ValueError(f"{label}尺寸须匹配场景，且必须为黑白二值图")
    image = image.convert("L")
    if any(image.histogram()[1:255]):
        raise ValueError(f"{label}必须为黑白二值图")
    return image


class Scope:
    def __init__(self, mask, source=None, sha256=None, source_bytes=None):
        self.mask, self.source, self.sha256 = mask, source, sha256
        self.source_bytes = source_bytes
        self.pixels = mask.histogram()[255]

    def coverage(self, path=None):
        art = 0
        if path is not None and Path(path).exists():
            with open_image(path) as image:
                coverage = binary_image(image, self.mask.size, "美术覆盖图")
            art = ImageChops.darker(self.mask, coverage).histogram()[255]
        return {"scopePixels": self.pixels, "artPixels": art,
                "missingPixels": self.pixels - art, "coverageFraction": art / self.pixels}

    def intersects(self, rect):
        x, y, width, height = rect
        return self.mask.crop((x, y, x + width, y + height)).getbbox() is not None

    def export_image(self, source, output):
        with open_image(source) as image:
            if image.size != self.mask.size:
                raise ValueError("发布母版尺寸与覆盖范围不一致")
            image = image.convert("RGB")
        image.paste(BACKGROUND_RGB, mask=ImageChops.invert(self.mask))
        image.save(output)

    def metadata(self):
        return {"kind": "mask" if self.source else "rectangle",
                "source": self.source, "sha256": self.sha256,
                "width": self.mask.width, "height": self.mask.height,
                "pixels": self.pixels, "background_rgb": list(BACKGROUND_RGB)}


def load_scope(scene_directory, config):
    """Validate the exact frozen source bytes; never infer scope from artwork."""
    size = config["width"], config["height"]
    if any(isinstance(n, bool) or not isinstance(n, int) or n <= 0 for n in size):
        raise ValueError("场景尺寸必须为正整数")
    source, expected = (config.get(key) for key in SCOPE_KEYS)
    if source is None and expected is None:
        return Scope(Image.new("L", size, 255))
    if not isinstance(source, str) or not source or not isinstance(expected, str) or len(expected) != 64:
        raise ValueError("覆盖范围必须同时提供相对路径和 SHA256")
    root = Path(scene_directory).resolve()
    path = Path(source)
    if path.is_absolute() or ".." in path.parts:
        raise ValueError("覆盖范围路径必须位于场景目录内")
    path = (root / path).resolve()
    if not path.is_relative_to(root):
        raise ValueError("覆盖范围路径必须位于场景目录内")
    try:
        data = path.read_bytes()
    except OSError as error:
        raise ValueError("无法读取冻结的覆盖范围") from error
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError("覆盖范围 SHA256 校验失败；不得修改已冻结范围")
    try:
        with open_image(BytesIO(data)) as image:
            mask = binary_image(image, size, "覆盖范围")
    except OSError as error:
        raise ValueError("覆盖范围不是有效图片") from error
    if mask.getbbox() is None:
        raise ValueError("覆盖范围不能为空")
    return Scope(mask, source, expected, data)
