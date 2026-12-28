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
    });
    await expect(adapter.init()).resolves.toBeUndefined();
    await expect(adapter.getUser()).resolves.toBeNull();
    await expect(adapter.loadCloudSave()).resolves.toBeNull();
    await expect(adapter.saveCloudSave('{"a":1}')).resolves.toBeUndefined();
    await expect(adapter.submitScore('express', 9999)).resolves.toBeUndefined();
    await expect(adapter.getLeaderboard('express')).resolves.toEqual([]);
    expect(defaultPlatform.id).toBe('web');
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
    expect(setCloudStorage).toHaveBeenLastCalledWith({ [CLOUD_SAVE_KEY]: '{"v":3}' });

    // Score submission skips <= 0 and non-improving scores.
    await adapter.submitScore('express', 0);
    await adapter.submitScore('express', -5);
    expect(submitScore).not.toHaveBeenCalled();
    await adapter.submitScore('express', 1200);
    await adapter.submitScore('express', 1000);
    await adapter.submitScore('express', 1200);
    expect(submitScore).toHaveBeenCalledTimes(1);
    await adapter.submitScore('express', 1500);
    expect(submitScore).toHaveBeenCalledTimes(2);

    // Leaderboard is cached in memory within TTL.
    const first = await adapter.getLeaderboard('express');
    const second = await adapter.getLeaderboard('express');
    expect(first).toEqual([{ rank: 1, name: '飞行员A', score: 8800, isSelf: true }]);
    expect(second).toEqual(first);
    expect(getRankList).toHaveBeenCalledTimes(1);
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
      capabilities: { cloudSave: true, leaderboard: true, auth: true, freeDrawingModes: false, mapViewer: false },
      init: async () => {},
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
});
