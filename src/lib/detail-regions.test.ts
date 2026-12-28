import { describe, expect, it } from 'vitest';
import type { DetailRegion } from './types';
import { contains, detailOpacity, detailPlacement, detailSizeMatches, validateDetailRegions, visibleDetails } from './detail-regions';
import { parseView, serializeView } from './view';

const coreDetail: DetailRegion = {
  id: 'core', bounds: [512, 512, 128, 128], sourceWidth: 2048, sourceHeight: 2048,
  dzi_url: '/releases/core/map.dzi', maxZoom: 2
};
const host = { width: 1024, height: 1024 };

describe('same-coordinate detail contract', () => {
  it('maps the 16× native core density without changing host coordinates', () => {
    expect(validateDetailRegions([coreDetail], host).invalid).toBe(false);
    expect(detailPlacement(coreDetail, host.width)).toEqual({ x: 0.5, y: 0.5, width: 0.125 });
    expect(parseView(serializeView({ x: 0.56, y: 0.59, zoom: 28 }), host)?.zoom).toBe(28);
    expect(detailSizeMatches(coreDetail, 1254, 1254)).toBe(false);
  });
  it('uses host width on both axes for a non-square host and detail', () => {
    const region = { ...coreDetail, bounds: [512, 1024, 256, 512] as [number, number, number, number], sourceWidth: 1024 };
    expect(validateDetailRegions([region], { width: 1024, height: 2048 }).invalid).toBe(false);
    expect(detailPlacement(region, 1024)).toEqual({ x: 0.5, y: 1, width: 0.25 });
    expect(contains(region.bounds, { x: 600, y: 1400 })).toBe(true);
    expect(contains(region.bounds, { x: 768, y: 1400 })).toBe(false);
  });
  it('rejects invalid geometry and ambiguous overlapping regions without rejecting the host', () => {
    for (const bad of [
      { ...coreDetail, bounds: [1000, 512, 128, 128] },
      { ...coreDetail, bounds: [512, 512, 128, 64] },
      { ...coreDetail, sourceWidth: 2048.5 },
      { ...coreDetail, maxZoom: 0 },
      { ...coreDetail, dzi_url: '/huge.png' }
    ]) expect(validateDetailRegions([bad], host)).toEqual({ regions: [], invalid: true });
    expect(validateDetailRegions([coreDetail, coreDetail], host).invalid).toBe(true);
    expect(validateDetailRegions([coreDetail, { ...coreDetail, id: 'overlap' }], host).invalid).toBe(true);
  });
  it('does not fetch details at a coarse zoom or outside the viewport, and caps visible demand', () => {
    expect(visibleDetails([coreDetail], [0, 0, 1024, 1024], { x: 512, y: 512 }, 0.5)).toEqual([]);
    expect(visibleDetails([coreDetail], [0, 0, 256, 256], { x: 128, y: 128 }, 4)).toEqual([]);
    const regions = Array.from({ length: 5 }, (_, i) => ({ ...coreDetail, id: `${i}`,
      bounds: [i * 128, 0, 128, 128] as [number, number, number, number] }));
    const wanted = visibleDetails(regions, [0, 0, 1024, 1024], { x: 540, y: 64 }, 1);
    expect(wanted).toHaveLength(3);
    expect(wanted[0].id).toBe('4');
  });
  it('computes smoothstep cross-fade opacity across the coarse-to-fine zoom band', () => {
    expect(detailOpacity(0.5)).toBe(0);
    expect(detailOpacity(1.0)).toBe(0);
    expect(detailOpacity(1.5)).toBeCloseTo(0.5, 6);
    expect(detailOpacity(2.0)).toBe(1);
    expect(detailOpacity(8.0)).toBe(1);
  });
});
