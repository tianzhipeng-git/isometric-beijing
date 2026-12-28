"""Compact immutable scene versions. Stop the API before running this command."""
import argparse
import json
import os
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import ImageChops

from production.db import scene_lock
from production.image_assets import EncodingMismatch, alias, checksum, descriptor, open_image, save_version

ROOT = Path(__file__).resolve().parents[2]


def compact_database(database):
    database = Path(database)
    with scene_lock(database.parent), sqlite3.connect(database) as db:
        db.row_factory = sqlite3.Row
        if db.execute("SELECT count(*) FROM tasks WHERE status='running'").fetchone()[0]:
            raise ValueError(f'Stop running production tasks first: {database}')
        rows = [dict(row) for row in db.execute('SELECT * FROM versions ORDER BY rowid')]
        by_id = {row['id']: row for row in rows}
        protected = {row[0] for row in db.execute('SELECT current_version FROM scenes')}
        protected.update(row[0] for row in db.execute('SELECT version_id FROM releases'))
        groups = [rows[index:index + 16] for index in range(0, len(rows), 16)]
        # A group only depends on complete immutable parents outside its own group.
        for group in groups:
            ids = {row['id'] for row in group}
            protected.update(row['parent_id'] for row in group if row['parent_id'] not in ids)
        for identifier in protected:
            row = by_id.get(identifier)
            if row and not Path(row['path']).is_file():
                from production.image_assets import read_bytes
                path = Path(row['path'])
                recipe = json.loads(descriptor(path).read_text())
                temporary = path.with_name(path.name + '.tmp')
                temporary.write_bytes(read_bytes(path))
                os.replace(temporary, path)
                descriptor(path).unlink()
                if recipe['kind'] == 'delta':
                    (path.parent / recipe['patch']).unlink()
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda group: compact_group(group, by_id, protected, database.parent.name), groups))
    return rows



def compact_group(rows, by_id, protected, scene):
    previous_id, previous_image = None, None
    try:
        for row in rows:
            path = Path(row['path'])
            if not path.is_file():
                continue
            if checksum(path) != row['sha256']:
                raise ValueError(f'Original checksum mismatch: {path}')
            parent = by_id.get(row['parent_id'])
            if not parent or row['id'] in protected:
                continue
            with open_image(path) as source:
                image = source.copy()
            base = previous_image if previous_id == parent['id'] else open_image(parent['path'])
            try:
                rect = json.loads(row['changed_rect'])
                x, y, width, height = rect
                geometry_changed = base.size != image.size or base.mode != image.mode
                difference = None if geometry_changed else ImageChops.difference(base, image).getbbox()
                if difference and not (x <= difference[0] and y <= difference[1] and
                                       difference[2] <= x + width and difference[3] <= y + height):
                    raise ValueError(f'Changes outside the recorded rectangle: {path}')
                try:
                    save_version(image, path, parent['path'], parent['sha256'], rect,
                                 expected_sha=row['sha256'], checkpoint=geometry_changed)
                except EncodingMismatch:
                    print(f'{scene}: keep original encoding {row["id"]}', flush=True)
            finally:
                if base is not previous_image:
                    base.close()
            if previous_image is not None:
                previous_image.close()
            previous_id, previous_image = row['id'], image
            print(f'{scene}: checked {row["id"]}', flush=True)
    finally:
        if previous_image is not None:
            previous_image.close()

def compact_candidates(project, rows):
    versions = {row['id']: row for row in rows}
    count = 0
    for record_path in sorted((project / 'data').rglob('record.json')):
        record = json.loads(record_path.read_text())
        row = versions.get(record.get('versionId'))
        master = record_path.parent / 'master.png'
        if not row or not master.is_file():
            continue
        if record.get('masterSha256') != row['sha256'] or checksum(master) != row['sha256']:
            raise ValueError(f'Candidate master checksum mismatch: {master}')
        source = Path(row['path'])
        if source.is_file():
            # Keep direct PNG access for checkpoints/current masters without duplicating bytes.
            if not os.path.samefile(source, master):
                temporary = master.with_name('master.link.tmp')
                temporary.unlink(missing_ok=True)
                os.link(source, temporary)
                os.replace(temporary, master)
        else:
            alias(source, master, row['sha256'])
        count += 1
    return count


def compact(project):
    project = Path(project).resolve()
    rows = []
    for database in sorted((project / 'storage').rglob('production.sqlite3')):
        rows.extend(compact_database(database))
    return {'versions': len(rows), 'candidateCopiesRemoved': compact_candidates(project, rows)}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project', type=Path, default=ROOT)
    print(json.dumps(compact(parser.parse_args().project)))
