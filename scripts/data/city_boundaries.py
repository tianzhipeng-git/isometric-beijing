"""Fetch and validate Beijing's 16 real OSM administrative district boundaries.

Retains exact relation/full XML snapshots. Assembly honors explicit outer/inner
roles and rejects missing members, open rings or invalid topology without repair.
"""
import hashlib
import itertools
import json
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
import xml.etree.ElementTree as ET

import requests
from pyproj import Transformer
from shapely import transform
from shapely.geometry import LineString, MultiPolygon, Polygon, mapping, shape
from shapely.ops import polygonize_full, unary_union
from shapely.validation import explain_validity

ROOT = Path(__file__).resolve().parents[2]
CITY = ROOT / 'data/city'
CITY_RELATION = 912940
EXPECTED_NAMES = {'东城区', '西城区', '朝阳区', '丰台区', '石景山区', '海淀区', '门头沟区', '房山区',
                  '通州区', '顺义区', '昌平区', '大兴区', '怀柔区', '平谷区', '密云区', '延庆区'}
AREA_TOLERANCE_M2 = 0.000001


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n')


def fetch_relation(relation_id, directory):
    path = directory / 'raw' / f'relation-{relation_id}.xml'
    metadata_path = path.with_suffix('.source.json')
    url = f'https://api.openstreetmap.org/api/0.6/relation/{relation_id}/full'
    if path.exists():
        metadata = json.loads(metadata_path.read_text())
        if metadata['url'] != url or metadata['sha256'] != digest(path):
            raise ValueError(f'Cached source failed integrity check: {path}')
        return path, metadata
    response = requests.get(url, headers={'User-Agent': 'BeijingPixelAtlasResearch/0.1'}, timeout=180)
    response.raise_for_status()
    root = ET.fromstring(response.content)
    relation = root.find(f"relation[@id='{relation_id}']")
    if relation is None:
        raise ValueError(f'Response missing requested relation {relation_id}')
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix('.partial.xml')
    temporary.write_bytes(response.content)
    temporary.replace(path)
    metadata = {'url': url, 'accessedAt': datetime.now(timezone.utc).isoformat(),
                'httpDate': response.headers.get('Date'), 'relationId': relation_id,
                'osmVersion': int(relation.attrib['version']), 'osmTimestamp': relation.attrib['timestamp'],
                'path': str(path.relative_to(ROOT)), 'sha256': digest(path), 'bytes': path.stat().st_size,
                'license': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors',
                'licenseUrl': 'https://www.openstreetmap.org/copyright'}
    save(metadata_path, metadata)
    return path, metadata


def rings_from_lines(lines, role):
    polygons, cuts, dangles, invalid = polygonize_full(lines)
    diagnostics = {'ways': len(lines), 'rings': len(polygons.geoms), 'cutEdges': len(cuts.geoms),
                   'dangles': len(dangles.geoms), 'invalidRings': len(invalid.geoms)}
    if not cuts.is_empty or not dangles.is_empty or not invalid.is_empty:
        raise ValueError(f'Incomplete or invalid {role} linework: {diagnostics}')
    parts = list(polygons.geoms)
    if any(p.interiors for p in parts):
        raise ValueError(f'Nested rings share the {role} role; source roles require review')
    if any(not p.is_valid for p in parts):
        raise ValueError(f'Invalid {role} ring: {[explain_validity(p) for p in parts if not p.is_valid]}')
    return parts, diagnostics


def district_geometry(path, relation_id):
    root = ET.parse(path).getroot()
    relation = root.find(f"relation[@id='{relation_id}']")
    if relation is None:
        raise ValueError(f'Missing district relation {relation_id}')
    tags = {item.attrib['k']: item.attrib['v'] for item in relation.findall('tag')}
    if tags.get('boundary') != 'administrative' or tags.get('type') != 'boundary':
        raise ValueError(f'Relation {relation_id} is not an administrative boundary')
    nodes = {int(item.attrib['id']): (float(item.attrib['lon']), float(item.attrib['lat']))
             for item in root.findall('node')}
    ways = {int(item.attrib['id']): [int(node.attrib['ref']) for node in item.findall('nd')]
            for item in root.findall('way')}
    lines = {'outer': [], 'inner': []}
    seen, ignored = set(), {}
    for item in relation.findall('member'):
        member = item.attrib
        role = member['role']
        if role not in lines:
            if member['type'] == 'way':
                raise ValueError(f'Boundary way {member["ref"]} has unsupported role {role!r}')
            ignored[role] = ignored.get(role, 0) + 1
            continue
        if member['type'] != 'way':
            raise ValueError(f'Boundary role {role} references nested {member["type"]} {member["ref"]}')
        way_id = int(member['ref'])
        if way_id in seen:
            raise ValueError(f'Duplicate boundary way {way_id}')
        seen.add(way_id)
        references = ways.get(way_id)
        if references is None or len(references) < 2:
            raise ValueError(f'Missing or empty boundary way {way_id}')
        absent = [node for node in references if node not in nodes]
        if absent:
            raise ValueError(f'Boundary way {way_id} missing nodes: {absent}')
        lines[role].append(LineString([nodes[node] for node in references]))
    if not lines['outer']:
        raise ValueError('No explicit outer boundary ways')
    outer, outer_check = rings_from_lines(lines['outer'], 'outer')
    inner, inner_check = rings_from_lines(lines['inner'], 'inner')
    holes = [[] for _ in outer]
    for ring in inner:
        containers = [index for index, shell in enumerate(outer) if shell.covers(ring)]
        if len(containers) != 1:
            raise ValueError(f'Inner ring belongs to {len(containers)} outer rings')
        holes[containers[0]].append(list(ring.exterior.coords))
    polygons = [Polygon(shell.exterior.coords, holes[index]) for index, shell in enumerate(outer)]
    geometry = polygons[0] if len(polygons) == 1 else MultiPolygon(polygons)
    if geometry.is_empty or not geometry.is_valid:
        raise ValueError(f'Invalid assembled geometry: {explain_validity(geometry)}')
    return geometry, tags, {'outer': outer_check, 'inner': inner_check, 'ignoredMembers': ignored,
                            'validity': explain_validity(geometry), 'geometryType': geometry.geom_type,
                            'autoRepaired': False}


def build_boundaries(directory=CITY):
    directory = Path(directory)
    membership_path = directory / 'beijing-relation.json'
    membership_source = json.loads(membership_path.with_suffix('.source.json').read_text())
    if membership_source['sha256'] != digest(membership_path):
        raise ValueError('City relation membership checksum mismatch')
    parent = next(item for item in json.loads(membership_path.read_text())['elements']
                  if item['type'] == 'relation' and item['id'] == CITY_RELATION)
    ids = [member['ref'] for member in parent['members']
           if member['type'] == 'relation' and member['role'] == 'subarea']
    if len(ids) != 16 or len(set(ids)) != 16:
        raise ValueError(f'Expected 16 unique district subareas, found {ids}')
    sources, failures = {}, []
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = {pool.submit(fetch_relation, relation_id, directory): relation_id for relation_id in ids}
        for future in as_completed(futures):
            relation_id = futures[future]
            try:
                sources[relation_id] = future.result()
                print(f'Fetched/cached district {relation_id}', flush=True)
            except Exception as error:
                failures.append({'relationId': relation_id, 'error': str(error)})
    if failures:
        save(directory / 'boundaries-report.json', {'status': 'source-fetch-failed', 'failures': failures})
        raise ValueError(f'{len(failures)} district sources could not be fetched; inspect boundaries-report.json')
    project = Transformer.from_crs(4326, 32650, always_xy=True).transform
    features, checks, projected = [], [], []
    for relation_id in ids:
        path, source = sources[relation_id]
        try:
            geometry, tags, check = district_geometry(path, relation_id)
            meters = transform(geometry, project, interleaved=False)
            if not meters.is_valid:
                raise ValueError(f'Invalid after projection: {explain_validity(meters)}')
        except Exception as error:
            failures.append({'relationId': relation_id, 'error': str(error)})
            continue
        properties = {'id': f'osm/relation/{relation_id}', 'name': tags.get('name:zh', tags.get('name')),
                      'nameEn': tags.get('name:en'), 'osmRelationId': relation_id,
                      'osmVersion': source['osmVersion'], 'osmTimestamp': source['osmTimestamp'],
                      'adminLevel': tags.get('admin_level'), 'areaKm2': meters.area / 1e6,
                      'source': 'OpenStreetMap', 'sourcePath': source['path'], 'sourceSha256': source['sha256']}
        parts = list(geometry.geoms) if geometry.geom_type == 'MultiPolygon' else [geometry]
        check['components'] = [{'index': index, 'boundsWgs84': list(part.bounds),
                                'areaKm2': transform(part, project, interleaved=False).area / 1e6}
                               for index, part in enumerate(parts)]
        features.append({'type': 'Feature', 'id': properties['id'], 'properties': properties, 'geometry': mapping(geometry)})
        checks.append({**properties, **check})
        projected.append(meters)
    if failures:
        save(directory / 'boundaries-report.json', {'status': 'geometry-validation-failed', 'failures': failures,
                                                    'districts': checks})
        raise ValueError('District geometry is incomplete/invalid; source topology needs review')
    names = {feature['properties']['name'] for feature in features}
    names_check = {'expected': sorted(EXPECTED_NAMES), 'actual': sorted(names), 'passed': names == EXPECTED_NAMES}
    overlaps = []
    for left, right in itertools.combinations(range(len(features)), 2):
        area = projected[left].intersection(projected[right]).area
        if area > 0:
            overlaps.append({'districts': [features[index]['properties']['name'] for index in (left, right)],
                             'areaM2': area, 'aboveNumericalTolerance': area > AREA_TOLERANCE_M2})
    city_path = ROOT / 'data/scenes/site-survey/beijing-boundary-search.json'
    city_record = next(item for item in json.loads(city_path.read_text())
                       if item['osm_type'] == 'relation' and item['osm_id'] == CITY_RELATION)
    city = shape(city_record['geojson'])
    if not city.is_valid:
        raise ValueError(f'Nominatim city boundary invalid: {explain_validity(city)}')
    city_meters = transform(city, project, interleaved=False)
    if not city_meters.is_valid:
        raise ValueError(f'Projected city boundary invalid: {explain_validity(city_meters)}')
    union = unary_union(projected)
    outside, gap = union.difference(city_meters), city_meters.difference(union)
    discrepancy = {'cityAreaKm2': city_meters.area / 1e6, 'districtUnionAreaKm2': union.area / 1e6,
                   'sumDistrictAreaKm2': sum(g.area for g in projected) / 1e6,
                   'outsideCityM2': outside.area, 'cityNotCoveredM2': gap.area,
                   'symmetricDifferenceM2': outside.area + gap.area,
                   'symmetricDifferenceFraction': (outside.area + gap.area) / city_meters.area,
                   'exactTopologicalMatch': union.equals(city_meters),
                   'withinNumericalTolerance': outside.area + gap.area <= AREA_TOLERANCE_M2}
    collection = {'type': 'FeatureCollection', 'name': '北京市16区行政边界',
                  'coordinateReferenceSystem': 'EPSG:4326', 'areaCalculationCrs': 'EPSG:32650',
                  'attribution': '© OpenStreetMap contributors', 'license': 'ODbL 1.0', 'features': features}
    save(directory / 'districts.geojson', collection)
    save(directory / 'beijing.geojson', {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'id': 'osm/relation/912940', 'properties': {'name': city_record['name'],
         'source': 'Nominatim / OpenStreetMap', 'sourcePath': str(city_path.relative_to(ROOT)),
         'sourceSha256': digest(city_path)}, 'geometry': mapping(city)}]})
    needs_review = not names_check['passed'] or any(item['aboveNumericalTolerance'] for item in overlaps) or not discrepancy['withinNumericalTolerance']
    report = {'status': 'requires-boundary-review' if needs_review else 'validated',
              'districtCount': len(features), 'expectedDistrictCount': 16, 'names': names_check,
              'geometryAssembly': 'Explicit outer/inner ways; polygonize_full rejects dangling/cut/invalid rings; no buffer, make_valid or snapping',
              'areaCrs': 'EPSG:32650', 'numericalAreaToleranceM2': AREA_TOLERANCE_M2,
              'districts': checks, 'pairwiseOverlaps': overlaps,
              'noAreaOverlap': not any(item['aboveNumericalTolerance'] for item in overlaps),
              'cityComparison': discrepancy, 'membershipSource': membership_source,
              'districtSources': [sources[relation_id][1] for relation_id in ids],
              'cityBoundarySource': {'path': str(city_path.relative_to(ROOT)), 'sha256': digest(city_path),
                                     'osmRelationId': CITY_RELATION, 'provider': 'Nominatim / OpenStreetMap',
                                     'accessedAt': None, 'note': 'Existing snapshot lacks fetch timestamp; do not invent one'},
              'outputs': {name: {'sha256': digest(directory / name), 'bytes': (directory / name).stat().st_size}
                          for name in ('districts.geojson', 'beijing.geojson')},
              'limitations': ['OpenStreetMap administrative boundary snapshots are not a certified legal boundary survey',
                              'OSM API district timestamps and existing Nominatim city snapshot may differ',
                              'All disconnected polygon components are retained; source area need not equal official statistical area',
                              'No geometry repair or boundary substitution is applied']}
    save(directory / 'boundaries-report.json', report)
    return report


if __name__ == '__main__':
    report = build_boundaries()
    print(json.dumps({key: report[key] for key in ('status', 'districtCount', 'noAreaOverlap', 'cityComparison')},
                     ensure_ascii=False, indent=2))
