import type {
  LeaderboardEntry,
  PlatformAdapter,
  PlatformCapabilities,
  PlatformUser,
  SafeAreaInsets,
} from './types';

export const CLOUD_SAVE_KEY = 'cloud_wings_progress_v2';
export const CLOUD_META_KEY = 'cw_p_meta';
export const CLOUD_CHUNK_PREFIX = 'cw_p_';
const MAX_CLOUD_VALUE_BYTES = 960;
const MAX_CLOUD_CHUNKS = 120;
const MAX_RANK_SCORE = 16777215;
const BILI_APP_MIN_TOP_INSET = 54;
const RATE_LIMIT_CODE = 307044;
const DEFAULT_MIN_SAVE_INTERVAL_MS = 5000;
const DEFAULT_LEADERBOARD_CACHE_TTL_MS = 30000;
const DEFAULT_BACKOFF_BASE_MS = 1000;
const DEFAULT_MAX_RETRIES = 3;

export const TOY_BOARD_MAP: Record<string, number> = {
  express: 1,
  expedition: 2,
  courier: 3,
};

const BILIBILI_TOY_CAPABILITIES: PlatformCapabilities = {
  cloudSave: true,
  leaderboard: true,
  auth: true,
  freeDrawingModes: false,
  mapViewer: false,
  geolocation: false,
};

export interface ToySdkLike {
  init?: () => Promise<void> | void;
  isSupport?: (ability: string) => Promise<boolean>;
  getContainerState?: () => Promise<unknown> | unknown;
  onContainerChange?: (listener: (state: unknown) => void) => (() => void) | void;
  getUserProfile?: () => Promise<unknown>;
  getCloudStorage?: (keys?: string[]) => Promise<unknown>;
  setCloudStorage?: (data: Record<string, string>) => Promise<unknown>;
  submitScore?: (req: { board?: number; score: number; scoreNote?: string }) => Promise<unknown>;
  getRankList?: (req?: {
    board?: number;
    period?: 'all' | 'month' | 'week' | 'day';
    limit?: number;
    withScoreNote?: boolean;
  }) => Promise<unknown>;
  getMyRank?: (req?: {
    board?: number;
    period?: 'all' | 'month' | 'week' | 'day';
    withScoreNote?: boolean;
  }) => Promise<unknown>;
}

export interface BilibiliToyAdapterOptions {
  getSdk?: () => ToySdkLike | null;
  isBiliApp?: () => boolean;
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

function defaultIsBiliApp(): boolean {
  return typeof navigator !== 'undefined' && /BiliApp/i.test(navigator.userAgent);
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

interface ParsedContainerSafeArea {
  insets: SafeAreaInsets;
  immersive: boolean | null;
}

function parseContainerSafeArea(raw: unknown): ParsedContainerSafeArea | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner = (obj.safeArea && typeof obj.safeArea === 'object' ? obj.safeArea : obj) as Record<
    string,
    unknown
  >;
  const readEdge = (val: unknown): number | null => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : null;
  };
  const top = readEdge(inner.top);
  const right = readEdge(inner.right);
  const bottom = readEdge(inner.bottom);
  const left = readEdge(inner.left);
  if (top === null && right === null && bottom === null && left === null) return null;
  return {
    insets: {
      top: top ?? 0,
      right: right ?? 0,
      bottom: bottom ?? 0,
      left: left ?? 0,
    },
    immersive: typeof obj.immersive === 'boolean' ? obj.immersive : null,
  };
}

function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

export function chunkUtf8String(text: string, maxBytes = MAX_CLOUD_VALUE_BYTES): string[] {
  if (!text) return [''];
  const chunks: string[] = [];
  let start = 0;
  let bytes = 0;
  for (let i = 0; i < text.length; ) {
    const code = text.charCodeAt(i);
    const step = code >= 0xd800 && code <= 0xdbff && i + 1 < text.length ? 2 : 1;
    const charBytes = step === 2 ? 4 : code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
    if (bytes + charBytes > maxBytes && i > start) {
      chunks.push(text.slice(start, i));
      start = i;
      bytes = 0;
    }
    bytes += charBytes;
    i += step;
  }
  if (start < text.length) chunks.push(text.slice(start));
  return chunks;
}

export function resolveToyBoardId(boardKey: string): number | null {
  if (boardKey in TOY_BOARD_MAP) return TOY_BOARD_MAP[boardKey];
  const n = Number(boardKey);
  if (Number.isInteger(n) && n >= 1 && n <= 5) return n;
  return null;
}

function parseUser(raw: unknown): PlatformUser | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner = (obj.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, unknown>;
  const nameRaw = inner.nickname ?? inner.name ?? inner.uname;
  if (typeof nameRaw !== 'string' || !nameRaw.trim()) return null;
  const name = nameRaw.trim();
  const idRaw = inner.toyOpenId ?? inner.id ?? inner.openId;
  const id = typeof idRaw === 'string' && idRaw.trim() ? idRaw.trim() : name;
  const avatar = typeof inner.avatar === 'string' && inner.avatar ? inner.avatar : undefined;
  return { id, name, ...(avatar ? { avatar } : {}) };
}

function extractCloudPayload(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const store = (obj.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, unknown>;

  const metaRaw = store[CLOUD_META_KEY];
  if (typeof metaRaw === 'string') {
    try {
      const meta = JSON.parse(metaRaw) as { v?: unknown; n?: unknown };
      const count = Number(meta.n);
      if (Number.isInteger(count) && count >= 1 && count <= MAX_CLOUD_CHUNKS) {
        let joined = '';
        for (let i = 0; i < count; i += 1) {
          const part = store[`${CLOUD_CHUNK_PREFIX}${i}`];
          if (typeof part !== 'string') return null;
          joined += part;
        }
        return joined;
      }
    } catch {
      return null;
    }
  }

  const legacy = store[CLOUD_SAVE_KEY];
  return typeof legacy === 'string' ? legacy : null;
}

function buildCloudItems(serializedJson: string): Record<string, string> | null {
  const chunks = chunkUtf8String(serializedJson, MAX_CLOUD_VALUE_BYTES);
  if (chunks.length > MAX_CLOUD_CHUNKS) return null;
  const items: Record<string, string> = {
    [CLOUD_META_KEY]: JSON.stringify({ v: 2, n: chunks.length }),
  };
  for (let i = 0; i < chunks.length; i += 1) {
    if (utf8ByteLength(chunks[i]) > 1024) return null;
    items[`${CLOUD_CHUNK_PREFIX}${i}`] = chunks[i];
  }
  return items;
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
  const isBiliApp = options.isBiliApp ?? defaultIsBiliApp;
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
    const items = buildCloudItems(serializedJson);
    if (!items) return;
    lastSaveAtMs = now();
    const res = await runWithBackoff(async () => {
      await sdk.setCloudStorage!(items);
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

    onSafeAreaChange(listener: (insets: SafeAreaInsets) => void): () => void {
      const sdk = getSdk();
      const inBiliApp = isBiliApp();
      if (!sdk && !inBiliApp) return () => {};
      let disposed = false;
      let last: SafeAreaInsets | null = null;
      const push = (next: SafeAreaInsets) => {
        if (disposed) return;
        if (
          last &&
          last.top === next.top &&
          last.right === next.right &&
          last.bottom === next.bottom &&
          last.left === next.left
        ) {
          return;
        }
        last = next;
        listener(next);
      };
      const emit = (raw: unknown) => {
        const parsed = parseContainerSafeArea(raw);
        if (!parsed) return;
        // In BiliApp fullscreen/landscape, floating top-left/top-right capsules still overlay the page
        // even when older clients or landscape mode report safeArea.top = 0.
        const needCapsuleFloor = inBiliApp && parsed.immersive !== false;
        push({
          top: needCapsuleFloor ? Math.max(BILI_APP_MIN_TOP_INSET, parsed.insets.top) : parsed.insets.top,
          right: parsed.insets.right,
          bottom: parsed.insets.bottom,
          left: parsed.insets.left,
        });
      };

      // Immediately reserve capsule clearance in BiliApp so older clients without getContainerState
      // (or before the async bridge resolves) never render the top bar underneath App capsules.
      if (inBiliApp) {
        if (typeof document !== 'undefined') {
          document.documentElement.dataset.biliApp = 'true';
        }
        push({ top: BILI_APP_MIN_TOP_INSET, right: 0, bottom: 0, left: 0 });
      }

      const queryOnce = () => {
        if (disposed || !sdk || typeof sdk.getContainerState !== 'function') return;
        try {
          const res = sdk.getContainerState();
          if (res && typeof (res as PromiseLike<unknown>).then === 'function') {
            void Promise.resolve(res).then(emit, () => {});
          } else {
            emit(res);
          }
        } catch {
          // Ignore unsupported / malformed host state.
        }
      };

      let unsub: (() => void) | void;
      if (sdk) {
        queryOnce();
        if (typeof sdk.onContainerChange === 'function') {
          try {
            unsub = sdk.onContainerChange(emit);
          } catch {
            unsub = undefined;
          }
        }
      }

      const onOrientation =
        inBiliApp && typeof window !== 'undefined'
          ? () => {
              queryOnce();
              window.setTimeout(queryOnce, 180);
            }
          : null;
      if (onOrientation) {
        window.addEventListener('orientationchange', onOrientation);
      }

      return () => {
        disposed = true;
        if (onOrientation && typeof window !== 'undefined') {
          window.removeEventListener('orientationchange', onOrientation);
        }
        if (typeof unsub === 'function') {
          try {
            unsub();
          } catch {
            // Ignore host unsubscribe errors.
          }
        }
      };
    },

    async getUser(): Promise<PlatformUser | null> {
      if (cachedUser !== undefined) return cachedUser;
      const sdk = getSdk();
      if (!sdk?.getUserProfile) return null;
      const raw = await runWithBackoff(() => sdk.getUserProfile!());
      const user = parseUser(raw);
      if (user) cachedUser = user;
      return user;
    },

    async loadCloudSave(): Promise<string | null> {
      const sdk = getSdk();
      if (!sdk?.getCloudStorage) return null;
      const raw = await runWithBackoff(() => sdk.getCloudStorage!());
      const value = extractCloudPayload(raw);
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
      const board = resolveToyBoardId(boardKey);
      if (!sdk?.submitScore || board === null) return;
      const rounded = Math.min(MAX_RANK_SCORE, Math.round(score));
      if (!Number.isFinite(rounded) || rounded <= 0) return;
      const prevBest = lastSubmittedBestByBoard.get(boardKey) ?? 0;
      if (rounded <= prevBest) return;

      const ok = await runWithBackoff(async () => {
        await sdk.submitScore!({ board, score: rounded });
        return true;
      });
      if (ok) {
        lastSubmittedBestByBoard.set(boardKey, rounded);
        leaderboardCache.delete(boardKey);
      }
    },

    async getLeaderboard(boardKey: string): Promise<LeaderboardEntry[]> {
      const sdk = getSdk();
      const board = resolveToyBoardId(boardKey);
      if (!sdk?.getRankList || board === null) return [];
      const cached = leaderboardCache.get(boardKey);
      if (cached && now() - cached.fetchedAt < leaderboardCacheTtlMs) {
        return cached.entries.map((entry) => ({ ...entry }));
      }
      const raw = await runWithBackoff(() =>
        sdk.getRankList!({ board, period: 'all', limit: 20 })
      );
      if (raw === undefined) {
        return cached ? cached.entries.map((entry) => ({ ...entry })) : [];
      }
      const entries = parseLeaderboard(raw);
      if (sdk.getMyRank && !entries.some((e) => e.isSelf)) {
        const myRaw = await runWithBackoff(() =>
          sdk.getMyRank!({ board, period: 'all' })
        );
        if (myRaw && typeof myRaw === 'object' && (myRaw as { ranked?: unknown }).ranked === true) {
          const myObj = myRaw as Record<string, unknown>;
          const myEntry = normalizeEntry(
            {
              ...myObj,
              nickname: myObj.nickname ?? cachedUser?.name ?? '我',
              avatar: myObj.avatar ?? cachedUser?.avatar,
            },
            0
          );
          if (myEntry && myEntry.rank > 0) {
            const match = entries.find((e) => e.rank === myEntry.rank && e.score === myEntry.score);
            if (match) {
              match.isSelf = true;
            } else {
              entries.push({ ...myEntry, isSelf: true });
            }
          }
        }
      }
      leaderboardCache.set(boardKey, { fetchedAt: now(), entries });
      return entries.map((entry) => ({ ...entry }));
    },
  };
}

export const platform: PlatformAdapter = createBilibiliToyPlatformAdapter();
