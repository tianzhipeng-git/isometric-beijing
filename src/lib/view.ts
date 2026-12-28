import type { MapSource } from './types';
export interface SharedView {
  x: number;
  y: number;
  zoom: number;
  place?: string;
}
export function parseView(
  hash: string,
  scene: { width: number; height: number } = { width: 1, height: 1 }
): SharedView | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const values = ['x', 'y', 'z'].map((key) => params.get(key));
  if (values.some((value) => value === null || value.trim() === '')) return null;
  const [x, y, zoom] = values.map(Number);
  if (
    ![x, y, zoom].every(Number.isFinite) ||
    x < 0 ||
    x > 1 ||
    y < 0 ||
    y > scene.height / scene.width ||
    zoom <= 0
  )
    return null;
  return { x, y, zoom, place: params.get('place') || undefined };
}
export function serializeView(view: SharedView): string {
  const params = new URLSearchParams({
    x: view.x.toFixed(5),
    y: view.y.toFixed(5),
    z: view.zoom.toFixed(4)
  });
  if (view.place) params.set('place', view.place);
  return `#${params}`;
}
export function pixelAnchor(x: number, y: number, width: number): { x: number; y: number } {
  return { x: x / width, y: y / width };
}

// OpenSeadragon world positions use the scene width on both axes; the
// candidate's native resolution does not change its geographic footprint.
export function layerPlacement(
  source: Pick<MapSource, 'width' | 'height' | 'bounds' | 'sourceWidth' | 'sourceHeight'>
): { x: number; y: number; width: number } {
  const [x, y, width] = source.bounds || [0, 0, source.width, source.height];
  return {
    x: x / source.width,
    y: y / source.width,
    width: width / source.width
  };
}

export type Layer = 'reference' | 'preview' | 'published';
export function parseLayer(search: string): Layer | null {
  const value = new URLSearchParams(search).get('layer');
  if (value === null) return null;
  return value === 'preview' || value === 'published' ? value : 'reference';
}
export function resolveLayer(
  requested: Layer | null,
  available: { preview: boolean; published: boolean }
): Layer {
  if (requested === null) return available.published ? 'published' : 'reference';
  return requested === 'reference' || available[requested] ? requested : 'reference';
}
export function layerUrl(href: string, layer: Layer): URL {
  const url = new URL(href);
  url.searchParams.set('layer', layer);
  return url;
}

// Selection is URL state even when focusing an already centered place produces
// no map animation. Preserve the camera and the scene/layer query as-is.
export function selectedPlaceUrl(href: string, place?: string): URL {
  const url = new URL(href);
  const params = new URLSearchParams(url.hash.replace(/^#/, ''));
  if (place) params.set('place', place);
  else params.delete('place');
  url.hash = params.toString();
  return url;
}
