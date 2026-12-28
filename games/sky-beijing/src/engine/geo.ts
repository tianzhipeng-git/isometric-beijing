import { LANDMARKS } from '../data/landmarks';
import { MAP_CONSTANTS, type WorldCoord } from '../types';

/** Published `beijing-coarse-v2` EPSG:32650 (UTM 50N) top-left origin from `scene.json`. */
const ORIGIN_32650 = {
  x0: 356885.61,
  y0: 4548987.658,
} as const;

// WGS-84 ellipsoid & UTM Zone 50N constants (EPSG:32650)
const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);
const WGS84_EP2 = WGS84_E2 / (1 - WGS84_E2);
const UTM_K0 = 0.9996;
const UTM50_LON0_RAD = (117 * Math.PI) / 180;
const UTM_FALSE_EASTING = 500000;

/** Beijing WGS-84 bounding boxes (main municipality + Qinghe exclave in SE map corner). */
const BEIJING_MAIN_BBOX = {
  minLon: 115.42,
  maxLon: 117.51,
  minLat: 39.44,
  maxLat: 41.06,
} as const;

const QINGHE_EXCLAVE_BBOX = {
  minLon: 117.48,
  maxLon: 117.76,
  minLat: 39.24,
  maxLat: 39.4,
} as const;

export interface BeijingSpawnMatch {
  coord: WorldCoord;
  lonLat: [lon: number, lat: number];
  district: string;
  nearestLandmarkNameZh: string;
}

export type SpawnLocationStatus =
  | 'idle'
  | 'locating'
  | 'in_beijing'
  | 'outside_beijing'
  | 'denied'
  | 'unavailable'
  | 'unsupported';

export interface SpawnLocationState {
  status: SpawnLocationStatus;
  match: BeijingSpawnMatch | null;
}

/** Projects WGS-84 (longitude, latitude) in degrees to EPSG:32650 (UTM Zone 50N) meters. */
export function wgs84ToUtm50N(lon: number, lat: number): { easting: number; northing: number } {
  const latRad = (lat * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const tanLat = Math.tan(latRad);

  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const T = tanLat * tanLat;
  const C = WGS84_EP2 * cosLat * cosLat;
  const A = cosLat * (lonRad - UTM50_LON0_RAD);

  const e4 = WGS84_E2 * WGS84_E2;
  const e6 = e4 * WGS84_E2;
  const M =
    WGS84_A *
    ((1 - WGS84_E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * latRad -
      ((3 * WGS84_E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * latRad) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * latRad) -
      ((35 * e6) / 3072) * Math.sin(6 * latRad));

  const A2 = A * A;
  const A3 = A2 * A;
  const A4 = A2 * A2;
  const A5 = A4 * A;
  const A6 = A4 * A2;

  const easting =
    UTM_FALSE_EASTING +
    UTM_K0 *
      N *
      (A +
        ((1 - T + C) * A3) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * WGS84_EP2) * A5) / 120);

  const northing =
    UTM_K0 *
    (M +
      N *
        tanLat *
        (A2 / 2 +
          ((5 - T + 9 * C + 4 * C * C) * A4) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * WGS84_EP2) * A6) / 720));

  return { easting, northing };
}

/** Converts WGS-84 (longitude, latitude) directly into `beijing-coarse-v2` world pixel coords. */
export function lonLatToWorldCoord(lon: number, lat: number): WorldCoord {
  const { easting, northing } = wgs84ToUtm50N(lon, lat);
  return {
    x: (easting - ORIGIN_32650.x0) / MAP_CONSTANTS.METERS_PER_COARSE_PX,
    y: (ORIGIN_32650.y0 - northing) / MAP_CONSTANTS.METERS_PER_COARSE_PX,
  };
}

function inBbox(
  lon: number,
  lat: number,
  box: { minLon: number; maxLon: number; minLat: number; maxLat: number }
): boolean {
  return lon >= box.minLon && lon <= box.maxLon && lat >= box.minLat && lat <= box.maxLat;
}

/** Returns true when (lon, lat) is within Beijing bounds and inside the playable map extent. */
export function isLonLatInBeijing(lon: number, lat: number): boolean {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  if (!inBbox(lon, lat, BEIJING_MAIN_BBOX) && !inBbox(lon, lat, QINGHE_EXCLAVE_BBOX)) {
    return false;
  }
  const coord = lonLatToWorldCoord(lon, lat);
  const b = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
  return (
    Number.isFinite(coord.x) &&
    Number.isFinite(coord.y) &&
    coord.x >= b.minX &&
    coord.x <= b.maxX &&
    coord.y >= b.minY &&
    coord.y <= b.maxY
  );
}

/** Resolves a WGS-84 coordinate to a Beijing takeoff spawn match, or null if outside Beijing. */
export function resolveBeijingSpawn(lon: number, lat: number): BeijingSpawnMatch | null {
  if (!isLonLatInBeijing(lon, lat)) return null;
  const coord = lonLatToWorldCoord(lon, lat);

  let nearest = LANDMARKS[0];
  let bestSq = Infinity;
  for (const lm of LANDMARKS) {
    const sq = (lm.coord.x - coord.x) ** 2 + (lm.coord.y - coord.y) ** 2;
    if (sq < bestSq) {
      bestSq = sq;
      nearest = lm;
    }
  }

  return {
    coord,
    lonLat: [lon, lat],
    district: nearest.district,
    nearestLandmarkNameZh: nearest.nameZh,
  };
}

/** Minimum distance (in coarse world px) kept away from MAP_CONSTANTS.START_COORD on random takeoff. */
const RANDOM_SPAWN_EXCLUSION_RADIUS_PX = 240;

/**
 * Picks a random safe takeoff coordinate within `MAP_CONSTANTS.RANDOM_SPAWN_BOUNDS`
 * (strictly inside the high-detail 5th-ring map region), avoiding the legacy center anchor.
 */
export function pickRandomTakeoffCoord(rng: () => number = Math.random): WorldCoord {
  const b = MAP_CONSTANTS.RANDOM_SPAWN_BOUNDS;
  const avoid = MAP_CONSTANTS.START_COORD;
  const minDistSq = RANDOM_SPAWN_EXCLUSION_RADIUS_PX * RANDOM_SPAWN_EXCLUSION_RADIUS_PX;
  const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5);

  for (let i = 0; i < 16; i++) {
    const x = b.minX + clamp01(rng()) * (b.maxX - b.minX);
    const y = b.minY + clamp01(rng()) * (b.maxY - b.minY);
    const dx = x - avoid.x;
    const dy = y - avoid.y;
    if (dx * dx + dy * dy >= minDistSq) {
      return { x, y };
    }
  }
  return {
    x: b.minX + (b.maxX - b.minX) * 0.2,
    y: b.minY + (b.maxY - b.minY) * 0.2,
  };
}

/** Requests browser geolocation permission and resolves whether it falls inside Beijing. */
export function requestBeijingGeolocation(
  options: PositionOptions = { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
): Promise<SpawnLocationState> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve({ status: 'unsupported', match: null });
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const match = resolveBeijingSpawn(pos.coords.longitude, pos.coords.latitude);
        if (match) {
          resolve({ status: 'in_beijing', match });
        } else {
          resolve({ status: 'outside_beijing', match: null });
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({ status: 'denied', match: null });
        } else {
          resolve({ status: 'unavailable', match: null });
        }
      },
      options
    );
  });
}
