"""Export the boundary/junction crops touched by the current version's edit.

Read-only against the database: writes ``validation/preview-boundaries/`` inside
the current candidate so ``export_scene_reports.py`` can link the crops. This
records what was touched, never an approval.
"""
import argparse
import json
import sqlite3
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from production.image_assets import open_image

SCENE = 'beijing-overview-25m-v1'


def overlapping_share(geometry, expanded, minimum=0.5):
    """Share of a boundary band that lies in the edited rectangle's 8 px ring.

    A band that merely runs alongside the edit (for example the next column's
    edge) keeps a small share and is excluded; the four sides and four junctions
    of the edited rectangle keep most of their area.
    """
    gx, gy, gw, gh = geometry
    ex, ey, ew, eh = expanded
    ix = max(0, min(gx + gw, ex + ew) - max(gx, ex))
    iy = max(0, min(gy + gh, ey + eh) - max(gy, ey))
    share = (ix * iy) / float(gw * gh)
    return share if share >= minimum else 0.0


def box(rect):
    x, y, width, height = rect
    return x, y, x + width, y + height


def main(candidate):
    folder = ROOT / 'data/scenes' / SCENE / 'art' / candidate
    record = json.loads((folder / 'record.json').read_text())
    database = sqlite3.connect(f'file:{ROOT}/storage/scenes/{SCENE}/production.sqlite3?mode=ro', uri=True)
    database.row_factory = sqlite3.Row
    scene = database.execute('SELECT current_version FROM scenes').fetchone()[0]
    version = dict(database.execute('SELECT * FROM versions WHERE id=?', (scene,)).fetchone())
    if version['id'] != record['versionId']:
        raise ValueError('Candidate is not the current version; export after review')
    master_path = Path(version['path'])
    changed = json.loads(version['changed_rect'])
    # The task rectangle defines what was edited; changed_rect is only where
    # pixels actually differ and can stop short of the mask edge.
    x, y, width, height = record['rect']
    band = 8
    expanded = [x - band, y - band, width + band * 2, height + band * 2]
    rows = [dict(row) for row in database.execute('SELECT * FROM dependencies WHERE version_id=?', (scene,))]
    affected = []
    output = folder / 'validation' / 'preview-boundaries'
    output.mkdir(parents=True, exist_ok=True)

    with open_image(master_path) as art:
        master = art.convert('RGB')
        for index, row in enumerate(sorted(rows, key=lambda r: json.loads(r['geometry'])), 1):
            geometry = json.loads(row['geometry'])
            if overlapping_share(geometry, expanded) < 0.5:
                continue
            gx, gy, gw, gh = geometry
            pad = 72 if row['kind'] == 'edge' else 48
            crop_box = (max(0, gx - pad), max(0, gy - pad),
                        min(master.width, gx + gw + pad), min(master.height, gy + gh + pad))
            name = f'boundary-{index}.png'
            view = master.crop(crop_box)
            scale = max(1, min(4, 720 // max(view.width, view.height)))
            if scale > 1:
                view = view.resize((view.width * scale, view.height * scale), Image.Resampling.NEAREST)
            view.save(output / name)
            affected.append({'id': row['id'], 'version_id': row['version_id'], 'kind': row['kind'],
                             'geometry': geometry, 'status': row['status'],
                             'reviewer': row['reviewer'], 'notes': row['notes'],
                             'reviewed_at': row['reviewed_at'], 'crop': name})
    affected.sort(key=lambda item: (item['geometry'][1], item['geometry'][0]))
    payload = {'currentVersion': scene, 'currentCandidate': candidate,
               'taskRect': record['rect'], 'changedRect': changed,
               'totalDirtyBefore': sum(1 for r in rows if r['status'] == 'dirty'),
               'affected': affected,
               'meaning': 'Crops of the boundary/junction band around the edited rectangle. '
                          'dirty means not yet re-reviewed; this export is evidence, not approval.'}
    (output / 'affected-boundaries.json').write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'candidate': candidate, 'version': scene, 'affected': len(affected),
                      'crops': str(output)}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate')
    args = parser.parse_args()
    if Path(args.candidate).name != args.candidate:
        raise ValueError('Use a candidate directory name')
    main(args.candidate)
