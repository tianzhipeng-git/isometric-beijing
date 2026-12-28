"""Expose the full-city production preview, reference and exact fine core."""
import argparse
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import ImageChops
from pyproj import Transformer
from shapely.geometry import Point, Polygon, shape

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from production.image_assets import checksum as digest, open_image


def save(path, value):
    temporary = Path(path).with_name(Path(path).name + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(path)

SCENE = 'beijing-overview-25m-v1'


def district_places(scene):
    project = Transformer.from_crs(4326, scene['crs'], always_xy=True).transform
    result = []
    for feature in json.loads((ROOT / 'data/city/districts.geojson').read_text())['features']:
        properties = feature['properties']
        source = ROOT / properties['sourcePath']
        if digest(source) != properties['sourceSha256']:
            raise ValueError('District relation source changed')
        document = ET.parse(source).getroot()
        relation = document.find(f"relation[@id='{properties['osmRelationId']}']")
        members = relation.findall("member[@role='label']") or relation.findall("member[@role='admin_centre']")
        if len(members) != 1 or members[0].attrib['type'] != 'node':
            raise ValueError(f"District has no unambiguous source label: {properties['name']}")
        member = members[0].attrib
        node = document.find(f"node[@id='{member['ref']}']")
        if node is None:
            raise ValueError('District label node missing from the retained relation source')
        lon, lat = float(node.attrib['lon']), float(node.attrib['lat'])
        if not shape(feature['geometry']).covers(Point(lon, lat)):
            raise ValueError('District source label is outside its boundary; review source placement')
        x, y = project(lon, lat)
        result.append({'id': feature['id'].replace('/', '-'), 'name': properties['name'],
            'category': 'district', 'longitude': lon, 'latitude': lat,
            'anchor': {'x': (x - scene['origin']['x']) / scene['metersPerPixel'],
                       'y': (scene['origin']['y'] - y) / scene['metersPerPixel']},
            'description': f"行政区导航点，采用OSM区关系中的{member['role']}节点；不代表官方地址认证或法定界址。未绘制区域显示真实地理参考。",
            'sourceUrl': f"https://www.openstreetmap.org/node/{member['ref']}",
            'sourceRole': member['role'], 'sourceOsmNodeId': int(member['ref']),
            'sourceSnapshotSha256': properties['sourceSha256']})
    return result


def airport_place(scene):
    folder = ROOT / 'data/scenes' / SCENE / 'reference/capital-airport-v1'
    sources = json.loads((folder / 'sources.json').read_text())
    if digest(folder / 'objects.json') != sources['outputs']['objects.json']:
        raise ValueError('Airport source objects changed')
    objects = json.loads((folder / 'objects.json').read_text())
    terminal = next(item for item in objects if item['type'] == 'way' and item['id'] == 31030099)
    point = Polygon(terminal['coordinates']).representative_point()
    x, y = Transformer.from_crs(4326, scene['crs'], always_xy=True).transform(point.x, point.y)
    return {'id': 'osm-relation-8476282', 'name': '首都国际机场 · T3', 'category': 'overview',
        'longitude': point.x, 'latitude': point.y,
        'anchor': {'x': (x - scene['origin']['x']) / scene['metersPerPixel'],
                   'y': (scene['origin']['y'] - y) / scene['metersPerPixel']},
        'description': '三条跑道与T3三个组成部分依据OSM参考绘制，航站楼体量和阴影为概览艺术表达。定位点在T3-C建筑轮廓内，不表示入口或出行路线。',
        'sourceUrl': 'https://www.openstreetmap.org/relation/8476282',
        'sourceWayId': 31030099, 'anchorDefinition': 'Interior representative point of the retained T3-C footprint',
        'sourceSnapshotSha256': sources['source']['sha256']}


def export_city(candidate, reuse_reference=False):
    data = ROOT / 'data/scenes' / SCENE
    output = ROOT / 'public/scenes' / SCENE
    scene = json.loads((data / 'scene.json').read_text())
    record = json.loads((data / 'art' / candidate / 'record.json').read_text())
    master = data / 'art' / candidate / 'master.png'
    if digest(master) != record['masterSha256']:
        raise ValueError('Atlas master differs from the frozen import')
    preview = json.loads((output / 'preview.json').read_text())
    if preview['version'] != record['versionId']:
        raise ValueError('Candidate is not the current exported preview')
    core = json.loads((ROOT / 'public/data/manifest.json').read_text())
    config = core['scene']
    if core['status'] != 'approved' or any(config[key] != scene[key] for key in ('crs', 'orientation')):
        raise ValueError('Fine core is not an approved matching spatial frame')
    rect = [(config['origin']['x'] - scene['origin']['x']) / scene['metersPerPixel'],
            (scene['origin']['y'] - config['origin']['y']) / scene['metersPerPixel'],
            config['width'] * config['metersPerPixel'] / scene['metersPerPixel'],
            config['height'] * config['metersPerPixel'] / scene['metersPerPixel']]
    if rect != [4096, 5120, 128, 128]:
        raise ValueError('Fine core differs from its registered atlas placement')
    tile_path = ROOT / 'public/releases' / core['id'] / 'map_files/7/0_0.png'
    with open_image(master) as image, open_image(tile_path) as tile:
        if ImageChops.difference(image.crop((4096, 5120, 4224, 5248)).convert('RGB'), tile.convert('RGB')).getbbox():
            raise ValueError('Atlas coarse core differs from the approved fine pyramid')
    if not reuse_reference:
        places_path = output / 'places.json'
        places = json.loads(places_path.read_text()) if places_path.is_file() else {'sceneId': SCENE, 'places': []}
        places['places'] += district_places(scene)
        places['places'].append(airport_place(scene))
        save(places_path, places)
    else:
        places = json.loads((output / 'places.json').read_text())
        if json.loads((output / 'scene.json').read_text()) != scene:
            raise ValueError('Existing public scene differs from frozen coordinates')
        if not (output / 'reference.dzi').is_file():
            raise ValueError('Existing reference pyramid is missing')
        expected = airport_place(scene)
        if next((p for p in places['places'] if p['id'] == expected['id']), None) != expected:
            raise ValueError('Existing airport place differs from frozen source')
    preview['name'] = f"全市制作进度 · 试制图覆盖{preview['artCoverageFraction']:.2%}"
    preview['notes'] = '已接入区域为待验收试制图，其余显示真实地理参考；比例按北京真实边界计算，不是正式发布面积。'
    preview['detailRegions'] = [{'id': f"core-{core['version']}", 'bounds': rect,
        'sourceWidth': config['width'], 'sourceHeight': config['height'],
        'dzi_url': core['dzi_url'], 'maxZoom': 2}]
    save(output / 'preview.json', preview)
    if not reuse_reference:
        source_path = output / 'sources.json'
        sources = json.loads(source_path.read_text())
        sources['sources'] += ['https://download.geofabrik.de/asia/china/beijing.html',
                               'https://download.geofabrik.de/asia/china/tianjin.html']
        sources['attributions'].append('OSM regional extracts by Geofabrik, snapshot 2026-10-24T20:20:51Z')
        sources['limitations'] += ['City artwork is incomplete. Unpainted areas show geographic references.',
            'Coverage uses the unchanged OSM city polygon, including Qinghe components; this is not a certified boundary survey.',
            'Native DSM elevation outliers require local review; no elevation filling or clamping has been applied.']
        save(source_path, sources)
        path = ROOT / 'public/data/scenes.json'
        catalog = json.loads(path.read_text())
        entry = {'id': SCENE, 'name': '北京全市', 'category': 'overview', 'status': 'ready',
            'sceneUrl': f'/scenes/{SCENE}/scene.json', 'placesUrl': f'/scenes/{SCENE}/places.json',
            'referenceDziUrl': f'/scenes/{SCENE}/reference.dzi',
            'referenceFallbackUrl': f'/scenes/{SCENE}/reference.png',
            'previewManifestUrl': f'/scenes/{SCENE}/preview.json'}
        previous = next((item for item in catalog['scenes'] if item['id'] == SCENE), {})
        catalog['scenes'] = [item for item in catalog['scenes'] if item['id'] != SCENE] + [{**previous, **entry}]
        save(path, catalog)
    print(json.dumps({'sceneId': SCENE, 'candidate': candidate, 'places': len(places['places']),
                      'artCoverageFraction': preview['artCoverageFraction'], 'detailRegions': preview['detailRegions']}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate')
    parser.add_argument('--reuse-reference', action='store_true',
                        help='Keep existing frozen reference, places, sources and catalog intact')
    args = parser.parse_args()
    if Path(args.candidate).name != args.candidate:
        raise ValueError('Use a candidate directory name')
    export_city(args.candidate, args.reuse_reference)
