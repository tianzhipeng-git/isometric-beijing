import type { LeaderboardEntry, PlatformAdapter, PlatformCapabilities, PlatformUser } from './types';

export const CLOUD_SAVE_KEY = 'cloud_wings_progress_v2';
const RATE_LIMIT_CODE = 307044;
const DEFAULT_MIN_SAVE_INTERVAL_MS = 5000;
const DEFAULT_LEADERBOARD_CACHE_TTL_MS = 30000;
const DEFAULT_BACKOFF_BASE_MS = 1000;
const DEFAULT_MAX_RETRIES = 3;

const BILIBILI_TOY_CAPABILITIES: PlatformCapabilities = {
  cloudSave: true,
  leaderboard: true,
  auth: true,
  freeDrawingModes: false,
  mapViewer: false,
};

export interface ToySdkLike {
  init?: () => Promise<void> | void;
  getUserInfo?: () => Promise<unknown>;
  getUser?: () => Promise<unknown>;
  getCloudStorage?: (keys: string[] | { keys: string[] }) => Promise<unknown>;
  setCloudStorage?: (data: Record<string, string>) => Promise<unknown>;
  submitScore?: (
    arg1: string | { key?: string; board?: string; boardKey?: string; score: number },
    arg2?: number
  ) => Promise<unknown>;
  getRankList?: (
    arg?: string | { key?: string; board?: string; boardKey?: string; limit?: number }
  ) => Promise<unknown>;
  getMyRank?: (
    arg?: string | { key?: string; board?: string; boardKey?: string }
  ) => Promise<unknown>;
}

export interface BilibiliToyAdapterOptions {
  getSdk?: () => ToySdkLike | null;
  minSaveIntervalMs?: number;
  leaderboardCacheTtlMs?: number;
  backoffBaseMs?: number;
  maxRetries?: number;
  now?: () => number;
  delay?: (ms: number) => Promise<void>;
  onRateLimited?: (error: unknown, attempt: number, nextDelayMs: number) => void;
}

function defaultGetSdk(): ToySdkLike | null {
  const g = globalThis as { toy?: ToySdkLike };
  return g && typeof g.toy === 'object' && g.toy !== null ? g.toy : null;
}

function defaultDelay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function isToyRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { type?: unknown; code?: unknown };
  return e.type === 'http_error' && Number(e.code) === RATE_LIMIT_CODE;
}

function parseUser(raw: unknown): PlatformUser | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner = (obj.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, unknown>;
  const id = inner.id ?? inner.uid ?? inner.openId ?? inner.mid;
  const name = inner.name ?? inner.nickname ?? inner.uname;
  if ((typeof id !== 'string' && typeof id !== 'number') || typeof name !== 'string' || !name.trim()) {
    return null;
  }
  const avatar = typeof inner.avatar === 'string'
    ? inner.avatar
    : typeof inner.face === 'string'
      ? inner.face
      : undefined;
  return { id: String(id), name: name.trim(), ...(avatar ? { avatar } : {}) };
}

function extractCloudValue(raw: unknown, key: string): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const direct = obj[key];
  if (typeof direct === 'string') return direct;
  if (obj.data && typeof obj.data === 'object') {
    const nested = (obj.data as Record<string, unknown>)[key];
    if (typeof nested === 'string') return nested;
  }
  return null;
}

function normalizeEntry(raw: unknown, fallbackRank: number): LeaderboardEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const score = Number(r.score ?? r.value ?? 0);
  if (!Number.isFinite(score)) return null;
  const rankNum = Number(r.rank ?? fallbackRank);
  const nameRaw = r.name ?? r.nickname ?? r.uname ?? '匿名飞行员';
  const avatar = typeof r.avatar === 'string'
    ? r.avatar
    : typeof r.face === 'string'
      ? r.face
      : undefined;
  return {
    rank: Number.isFinite(rankNum) && rankNum > 0 ? Math.round(rankNum) : fallbackRank,
    name: typeof nameRaw === 'string' && nameRaw.trim() ? nameRaw.trim() : '匿名飞行员',
    score: Math.max(0, Math.round(score)),
    ...(avatar ? { avatar } : {}),
    ...(typeof r.isSelf === 'boolean' ? { isSelf: r.isSelf } : {}),
  };
}

function parseLeaderboard(raw: unknown): LeaderboardEntry[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? Array.isArray((raw as Record<string, unknown>).list)
        ? ((raw as Record<string, unknown>).list as unknown[])
        : Array.isArray((raw as Record<string, unknown>).data)
          ? ((raw as Record<string, unknown>).data as unknown[])
          : []
      : [];
  const entries: LeaderboardEntry[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const parsed = normalizeEntry(list[i], i + 1);
    if (parsed) entries.push(parsed);
  }
  return entries;
}

export function createBilibiliToyPlatformAdapter(
  options: BilibiliToyAdapterOptions = {}
): PlatformAdapter {
  const getSdk = options.getSdk ?? defaultGetSdk;
  const minSaveIntervalMs = Math.max(0, options.minSaveIntervalMs ?? DEFAULT_MIN_SAVE_INTERVAL_MS);
  const leaderboardCacheTtlMs = Math.max(0, options.leaderboardCacheTtlMs ?? DEFAULT_LEADERBOARD_CACHE_TTL_MS);
  const backoffBaseMs = Math.max(1, options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS);
  const maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_MAX_RETRIES);
  const now = options.now ?? (() => Date.now());
  const delay = options.delay ?? defaultDelay;

  let cachedUser: PlatformUser | null | undefined;
  let lastSavedJson: string | null = null;
  let lastSaveAtMs = -Infinity;
  let pendingJson: string | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingResolvers: Array<() => void> = [];
  const lastSubmittedBestByBoard = new Map<string, number>();
  const leaderboardCache = new Map<string, { fetchedAt: number; entries: LeaderboardEntry[] }>();

  // Recursive exponential backoff avoids wrapping SDK calls in for/while loops.
  async function runWithBackoff<T>(op: () => Promise<T>, attempt = 0): Promise<T | undefined> {
    try {
      return await op();
    } catch (err) {
      if (isToyRateLimitError(err) && attempt < maxRetries) {
        const waitMs = backoffBaseMs * 2 ** attempt;
        options.onRateLimited?.(err, attempt + 1, waitMs);
        await delay(waitMs);
        return runWithBackoff(op, attempt + 1);
      }
      return undefined;
    }
  }

  async function writeCloudJson(serializedJson: string): Promise<void> {
    const sdk = getSdk();
    if (!sdk?.setCloudStorage) return;
    if (serializedJson === lastSavedJson) return;
    lastSaveAtMs = now();
    const res = await runWithBackoff(async () => {
      await sdk.setCloudStorage!({ [CLOUD_SAVE_KEY]: serializedJson });
      return true;
    });
    if (res) {
      lastSavedJson = serializedJson;
    }
  }

  function flushScheduledSave(): void {
    saveTimer = null;
    const payload = pendingJson;
    const resolvers = pendingResolvers;
    pendingJson = null;
    pendingResolvers = [];
    if (payload === null) {
      resolvers.forEach((r) => r());
      return;
    }
    void writeCloudJson(payload).finally(() => {
      resolvers.forEach((r) => r());
    });
  }

  return {
    id: 'bilibili-toy',
    capabilities: BILIBILI_TOY_CAPABILITIES,

    async init(): Promise<void> {
      const sdk = getSdk();
      if (!sdk?.init) return;
      try {
        await sdk.init();
      } catch {
        // Degrade gracefully if host SDK fails to initialize.
      }
    },

    async getUser(): Promise<PlatformUser | null> {
      if (cachedUser !== undefined) return cachedUser;
      const sdk = getSdk();
      const getter = sdk?.getUserInfo ?? sdk?.getUser;
      if (!getter) return null;
      const raw = await runWithBackoff(() => getter.call(sdk));
      const user = parseUser(raw);
      if (user) cachedUser = user;
      return user;
    },

    async loadCloudSave(): Promise<string | null> {
      const sdk = getSdk();
      if (!sdk?.getCloudStorage) return null;
      const raw = await runWithBackoff(() => sdk.getCloudStorage!([CLOUD_SAVE_KEY]));
      const value = extractCloudValue(raw, CLOUD_SAVE_KEY);
      if (value !== null) {
        lastSavedJson = value;
      }
      return value;
    },

    saveCloudSave(serializedJson: string): Promise<void> {
      const sdk = getSdk();
      if (!sdk?.setCloudStorage) return Promise.resolve();
      if (serializedJson === lastSavedJson && pendingJson === null) {
        return Promise.resolve();
      }
      const elapsed = now() - lastSaveAtMs;
      if (elapsed >= minSaveIntervalMs && saveTimer === null) {
        return writeCloudJson(serializedJson);
      }
      pendingJson = serializedJson;
      return new Promise<void>((resolve) => {
        pendingResolvers.push(resolve);
        if (saveTimer === null) {
          const waitMs = Math.max(0, minSaveIntervalMs - elapsed);
          saveTimer = setTimeout(flushScheduledSave, waitMs);
        }
      });
    },

    async submitScore(boardKey: string, score: number): Promise<void> {
      const sdk = getSdk();
      if (!sdk?.submitScore || !boardKey) return;
      const rounded = Math.round(score);
      if (!Number.isFinite(rounded) || rounded <= 0) return;
      const prevBest = lastSubmittedBestByBoard.get(boardKey) ?? 0;
      if (rounded <= prevBest) return;

      const ok = await runWithBackoff(async () => {
        if (sdk.submitScore!.length >= 2) {
          await sdk.submitScore!(boardKey, rounded);
        } else {
          await sdk.submitScore!({ key: boardKey, boardKey, score: rounded });
        }
        return true;
      });
      if (ok) {
        lastSubmittedBestByBoard.set(boardKey, rounded);
        leaderboardCache.delete(boardKey);
      }
    },

    async getLeaderboard(boardKey: string): Promise<LeaderboardEntry[]> {
      const sdk = getSdk();
      if (!sdk?.getRankList || !boardKey) return [];
      const cached = leaderboardCache.get(boardKey);
      if (cached && now() - cached.fetchedAt < leaderboardCacheTtlMs) {
        return cached.entries.map((entry) => ({ ...entry }));
      }
      const raw = await runWithBackoff(() =>
        sdk.getRankList!({ key: boardKey, boardKey, limit: 20 })
      );
      if (raw === undefined) {
        return cached ? cached.entries.map((entry) => ({ ...entry })) : [];
      }
      const entries = parseLeaderboard(raw);
      if (sdk.getMyRank && !entries.some((e) => e.isSelf)) {
        const myRaw = await runWithBackoff(() =>
          sdk.getMyRank!({ key: boardKey, boardKey })
        );
        const myEntry = normalizeEntry(myRaw, 0);
        if (myEntry && myEntry.rank > 0) {
          const match = entries.find((e) => e.rank === myEntry.rank && e.score === myEntry.score);
          if (match) {
            match.isSelf = true;
          } else {
            entries.push({ ...myEntry, isSelf: true });
          }
        }
      }
      leaderboardCache.set(boardKey, { fetchedAt: now(), entries });
      return entries.map((entry) => ({ ...entry }));
    },
  };
}

export const platform: PlatformAdapter = createBilibiliToyPlatformAdapter();
