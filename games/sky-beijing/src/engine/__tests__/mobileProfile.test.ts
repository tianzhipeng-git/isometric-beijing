import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FrameRateGovernor,
  QUALITY_PROFILES,
  QUALITY_TIER_CHANGED_EVENT,
  QUALITY_TIER_STORAGE_KEY,
  detectDeviceQualityTier,
  getActiveQualityProfile,
  readQualityOverride,
  refreshActiveQualityProfile,
  resolveQualityTier,
  setActiveQualityTier,
  toTileBudgetProfile,
  writeQualityOverride,
} from '../mobileProfile';
import { FlightCamera } from '../camera';
import { COARSE_LAYER, FINE_5TH_RING_LAYER, rectContains } from '../dzi';
import { MapRenderer } from '../mapRenderer';
import { TileCache } from '../tileCache';
import { SoundEngine } from '../../audio/soundEngine';

describe('mobileProfile & FrameRateGovernor', () => {
  afterEach(() => {
    setActiveQualityTier('desktop');
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(QUALITY_TIER_STORAGE_KEY);
    }
  });

  it('classifies desktop, mobile-high, mobile-mid, and mobile-low devices accurately', () => {
    expect(
      detectDeviceQualityTier({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36',
        screenWidth: 1440,
        screenHeight: 900,
        hardwareConcurrency: 10,
        devicePixelRatio: 2,
      })
    ).toBe('desktop');

    expect(
      detectDeviceQualityTier({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) MicroMessenger/8.0',
        screenWidth: 932,
        screenHeight: 430,
        hardwareConcurrency: 6,
        devicePixelRatio: 3,
      })
    ).toBe('mobile-high');

    expect(
      detectDeviceQualityTier({
        userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 6) BiliApp/7.0',
        screenWidth: 844,
        screenHeight: 390,
        hardwareConcurrency: 6,
        deviceMemory: 4,
        devicePixelRatio: 2.5,
      })
    ).toBe('mobile-mid');

    expect(
      detectDeviceQualityTier({
        userAgent: 'Mozilla/5.0 (Linux; Android 10; Redmi 8) Mobile',
        screenWidth: 720,
        screenHeight: 360,
        hardwareConcurrency: 4,
        deviceMemory: 3,
        devicePixelRatio: 2,
      })
    ).toBe('mobile-low');
  });

  it('resolves user quality overrides and syncs via localStorage + custom event', () => {
    const mobileEnv = {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
      screenWidth: 844,
      screenHeight: 390,
      hardwareConcurrency: 6,
      devicePixelRatio: 3,
    };
    expect(resolveQualityTier('high', mobileEnv)).toBe('mobile-high');
    expect(resolveQualityTier('mid', mobileEnv)).toBe('mobile-mid');
    expect(resolveQualityTier('low', mobileEnv)).toBe('mobile-low');

    const storage = new Map<string, string>();
    const listeners = new Map<string, Set<() => void>>();
    const origWindow = (globalThis as { window?: unknown }).window;
    const origCustomEvent = (globalThis as { CustomEvent?: unknown }).CustomEvent;

    try {
      (globalThis as { CustomEvent?: unknown }).CustomEvent = class FakeCustomEvent {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      };
      (globalThis as { window?: unknown }).window = {
        localStorage: {
          getItem: (k: string) => storage.get(k) ?? null,
          setItem: (k: string, v: string) => { storage.set(k, v); },
          removeItem: (k: string) => { storage.delete(k); },
        },
        addEventListener: (ev: string, fn: () => void) => {
          let set = listeners.get(ev);
          if (!set) { set = new Set(); listeners.set(ev, set); }
          set.add(fn);
        },
        dispatchEvent: (ev: { type: string }) => {
          listeners.get(ev.type)?.forEach((fn) => fn());
          return true;
        },
      };

      const fired = vi.fn();
      window.addEventListener(QUALITY_TIER_CHANGED_EVENT, fired);
      writeQualityOverride('low');

      expect(readQualityOverride()).toBe('low');
      expect(getActiveQualityProfile().tier).toBe('mobile-low');
      expect(fired).toHaveBeenCalledTimes(1);

      writeQualityOverride('mid');
      expect(refreshActiveQualityProfile(mobileEnv).tier).toBe('mobile-mid');
    } finally {
      if (origWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = origWindow;
      if (origCustomEvent === undefined) delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
      else (globalThis as { CustomEvent?: unknown }).CustomEvent = origCustomEvent;
    }
  });

  it('downgrades one-way with hysteresis in FrameRateGovernor without oscillating', () => {
    const gov = new FrameRateGovernor('mobile-high', {
      lowFpsThreshold: 42,
      recoverFpsThreshold: 45,
      sustainSec: 3.0,
      cooldownSec: 2.0,
      emaAlpha: 0.25,
    });

    // Transient 2s dip should NOT downgrade
    for (let i = 0; i < 60; i++) {
      expect(gov.sample(33)).toBeNull();
    }
    // Recovering above 45fps resets accumulator
    for (let i = 0; i < 30; i++) {
      expect(gov.sample(16.6)).toBeNull();
    }
    // Outliers > 250ms (tab switch / hitch) are ignored
    expect(gov.sample(1200)).toBeNull();
    expect(gov.currentTier).toBe('mobile-high');

    // Sustained > 3s at ~30fps (33.3ms) triggers single step-down to mobile-mid
    let downgraded: string | null = null;
    for (let i = 0; i < 120; i++) {
      const res = gov.sample(33.3);
      if (res) { downgraded = res; break; }
    }
    expect(downgraded).toBe('mobile-mid');

    // During 2s cooldown, sustained low FPS does not immediately double-drop
    for (let i = 0; i < 50; i++) {
      expect(gov.sample(33.3)).toBeNull();
    }

    // After cooldown + 3s sustained drop, steps down to mobile-low and stays there
    let secondDrop: string | null = null;
    for (let i = 0; i < 140; i++) {
      const res = gov.sample(35);
      if (res) { secondDrop = res; break; }
    }
    expect(secondDrop).toBe('mobile-low');
    for (let i = 0; i < 120; i++) {
      expect(gov.sample(16.6)).toBeNull(); // Never auto-upgrades
      expect(gov.sample(45)).toBeNull();   // Already at floor
    }
    expect(gov.currentTier).toBe('mobile-low');
  });

  it('maps quality profiles to tile budgets, skips coarse tiles when inside fine bounds, and prewarms L8-only on mobile', () => {
    const budget = toTileBudgetProfile(QUALITY_PROFILES['mobile-mid']);
    expect(budget).toEqual({
      maxEntries: 120,
      maxConcurrency: 4,
      dprCap: 1.25,
      detailMaxLevelOffset: -1,
    });
    expect(rectContains([100, 100, 500, 500], [150, 150, 100, 100])).toBe(true);
    expect(rectContains([100, 100, 500, 500], [50, 150, 100, 100])).toBe(false);

    const requestedUrls: string[] = [];
    const cache = new TileCache({
      maxConcurrency: 16,
      loader: (url) => {
        requestedUrls.push(url);
        return Promise.resolve({ width: 256, height: 256 });
      },
    });
    const renderer = new MapRenderer(cache, COARSE_LAYER, FINE_5TH_RING_LAYER, undefined, true);
    renderer.setQualityProfile(QUALITY_PROFILES['mobile-mid']);

    // Inside 5th ring at ultra-low zoom (fineOpacity === 1, viewBounds strictly inside FINE_BOUNDS)
    const cam = new FlightCamera(7232, 10560, 844, 390);
    cam.snapTo({ x: 7232, y: 10560, altitude: 0.04 });
    const mockCtx = {
      save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), translate: vi.fn(),
      rotate: vi.fn(), scale: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(),
      rect: vi.fn(), clip: vi.fn(), drawImage: vi.fn(),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillStyle: '', globalAlpha: 1, globalCompositeOperation: 'source-over',
      imageSmoothingEnabled: true, imageSmoothingQuality: 'medium',
    } as unknown as CanvasRenderingContext2D;

    // Trigger render (non-awaiting manifest by creating non-deferred renderer)
    renderer.dispose();
    const cache2 = new TileCache({
      maxConcurrency: 16,
      loader: (url) => {
        requestedUrls.push(url);
        return Promise.resolve({ width: 256, height: 256 });
      },
    });
    const renderer2 = new MapRenderer(cache2, COARSE_LAYER, FINE_5TH_RING_LAYER, undefined, true);
    renderer2.setQualityProfile(QUALITY_PROFILES['mobile-mid']);
    // Prewarm via failed manifest fallback path
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 404 });
    return renderer2.loadManifest('https://example.invalid').then(() => {
      globalThis.fetch = origFetch;
      // Mobile L8-only prewarm should request coarse L8 only (no L9, no fine detail overview)
      expect(requestedUrls.some((u) => u.includes('/art_files/8/0_0.webp'))).toBe(true);
      expect(requestedUrls.some((u) => u.includes('/art_files/9/'))).toBe(false);
      expect(requestedUrls.some((u) => u.includes('fine-5th-ring'))).toBe(false);

      requestedUrls.length = 0;
      renderer2.render(mockCtx, cam, { altitude: 0.04, elapsedTime: 1, dpr: 2 });
      // View strictly inside fine-5th-ring at high zoom -> coarse tiles skipped!
      expect(requestedUrls.some((u) => u.includes('fine-5th-ring'))).toBe(true);
      expect(requestedUrls.some((u) => u.includes('/scenes/beijing-coarse-v2/art_files/'))).toBe(false);
      renderer2.dispose();
    });
  });

  it('resumes SoundEngine from iOS interrupted AudioContext state', () => {
    const resume = vi.fn().mockResolvedValue(undefined);
    const engine = new SoundEngine();
    const internal = engine as unknown as {
      ctx: { state: string; resume: () => Promise<void> } | null;
      wasUnlocked: boolean;
    };
    internal.ctx = { state: 'interrupted', resume };
    internal.wasUnlocked = true;

    expect(engine.isRunning()).toBe(false);
    engine.resumeFromBackground();
    expect(resume).toHaveBeenCalledTimes(1);
  });
});
