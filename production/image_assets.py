"""Lossless image assets: complete checkpoints, rectangular deltas and aliases.

Callers use the original logical PNG path. A compact image has a .delta.json
manifest instead of a full PNG. SHA256 always identifies the reconstructed PNG,
so frozen version records and review receipts keep their original identities.
"""
import hashlib
import json
import os
import shutil
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image

CHECKPOINT_INTERVAL = 16
FORMAT = 'pixel-delta-v1'


class EncodingMismatch(ValueError):
    pass


def descriptor(path):
    path = Path(path)
    return path.with_name(path.name + '.delta.json')


def exists(path):
    path = Path(path)
    return path.is_file() or descriptor(path).is_file()


def _file_sha(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def _manifest(path):
    value = json.loads(descriptor(path).read_text())
    if value.get('format') != FORMAT or value.get('kind') not in ('delta', 'alias'):
        raise ValueError(f'Invalid image manifest: {path}')
    return value


def _relative(path, name):
    return (Path(path).parent / name).resolve()


def _load(path):
    """Verify stored inputs and apply patches once, without encoding ancestors."""
    path = Path(path)
    patches, visited, expected = [], set(), None
    while True:
        key = path.resolve()
        if key in visited:
            raise ValueError(f'Image ancestry cycle: {path}')
        visited.add(key)
        if path.is_file():
            if expected and _file_sha(path) != expected:
                raise ValueError(f'Image checkpoint checksum mismatch: {path}')
            with Image.open(path) as source:
                image = source.copy()
            break
        item = _manifest(path)
        if expected and item['sha256'] != expected:
            raise ValueError(f'Image ancestry checksum mismatch: {path}')
        if item['kind'] == 'alias':
            expected = item['sha256']
            path = _relative(path, item['target'])
        else:
            patches.append((path, item))
            expected = item['baseSha256']
            path = _relative(path, item['base'])
    for path, item in reversed(patches):
        patch = _relative(path, item['patch'])
        if _file_sha(patch) != item['patchSha256']:
            raise ValueError(f'Image patch checksum mismatch: {patch}')
        if list(image.size) != item['size'] or image.mode != item['mode']:
            raise ValueError(f'Image checkpoint geometry mismatch: {path}')
        x, y, width, height = item['rect']
        if x < 0 or y < 0 or width <= 0 or height <= 0 or x + width > image.width or y + height > image.height:
            raise ValueError(f'Image patch rectangle outside checkpoint: {path}')
        with Image.open(patch) as pixels:
            if pixels.size != (width, height) or pixels.mode != image.mode:
                raise ValueError(f'Image patch geometry mismatch: {patch}')
            image.paste(pixels, (x, y))
    return image


def open_image(source, *args, **kwargs):
    if isinstance(source, (str, os.PathLike)) and not Path(source).is_file() and descriptor(source).is_file():
        return _load(source)
    return Image.open(source, *args, **kwargs)


def png_bytes(image):
    output = BytesIO()
    image.save(output, format='PNG')
    return output.getvalue()


def read_bytes(path, _seen=None):
    path = Path(path)
    seen = set() if _seen is None else _seen
    if path.resolve() in seen:
        raise ValueError(f"Image ancestry cycle: {path}")
    seen.add(path.resolve())
    if path.is_file():
        return path.read_bytes()
    item = _manifest(path)
    if item["kind"] == "alias":
        result = read_bytes(_relative(path, item["target"]), seen)
    else:
        with _load(path) as image:
            result = png_bytes(image)
    if hashlib.sha256(result).hexdigest() != item['sha256']:
        raise ValueError(f'Reconstructed PNG checksum mismatch: {path}')
    return result


def checksum(path):
    path = Path(path)
    return _file_sha(path) if path.is_file() else hashlib.sha256(read_bytes(path)).hexdigest()


def copy_asset(source, target):
    if Path(source).is_file():
        return shutil.copyfile(source, target)
    Path(target).write_bytes(read_bytes(source))
    return target


@contextmanager
def materialized(path):
    """Provide a real file only while an external image tool needs one."""
    path = Path(path)
    if path.is_file():
        yield path
    else:
        with TemporaryDirectory(prefix='pixel-image-') as temporary:
            output = Path(temporary) / 'image.png'
            output.write_bytes(read_bytes(path))
            yield output


def _write_json(path, value):
    temporary = path.with_name(path.name + '.tmp')
    temporary.write_text(json.dumps(value, separators=(',', ':')) + '\n')
    os.replace(temporary, path)


def depth(path):
    count, seen = 0, set()
    path = Path(path)
    while not path.is_file():
        if path.resolve() in seen:
            raise ValueError('Image ancestry cycle')
        seen.add(path.resolve())
        item = _manifest(path)
        count += item['kind'] == 'delta'
        path = _relative(path, item['base'] if item['kind'] == 'delta' else item['target'])
    return count


def save_version(image, output, base, base_sha, rect, expected_sha=None, checkpoint=False):
    """Write a checkpoint or the final post-mask rectangle; return PNG SHA256.

During migration expected_sha must match the existing file before any full PNG
is removed. The caller holds the scene operation lock.
"""
    output, base = Path(output), Path(base)
    data = png_bytes(image)
    sha = hashlib.sha256(data).hexdigest()
    if expected_sha and sha != expected_sha:
        raise EncodingMismatch(f'PNG encoder cannot preserve the original asset: {output}')
    if base.is_file():
        with Image.open(base) as parent:
            geometry_changed = (parent.size != image.size or parent.mode != image.mode
                                or bool(parent.info) or bool(image.info))
    else:
        item = _manifest(base)
        if item["kind"] == "delta":
            geometry_changed = (item["size"] != list(image.size) or item["mode"] != image.mode
                                or bool(image.info))
        else:
            with open_image(base) as parent:
                geometry_changed = (parent.size != image.size or parent.mode != image.mode
                                or bool(parent.info) or bool(image.info))
    if checkpoint or geometry_changed or rect == [0, 0, *image.size] or depth(base) >= CHECKPOINT_INTERVAL - 1:
        if not output.exists():
            output.write_bytes(data)
        return sha
    x, y, width, height = rect
    patch_path = output.with_name(output.stem + '.patch.png')
    image.crop((x, y, x + width, y + height)).save(patch_path)
    item = {'format': FORMAT, 'kind': 'delta', 'sha256': sha, 'bytes': len(data),
            'base': os.path.relpath(base, output.parent), 'baseSha256': base_sha,
            'patch': patch_path.name, 'patchSha256': _file_sha(patch_path),
            'rect': rect, 'size': list(image.size), 'mode': image.mode}
    _write_json(descriptor(output), item)
    output.unlink(missing_ok=True)
    return sha


def alias(source, target, expected_sha):
    source, target = Path(source), Path(target)
    if source.resolve() == target.resolve():
        raise ValueError('Image alias cannot refer to itself')
    _write_json(descriptor(target), {'format': FORMAT, 'kind': 'alias',
                'target': os.path.relpath(source, target.parent), 'sha256': expected_sha})
    target.unlink(missing_ok=True)
