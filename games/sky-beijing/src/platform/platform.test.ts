import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearProgressStorage,
  createDefaultProgress,
  loadProgress,
  mergePersistedProgress,
  saveProgress,
  scheduleCloudSave,
  syncProgressWithCloud,
} from '../game/storage';
import {
  CLOUD_CHUNK_PREFIX,
  CLOUD_META_KEY,
  CLOUD_SAVE_KEY,
  createBilibiliToyPlatformAdapter,
  isToyRateLimitError,
  type ToySdkLike,
} from './bilibiliToy';
import { resetCloudSaveScheduler } from './cloudSync';
import { platform as defaultPlatform } from './index';
import { createWebPlatformAdapter } from './web';

afterEach(() => {
  resetCloudSaveScheduler();
  clearProgressStorage();
  vi.useRealTimers();
});

describe('web platform adapter', () => {
  it('exposes web capabilities and lightweight no-op methods', async () => {
    const adapter = createWebPlatformAdapter();
    expect(adapter.id).toBe('web');
    expect(adapter.capabilities).toEqual({
      cloudSave: false,
      leaderboard: false,
      auth: false,
      freeDrawingModes: true,
      mapViewer: true,
      geolocation: true,
    });
    await expect(adapter.init()).resolves.toBeUndefined();
    await expect(adapter.getUser()).resolves.toBeNull();
    await expect(adapter.loadCloudSave()).resolves.toBeNull();
    await expect(adapter.saveCloudSave('{"a":1}')).resolves.toBeUndefined();
    await expect(adapter.submitScore('express', 9999)).resolves.toBeUndefined();
    await expect(adapter.getLeaderboard('express')).resolves.toEqual([]);
    expect(defaultPlatform.id).toBe('web');
    const listener = vi.fn();
    const unsub = adapter.onSafeAreaChange(listener);
    expect(listener).not.toHaveBeenCalled();
    expect(() => unsub()).not.toThrow();
  });
});

describe('bilibili-toy platform adapter', () => {
  it('degrades gracefully when window.toy SDK is absent', async () => {
    const adapter = createBilibiliToyPlatformAdapter({ getSdk: () => null });
    expect(adapter.id).toBe('bilibili-toy');
    expect(adapter.capabilities).toEqual({
      cloudSave: true,
      leaderboard: true,
      auth: true,
      freeDrawingModes: false,
      mapViewer: false,
      geolocation: false,
    });
    await expect(adapter.init()).resolves.toBeUndefined();
    await expect(adapter.getUser()).resolves.toBeNull();
    await expect(adapter.loadCloudSave()).resolves.toBeNull();
    await expect(adapter.saveCloudSave('{"bestScore":10}')).resolves.toBeUndefined();
    await expect(adapter.submitScore('express', 500)).resolves.toBeUndefined();
    await expect(adapter.getLeaderboard('express')).resolves.toEqual([]);
  });

  it('retries 307044 http_error with exponential backoff and stops gracefully on exhaustion', async () => {
    expect(isToyRateLimitError({ type: 'http_error', code: 307044 })).toBe(true);
    expect(isToyRateLimitError({ type: 'http_error', code: 500 })).toBe(false);

    const delays: number[] = [];
    let calls = 0;
    const sdk: ToySdkLike = {
      getCloudStorage: vi.fn(async () => {
        calls += 1;
        if (calls < 3) {
          throw { type: 'http_error', code: 307044, message: '请求过于频繁' };
        }
        return { [CLOUD_SAVE_KEY]: '{"bestScore":4200}' };
      }),
    };

    const adapter = createBilibiliToyPlatformAdapter({
      getSdk: () => sdk,
      backoffBaseMs: 100,
      maxRetries: 3,
      delay: async (ms) => {
        delays.push(ms);
      },
    });

    const loaded = await adapter.loadCloudSave();
    expect(loaded).toBe('{"bestScore":4200}');
    expect(calls).toBe(3);
    expect(delays).toEqual([100, 200]);

    // Exhausted retries degrade cleanly to null without throwing.
    const alwaysRateLimited: ToySdkLike = {
      getCloudStorage: vi.fn(async () => {
        throw { type: 'http_error', code: 307044 };
      }),
    };
    const exhaustedDelays: number[] = [];
    const adapter2 = createBilibiliToyPlatformAdapter({
      getSdk: () => alwaysRateLimited,
      backoffBaseMs: 50,
      maxRetries: 2,
      delay: async (ms) => {
        exhaustedDelays.push(ms);
      },
    });
    await expect(adapter2.loadCloudSave()).resolves.toBeNull();
    expect(exhaustedDelays).toEqual([50, 100]);
  });

  it('debounces saveCloudSave, skips non-positive or non-improving submitScore, and caches leaderboard', async () => {
    vi.useFakeTimers();
    let clock = 10_000;
    const setCloudStorage = vi.fn(async () => ({}));
    const submitScore = vi.fn(async () => ({}));
    const getRankList = vi.fn(async () => ({
      list: [{ rank: 1, name: '飞行员A', score: 8800, isSelf: true }],
    }));

    const adapter = createBilibiliToyPlatformAdapter({
      getSdk: () => ({ setCloudStorage, submitScore, getRankList }),
      minSaveIntervalMs: 5000,
      leaderboardCacheTtlMs: 30_000,
      now: () => clock,
    });

    // First save fires immediately; rapid subsequent saves coalesce into one debounced write.
    await adapter.saveCloudSave('{"v":1}');
    expect(setCloudStorage).toHaveBeenCalledTimes(1);
    clock += 1000;
    const p2 = adapter.saveCloudSave('{"v":2}');
    const p3 = adapter.saveCloudSave('{"v":3}');
    expect(setCloudStorage).toHaveBeenCalledTimes(1);
    clock += 4000;
    await vi.advanceTimersByTimeAsync(4000);
    await Promise.all([p2, p3]);
    expect(setCloudStorage).toHaveBeenCalledTimes(2);
    expect(setCloudStorage).toHaveBeenLastCalledWith({
      [CLOUD_META_KEY]: JSON.stringify({ v: 2, n: 1 }),
      [`${CLOUD_CHUNK_PREFIX}0`]: '{"v":3}',
    });

    // Score submission skips <= 0 and non-improving scores, and maps modes to numeric boards 1..5.
    await adapter.submitScore('express', 0);
    await adapter.submitScore('express', -5);
    expect(submitScore).not.toHaveBeenCalled();
    await adapter.submitScore('express', 1200);
    await adapter.submitScore('express', 1000);
    await adapter.submitScore('express', 1200);
    expect(submitScore).toHaveBeenCalledTimes(1);
    expect(submitScore).toHaveBeenLastCalledWith({ board: 1, score: 1200 });
    await adapter.submitScore('expedition', 1500);
    expect(submitScore).toHaveBeenCalledTimes(2);
    expect(submitScore).toHaveBeenLastCalledWith({ board: 2, score: 1500 });

    // Leaderboard is cached in memory within TTL and passes numeric board + period.
    const first = await adapter.getLeaderboard('express');
    const second = await adapter.getLeaderboard('express');
    expect(first).toEqual([{ rank: 1, name: '飞行员A', score: 8800, isSelf: true }]);
    expect(second).toEqual(first);
    expect(getRankList).toHaveBeenCalledTimes(1);
    expect(getRankList).toHaveBeenCalledWith({ board: 1, period: 'all', limit: 20 });
  });

  it('chunks large UTF-8 cloud saves under 1024 bytes per value, reads getUserProfile, and respects getMyRank.ranked', async () => {
    let remoteStore: Record<string, string> = {};
    const sdk: ToySdkLike = {
      getUserProfile: vi.fn(async () => ({
        nickname: '云端飞行员',
        avatar: 'https://i0.hdslb.com/face.png',
        toyOpenId: 'open_abc',
      })),
      setCloudStorage: vi.fn(async (items) => {
        remoteStore = { ...remoteStore, ...items };
      }),
      getCloudStorage: vi.fn(async () => ({ ...remoteStore })),
      getRankList: vi.fn(async () => [
        { rank: 1, score: 5000, nickname: '榜一', avatar: '' },
      ]),
      getMyRank: vi.fn(async (req) =>
        req?.board === 3
          ? { ranked: true, rank: 12, score: 1800, scoreNote: '' }
          : { ranked: false, rank: 0, score: 0, scoreNote: '' }
      ),
    };

    const adapter = createBilibiliToyPlatformAdapter({ getSdk: () => sdk });

    const user = await adapter.getUser();
    expect(user).toEqual({
      id: 'open_abc',
      name: '云端飞行员',
      avatar: 'https://i0.hdslb.com/face.png',
    });

    // Large payload with CJK characters (> 3000 UTF-8 bytes) splits into <= 1024-byte chunks in 1 call.
    const largePayload = JSON.stringify({
      bestScore: 9999,
      landmarks: Array.from({ length: 120 }, (_, i) => `北京故宫地标_${i}`),
    });
    expect(Buffer.byteLength(largePayload, 'utf8')).toBeGreaterThan(2500);
    await adapter.saveCloudSave(largePayload);
    expect(sdk.setCloudStorage).toHaveBeenCalledTimes(1);
    for (const val of Object.values(remoteStore)) {
      expect(Buffer.byteLength(val, 'utf8')).toBeLessThanOrEqual(1024);
    }
    await expect(adapter.loadCloudSave()).resolves.toBe(largePayload);

    // Board 3 (courier): ranked=true appends self row; board 1 (express): ranked=false does not.
    const courierBoard = await adapter.getLeaderboard('courier');
    expect(courierBoard).toHaveLength(2);
    expect(courierBoard[1]).toMatchObject({ rank: 12, score: 1800, name: '云端飞行员', isSelf: true });

    const expressBoard = await adapter.getLeaderboard('express');
    expect(expressBoard).toHaveLength(1);
  });
});

describe('cloud save merge & storage helpers', () => {
  it('merges higher scores and unions unlocks, landmarks, and enclaves', () => {
    const local = createDefaultProgress();
    local.bestScore = 5000;
    local.totalRuns = 4;
    local.discoveredLandmarks = ['forbidden_city', 'cbd_citic'];
    local.discoveredEnclaves = ['enclave_a'];
    local.economy.skyCoins = 320;
    local.economy.unlockedAircraft = ['kite', 'sparrow'];
    local.unlockedAircraft = [...local.economy.unlockedAircraft];

    const remote = createDefaultProgress();
    remote.bestScore = 9200;
    remote.totalRuns = 9;
    remote.discoveredLandmarks = ['cbd_citic', 'temple_of_heaven'];
    remote.discoveredEnclaves = ['enclave_b'];
    remote.economy.skyCoins = 800;
    remote.economy.unlockedAircraft = ['kite', 'j20'];
    remote.unlockedAircraft = [...remote.economy.unlockedAircraft];

    const merged = mergePersistedProgress(local, remote);
    expect(merged.bestScore).toBe(9200);
    expect(merged.totalRuns).toBe(9);
    expect(merged.economy.skyCoins).toBe(800);
    expect(merged.discoveredLandmarks.sort()).toEqual([
      'cbd_citic',
      'forbidden_city',
      'temple_of_heaven',
    ]);
    expect(merged.discoveredEnclaves.sort()).toEqual(['enclave_a', 'enclave_b']);
    expect(merged.unlockedAircraft.sort()).toEqual(['j20', 'kite', 'sparrow']);
  });

  it('syncProgressWithCloud merges remote into local and scheduleCloudSave debounces writes', async () => {
    vi.useFakeTimers();
    const local = createDefaultProgress();
    local.bestScore = 1500;
    local.discoveredLandmarks = ['forbidden_city'];
    saveProgress(local);

    const remote = createDefaultProgress();
    remote.bestScore = 4400;
    remote.discoveredLandmarks = ['temple_of_heaven'];

    const saveSpy = vi.fn(async (_json: string) => {});
    const mockPlatform = {
      id: 'bilibili-toy' as const,
      capabilities: { cloudSave: true, leaderboard: true, auth: true, freeDrawingModes: false, mapViewer: false, geolocation: false },
      init: async () => {},
      onSafeAreaChange: () => () => {},
      getUser: async () => null,
      loadCloudSave: async () => JSON.stringify(remote),
      saveCloudSave: saveSpy,
      submitScore: async () => {},
      getLeaderboard: async () => [],
    };

    const synced = await syncProgressWithCloud(mockPlatform);
    expect(synced.bestScore).toBe(4400);
    expect(synced.discoveredLandmarks.sort()).toEqual(['forbidden_city', 'temple_of_heaven']);
    expect(loadProgress().bestScore).toBe(4400);

    scheduleCloudSave(mockPlatform, synced, 500);
    scheduleCloudSave(mockPlatform, { ...synced, bestScore: 6000 }, 500);
    expect(saveSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(saveSpy.mock.calls[0][0] as string).bestScore).toBe(6000);
  });

  it('reads initial safeArea via async getContainerState, updates on onContainerChange, deduplicates, and unsubscribes', async () => {
    const handlers: Array<(state: unknown) => void> = [];
    const unsubSpy = vi.fn();
    const sdk: ToySdkLike = {
      getContainerState: vi.fn(async () => ({
        safeArea: { top: 44.4, right: 0, bottom: 68.2, left: -5 },
      })),
      onContainerChange: vi.fn((fn) => {
        handlers.push(fn);
        // Immediate duplicate fire from SDK should be deduplicated
        fn({ safeArea: { top: 44, right: 0, bottom: 68, left: 0 } });
        return unsubSpy;
      }),
    };

    const adapter = createBilibiliToyPlatformAdapter({ getSdk: () => sdk });
    const received: Array<{ top: number; right: number; bottom: number; left: number }> = [];
    const unsub = adapter.onSafeAreaChange((insets) => received.push(insets));
    await Promise.resolve();

    expect(received).toEqual([{ top: 44, right: 0, bottom: 68, left: 0 }]);

    handlers.forEach((fn) => fn({ safeArea: { top: 20, right: 44, bottom: 24, left: 44 } }));
    expect(received).toEqual([
      { top: 44, right: 0, bottom: 68, left: 0 },
      { top: 20, right: 44, bottom: 24, left: 44 },
    ]);

    unsub();
    expect(unsubSpy).toHaveBeenCalledTimes(1);

    // Unsupported web channel (async reject + sync throw) should degrade silently.
    const webOnlySdk: ToySdkLike = {
      getContainerState: vi.fn(async () => {
        throw new Error('unsupported');
      }),
      onContainerChange: vi.fn(() => {
        throw new Error('unsupported');
      }),
    };
    const webAdapter = createBilibiliToyPlatformAdapter({
      getSdk: () => webOnlySdk,
      isBiliApp: () => false,
    });
    const spy = vi.fn();
    expect(() => webAdapter.onSafeAreaChange(spy)()).not.toThrow();
    await Promise.resolve();
    expect(spy).not.toHaveBeenCalled();

    // In BiliApp landscape, floating capsules require >= 54px top clearance even if SDK reports 0 or unsupported.
    const appAdapter = createBilibiliToyPlatformAdapter({
      getSdk: () => ({
        getContainerState: vi.fn(async () => ({
          immersive: true,
          safeArea: { top: 0, right: 0, bottom: 20, left: 0 },
        })),
      }),
      isBiliApp: () => true,
    });
    const appInsets: Array<{ top: number; right: number; bottom: number; left: number }> = [];
    appAdapter.onSafeAreaChange((v) => appInsets.push(v));
    await Promise.resolve();
    expect(appInsets).toEqual([
      { top: 54, right: 0, bottom: 0, left: 0 },
      { top: 54, right: 0, bottom: 20, left: 0 },
    ]);
  });
});
