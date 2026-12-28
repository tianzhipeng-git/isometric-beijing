"""Draw one frozen candidate through the local Magpie image API.

Reads the candidate's frozen ``record.json`` and sends exactly the inputs that
``prepare`` hashed, then stores the reply as ``imagegen-output.png`` so the
existing ``sample_art.py ingest`` stays the only importer and reviewer gate.

A live call first records ``generation-request.json`` while holding nonblocking
candidate and scene-operation locks. Failures retain the request marker because
the paid request may have reached the service even when no complete local output
exists.

The local server ignores the ``mask`` form field and repaints the whole canvas,
so this command never treats its output as finished artwork: pixels outside the
allowed rectangle are still bounded by ``production.images.compose`` inside
``ingest``. A real raster mask is sent only when explicitly requested.

Billing is unavailable from this endpoint; the record keeps it unknown.
"""
import argparse
import base64
import fcntl
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from production.image_assets import checksum as asset_checksum, open_image, read_bytes as asset_bytes, exists as asset_exists


DEFAULT_API = os.environ.get('MAGPIE_API', 'http://127.0.0.1:3425')
DEFAULT_MODEL = os.environ.get('MAGPIE_IMAGE_MODEL', 'gpt-image-1')
OUTPUT, RECORD, GENERATION = 'imagegen-output.png', 'record.json', 'generation.json'
REQUEST, LOCK = 'generation-request.json', '.generate-art.lock'


def digest(path):
    return asset_checksum(path)


def save(path, value):
    temporary = path.with_name(path.name + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(path)


@contextmanager
def generation_lock(folder):
    """Prevent two processes or threads from paying for the same candidate."""
    with (folder / LOCK).open('a+b') as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError('Generation is already in progress for this candidate') from error
        yield


def post_edit(api, fields, parts, timeout, key=None):
    """POST a multipart edit; ``parts`` may repeat the same field name."""
    boundary = '----' + uuid.uuid4().hex
    body = bytearray()
    for name, value in fields.items():
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'.encode()
        body += str(value).encode() + b'\r\n'
    for name, filename, data in parts:
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'.encode()
        body += b'Content-Type: application/octet-stream\r\n\r\n' + data + b'\r\n'
    body += f'--{boundary}--\r\n'.encode()
    request = urllib.request.Request(api.rstrip('/') + '/v1/images/edits', data=bytes(body),
                                     headers={'Content-Type': f'multipart/form-data; boundary={boundary}'})
    if key:
        request.add_header('Authorization', f'Bearer {key}')
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        detail = error.read().decode('utf-8', 'replace')[:600]
        raise ValueError(f'Image API rejected the request ({error.code}): {detail}') from error
    except urllib.error.URLError as error:
        raise ValueError(f'Image API unreachable at {api}: {error.reason}') from error


def load(folder):
    path = folder / RECORD
    if not path.exists():
        raise ValueError('Candidate is not prepared; run sample_art.py prepare first')
    record = json.loads(path.read_text())
    if record['status'] != 'queued':
        raise ValueError(f"Candidate status is {record['status']}, not queued; use a fresh candidate")
    if not (folder / 'prompt.txt').exists():
        raise ValueError('Frozen prompt is missing')
    if digest(folder / 'prompt.txt') != record['promptSha256']:
        raise ValueError('Prompt changed after freezing; use a fresh candidate')
    for reference in record['referencedImages']:
        if not (folder / reference['file']).exists():
            raise ValueError(f"Frozen input is missing: {reference['file']}")
        if digest(folder / reference['file']) != reference['sha256']:
            raise ValueError(f"Frozen input changed: {reference['file']}")
    template = folder / 'input-template.png'
    if not template.exists() or digest(template) != record['inputTemplateSha256']:
        raise ValueError('Frozen task template changed')
    return record, template


def inputs(record, folder, template, override):
    """Frozen references in their recorded order, else the bare template.

    Order matters: prompts address them as "input 1", "input 2". The task mask
    is excluded because it is sent as the ``mask`` field, not as a picture.
    """
    if override:
        paths = list(override)
        for path in paths:
            if not Path(path).is_file():
                raise ValueError(f'Input image not found: {path}')
        return [(Path(path).name, asset_bytes(path)) for path in paths]
    skip = {record['taskMask']['sha256']} if record.get('taskMask') else set()
    images = [(Path(reference['file']).name, asset_bytes(folder / reference['file']))
              for reference in record['referencedImages'] if reference['sha256'] not in skip]
    return images or [(template.name, asset_bytes(template))]


def validate_binding(args, folder, record, prompt):
    """Recheck frozen candidate inputs on disk before paying for a live API call."""
    if record['sceneId'] != args.scene or record['candidate'] != args.candidate:
        raise ValueError('Candidate scene or identifier differs from the request')
    if (folder / 'prompt.txt').read_text() != prompt or digest(folder / 'prompt.txt') != record['promptSha256']:
        raise ValueError('Prompt changed after freezing; use a fresh candidate')
    scene_json = ROOT / 'data/scenes' / args.scene / 'scene.json'
    if record.get('sceneSha256') and scene_json.is_file():
        if digest(scene_json) != record['sceneSha256']:
            raise ValueError('Scene changed after freezing; use a fresh candidate')
    for reference in record['referencedImages']:
        frozen = folder / reference['file']
        if not asset_exists(frozen) or digest(frozen) != reference['sha256']:
            raise ValueError(f"Frozen input changed: {reference['file']}")
        if reference.get('source'):
            original = ROOT / reference['source']
            if original.is_file() and digest(original) != reference['sha256']:
                raise ValueError(f"Original input changed: {reference['source']}")


def generate(args, folder):
    if (folder / GENERATION).exists() or (folder / OUTPUT).exists():
        raise ValueError('Candidate already has a generated image; use a fresh candidate')
    record, template = load(folder)
    prompt = (folder / 'prompt.txt').read_text()
    images = inputs(record, folder, template, args.image)
    parts = [('image', filename, data) for filename, data in images]
    if args.mask:
        mask = Path(args.mask)
        if not mask.is_file():
            raise ValueError(f'Mask not found: {mask}')
        parts.append(('mask', mask.name, mask.read_bytes()))
    fields = {'model': args.model, 'prompt': prompt}
    if args.quality != 'auto':
        fields['quality'] = args.quality
    plan = {'endpoint': args.api.rstrip('/') + '/v1/images/edits', 'model': args.model,
            'quality': args.quality, 'fields': sorted(fields),
            'inputs': [{'file': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
                       for name, data in images],
            'mask': None if not args.mask else {'file': Path(args.mask).name,
                                                'sha256': digest(Path(args.mask))},
            'window': record['window'], 'rect': record['rect'],
            'promptSha256': record['promptSha256']}
    if args.dry_run:
        print(json.dumps({'dryRun': True, 'wouldSend': plan}, ensure_ascii=False, indent=2))
        return
    with generation_lock(folder):
        if (folder / GENERATION).exists() or (folder / OUTPUT).exists():
            raise ValueError('Candidate already has a generated image; use a fresh candidate')
        request_path = folder / REQUEST
        if request_path.exists():
            raise ValueError('Candidate already has a recorded generation request; use a fresh candidate')
        validate_binding(args, folder, record, prompt)
        request = {'status': 'in-flight', 'sceneId': record['sceneId'],
                   'candidate': record['candidate'], 'taskId': record.get('taskId'),
                   'promptSha256': record['promptSha256'], **plan,
                   'requestedAt': datetime.now(timezone.utc).isoformat()}
        save(request_path, request)

        started = time.monotonic()
        reply = post_edit(args.api, fields, parts, args.timeout, os.environ.get('MAGPIE_API_KEY'))
        wall = round(time.monotonic() - started, 3)
        data = (reply.get('data') or [{}])[0]
        if not data.get('b64_json'):
            raise ValueError(f'Response carried no image: {json.dumps(reply)[:400]}')
        image_bytes = base64.b64decode(data['b64_json'])
        with open_image(BytesIO(image_bytes)) as image:
            native = list(image.size)
        target = record['window'][2:]
        if native[0] * target[1] != native[1] * target[0]:
            raise ValueError(f'Aspect ratio {native} differs from window {target}; '
                             'nothing written, no implicit crop')
        (folder / OUTPUT).write_bytes(image_bytes)
        generation = {'sceneId': record['sceneId'], 'candidate': record['candidate'],
                      'endpoint': plan['endpoint'], 'requestedModel': args.model,
                      'servedModel': reply.get('model'), 'outputMimeType': data.get('mime_type'),
                      'quality': args.quality, 'maskSent': plan['mask'] is not None,
                      'maskNote': 'Local server ignores mask; pixels are bounded by compose only',
                      'promptSha256': record['promptSha256'], 'inputs': plan['inputs'],
                      'taskId': record.get('taskId'), 'outputFile': OUTPUT,
                      'outputSha256': hashlib.sha256(image_bytes).hexdigest(),
                      'nativeSize': native, 'window': record['window'], 'rect': record['rect'],
                      'toolWallSeconds': wall, 'usage': reply.get('usage'),
                      'cashCost': None, 'humanMinutes': None,
                      'billingNote': 'Endpoint reports no price; unknown is not zero',
                      'generatedAt': datetime.now(timezone.utc).isoformat()}
        save(folder / GENERATION, generation)
        record['modelId'] = reply.get('model')
        save(folder / RECORD, record)
        request.update(status='completed', outputSha256=generation['outputSha256'],
                       completedAt=datetime.now(timezone.utc).isoformat())
        save(request_path, request)
    print(json.dumps(generation, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('scene')
    parser.add_argument('candidate')
    parser.add_argument('--api', default=DEFAULT_API, help=f'local image API base URL (default {DEFAULT_API})')
    parser.add_argument('--model', default=DEFAULT_MODEL, help=f'drawing model (default {DEFAULT_MODEL})')
    parser.add_argument('--quality', default='high', choices=['auto', 'low', 'medium', 'high'])
    parser.add_argument('--image', type=Path, action='append', default=[],
                        help='override inputs; repeatable. Default: frozen template plus references')
    parser.add_argument('--mask', type=Path,
                        help='send this file as the mask field; the local server ignores it')
    parser.add_argument('--timeout', type=float, default=900.0)
    parser.add_argument('--dry-run', action='store_true', help='print the request plan without calling')
    args = parser.parse_args()
    if Path(args.scene).name != args.scene or Path(args.candidate).name != args.candidate:
        raise ValueError('Use directory names')
    folder = ROOT / 'data/scenes' / args.scene / 'art' / args.candidate
    if not folder.is_dir():
        raise ValueError(f'Candidate directory not found: {folder}')
    generate(args, folder)


if __name__ == '__main__':
    main()
