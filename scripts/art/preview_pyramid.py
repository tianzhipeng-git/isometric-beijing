"""Lossless preview DZI with one-pixel overlap when libvips is unavailable."""
import math
from pathlib import Path
from PIL import Image


from production.image_assets import open_image

def export_pillow_preview(source, output):
    output = Path(output)
    with open_image(source) as opened:
        image = opened.convert('RGB')
    width, height = image.size
    maximum = math.ceil(math.log2(max(width, height)))
    count = 0
    for level in range(maximum, -1, -1):
        factor = 2 ** (maximum - level)
        size = (math.ceil(width / factor), math.ceil(height / factor))
        scaled = image if size == image.size else image.resize(size, Image.Resampling.BOX)
        directory = output.with_name(output.name + '_files') / str(level)
        directory.mkdir(parents=True, exist_ok=True)
        for row in range(math.ceil(size[1] / 256)):
            for col in range(math.ceil(size[0] / 256)):
                bounds = (max(0, col*256-1), max(0, row*256-1),
                          min(size[0], (col+1)*256+1), min(size[1], (row+1)*256+1))
                scaled.crop(bounds).save(directory / f'{col}_{row}.png')
                count += 1
    output.with_suffix('.dzi').write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<Image xmlns="http://schemas.microsoft.com/deepzoom/2008" TileSize="256" Overlap="1" Format="png">'
        f'<Size Width="{width}" Height="{height}"/></Image>\n')
    return {'engine': 'pillow-box', 'overlap': 1, 'tileSize': 256, 'written': count}
