import { describe, expect, it, vi } from 'vitest';
import { FlightCamera } from './camera';
import {
  COARSE_LAYER,
  DESKTOP_TILE_BUDGET,
  FINE_5TH_RING_LAYER,
  FINE_BOUNDS,
  MOBILE_TILE_BUDGET,
  WORLD_SIZE,
  chooseDziLevel,
  detailCrossfadeOpacity,
  getAncestorSlice,
  getLevelSize,
  getTileGrid,
  getTileMetrics,
  getVisibleTileRange,
  layerPixelToWorld,
  tileUrl,
  worldToLayerPixel,
} from './dzi';
import {
  decodePresenceBitset,
  encodePresenceBitset,
  fetchMapManifest,
  isTilePresent,
  parseMapManifest,
} from './mapManifest';
import { MapRenderer } from './mapRenderer';
import {
  isLonLatInBeijing,
  lonLatToWorldCoord,
  pickRandomTakeoffCoord,
  requestBeijingGeolocation,
  resolveBeijingSpawn,
} from './geo';
import { TileCache, type TileDrawable } from './tileCache';
import { MAP_CONSTANTS } from '../types';

describe('DZI pyramid math & Beijing layer alignment', () => {
  it('matches exact Beijing coarse and fine-5th-ring pyramid counts', () => {
    expect(COARSE_LAYER.maxLevel).toBe(15);
    expect(FINE_5TH_RING_LAYER.maxLevel).toBe(15);

    expect(getLevelSize(COARSE_LAYER, 15)).toEqual({ width: 17408, height: 17408 });
    expect(getTileGrid(COARSE_LAYER, 15)).toEqual({ cols: 68, rows: 68 }); // 4624 tiles
    expect(getTileGrid(COARSE_LAYER, 14)).toEqual({ cols: 34, rows: 34 }); // 1156 tiles
    expect(getTileGrid(COARSE_LAYER, 9)).toEqual({ cols: 2, rows: 2 });
    expect(getTileGrid(COARSE_LAYER, 8)).toEqual({ cols: 1, rows: 1 });

    expect(getLevelSize(FINE_5TH_RING_LAYER, 15)).toEqual({ width: 19456, height: 19456 });
    expect(getTileGrid(FINE_5TH_RING_LAYER, 15)).toEqual({ cols: 76, rows: 76 }); // 5776 tiles
    expect(getTileGrid(FINE_5TH_RING_LAYER, 14)).toEqual({ cols: 38, rows: 38 }); // 1444 tiles
    expect(getTileGrid(FINE_5TH_RING_LAYER, 8)).toEqual({ cols: 1, rows: 1 });

    expect(tileUrl(COARSE_LAYER, 15, 28, 41)).toBe('/scenes/beijing-coarse-v2/art_files/15/28_41.webp');
    expect(tileUrl(FINE_5TH_RING_LAYER, 14, 19, 19)).toBe(
      '/scenes/beijing-coarse-v2/details/fine-5th-ring/art_files/14/19_19.webp'
    );
  });

  it('computes exact DZI overlap padding and core/padded world footprints', () => {
    const corner = getTileMetrics(COARSE_LAYER, 15, 0, 0);
    expect(corner.padLeft).toBe(0);
    expect(corner.padTop).toBe(0);
    expect(corner.padRight).toBe(1);
    expect(corner.padBottom).toBe(1);
    expect(corner.imgW).toBe(257);
    expect(corner.worldX).toBe(0);
    expect(corner.worldW).toBe(256);

    const interior = getTileMetrics(COARSE_LAYER, 15, 10, 20);
    expect(interior.padLeft).toBe(1);
    expect(interior.padTop).toBe(1);
    expect(interior.padRight).toBe(1);
    expect(interior.padBottom).toBe(1);
    expect(interior.imgW).toBe(258);
    expect(interior.worldX).toBe(2560);
    expect(interior.worldY).toBe(5120);
    expect(interior.paddedWorldX).toBe(2559);
    expect(interior.paddedWorldW).toBe(258);

    const farEdge = getTileMetrics(COARSE_LAYER, 15, 67, 67);
    expect(farEdge.padRight).toBe(0);
    expect(farEdge.padBottom).toBe(0);
    expect(farEdge.worldX + farEdge.worldW).toBe(WORLD_SIZE);
    expect(farEdge.worldY + farEdge.worldH).toBe(WORLD_SIZE);
  });

  it('aligns coarse world coordinates and 8x fine-5th-ring coordinates accurately', () => {
    const [fx, fy, fw, fh] = FINE_BOUNDS;
    expect(FINE_5TH_RING_LAYER.width / fw).toBe(8);
    expect(FINE_5TH_RING_LAYER.height / fh).toBe(8);

    // Top-left and bottom-right corners of fine-5th-ring map to exact fine pixels
    expect(worldToLayerPixel(FINE_5TH_RING_LAYER, fx, fy)).toEqual({ x: 0, y: 0 });
    expect(worldToLayerPixel(FINE_5TH_RING_LAYER, fx + fw, fy + fh)).toEqual({
      x: 19456,
      y: 19456,
    });

    // Roundtrip around Forbidden City (~7232, 10560)
    const sample = { x: 7232.375, y: 10560.625 };
    const finePx = worldToLayerPixel(FINE_5TH_RING_LAYER, sample.x, sample.y);
    const back = layerPixelToWorld(FINE_5TH_RING_LAYER, finePx.x, finePx.y);
    expect(back.x).toBeCloseTo(sample.x, 8);
    expect(back.y).toBeCloseTo(sample.y, 8);

    // Fine tile (0, 0) at L15 should span exactly 32 coarse pixels (256 / 8)
    const fineTile0 = getTileMetrics(FINE_5TH_RING_LAYER, 15, 0, 0);
    expect(fineTile0.worldX).toBeCloseTo(fx, 8);
    expect(fineTile0.worldY).toBeCloseTo(fy, 8);
    expect(fineTile0.worldW).toBeCloseTo(32, 8);
    expect(fineTile0.worldH).toBeCloseTo(32, 8);
  });

  it('selects appropriate DZI levels and crossfade opacity across altitudes', () => {
    // At zoom 1.0 (1 CSS px = 1 coarse px): coarse is L15, fine is L12 (1/8 native)
    expect(chooseDziLevel(COARSE_LAYER, 1.0, 1)).toBe(15);
    expect(chooseDziLevel(FINE_5TH_RING_LAYER, 1.0, 1)).toBe(12);
    // At zoom 8.0 (1 CSS px = 1 fine px): fine reaches full native L15
    expect(chooseDziLevel(FINE_5TH_RING_LAYER, 8.0, 1)).toBe(15);
    // At high altitude zoom 0.25: coarse steps down to L13
    expect(chooseDziLevel(COARSE_LAYER, 0.25, 1)).toBe(13);

    expect(detailCrossfadeOpacity(0.8)).toBe(0);
    expect(detailCrossfadeOpacity(1.0)).toBe(0);
    expect(detailCrossfadeOpacity(1.5)).toBeCloseTo(0.5, 6);
    expect(detailCrossfadeOpacity(2.0)).toBe(1);
    expect(detailCrossfadeOpacity(5.0)).toBe(1);
  });

  it('computes exact ancestor slices for seamless tile fallback', () => {
    // Tile (col=3, row=5) at L15 is the bottom-right quadrant of (col=1, row=2) at L14
    const child = getTileMetrics(COARSE_LAYER, 15, 3, 5);
    const anc14 = getAncestorSlice(COARSE_LAYER, child, 14);
    expect(anc14).not.toBeNull();
    expect(anc14!.col).toBe(1);
    expect(anc14!.row).toBe(2);
    // Ancestor tile (1, 2) has padLeft=1, padTop=1; child occupies the second half (128..256)
    expect(anc14!.sx).toBeCloseTo(1 + 128, 6);
    expect(anc14!.sy).toBeCloseTo(1 + 128, 6);
    expect(anc14!.sw).toBeCloseTo(128, 6);
    expect(anc14!.sh).toBeCloseTo(128, 6);

    // Out-of-bounds view returns null for fine layer
    expect(getVisibleTileRange(FINE_5TH_RING_LAYER, 14, [0, 0, 1000, 1000])).toBeNull();
  });
});

describe('FlightCamera projection and flight behavior', () => {
  it('roundtrips worldToScreen <-> screenToWorld cleanly with roll and shake', () => {
    const cam = new FlightCamera(7232, 10560, 1440, 900);
    cam.snapTo({ x: 7232, y: 10560, altitude: 0.35 });
    cam.addTrauma(0.6);
    cam.update(1 / 60, { x: 7232, y: 10560, vx: 40, vy: -25, altitude: 0.35, bank: 0.85 });

    const points = [
      { x: 7232, y: 10560 },
      { x: 6500, y: 10100 },
      { x: 7900, y: 11200 },
    ];
    for (const p of points) {
      const s = cam.worldToScreen(p.x, p.y);
      const back = cam.screenToWorld(s.x, s.y);
      expect(back.x).toBeCloseTo(p.x, 6);
      expect(back.y).toBeCloseTo(p.y, 6);
    }

    const bounds = cam.getVisibleWorldBounds();
    expect(bounds[2]).toBeGreaterThan(0);
    expect(bounds[3]).toBeGreaterThan(0);
    // Camera center must lie inside visible world bounds
    expect(cam.x).toBeGreaterThan(bounds[0]);
    expect(cam.x).toBeLessThan(bounds[0] + bounds[2]);
  });

  it('zooms smoothly across all 5 altitude tiers (ultra_low to stratosphere) and leads along flight velocity', () => {
    const cam = new FlightCamera(7232, 10560, 1280, 720);
    const zUltraLow = cam.targetZoomForAltitude(0.04);
    const zLow = cam.targetZoomForAltitude(0.15);
    const zMid = cam.targetZoomForAltitude(0.5);
    const zHigh = cam.targetZoomForAltitude(0.92);
    const zHighToStrat = cam.targetZoomForAltitude(1.1);
    const zStrat = cam.targetZoomForAltitude(1.35);
    expect(zUltraLow).toBeGreaterThan(zLow);
    expect(zLow).toBeGreaterThan(zMid);
    expect(zMid).toBeGreaterThan(zHigh);
    expect(Number.isFinite(zHighToStrat)).toBe(true);
    expect(zHigh).toBeGreaterThan(zHighToStrat);
    expect(zHighToStrat).toBeGreaterThan(zStrat);
    expect(zStrat).toBeLessThan(0.55);

    // Full 17408x17408 Beijing bounds allow outer-Beijing & SE Enclave camera tracking
    cam.snapTo({ x: 16119, y: 16541, altitude: 0.92 });
    expect(cam.x).toBeGreaterThan(15000);
    expect(cam.y).toBeGreaterThan(15000);

    cam.snapTo({ x: 7232, y: 10560, altitude: 0.5 });
    for (let i = 0; i < 60; i += 1) {
      cam.update(1 / 60, { x: 7232, y: 10560, vx: 120, vy: 0, altitude: 0.5 });
    }
    // Velocity lookahead shifts camera ahead of aircraft in +X
    expect(cam.x).toBeGreaterThan(7232 + 10);
  });
});

describe('TileCache LRU, priority queue, and MapRenderer fallback', () => {
  it('enforces concurrency limits, prioritizes center tiles, and preserves pinned overviews on LRU eviction', async () => {
    const loadedUrls: string[] = [];
    const closed: string[] = [];
    const resolvers: Array<() => void> = [];

    const cache = new TileCache({
      maxEntries: 2,
      maxConcurrency: 2,
      loader: (url) =>
        new Promise<TileDrawable>((resolve) => {
          loadedUrls.push(url);
          resolvers.push(() =>
            resolve({
              width: 256,
              height: 256,
              close: () => closed.push(url),
            } as unknown as ImageBitmap)
          );
        }),
    });

    cache.beginFrame();
    // Queue 3 tiles with different priorities + 1 pinned L8 overview tile
    cache.request(COARSE_LAYER, 15, 1, 1, 30);
    cache.request(COARSE_LAYER, 15, 2, 2, 10);
    cache.request(COARSE_LAYER, 15, 3, 3, 20);
    cache.request(COARSE_LAYER, 8, 0, 0, -100);
    cache.flushQueue();

    // Concurrency = 2 -> only pinned L8 (-100) and highest priority L15 (10) start immediately
    expect(loadedUrls).toEqual([
      '/scenes/beijing-coarse-v2/art_files/8/0_0.webp',
      '/scenes/beijing-coarse-v2/art_files/15/2_2.webp',
    ]);
    expect(cache.getStats().inflight).toBe(2);

    // Finish first two loads -> triggers remaining queued loads in priority order (20 then 30)
    resolvers.shift()!();
    resolvers.shift()!();
    await Promise.resolve();
    await Promise.resolve();

    expect(loadedUrls).toEqual([
      '/scenes/beijing-coarse-v2/art_files/8/0_0.webp',
      '/scenes/beijing-coarse-v2/art_files/15/2_2.webp',
      '/scenes/beijing-coarse-v2/art_files/15/3_3.webp',
      '/scenes/beijing-coarse-v2/art_files/15/1_1.webp',
    ]);

    // Touch (2, 2) so it becomes MRU, then finish (3, 3) and (1, 1) -> maxEntries=2 evicts (3, 3) or (2, 2)
    cache.beginFrame();
    expect(cache.get(COARSE_LAYER, 15, 2, 2)).not.toBeNull();
    resolvers.shift()!(); // completes (3, 3) -> cache has pinned L8 + (2,2), (3,3)
    await Promise.resolve();
    await Promise.resolve();

    // Refresh (2, 2) again so (3, 3) is LRU when (1, 1) arrives
    expect(cache.get(COARSE_LAYER, 15, 2, 2)).not.toBeNull();
    resolvers.shift()!(); // completes (1, 1) -> evicts (3, 3), keeps pinned L8 + (2, 2) + (1, 1)
    await Promise.resolve();
    await Promise.resolve();

    expect(cache.has(COARSE_LAYER, 8, 0, 0)).toBe(true); // pinned never evicted
    expect(cache.has(COARSE_LAYER, 15, 2, 2)).toBe(true); // MRU retained
    expect(cache.has(COARSE_LAYER, 15, 1, 1)).toBe(true); // newest retained
    expect(cache.has(COARSE_LAYER, 15, 3, 3)).toBe(false); // LRU evicted
    expect(closed).toContain('/scenes/beijing-coarse-v2/art_files/15/3_3.webp');

    cache.dispose();
  });

  it('renders ancestor fallback tiles when fine/coarse high-res tiles are still loading', async () => {
    // Only overview L8/L9 tiles resolve immediately; high-res tiles stay pending.
    const cache = new TileCache({
      maxConcurrency: 16,
      loader: (url) => {
        if (url.includes('/8/') || url.includes('/9/')) {
          return Promise.resolve({ width: 256, height: 256 });
        }
        return new Promise<TileDrawable>(() => {});
      },
    });

    const renderer = new MapRenderer(cache);
    // Wait for prewarmed L8/L9 overview tiles to resolve
    await Promise.resolve();
    await Promise.resolve();

    const drawImage = vi.fn();
    const mockCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      arc: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      drawImage,
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillStyle: '',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'medium',
    } as unknown as CanvasRenderingContext2D;

    const cam = new FlightCamera(7232, 10560, 1280, 720);
    cam.snapTo({ x: 7232, y: 10560, altitude: 0.25 }); // inside fine-5th-ring, zoom > 2.0

    const metrics = renderer.render(mockCtx, cam, {
      altitude: 0.25,
      elapsedTime: 12.5,
      atmosphere: 'snow',
    });

    expect(metrics.fineOpacity).toBe(1);
    expect(metrics.fineLevel).not.toBeNull();
    expect(metrics.tilesDrawn).toBeGreaterThan(0);
    expect(metrics.ancestorFallbacks).toBe(metrics.tilesDrawn);
    expect(drawImage).toHaveBeenCalled();

    renderer.dispose();
  });
});

describe('WGS-84 to Beijing world projection & geolocation spawn', () => {
  it('projects known Beijing WGS-84 places to match published beijing-coarse-v2 anchors', () => {
    const anchors: Array<[number, number, number, number]> = [
      // [lon, lat, expectedX, expectedY] from public/scenes/beijing-coarse-v2/places.json
      [116.397026, 39.918058, 7326.65, 10412.09], // Forbidden City
      [116.275544, 39.999982, 6501.98, 9678.49],  // Summer Palace
      [116.597504, 40.079944, 8703.8, 8982.38],   // Capital Airport
      [116.410556, 39.509722, 7395.32, 14038.27], // Daxing Airport
      [116.92, 40.495, 10906.81, 5302.79],        // Miyun Reservoir
      [117.71, 39.32, 16345.36, 15716.72],        // Qinghe Exclave
    ];
    for (const [lon, lat, ex, ey] of anchors) {
      const p = lonLatToWorldCoord(lon, lat);
      expect(Math.abs(p.x - ex)).toBeLessThan(0.1);
      expect(Math.abs(p.y - ey)).toBeLessThan(0.1);
    }
  });

  it('accepts coordinates inside Beijing and rejects outside or invalid coordinates', () => {
    expect(isLonLatInBeijing(116.397, 39.918)).toBe(true);   // Forbidden City
    expect(isLonLatInBeijing(116.308, 39.983)).toBe(true);   // Haidian Zhongguancun
    expect(isLonLatInBeijing(117.71, 39.32)).toBe(true);     // Qinghe Exclave

    expect(isLonLatInBeijing(121.4737, 31.2304)).toBe(false); // Shanghai
    expect(isLonLatInBeijing(117.2009, 39.0842)).toBe(false); // Tianjin downtown
    expect(isLonLatInBeijing(139.6917, 35.6895)).toBe(false); // Tokyo
    expect(isLonLatInBeijing(Number.NaN, 39.9)).toBe(false);

    const match = resolveBeijingSpawn(116.4586, 39.9117);
    expect(match).not.toBeNull();
    expect(match!.district).toBe('晒阳区');
    expect(match!.nearestLandmarkNameZh).toBe('大花瓶大厦');
    expect(resolveBeijingSpawn(121.4737, 31.2304)).toBeNull();
  });

  it('handles browser geolocation states cleanly', async () => {
    const origNav = globalThis.navigator;
    const mockGeo = (impl: (ok: PositionCallback, err: PositionErrorCallback) => void) => {
      Object.defineProperty(globalThis, 'navigator', {
        value: { geolocation: { getCurrentPosition: impl } },
        configurable: true,
      });
    };

    try {
      mockGeo((ok) => ok({ coords: { longitude: 116.3914, latitude: 39.9045 } } as GeolocationPosition));
      const inBj = await requestBeijingGeolocation();
      expect(inBj.status).toBe('in_beijing');
      expect(inBj.match?.nearestLandmarkNameZh).toBe('中心大广场');

      mockGeo((ok) => ok({ coords: { longitude: 121.47, latitude: 31.23 } } as GeolocationPosition));
      const outBj = await requestBeijingGeolocation();
      expect(outBj.status).toBe('outside_beijing');
      expect(outBj.match).toBeNull();

      mockGeo((_ok, err) => err({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError));
      const denied = await requestBeijingGeolocation();
      expect(denied.status).toBe('denied');
      expect(denied.match).toBeNull();
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: origNav, configurable: true });
    }
  });

  it('picks randomized finite takeoff coords strictly inside RANDOM_SPAWN_BOUNDS and away from legacy center', () => {
    const b = MAP_CONSTANTS.RANDOM_SPAWN_BOUNDS;
    const [fx, fy, fw, fh] = MAP_CONSTANTS.FINE_BOUNDS;
    const center = MAP_CONSTANTS.START_COORD;
    const seen = new Set<string>();

    let seed = 42;
    const nextRng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    for (let i = 0; i < 64; i++) {
      const p = pickRandomTakeoffCoord(nextRng);
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(p.x).toBeGreaterThanOrEqual(b.minX);
      expect(p.x).toBeLessThanOrEqual(b.maxX);
      expect(p.y).toBeGreaterThanOrEqual(b.minY);
      expect(p.y).toBeLessThanOrEqual(b.maxY);
      expect(p.x).toBeGreaterThanOrEqual(fx);
      expect(p.x).toBeLessThanOrEqual(fx + fw);
      expect(p.y).toBeGreaterThanOrEqual(fy);
      expect(p.y).toBeLessThanOrEqual(fy + fh);
      expect(Math.hypot(p.x - center.x, p.y - center.y)).toBeGreaterThanOrEqual(240);
      seen.add(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
    expect(seen.size).toBeGreaterThan(50);

    // Deterministic fallback when rng always hits the excluded center
    const fallback = pickRandomTakeoffCoord(() => 0.5);
    expect(Number.isFinite(fallback.x) && Number.isFinite(fallback.y)).toBe(true);
    expect(fallback.x).toBeGreaterThanOrEqual(b.minX);
    expect(fallback.x).toBeLessThanOrEqual(b.maxX);
    expect(Math.hypot(fallback.x - center.x, fallback.y - center.y)).toBeGreaterThanOrEqual(240);
  });
});

describe('mapManifest presence bitset, TileBudgetProfile, and multi-detail MapRenderer', () => {
  it('encodes and decodes tile presence bitsets accurately', () => {
    const [cols, rows] = [5, 4];
    const raw = new Uint8Array(Math.ceil((cols * rows) / 8));
    for (const [c, r] of [[0, 0], [4, 0], [2, 3]]) {
      const idx = r * cols + c;
      raw[idx >> 3] |= 1 << (idx & 7);
    }
    const presence = { levels: new Map([[14, decodePresenceBitset(encodePresenceBitset(raw), cols, rows)]]) };
    expect(isTilePresent(presence, 14, 0, 0)).toBe(true);
    expect(isTilePresent(presence, 14, 4, 0)).toBe(true);
    expect(isTilePresent(presence, 14, 2, 3)).toBe(true);
    expect(isTilePresent(presence, 14, 1, 0)).toBe(false);
    expect(isTilePresent(presence, 14, -1, 0)).toBe(false);
    expect(isTilePresent(presence, 14, 5, 0)).toBe(false);
    expect(isTilePresent(undefined, 14, 1, 0)).toBe(true);
  });

  it('skips absent tiles in TileCache without network fetch or miss count and tracks overview readiness', async () => {
    const requestedUrls: string[] = [];
    let resolveL8: ((img: TileDrawable) => void) | null = null;
    const cache = new TileCache({
      budget: DESKTOP_TILE_BUDGET,
      loader: (url) => {
        requestedUrls.push(url);
        return url.endsWith('/8/0_0.webp')
          ? new Promise<TileDrawable>((res) => { resolveL8 = res; })
          : Promise.resolve({ width: 256, height: 256 });
      },
    });
    const bitsL15 = new Uint8Array(Math.ceil((68 * 68) / 8));
    bitsL15[0] = 0b00000010; // only col=1, row=0 present
    const layer = {
      ...COARSE_LAYER,
      presence: { levels: new Map([[15, { cols: 68, rows: 68, bits: bitsL15 }]]) },
    };

    expect(cache.request(layer, 15, 0, 0, 1)).toBeNull();
    cache.flushQueue();
    expect(cache.getStats().misses).toBe(0);
    expect(requestedUrls).toEqual([]);

    expect(cache.request(layer, 15, 1, 0, 1)).toBeNull();
    cache.flushQueue();
    expect(cache.getStats().misses).toBe(1);
    expect(requestedUrls).toEqual(['/scenes/beijing-coarse-v2/art_files/15/1_0.webp']);

    expect(cache.isOverviewReady(layer)).toBe(false);
    cache.prewarmOverview(layer);
    expect(cache.isOverviewReady(layer)).toBe(false);
    resolveL8!({ width: 256, height: 256 });
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.isOverviewReady(layer)).toBe(true);

    const failingCache = new TileCache({ loader: () => Promise.reject(new Error('offline')) });
    failingCache.prewarmOverview(COARSE_LAYER);
    await Promise.resolve();
    await Promise.resolve();
    expect(failingCache.isOverviewReady(COARSE_LAYER)).toBe(true);

    cache.setBudgetProfile({ ...MOBILE_TILE_BUDGET, maxEntries: 1 });
    cache.request(layer, 14, 0, 0, 1);
    cache.request(layer, 14, 1, 0, 2);
    cache.flushQueue();
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.getStats().cached - cache.getStats().pinned).toBeLessThanOrEqual(1);
    cache.dispose();
    failingCache.dispose();
  });

  it('parses multi-detail manifests, gracefully falls back on fetch failure, and applies budget profile in MapRenderer', async () => {
    const rawManifest = {
      schemaVersion: 1, sceneId: 'beijing-coarse-v2', version: 'v2-test',
      metersPerWorldPx: 12.5, worldSize: WORLD_SIZE, backdropColor: '#14181B',
      baseLayer: {
        id: 'coarse', width: WORLD_SIZE, height: WORLD_SIZE, tileSize: 256, overlap: 1,
        format: 'webp' as const, minLevel: 8, maxLevel: 15, tilesBaseUrl: 'v2-test/coarse',
        bounds: [0, 0, WORLD_SIZE, WORLD_SIZE] as [number, number, number, number],
        metersPerSourcePixel: 12.5, hasAlphaFeather: false,
        presence: { '8': encodePresenceBitset(new Uint8Array([1])) },
      },
      detailLayers: [
        {
          id: 'fine-5th-ring', width: 19456, height: 19456, tileSize: 256, overlap: 1,
          format: 'webp' as const, minLevel: 8, maxLevel: 15, tilesBaseUrl: 'v2-test/fine-5th-ring',
          bounds: FINE_BOUNDS, metersPerSourcePixel: 1.5625, hasAlphaFeather: true,
        },
        {
          id: 'fine-east-subcenter', width: 4096, height: 4096, tileSize: 256, overlap: 1,
          format: 'webp' as const, minLevel: 8, maxLevel: 12, tilesBaseUrl: 'v2-test/fine-east-subcenter',
          bounds: [7100, 10400, 512, 512] as [number, number, number, number],
          metersPerSourcePixel: 1.5625, hasAlphaFeather: true,
        },
      ],
    };

    const parsed = parseMapManifest(rawManifest, 'https://cdn.example.com/beijing-coarse-v2');
    expect(parsed.baseLayer.tilesBaseUrl).toBe('https://cdn.example.com/beijing-coarse-v2/v2-test/coarse');
    expect(parsed.detailLayers).toHaveLength(2);
    expect(isTilePresent(parsed.baseLayer.presence, 8, 0, 0)).toBe(true);

    const origFetch = globalThis.fetch;
    const requestedTiles: string[] = [];
    const cache = new TileCache({
      maxConcurrency: 16,
      loader: (url) => { requestedTiles.push(url); return Promise.resolve({ width: 256, height: 256 }); },
    });
    const renderer = new MapRenderer(cache);
    try {
      globalThis.fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 404 });
      expect(await fetchMapManifest('https://cdn.example.com/missing')).toBeNull();
      expect(await renderer.loadManifest('https://cdn.example.com/missing')).toBe(false);
      globalThis.fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => rawManifest });
      expect(await renderer.loadManifest('https://cdn.example.com/beijing-coarse-v2')).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }

    await Promise.resolve();
    await Promise.resolve();
    expect(renderer.isOverviewReady()).toBe(true);

    renderer.setBudgetProfile(MOBILE_TILE_BUDGET);
    const mockCtx = {
      save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), translate: vi.fn(),
      rotate: vi.fn(), scale: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(),
      rect: vi.fn(), clip: vi.fn(), drawImage: vi.fn(),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillStyle: '', globalAlpha: 1, globalCompositeOperation: 'source-over',
      imageSmoothingEnabled: true, imageSmoothingQuality: 'medium',
    } as unknown as CanvasRenderingContext2D;

    const cam = new FlightCamera(7232, 10560, 1280, 720);
    cam.snapTo({ x: 7232, y: 10560, altitude: 0.04 });
    const metrics = renderer.render(mockCtx, cam, { altitude: 0.04, elapsedTime: 1, dpr: 2 });
    expect(metrics.fineLevel).toBeLessThanOrEqual(14);
    expect(requestedTiles.some((u) => u.includes('/v2-test/fine-5th-ring/'))).toBe(true);
    expect(requestedTiles.some((u) => u.includes('/v2-test/fine-east-subcenter/'))).toBe(true);
    renderer.dispose();
  });
});
