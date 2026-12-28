import { describe, expect, it, vi } from 'vitest';
import { FlightCamera } from '../camera';
import { COARSE_LAYER, FINE_5TH_RING_LAYER, getTileGrid } from '../dzi';
import { isLayerOpaqueOverRect } from '../mapManifest';
import { MapRenderer } from '../mapRenderer';
import { TileCache } from '../tileCache';

function createMockCtx(): CanvasRenderingContext2D {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    fillStyle: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'medium',
  } as unknown as CanvasRenderingContext2D;
}

describe('MapRenderer sparse/feathered detail boundary handling', () => {
  it('renders coarse base layer at ultra_low altitude when view overlaps pruned or feathered detail edges', async () => {
    const { cols, rows } = getTileGrid(FINE_5TH_RING_LAYER, 15);
    const bits = new Uint8Array(Math.ceil((cols * rows) / 8)).fill(0xff);
    for (let r = 0; r < 10; r += 1) {
      for (let c = 0; c < 10; c += 1) {
        const idx = r * cols + c;
        bits[idx >> 3] &= ~(1 << (idx & 7));
      }
    }
    const sparseFine = {
      ...FINE_5TH_RING_LAYER,
      presence: { levels: new Map([[15, { cols, rows, bits }]]) },
    };

    // Inside bounds rect, overlapping pruned corner (tiles 0..9) -> must NOT skip coarse
    expect(isLayerOpaqueOverRect(sparseFine, 15, [6280, 9600, 160, 100])).toBe(false);
    // Inside bounds rect, right next to perimeter feather -> must NOT skip coarse
    expect(isLayerOpaqueOverRect(sparseFine, 15, [6030, 10500, 160, 100])).toBe(false);
    // Deep inside opaque interior -> safe to skip coarse
    expect(isLayerOpaqueOverRect(sparseFine, 15, [7150, 10500, 160, 100])).toBe(true);

    const requested: string[] = [];
    const cache = new TileCache({
      maxConcurrency: 32,
      loader: (url) => {
        requested.push(url);
        return Promise.resolve({ width: 256, height: 256 });
      },
    });
    const renderer = new MapRenderer(cache, COARSE_LAYER, sparseFine);
    await Promise.resolve();
    await Promise.resolve();
    requested.length = 0;

    // 1. At ultra_low inside bounds rect next to pruned corner -> coarse tiles MUST be requested
    const cam = new FlightCamera(6340, 9640, 1280, 720);
    cam.snapTo({ x: 6340, y: 9640, altitude: 0.04 });
    renderer.render(createMockCtx(), cam, { altitude: 0.04, elapsedTime: 1, dpr: 1 });
    expect(
      requested.some((u) => u.includes('/art_files/15/') && !u.includes('fine-5th-ring'))
    ).toBe(true);

    // 2. Deep inside opaque interior at ultra_low -> coarse layer can be skipped
    requested.length = 0;
    cam.snapTo({ x: 7232, y: 10560, altitude: 0.04 });
    renderer.render(createMockCtx(), cam, { altitude: 0.04, elapsedTime: 2, dpr: 1 });
    expect(
      requested.some((u) => u.includes('/art_files/15/') && !u.includes('fine-5th-ring'))
    ).toBe(false);

    renderer.dispose();
  });

  it('keeps postcard renderCleanWorldRect tile requests alive across animation frames and respects detail crossfade', async () => {
    const pendingResolvers: Array<() => void> = [];
    const requested: string[] = [];
    const cache = new TileCache({
      maxConcurrency: 2,
      loader: (url) => {
        requested.push(url);
        return new Promise((resolve) => {
          pendingResolvers.push(() => resolve({ width: 256, height: 256 }));
        });
      },
    });
    const renderer = new MapRenderer(cache, COARSE_LAYER, FINE_5TH_RING_LAYER, undefined, true);
    const mockCtx = {
      ...createMockCtx(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    // Wide postcard rect (scale = 710 / 2400 ≈ 0.296 < FINE_FADE_START):
    // needs >2 coarse tiles, should NOT request fine detail tiles.
    const first = renderer.renderCleanWorldRect(mockCtx, 0, 0, 710, 475, [6000, 9300, 2400, 1600]);
    expect(first.pendingTiles).toBeGreaterThan(2);

    // Simulate 5 background animation frames advancing cache frame counter & flushing stale queue
    for (let i = 0; i < 5; i += 1) {
      cache.beginFrame();
      cache.flushQueue();
    }

    // Drain all queued postcard tile loads; none should have been dropped as stale
    let guard = 0;
    while (pendingResolvers.length > 0 && guard < 100) {
      pendingResolvers.shift()!();
      await Promise.resolve();
      await Promise.resolve();
      guard += 1;
    }

    const second = renderer.renderCleanWorldRect(mockCtx, 0, 0, 710, 475, [6000, 9300, 2400, 1600]);
    expect(second.pendingTiles).toBe(0);
    expect(requested.some((u) => u.includes('fine-5th-ring'))).toBe(false);
    renderer.dispose();
  });
});
