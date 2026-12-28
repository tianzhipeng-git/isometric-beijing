import { describe, it, expect } from 'vitest';
import {
  parseView,
  serializeView,
  pixelAnchor,
  layerPlacement,
  parseLayer,
  resolveLayer,
  layerUrl,
  selectedPlaceUrl
} from './view';
describe('immediate place URL state', () => {
  const href = 'https://example.test/map?scene=beijing-overview-25m-v1&layer=preview&view=map#x=.5&y=.45&z=12.0000&extra=keep';
  it('selects without changing scene, layer, camera or unrelated parameters', () => {
    const url = selectedPlaceUrl(href, 'capital-airport-t3');
    expect(url.search).toBe(new URL(href).search);
    expect(url.pathname).toBe('/map');
    expect(url.hash).toBe('#x=.5&y=.45&z=12.0000&extra=keep&place=capital-airport-t3');
  });
  it('closes and repeatedly closes without moving the camera', () => {
    const selected = selectedPlaceUrl(href, 't3');
    const closed = selectedPlaceUrl(selected.href);
    expect(closed.href).toBe(href);
    expect(selectedPlaceUrl(closed.href).href).toBe(href);
  });
  it('replaces and repeatedly selects without duplicate place keys', () => {
    const url = selectedPlaceUrl(href + '&place=old&place=duplicate', 't3');
    expect(new URLSearchParams(url.hash.slice(1)).getAll('place')).toEqual(['t3']);
    expect(selectedPlaceUrl(url.href, 't3').href).toBe(url.href);
    expect(selectedPlaceUrl(url.href, 't2').hash).toContain('place=t2');
  });
  it('round trips Unicode and reserved characters', () => {
    const place = '首都 T3 / + & # ? %';
    expect(parseView(selectedPlaceUrl(href, place).hash)?.place).toBe(place);
  });
  it('handles selection before the initial camera URL is written', () => {
    const url = selectedPlaceUrl('https://example.test/?scene=city&layer=preview', 't3');
    expect(url.hash).toBe('#place=t3');
    expect(selectedPlaceUrl(url.href).href).toBe('https://example.test/?scene=city&layer=preview');
  });
});
describe('share view', () => {
  it('restores center, zoom and encoded place', () => {
    const view = { x: 0.321, y: 0.635, zoom: 2.8, place: '景山 / 1' };
    expect(parseView(serializeView(view))).toEqual(view);
  });
  it('rejects malformed, partial and unbounded coordinates', () => {
    for (const hash of [
      '',
      '#x=.1&y=.2',
      '#x=&y=0&z=1',
      '#x=NaN&y=0&z=1',
      '#x=2&y=0&z=1',
      '#x=0&y=0&z=0',
      '#x=0&y=0&z=Infinity'
    ])
      expect(parseView(hash)).toBeNull();
  });
  it('uses the scene aspect ratio for north-south coordinates', () => {
    const tallScene = { width: 1024, height: 2048 };
    const wideScene = { width: 2048, height: 1024 };
    const view = { x: 0.5, y: 1.75, zoom: 40 };
    expect(parseView(serializeView(view), tallScene)).toEqual({
      ...view,
      place: undefined
    });
    expect(parseView('#x=.5&y=2.01&z=1', tallScene)).toBeNull();
    expect(parseView('#x=.5&y=.75&z=1', wideScene)).toBeNull();
    expect(parseView('#x=.5&y=.5&z=.05', wideScene)?.zoom).toBe(0.05);
  });
});
describe('image coordinates', () => {
  it('normalizes both dimensions by image width for OpenSeadragon', () =>
    expect(pixelAnchor(512, 1024, 2048)).toEqual({ x: 0.25, y: 0.5 }));
});

describe('regional preview placement', () => {
  it('places the Forbidden City window at its actual scene bounds', () => {
    expect(
      layerPlacement({
        width: 2048,
        height: 2048,
        bounds: [512, 1024, 1024, 1024]
      })
    ).toEqual({
      x: 0.25,
      y: 0.5,
      width: 0.5
    });
  });
  it('keeps a 1254px source in the same 1024px scene footprint', () => {
    expect(
      layerPlacement({
        width: 2048,
        height: 2048,
        bounds: [512, 1024, 1024, 1024],
        sourceWidth: 1254,
        sourceHeight: 1254
      })
    ).toEqual({ x: 0.25, y: 0.5, width: 0.5 });
  });
  it('defaults to full scene coverage without bounds', () => {
    expect(layerPlacement({ width: 2048, height: 2048 })).toEqual({
      x: 0,
      y: 0,
      width: 1
    });
  });
});

describe('shared layer query', () => {
  it('distinguishes an omitted layer from an explicit safe choice', () => {
    expect(parseLayer('')).toBeNull();
    expect(parseLayer('?view=studio&layer=preview')).toBe('preview');
    expect(parseLayer('?layer=reference')).toBe('reference');
    expect(parseLayer('?layer=published')).toBe('published');
    expect(parseLayer('?layer=bogus')).toBe('reference');
    expect(parseLayer('?layer=')).toBe('reference');
  });
  it('restores explicit preview while preserving the published default', () => {
    expect(resolveLayer(null, { preview: true, published: true })).toBe('published');
    expect(
      resolveLayer(parseLayer('?layer=preview'), {
        preview: true,
        published: true
      })
    ).toBe('preview');
    expect(resolveLayer('reference', { preview: true, published: true })).toBe('reference');
  });
  it('falls back to reference when the requested asset is unavailable', () => {
    expect(resolveLayer('preview', { preview: false, published: true })).toBe('reference');
    expect(resolveLayer('published', { preview: true, published: false })).toBe('reference');
    expect(resolveLayer(null, { preview: true, published: false })).toBe('reference');
  });
  it('keeps workspace mode and shared camera coordinates when changing layers', () => {
    const url = layerUrl(
      'https://example.test/?scene=wangjing-residential-v1&view=studio#x=.5&y=.75&z=2',
      'preview'
    );
    expect(url.searchParams.get('view')).toBe('studio');
    expect(url.searchParams.get('layer')).toBe('preview');
    expect(url.searchParams.get('scene')).toBe('wangjing-residential-v1');
    expect(url.hash).toBe('#x=.5&y=.75&z=2');
    const moved = new URL(serializeView({ x: 0.4, y: 0.6, zoom: 3 }), url);
    expect(moved.searchParams.get('layer')).toBe('preview');
    expect(moved.searchParams.get('scene')).toBe('wangjing-residential-v1');
    expect(parseView(moved.hash)).toEqual({
      x: 0.4,
      y: 0.6,
      zoom: 3,
      place: undefined
    });
  });
});
