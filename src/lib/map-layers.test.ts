import { describe, expect, it, vi } from 'vitest';
import type OpenSeadragon from 'openseadragon';
import type { DetailRegion, MapSource } from './types';
vi.mock('openseadragon', () => ({ default: { Point: class {
  constructor(public x: number, public y: number) {}
} } }));
import { createMapLayers } from './map-layers';

const detail: DetailRegion = {
  id: 'core', bounds: [512, 512, 128, 128], sourceWidth: 2048, sourceHeight: 2048,
  dzi_url: '/core/map.dzi', maxZoom: 2
};
const source: MapSource = {
  url: '/coarse.dzi', referenceUrl: '/reference.dzi', width: 1024, height: 1024,
  status: 'preview', name: 'host', version: '1', maxZoom: 4, detailRegions: [detail]
};
class ImageItem {
  ready = false;
  opacity = 1;
  handlers = new Map<string, () => void>();
  constructor(public width = 1024, public height = 1024, public worldWidth = 1) {}
  getContentSize() { return { x: this.width, y: this.height }; }
  getFullyLoaded() { return this.ready; }
  imageToViewportZoom(ratio: number) { return ratio * this.width / (1024 * this.worldWidth); }
  viewportToImageZoom(zoom: number) { return zoom * 1024 * this.worldWidth / this.width; }
  setOpacity(value: number) { this.opacity = value; }
  setPreload() {}
  addHandler(name: string, callback: () => void) { this.handlers.set(name, callback); }
  finish() { this.ready = true; this.handlers.get('fully-loaded-change')?.(); }
}
function harness(initialView = { x: 0.5625, y: 0.5625, zoom: 24 }, mapSource = source) {
  const handlers = new Map<string, (event?: unknown) => void>();
  const items: ImageItem[] = [new ImageItem()];
  type Request = { tileSource: string; width?: number; index?: number; success: (event: unknown) => void; error: () => void };
  const requests: Request[] = [];
  const viewport = {
    center: { x: 0.5, y: 0.5 }, zoom: 1, maxZoomLevel: 2,
    getCenter() { return this.center; }, getZoom() { return this.zoom; }, getHomeZoom() { return 1; },
    getMaxZoom() { return Math.max(1, this.maxZoomLevel); },
    getBounds() { return { x: this.center.x - 0.5 / this.zoom, y: this.center.y - 0.5 / this.zoom,
      width: 1 / this.zoom, height: 1 / this.zoom }; },
    panTo(center: { x: number; y: number }) { this.center = center; },
    zoomTo(zoom: number) { this.zoom = zoom; },
    applyConstraints() { this.zoom = Math.min(this.zoom, this.getMaxZoom()); }
  };
  const map = {
    viewport,
    world: { getItemAt: (index: number) => items[index], getIndexOfItem: (item: ImageItem) => items.indexOf(item),
      removeItem: (item: ImageItem) => items.splice(items.indexOf(item), 1) },
    addTiledImage: (request: Request) => requests.push(request), open() {},
    addHandler: (name: string, callback: (event?: unknown) => void) => handlers.set(name, callback),
    removeHandler: (name: string) => handlers.delete(name)
  };
  const onError = vi.fn();
  const manager = createMapLayers(map as unknown as OpenSeadragon.Viewer, mapSource,
    { initialView, onError, onChange: vi.fn() });
  handlers.get('open')?.();
  function succeed(url: string, width: number, height = width) {
    const request = requests.find((r) => r.tileSource === url)!;
    const item = new ImageItem(width, height, request.width || 1);
    items.splice(request.index ?? items.length, 0, item);
    request.success({ item });
    return item;
  }
  return { manager, onError, handlers, items, requests, viewport, succeed };
}

describe('detail loading and fallback', () => {
  it('keeps a high shared view pending until detail tiles are ready and preserves host coordinates', () => {
    const h = harness();
    h.succeed('/coarse.dzi', 1024);
    expect(h.manager.isRestoring()).toBe(true);
    const fine = h.succeed('/core/map.dzi', 2048);
    expect(h.viewport.zoom).toBeLessThanOrEqual(4);
    expect(h.manager.isRestoring()).toBe(true);
    fine.finish();
    expect(h.viewport.zoom).toBe(24);
    expect(h.viewport.getMaxZoom()).toBe(32);
    expect(h.viewport.center).toEqual({ x: 0.5625, y: 0.5625 });
    expect(h.manager.isRestoring()).toBe(false);
    expect(h.items).toHaveLength(3);
    h.viewport.panTo({ x: 0.3, y: 0.3 });
    h.manager.constrain();
    expect(h.viewport.zoom).toBe(4);
  });
  it('retains coarse and reference images on a detail DZI failure without retry loops', () => {
    const h = harness();
    h.succeed('/coarse.dzi', 1024);
    h.requests.find((r) => r.tileSource === '/core/map.dzi')!.error();
    expect(h.manager.isRestoring()).toBe(false);
    expect(h.viewport.zoom).toBe(4);
    expect(h.items).toHaveLength(2);
    h.manager.constrain();
    expect(h.requests.filter((r) => r.tileSource === '/core/map.dzi')).toHaveLength(1);
  });
  it('removes failed detail tiles, ignores subsequent stale tile errors and lowers the zoom limit', () => {
    const h = harness();
    h.succeed('/coarse.dzi', 1024);
    const fine = h.succeed('/core/map.dzi', 2048);
    fine.finish();
    h.handlers.get('tile-load-failed')?.({ tiledImage: fine });
    h.handlers.get('tile-load-failed')?.({ tiledImage: fine });
    expect(h.items).toHaveLength(2);
    expect(h.viewport.zoom).toBe(4);
    expect(h.onError).toHaveBeenCalledTimes(1);
  });
  it('rejects a DZI whose actual dimensions would distort the contract', () => {
    const h = harness();
    h.succeed('/coarse.dzi', 1024);
    h.succeed('/core/map.dzi', 1254);
    expect(h.items).toHaveLength(2);
    expect(h.viewport.zoom).toBe(4);
    expect(h.onError).toHaveBeenCalled();
  });
  it('restores a coarse high view after its own metadata loads', () => {
    const h = harness({ x: 0.2, y: 0.2, zoom: 3.5 });
    expect(h.manager.isRestoring()).toBe(true);
    h.succeed('/coarse.dzi', 1024);
    expect(h.viewport.zoom).toBe(3.5);
    expect(h.manager.isRestoring()).toBe(false);
  });
  it('does not jump back to an unfinished shared view after the user navigates', () => {
    const h = harness();
    h.succeed('/coarse.dzi', 1024);
    h.manager.cancelRestore();
    h.viewport.zoomTo(1);
    h.succeed('/core/map.dzi', 2048).finish();
    expect(h.viewport.zoom).toBe(1);
    expect(h.manager.isRestoring()).toBe(false);
  });
  it('bounds pending/cached detail sources and evicts off-screen sources when panning', () => {
    const regions = Array.from({ length: 5 }, (_, i) => ({ ...detail, id: `region-${i}`,
      dzi_url: `/fine-${i}.dzi`, bounds: [i * 128, 0, 128, 128] as [number, number, number, number] }));
    const h = harness({ x: 0.1, y: 0.1, zoom: 1 }, { ...source, detailRegions: regions });
    h.succeed('/coarse.dzi', 1024);
    expect(h.requests.filter((r) => r.tileSource.startsWith('/fine'))).toHaveLength(3);
    h.succeed('/fine-0.dzi', 2048).finish();
    h.succeed('/fine-1.dzi', 2048).finish();
    h.succeed('/fine-2.dzi', 2048).finish();
    h.viewport.panTo({ x: 0.56, y: 0.06 });
    h.viewport.zoomTo(8);
    h.manager.constrain();
    h.succeed('/fine-4.dzi', 2048).finish();
    expect(h.items.length).toBeLessThanOrEqual(5); // reference + coarse + at most 3 details
    expect(h.manager.imageAtCenter()?.getContentSize().x).toBe(2048);
  });
  it('cross-fades detail opacity smoothly as zoom crosses the coarse-to-fine band', () => {
    const h = harness({ x: 0.5625, y: 0.5625, zoom: 1.0 });
    h.succeed('/coarse.dzi', 1024);
    const fine = h.succeed('/core/map.dzi', 2048);
    fine.finish();
    expect(fine.opacity).toBe(0);
    expect(h.manager.imageAtCenter()?.getContentSize().x).toBe(1024);
    h.viewport.zoomTo(1.5);
    h.manager.constrain();
    expect(fine.opacity).toBeCloseTo(0.5, 6);
    h.viewport.zoomTo(2.0);
    h.manager.constrain();
    expect(fine.opacity).toBe(1);
    expect(h.manager.imageAtCenter()?.getContentSize().x).toBe(2048);
    h.viewport.zoomTo(0.8);
    h.manager.constrain();
    expect(fine.opacity).toBe(0);
    expect(h.manager.imageAtCenter()?.getContentSize().x).toBe(1024);
  });
});
