"""Editing windows and strictly bounded image replacement."""
from io import BytesIO

from PIL import ImageChops
from .image_assets import checksum as asset_checksum, open_image


def checksum(path):
    return asset_checksum(path)


def rectangle(rect, size):
    if len(rect) != 4 or any(isinstance(n, bool) or not isinstance(n, int) for n in rect):
        raise ValueError("修改范围必须是四个整数 [x, y, width, height]")
    x, y, width, height = rect
    if x < 0 or y < 0 or width <= 0 or height <= 0 or x + width > size[0] or y + height > size[1]:
        raise ValueError("修改范围超出母版")
    if width > 1024 or height > 1024:
        raise ValueError("单次编辑范围不能超过 1024×1024")
    return rect


def window_for(rect, size, window=None):
    if window is not None:
        if len(window) != 4 or any(isinstance(n, bool) or not isinstance(n, int) for n in window):
            raise ValueError("编辑窗口必须是四个整数 [x, y, width, height]")
        wx, wy, ww, wh = window
        if wx < 0 or wy < 0 or ww <= 0 or wh <= 0 or wx + ww > size[0] or wy + wh > size[1]:
            raise ValueError("编辑窗口超出母版或尺寸无效")
        if ww > 1024 or wh > 1024:
            raise ValueError("编辑窗口不能超过 1024×1024")
        x, y, width, height = rect
        if wx > x or wy > y or wx + ww < x + width or wy + wh < y + height:
            raise ValueError("编辑窗口必须完整包含修改范围")
        return list(window)
    x, y, width, height = rect
    ww, wh = min(1024, size[0]), min(1024, size[1])
    wx = max(0, min(x - (ww - width) // 2, size[0] - ww))
    wy = max(0, min(y - (wh - height) // 2, size[1] - wh))
    return [wx, wy, ww, wh]


def box(rect):
    x, y, width, height = rect
    return x, y, x + width, y + height


def read_image(data):
    try:
        image = open_image(BytesIO(data))
        image.load()
        return image
    except (OSError, ValueError) as exc:
        raise ValueError("无法读取图片；请上传 PNG、JPEG 或 WebP 图片") from exc


def compose(base_path, result_data, rect, window, mask_data=None):
    base = open_image(base_path).convert("RGB")
    result = read_image(result_data).convert("RGB")
    x, y, width, height = rect
    wx, wy, ww, wh = window
    if result.size == base.size:
        patch = result.crop(box(rect))
    elif result.size == (ww, wh):
        patch = result.crop((x - wx, y - wy, x - wx + width, y - wy + height))
    elif result.size == (width, height):
        patch = result
    else:
        raise ValueError("结果尺寸须为母版、编辑窗口或修改矩形的尺寸；禁止隐式缩放")
    mask = None
    if mask_data:
        mask = read_image(mask_data).convert("L")
        if mask.size != (width, height):
            raise ValueError("蒙版尺寸必须等于修改矩形尺寸")
        # A binary mask makes the exact writable pixels unambiguous.
        if any(mask.histogram()[1:255]):
            raise ValueError("蒙版必须为黑白二值图，白色表示允许修改")
    merged = base.copy()
    merged.paste(patch, (x, y), mask)
    difference = ImageChops.difference(base, merged).getbbox()
    changed = None if difference is None else [difference[0], difference[1],
                                               difference[2] - difference[0], difference[3] - difference[1]]
    return merged, changed


def make_template(base_path, reference_path, rect, window, output):
    base = open_image(base_path).convert("RGB")
    reference = open_image(reference_path).convert("RGB")
    base.paste(reference.crop(box(rect)), (rect[0], rect[1]))
    base.crop(box(window)).save(output)


def boundaries(width, height):
    for x in range(512, width, 512):
        for y in range(0, height, 512):
            yield "edge", [x - 8, y, 16, min(512, height - y)]
    for y in range(512, height, 512):
        for x in range(0, width, 512):
            yield "edge", [x, y - 8, min(512, width - x), 16]
    for x in range(512, width, 512):
        for y in range(512, height, 512):
            yield "junction", [x - 16, y - 16, 32, 32]


def touches_changed_quadrants(geometry, changed):
    if changed is None:
        return False
    x, y, width, height = changed
    expanded = [x // 512 * 512, y // 512 * 512,
                ((x + width - 1) // 512 + 1) * 512,
                ((y + height - 1) // 512 + 1) * 512]
    gx, gy, gw, gh = geometry
    return gx < expanded[2] and gx + gw > expanded[0] and gy < expanded[3] and gy + gh > expanded[1]
