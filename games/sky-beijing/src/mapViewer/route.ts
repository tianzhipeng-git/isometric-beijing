/**
 * Route helpers for the standalone Cloud Wings Map Viewer (`/map` or `#/map`).
 */

function getNormalizedBaseUrl(): string {
  const raw = import.meta.env.BASE_URL || '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

export function isMapViewerRoute(
  loc: Pick<Location, 'pathname' | 'hash'> = typeof window !== 'undefined'
    ? window.location
    : { pathname: '/', hash: '' }
): boolean {
  const path = loc.pathname.replace(/\/+$/, '').toLowerCase();
  if (path === '/map' || path.endsWith('/map')) {
    return true;
  }
  const hash = loc.hash.replace(/^#/, '').replace(/\/+$/, '').toLowerCase();
  return hash === '/map' || hash === 'map';
}

export function getMapViewerUrl(): string {
  return `${getNormalizedBaseUrl()}map`;
}

export function getGameHomeUrl(): string {
  return getNormalizedBaseUrl();
}
