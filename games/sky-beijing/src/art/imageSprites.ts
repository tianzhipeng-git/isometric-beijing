/**
 * Transparent WebP sprite registry & async preloader for Sky Beijing.
 * Derives aircraft/skin sprite files from `SKIN_ROSTER` and loads world-entity
 * sprites from `public/assets/sprites/`, baking alpha-silhouette ground shadow canvases.
 * Safe in browser, Vite dev/build, and Vitest Node/jsdom (graceful `null` fallback).
 */

import { SKIN_BY_ID, SKIN_ROSTER, resolveSkin } from '../data/skins';
import type { AircraftId, GameMode, SkinId } from '../types';
import { getOrBakeSkinSprite } from './skinBaker';
import {
  preloadAllCustomSkinRigs,
  preloadCustomSkinRig,
  setCustomSkinRigReadyListener,
} from './skinRigRegistry';

export type EntitySpriteKey =
  | 'sky-ring'
  | 'golden-lantern'
  | 'storm-cloud'
  | 'kite-hazard'
  | 'balloon-hazard'
  | 'crate-common'
  | 'crate-royal'
  | 'crate-secret'
  | 'extract-helipad'
  | 'hunter-interceptor'
  | 'dropped-loot-bag'
  | 'pickup-hub'
  | 'dropoff-hub'
  | 'supply-depot';

export type EntitySpriteLookupKey =
  | EntitySpriteKey
  | 'sky_ring'
  | 'slalom_gate'
  | 'golden_lantern'
  | 'sky_cache'
  | 'storm_cell'
  | 'kite'
  | 'balloon'
  | 'crate_common'
  | 'crate_royal'
  | 'crate_secret'
  | 'enclave_vault'
  | 'extract_helipad'
  | 'hunter_interceptor'
  | 'dropped_loot_bag'
  | 'pickup_hub'
  | 'dropoff_hub'
  | 'supply_depot'
  | 'courier_pickup'
  | 'courier_dropoff'
  | 'courier_depot';

export const ENTITY_SPRITE_FILES: Record<EntitySpriteKey, string> = {
  'sky-ring': 'sky-ring.webp',
  'golden-lantern': 'golden-lantern.webp',
  'storm-cloud': 'storm-cloud.webp',
  'kite-hazard': 'kite-hazard.webp',
  'balloon-hazard': 'balloon-hazard.webp',
  'crate-common': 'crate-common.webp',
  'crate-royal': 'crate-royal.webp',
  'crate-secret': 'crate-secret.webp',
  'extract-helipad': 'extract-helipad.webp',
  'hunter-interceptor': 'hunter-interceptor.webp',
  'dropped-loot-bag': 'dropped-loot-bag.webp',
  'pickup-hub': 'pickup-hub.webp',
  'dropoff-hub': 'dropoff-hub.webp',
  'supply-depot': 'supply-depot.webp',
};

const NO_SHADOW_ENTITY_KEYS = new Set<EntitySpriteKey>([
  'extract-helipad',
  'pickup-hub',
  'dropoff-hub',
  'supply-depot',
]);

const ENTITY_KEY_ALIASES: Record<string, EntitySpriteKey> = {
  'sky-ring': 'sky-ring',
  sky_ring: 'sky-ring',
  slalom_gate: 'sky-ring',
  'golden-lantern': 'golden-lantern',
  golden_lantern: 'golden-lantern',
  sky_cache: 'golden-lantern',
  'storm-cloud': 'storm-cloud',
  storm_cell: 'storm-cloud',
  'kite-hazard': 'kite-hazard',
  kite: 'kite-hazard',
  'balloon-hazard': 'balloon-hazard',
  balloon: 'balloon-hazard',
  'crate-common': 'crate-common',
  crate_common: 'crate-common',
  'crate-royal': 'crate-royal',
  crate_royal: 'crate-royal',
  'crate-secret': 'crate-secret',
  crate_secret: 'crate-secret',
  enclave_vault: 'crate-secret',
  'extract-helipad': 'extract-helipad',
  extract_helipad: 'extract-helipad',
  'hunter-interceptor': 'hunter-interceptor',
  hunter_interceptor: 'hunter-interceptor',
  'dropped-loot-bag': 'dropped-loot-bag',
  dropped_loot_bag: 'dropped-loot-bag',
  'pickup-hub': 'pickup-hub',
  pickup_hub: 'pickup-hub',
  courier_pickup: 'pickup-hub',
  'dropoff-hub': 'dropoff-hub',
  dropoff_hub: 'dropoff-hub',
  courier_dropoff: 'dropoff-hub',
  'supply-depot': 'supply-depot',
  supply_depot: 'supply-depot',
  courier_depot: 'supply-depot',
};

const CORE_ENTITY_KEYS: readonly EntitySpriteKey[] = [
  'sky-ring', 'golden-lantern', 'storm-cloud', 'kite-hazard', 'balloon-hazard',
];

const MODE_ENTITY_KEYS: Record<GameMode, readonly EntitySpriteKey[]> = {
  express: CORE_ENTITY_KEYS,
  'free-flight': CORE_ENTITY_KEYS,
  skywriting: CORE_ENTITY_KEYS,
  expedition: [
    ...CORE_ENTITY_KEYS,
    'crate-common', 'crate-royal', 'crate-secret',
    'extract-helipad', 'hunter-interceptor', 'dropped-loot-bag',
  ],
  courier: [
    ...CORE_ENTITY_KEYS,
    'pickup-hub', 'dropoff-hub', 'supply-depot',
  ],
};

const SHADOW_FILL_COLOR = '#141B22';
const loadedImages = new Map<string, HTMLImageElement>();
const inflightSprites = new Map<string, Promise<void>>();
const shadowCanvases = new Map<string, HTMLCanvasElement>();
const failedKeys = new Set<string>();
const spriteLoadListeners = new Set<() => void>();

let preloadPromise: Promise<void> | null = null;
let settledCount = 0;

function notifySpriteLoadListeners(): void {
  for (const listener of spriteLoadListeners) {
    listener();
  }
}

setCustomSkinRigReadyListener(notifySpriteLoadListeners);

/** Subscribes UI previews so they repaint as soon as WebP sprites finish decoding. */
export function subscribeSpritesReady(listener: () => void): () => void {
  spriteLoadListeners.add(listener);
  return () => {
    spriteLoadListeners.delete(listener);
  };
}

function getUniqueSkinSpriteFiles(): string[] {
  return Array.from(new Set(SKIN_ROSTER.map((s) => s.spriteFile)));
}

const TOTAL_SPRITES =
  getUniqueSkinSpriteFiles().length + Object.keys(ENTITY_SPRITE_FILES).length;

function resolveAssetUrl(subpath: string): string {
  const env = (import.meta as { env?: { BASE_URL?: string } }).env;
  const base = env?.BASE_URL ?? '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}assets/${subpath}`;
}

function resolveSpriteUrl(filename: string): string {
  return resolveAssetUrl(`sprites/${filename}`);
}

/** Public URL for a relic/upgrade WebP icon (`public/assets/icons/relics/<id>.webp`). */
export function getRelicIconUrl(upgradeId: string): string {
  return resolveAssetUrl(`icons/relics/${upgradeId}.webp`);
}

/** Public URL for an aircraft active skill WebP icon (`public/assets/icons/skills/<id>.webp`). */
export function getSkillIconUrl(skillId: string): string {
  return resolveAssetUrl(`icons/skills/${skillId}.webp`);
}

/** Public URL for an expedition loot WebP icon (`public/assets/icons/loot/<id>.webp`). */
export function getLootIconUrl(itemId: string): string {
  return resolveAssetUrl(`icons/loot/${itemId}.webp`);
}

/** Synchronously returns a cached loot icon image (triggering async load if absent), or `null`. */
export function getLootIconImage(itemId: string): HTMLImageElement | null {
  const key = `loot:${itemId}`;
  const existing = loadedImages.get(key);
  if (existing && existing.complete && existing.naturalWidth > 0) return existing;
  if (!failedKeys.has(key) && canLoadDomImages()) {
    void loadSingleSprite(key, getLootIconUrl(itemId), false);
  }
  return null;
}

/** Preloads specific expedition loot WebP icons for postcard rendering. Never rejects. */
export function preloadLootIcons(itemIds: readonly string[]): Promise<void> {
  const unique = Array.from(new Set(itemIds));
  if (unique.length === 0) return Promise.resolve();
  return Promise.all(
    unique.map((id) => loadSingleSprite(`loot:${id}`, getLootIconUrl(id), false))
  ).then(() => undefined);
}

/** Public URL for a courier cargo or rig WebP icon (`public/assets/icons/courier/<id>.webp`). */
export function getCourierIconUrl(id: string): string {
  return resolveAssetUrl(`icons/courier/${id}.webp`);
}

function resolveEntityKey(key: EntitySpriteLookupKey | string): EntitySpriteKey | null {
  return ENTITY_KEY_ALIASES[key] ?? null;
}

function canLoadDomImages(): boolean {
  return typeof window !== 'undefined' && typeof Image !== 'undefined';
}

function bakeShadowSilhouette(img: HTMLImageElement): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (w <= 0 || h <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = SHADOW_FILL_COLOR;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  return canvas;
}

function loadSingleSprite(cacheKey: string, url: string, bakeShadow = false): Promise<void> {
  if (!canLoadDomImages()) {
    settledCount++;
    return Promise.resolve();
  }
  if (loadedImages.has(cacheKey) || failedKeys.has(cacheKey)) {
    return Promise.resolve();
  }
  const existingJob = inflightSprites.get(cacheKey);
  if (existingJob) return existingJob;

  const job = new Promise<void>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    const finish = (ok: boolean) => {
      img.onload = null;
      img.onerror = null;
      inflightSprites.delete(cacheKey);
      if (ok && img.naturalWidth > 0 && img.naturalHeight > 0) {
        loadedImages.set(cacheKey, img);
        if (bakeShadow) {
          const shadow = bakeShadowSilhouette(img);
          if (shadow) shadowCanvases.set(cacheKey, shadow);
        }
      } else {
        failedKeys.add(cacheKey);
      }
      settledCount++;
      notifySpriteLoadListeners();
      resolve();
    };
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = url;
    if (img.complete && img.naturalWidth > 0) finish(true);
  });
  inflightSprites.set(cacheKey, job);
  return job;
}

function getOrBakeShadow(cacheKey: string): HTMLCanvasElement | null {
  const existing = shadowCanvases.get(cacheKey);
  if (existing) return existing;
  const img = loadedImages.get(cacheKey);
  if (!img) return null;
  const baked = bakeShadowSilhouette(img);
  if (baked) shadowCanvases.set(cacheKey, baked);
  return baked;
}

function resolveSkinSpriteFile(aircraftId: AircraftId, skinId?: SkinId | null): string {
  return resolveSkin(aircraftId, skinId).spriteFile;
}

/** Public URL for `<img src={...} />` usage in Hangar / Title / HUD UI. */
export function getSkinSpriteUrl(skinId: SkinId): string {
  const skin = SKIN_BY_ID[skinId] ?? SKIN_ROSTER[0];
  return resolveSpriteUrl(skin.spriteFile);
}

/** Public URL for an aircraft (optionally with a specific skinId). */
export function getAircraftSpriteUrl(id: AircraftId, skinId?: SkinId | null): string {
  return resolveSpriteUrl(resolveSkinSpriteFile(id, skinId));
}

/** Public URL for any world entity WebP sprite (kebab-case or EntityType snake_case). */
export function getEntitySpriteUrl(key: EntitySpriteLookupKey | string): string | null {
  const canonical = resolveEntityKey(key);
  return canonical ? resolveSpriteUrl(ENTITY_SPRITE_FILES[canonical]) : null;
}

/** Lazily loads only the active craft (and its selected skin) sprite; shadows bake on first draw. */
export function preloadCraftSprite(aircraftId: AircraftId, skinId?: SkinId | null): Promise<void> {
  const resolved = resolveSkin(aircraftId, skinId);
  const skinFile = resolved.spriteFile;
  const baseFile = resolveSkin(aircraftId).spriteFile;
  const jobs = [
    loadSingleSprite(`sprite:${skinFile}`, resolveSpriteUrl(skinFile), false),
    preloadCustomSkinRig(resolved.id),
  ];
  if (baseFile !== skinFile) {
    jobs.push(loadSingleSprite(`sprite:${baseFile}`, resolveSpriteUrl(baseFile), false));
  }
  return Promise.all(jobs).then(() => undefined);
}

/** Lazily loads only the world-entity sprites used by the given game mode. */
export function preloadModeSprites(mode: GameMode): Promise<void> {
  const keys = MODE_ENTITY_KEYS[mode] ?? CORE_ENTITY_KEYS;
  return Promise.all(
    keys.map((key) => loadSingleSprite(`entity:${key}`, resolveSpriteUrl(ENTITY_SPRITE_FILES[key]), false))
  ).then(() => undefined);
}

/** Preloads all aircraft & skin sprites (e.g. when opening the Hangar). */
export function preloadAllSkinSprites(): Promise<void> {
  return Promise.all([
    ...getUniqueSkinSpriteFiles().map((file) => loadSingleSprite(`sprite:${file}`, resolveSpriteUrl(file), false)),
    preloadAllCustomSkinRigs(),
  ]).then(() => undefined);
}

/** Idempotently preloads all skin & entity sprites (shadows bake lazily on first draw). Never rejects. */
export function preloadGameSprites(): Promise<void> {
  if (preloadPromise) return preloadPromise;
  const jobs: Promise<void>[] = [preloadAllSkinSprites()];
  for (const [key, file] of Object.entries(ENTITY_SPRITE_FILES) as [EntitySpriteKey, string][]) {
    jobs.push(loadSingleSprite(`entity:${key}`, resolveSpriteUrl(file), false));
  }
  preloadPromise = Promise.all(jobs).then(() => undefined);
  return preloadPromise;
}

/** Synchronous readiness check: true once every sprite has decoded cleanly. */
export function areGameSpritesReady(): boolean {
  return loadedImages.size === TOTAL_SPRITES;
}

export function getSpriteLoadProgress(): {
  loaded: number;
  failed: number;
  settled: number;
  total: number;
  ready: boolean;
} {
  return {
    loaded: loadedImages.size,
    failed: failedKeys.size,
    settled: Math.min(settledCount, TOTAL_SPRITES),
    total: TOTAL_SPRITES,
    ready: loadedImages.size === TOTAL_SPRITES,
  };
}

/** Synchronously returns decoded & livery-baked aircraft/skin sprite (pointing North / -Y), or base craft sprite while bespoke skin loads. */
export function getAircraftSprite(
  id: AircraftId,
  skinId?: SkinId | null
): HTMLImageElement | HTMLCanvasElement | null {
  const skin = resolveSkin(id, skinId);
  const key = `sprite:${skin.spriteFile}`;
  const img = loadedImages.get(key);
  if (img && img.complete && img.naturalWidth > 0) {
    return getOrBakeSkinSprite(img, skin);
  }
  if (!failedKeys.has(key) && canLoadDomImages()) {
    void preloadCraftSprite(id, skinId);
  }
  // Graceful fallback to aircraft's base sprite if bespoke skin image is still loading
  const baseSkin = resolveSkin(id);
  if (baseSkin.spriteFile !== skin.spriteFile) {
    const baseImg = loadedImages.get(`sprite:${baseSkin.spriteFile}`);
    if (baseImg && baseImg.complete && baseImg.naturalWidth > 0) {
      return baseImg;
    }
  }
  return null;
}

/** Synchronously returns alpha-derived monochrome shadow canvas for NW ground shadows. */
export function getAircraftShadowCanvas(
  id: AircraftId,
  skinId?: SkinId | null
): HTMLCanvasElement | null {
  const file = resolveSkinSpriteFile(id, skinId);
  const shadow = getOrBakeShadow(`sprite:${file}`);
  if (shadow) return shadow;
  if (!failedKeys.has(`sprite:${file}`) && canLoadDomImages()) {
    void preloadCraftSprite(id, skinId);
  }
  const baseFile = resolveSkin(id).spriteFile;
  return baseFile !== file ? getOrBakeShadow(`sprite:${baseFile}`) : null;
}

/** Synchronously returns decoded world-entity WebP (accepts kebab-case & snake_case), or `null`. */
export function getEntitySprite(key: EntitySpriteLookupKey | string): HTMLImageElement | null {
  const canonical = resolveEntityKey(key);
  if (!canonical) return null;
  const cacheKey = `entity:${canonical}`;
  const img = loadedImages.get(cacheKey);
  if (img && img.complete && img.naturalWidth > 0) return img;
  if (!failedKeys.has(cacheKey) && canLoadDomImages()) {
    void loadSingleSprite(cacheKey, resolveSpriteUrl(ENTITY_SPRITE_FILES[canonical]), false);
  }
  return null;
}

/** Synchronously returns alpha-derived monochrome shadow canvas for a world entity, or `null`. */
export function getEntityShadowCanvas(key: EntitySpriteLookupKey | string): HTMLCanvasElement | null {
  const canonical = resolveEntityKey(key);
  if (!canonical || NO_SHADOW_ENTITY_KEYS.has(canonical)) return null;
  const cacheKey = `entity:${canonical}`;
  const shadow = getOrBakeShadow(cacheKey);
  if (shadow) return shadow;
  if (!failedKeys.has(cacheKey) && canLoadDomImages()) {
    void loadSingleSprite(cacheKey, resolveSpriteUrl(ENTITY_SPRITE_FILES[canonical]), false);
  }
  return null;
}
