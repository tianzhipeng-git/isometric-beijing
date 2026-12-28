import type { DetailRegion, Rect } from './types';

export const DETAIL_CACHE_LIMIT = 3;
export const DETAIL_PRELOAD_ZOOM = 0.75;
export const DETAIL_FADE_START = 1.0;
export const DETAIL_FADE_END = 2.0;
export interface Point { x: number; y: number }

export function detailOpacity(cssPixelsPerCoarsePixel: number): number {
  if (cssPixelsPerCoarsePixel <= DETAIL_FADE_START) return 0;
  if (cssPixelsPerCoarsePixel >= DETAIL_FADE_END) return 1;
  const t = (cssPixelsPerCoarsePixel - DETAIL_FADE_START) / (DETAIL_FADE_END - DETAIL_FADE_START);
  return t * t * (3 - 2 * t);
}

export function contains(bounds: Rect, point: Point): boolean {
  const [x, y, width, height] = bounds;
  return point.x >= x && point.x < x + width && point.y >= y && point.y < y + height;
}

export function intersects(a: Rect, b: Rect): boolean {
  return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] &&
    a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
}

// A bad optional detail contract must never take the host map offline.
export function validateDetailRegions(
  value: unknown,
  host: { width: number; height: number }
): { regions: DetailRegion[]; invalid: boolean } {
  if (value === undefined) return { regions: [], invalid: false };
  const regions: DetailRegion[] = [];
  if (!Array.isArray(value)) return { regions, invalid: true };
  for (const entry of value) {
    const r = entry as DetailRegion | null;
    if (!r || typeof r.id !== 'string' || !r.id.trim() ||
      !Array.isArray(r.bounds) || r.bounds.length !== 4 || !r.bounds.every(Number.isFinite) ||
      !Number.isInteger(r.sourceWidth) || r.sourceWidth <= 0 ||
      !Number.isInteger(r.sourceHeight) || r.sourceHeight <= 0 ||
      !Number.isFinite(r.maxZoom) || r.maxZoom <= 0 ||
      typeof r.dzi_url !== 'string' || !/\.dzi(?:[?#]|$)/i.test(r.dzi_url))
      return { regions: [], invalid: true };
    const [x, y, width, height] = r.bounds;
    if (x < 0 || y < 0 || width <= 0 || height <= 0 ||
      x + width > host.width || y + height > host.height ||
      Math.abs(width / height - r.sourceWidth / r.sourceHeight) > 1e-6 ||
      regions.some((other) => other.id === r.id || intersects(other.bounds, r.bounds)))
      return { regions: [], invalid: true };
    regions.push(r);
  }
  return { regions, invalid: false };
}

export function detailPlacement(region: DetailRegion, hostWidth: number) {
  const [x, y, width] = region.bounds;
  return { x: x / hostWidth, y: y / hostWidth, width: width / hostWidth };
}

export function detailSizeMatches(region: DetailRegion, width: number, height: number): boolean {
  return width === region.sourceWidth && height === region.sourceHeight;
}

export function visibleDetails(
  regions: DetailRegion[], view: Rect, center: Point, cssPixelsPerCoarsePixel: number
): DetailRegion[] {
  if (cssPixelsPerCoarsePixel < DETAIL_PRELOAD_ZOOM) return [];
  const distance = (r: DetailRegion) => Math.hypot(
    r.bounds[0] + r.bounds[2] / 2 - center.x,
    r.bounds[1] + r.bounds[3] / 2 - center.y
  );
  return regions.filter((r) => intersects(r.bounds, view)).sort((a, b) =>
    Number(contains(b.bounds, center)) - Number(contains(a.bounds, center)) || distance(a) - distance(b)
  ).slice(0, DETAIL_CACHE_LIMIT);
}
