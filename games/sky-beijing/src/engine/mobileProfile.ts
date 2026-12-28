/**
 * Mobile device profiling, quality tier definitions, user override storage,
 * and one-way hysteresis FrameRateGovernor (Plan C: boot-time tiering +
 * runtime downgrade floor to 30fps on sustained frame drops).
 */

import type { TileBudgetProfile } from './dzi';

export type QualityTierId = 'desktop' | 'mobile-high' | 'mobile-mid' | 'mobile-low';
export type QualityOverride = 'auto' | 'high' | 'mid' | 'low';

export const QUALITY_TIER_STORAGE_KEY = 'sky-beijing:quality-tier-v1';
export const QUALITY_TIER_CHANGED_EVENT = 'sky-beijing:quality-tier-changed';

export interface QualityProfile {
  readonly tier: QualityTierId;
  readonly isMobile: boolean;
  readonly targetFps: 60 | 30;
  readonly dprCap: number;
  readonly tileMaxEntries: number;
  readonly tileMaxConcurrency: number;
  readonly detailMaxLevelOffset: number;
  readonly maxParticles: number;
  readonly disableShadowBlur: boolean;
  readonly simplifyAtmosphere: boolean;
  readonly cloudShadows: 'full' | 'reduced' | 'off';
  readonly weatherDensity: number;
  readonly radarFps: number;
  readonly bakeryMaxEntries: number;
  readonly allowWebGLStyle: boolean;
  readonly prewarmOverviewL8Only: boolean;
}

export const QUALITY_PROFILES: Record<QualityTierId, QualityProfile> = {
  desktop: {
    tier: 'desktop',
    isMobile: false,
    targetFps: 60,
    dprCap: 2.0,
    tileMaxEntries: 420,
    tileMaxConcurrency: 8,
    detailMaxLevelOffset: 0,
    maxParticles: 460,
    disableShadowBlur: false,
    simplifyAtmosphere: false,
    cloudShadows: 'full',
    weatherDensity: 1.0,
    radarFps: 60,
    bakeryMaxEntries: 360,
    allowWebGLStyle: true,
    prewarmOverviewL8Only: false,
  },
  'mobile-high': {
    tier: 'mobile-high',
    isMobile: true,
    targetFps: 60,
    dprCap: 1.5,
    tileMaxEntries: 180,
    tileMaxConcurrency: 6,
    detailMaxLevelOffset: 0,
    maxParticles: 280,
    disableShadowBlur: true,
    simplifyAtmosphere: true,
    cloudShadows: 'reduced',
    weatherDensity: 0.75,
    radarFps: 30,
    bakeryMaxEntries: 100,
    allowWebGLStyle: true,
    prewarmOverviewL8Only: true,
  },
  'mobile-mid': {
    tier: 'mobile-mid',
    isMobile: true,
    targetFps: 60,
    dprCap: 1.25,
    tileMaxEntries: 120,
    tileMaxConcurrency: 4,
    detailMaxLevelOffset: -1,
    maxParticles: 160,
    disableShadowBlur: true,
    simplifyAtmosphere: true,
    cloudShadows: 'reduced',
    weatherDensity: 0.5,
    radarFps: 20,
    bakeryMaxEntries: 80,
    allowWebGLStyle: false,
    prewarmOverviewL8Only: true,
  },
  'mobile-low': {
    tier: 'mobile-low',
    isMobile: true,
    targetFps: 30,
    dprCap: 1.0,
    tileMaxEntries: 80,
    tileMaxConcurrency: 4,
    detailMaxLevelOffset: -1,
    maxParticles: 80,
    disableShadowBlur: true,
    simplifyAtmosphere: true,
    cloudShadows: 'off',
    weatherDensity: 0.25,
    radarFps: 15,
    bakeryMaxEntries: 48,
    allowWebGLStyle: false,
    prewarmOverviewL8Only: true,
  },
};

export interface DeviceEnvInput {
  userAgent?: string;
  maxTouchPoints?: number;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  screenWidth?: number;
  screenHeight?: number;
  devicePixelRatio?: number;
  coarsePointer?: boolean;
}

const MOBILE_UA_RE = /Android|iPhone|iPad|iPod|Mobile|MicroMessenger|BiliApp|HarmonyOS/i;
const IOS_UA_RE = /iPhone|iPad|iPod/i;

function readBrowserEnv(): DeviceEnvInput {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {};
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const coarsePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
  return {
    userAgent: navigator.userAgent || '',
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
    screenWidth: window.screen?.width ?? window.innerWidth,
    screenHeight: window.screen?.height ?? window.innerHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
    coarsePointer,
  };
}

export function isMobileDevice(env: DeviceEnvInput = readBrowserEnv()): boolean {
  const ua = env.userAgent ?? '';
  if (MOBILE_UA_RE.test(ua)) return true;
  const w = env.screenWidth ?? 1280;
  const h = env.screenHeight ?? 720;
  const shortSide = Math.min(w, h);
  if (env.coarsePointer && shortSide <= 900) return true;
  if ((env.maxTouchPoints ?? 0) > 0 && shortSide <= 600) return true;
  return false;
}

export function detectDeviceQualityTier(env: DeviceEnvInput = readBrowserEnv()): QualityTierId {
  if (!isMobileDevice(env)) return 'desktop';

  const ua = env.userAgent ?? '';
  const isIOS = IOS_UA_RE.test(ua);
  const cores = env.hardwareConcurrency ?? 6;
  const memGb = env.deviceMemory;
  const dpr = env.devicePixelRatio ?? 2;
  const w = env.screenWidth ?? 844;
  const h = env.screenHeight ?? 390;
  const longSide = Math.max(w, h);
  const shortSide = Math.min(w, h);

  if ((memGb !== undefined && memGb <= 3) || cores <= 4) {
    return 'mobile-low';
  }
  if (isIOS) {
    if (dpr >= 3 && longSide >= 844 && shortSide >= 390) return 'mobile-high';
    if (longSide <= 667) return 'mobile-low';
    return 'mobile-mid';
  }
  if (memGb !== undefined && memGb >= 6 && cores >= 8) {
    return 'mobile-high';
  }
  return 'mobile-mid';
}

export function isQualityOverride(value: unknown): value is QualityOverride {
  return value === 'auto' || value === 'high' || value === 'mid' || value === 'low';
}

export function readQualityOverride(): QualityOverride {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'auto';
    const raw = window.localStorage.getItem(QUALITY_TIER_STORAGE_KEY);
    return isQualityOverride(raw) ? raw : 'auto';
  } catch {
    return 'auto';
  }
}

export function writeQualityOverride(override: QualityOverride): void {
  const clean: QualityOverride = isQualityOverride(override) ? override : 'auto';
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(QUALITY_TIER_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage quota / private mode errors.
  }
  refreshActiveQualityProfile();
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(QUALITY_TIER_CHANGED_EVENT, { detail: { override: clean } }));
  }
}

export function resolveQualityTier(
  override: QualityOverride = readQualityOverride(),
  env: DeviceEnvInput = readBrowserEnv()
): QualityTierId {
  if (override === 'auto') return detectDeviceQualityTier(env);
  if (override === 'low') return 'mobile-low';
  if (override === 'mid') return 'mobile-mid';
  return isMobileDevice(env) ? 'mobile-high' : 'desktop';
}

export function toTileBudgetProfile(profile: QualityProfile): TileBudgetProfile {
  return {
    maxEntries: profile.tileMaxEntries,
    maxConcurrency: profile.tileMaxConcurrency,
    dprCap: profile.dprCap,
    detailMaxLevelOffset: profile.detailMaxLevelOffset,
  };
}

let activeProfile: QualityProfile = QUALITY_PROFILES[resolveQualityTier()];
const profileListeners = new Set<(profile: QualityProfile) => void>();

export function getActiveQualityProfile(): QualityProfile {
  return activeProfile;
}

export function setActiveQualityTier(tier: QualityTierId): QualityProfile {
  const next = QUALITY_PROFILES[tier] ?? QUALITY_PROFILES['mobile-mid'];
  if (next.tier === activeProfile.tier) return activeProfile;
  activeProfile = next;
  for (const fn of profileListeners) fn(activeProfile);
  return activeProfile;
}

export function refreshActiveQualityProfile(env?: DeviceEnvInput): QualityProfile {
  return setActiveQualityTier(resolveQualityTier(readQualityOverride(), env));
}

export function subscribeQualityProfile(listener: (profile: QualityProfile) => void): () => void {
  profileListeners.add(listener);
  return () => {
    profileListeners.delete(listener);
  };
}

export interface FrameRateGovernorOptions {
  lowFpsThreshold?: number;
  recoverFpsThreshold?: number;
  sustainSec?: number;
  cooldownSec?: number;
  emaAlpha?: number;
}

/**
 * Lightweight EMA frame-time monitor that performs one-way hysteresis downgrades
 * (`mobile-high -> mobile-mid -> mobile-low`) after sustained low FPS without oscillating.
 */
export class FrameRateGovernor {
  private tier: QualityTierId;
  private emaFrameMs = 16.67;
  private lowFpsSec = 0;
  private cooldownSec = 0;
  private readonly lowFrameMs: number;
  private readonly recoverFrameMs: number;
  private readonly sustainSec: number;
  private readonly downgradeCooldownSec: number;
  private readonly emaAlpha: number;

  constructor(initialTier: QualityTierId, opts: FrameRateGovernorOptions = {}) {
    this.tier = initialTier;
    this.lowFrameMs = 1000 / (opts.lowFpsThreshold ?? 42);
    this.recoverFrameMs = 1000 / (opts.recoverFpsThreshold ?? 45);
    this.sustainSec = opts.sustainSec ?? 3.0;
    this.downgradeCooldownSec = opts.cooldownSec ?? 2.0;
    this.emaAlpha = opts.emaAlpha ?? 0.15;
  }

  get currentTier(): QualityTierId {
    return this.tier;
  }

  get currentEmaFps(): number {
    return this.emaFrameMs > 0 ? 1000 / this.emaFrameMs : 60;
  }

  reset(nextTier: QualityTierId): void {
    this.tier = nextTier;
    this.emaFrameMs = 16.67;
    this.lowFpsSec = 0;
    this.cooldownSec = 0;
  }

  /**
   * Feeds raw frame delta in milliseconds. Returns the new downgraded tier if
   * a step-down occurred on this frame, otherwise `null`.
   */
  sample(rawDtMs: number): QualityTierId | null {
    if (!Number.isFinite(rawDtMs) || rawDtMs <= 0 || rawDtMs > 250) return null;
    if (this.tier === 'desktop' || this.tier === 'mobile-low') return null;

    const dtSec = rawDtMs / 1000;
    this.emaFrameMs += (rawDtMs - this.emaFrameMs) * this.emaAlpha;

    if (this.cooldownSec > 0) {
      this.cooldownSec = Math.max(0, this.cooldownSec - dtSec);
      return null;
    }

    if (this.emaFrameMs > this.lowFrameMs) {
      this.lowFpsSec += dtSec;
      if (this.lowFpsSec >= this.sustainSec) {
        const nextTier: QualityTierId = this.tier === 'mobile-high' ? 'mobile-mid' : 'mobile-low';
        this.tier = nextTier;
        this.lowFpsSec = 0;
        this.cooldownSec = this.downgradeCooldownSec;
        return nextTier;
      }
    } else if (this.emaFrameMs <= this.recoverFrameMs) {
      this.lowFpsSec = 0;
    }
    return null;
  }
}
