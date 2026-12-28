/**
 * Deterministic PRNG, full-Beijing & outer-ring economy entity spawners,
 * seeded Storm Cells, telegraphed hazard factories, stunt metadata,
 * weather helpers, and unified 4-rarity roguelite upgrade draft roller.
 */

import {
  ENTITY_CATALOG,
  EXPRESS_SPAWN_PROFILE,
  pickWeightedSpawnType,
  type DynamicCatalogEntityType,
  type SpawnProfile,
} from '../data/entities';
import { FINE_LANDMARKS, LANDMARKS } from '../data/landmarks';
import { EXPEDITION_UPGRADE_POOL, UPGRADES, UPGRADE_BY_ID } from '../data/upgrades';
import {
  ALTITUDE_TIER_VALUES, MAP_CONSTANTS, RARITY_META, WEATHER_META, WEATHER_ORDER,
  type ActiveSkillId, type AltitudeTier, type ContractCondition, type ContractTier,
  type EntityType, type LandmarkDef,
  type SoundEventId, type StuntId, type UpgradeDef, type UpgradeEffects,
  type UpgradeRarity, type VfxEvent, type WeatherPhase, type WeatherState, type WorldCoord,
} from '../types';

export { WEATHER_META, WEATHER_ORDER };

export interface WorldEntity {
  id: number;
  /** Stable random seed per entity (used by storm renderer for unique multi-lobed clouds). */
  seed: number;
  type: Exclude<EntityType, 'delivery_beacon' | 'thermal'>;
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  altitudeTier: AltitudeTier;
  altitude01: number;
  radius: number;
  age: number;
  /** Optional randomized lifetime in seconds (used by dynamic storm cells to form & dissipate). */
  maxAge?: number;
  grazed: boolean;
  collected: boolean;
  outerBonus?: boolean;
  /** High-value outer-Beijing Golden Sky Cache granting big score, +6s clock, boost & draft progress. */
  isSkyCache?: boolean;
}

export interface WorldEvent {
  kind:
    | 'deliver' | 'vault_claim' | 'enclave_discover' | 'ring' | 'slalom'
    | 'token' | 'lantern' | 'skill_pickup' | 'near_miss' | 'shatter' | 'damage' | 'shield_block'
    | 'stunt' | 'stamp' | 'phase_change' | 'stage_clear' | 'act_transition'
    | 'victory' | 'fever_start' | 'objective_done' | 'rank_up' | 'skill_activate'
    | 'lightning_warn' | 'lightning_strike' | 'vfx' | 'draft_ready' | 'thunder' | 'run_end'
    | 'loot_reveal' | 'red_bounty' | 'rival_smash' | 'extract_ready' | 'extract_complete'
    | 'courier_accept' | 'courier_pickup' | 'courier_dropoff' | 'courier_depot' | 'courier_warn' | 'courier_shift_done';
  x: number;
  y: number;
  scoreDelta?: number;
  clockDelta?: number;
  comboStep?: number;
  text?: string;
  subtext?: string;
  color?: string;
  stuntId?: StuntId;
  landmarkId?: string;
  enclaveId?: string;
  phase?: WeatherPhase;
  skillId?: ActiveSkillId;
  upgradeId?: string;
  soundEvent?: SoundEventId;
  vfxEvent?: VfxEvent;
  hitstopSec?: number;
  trauma?: number;
}

export const STUNT_META: Record<StuntId, { nameZh: string; nameEn: string; score: number; color: string }> = {
  central_axis: { nameZh: '中线穿风', nameEn: 'Central Line Run', score: 1500, color: '#F5B82E' },
  thread_cbd: { nameZh: '摩天穿云', nameEn: 'Skyline Thread', score: 850, color: '#3CE8F5' },
  kunming_skim: { nameZh: '大湖掠水', nameEn: 'Lake Skim', score: 700, color: '#18E0C0' },
  supersonic_dive: { nameZh: '九天俯冲', nameEn: 'Supersonic Dive', score: 850, color: '#FF7A45' },
  stratosphere_drop: { nameZh: '天降陨星', nameEn: 'Stratosphere Meteor', score: 1400, color: '#B86BFF' },
  hutong_skimmer: { nameZh: '穿巷贴地', nameEn: 'Alley Skimmer', score: 900, color: '#18E0C0' },
  ring_drift: { nameZh: '环线漂移', nameEn: 'Ring Road Drift', score: 600, color: '#F5B82E' },
  storm_graze: { nameZh: '雷云擦肩', nameEn: 'Storm Grazer', score: 750, color: '#8FB8FF' },
  hazard_smash: { nameZh: '铁翼破障', nameEn: 'Hazard Smash', score: 650, color: '#FF5A36' },
  lightning_dodge: { nameZh: '惊雷闪避', nameEn: 'Lightning Dodge', score: 950, color: '#38E8D8' },
  enclave_explorer: { nameZh: '孤岛秘境', nameEn: 'Enclave Explorer', score: 2500, color: '#F5B82E' },
};

export function hashStringToSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function computeRunGrade(score: number): 'S+' | 'S' | 'A' | 'B' | 'C' {
  if (score >= 32000) return 'S+';
  if (score >= 20000) return 'S';
  if (score >= 10500) return 'A';
  if (score >= 4500) return 'B';
  return 'C';
}

export function coarsePxToKm(px: number): number {
  return (px * MAP_CONSTANTS.METERS_PER_COARSE_PX) / 1000;
}

export function isOuterBeijing(coord: WorldCoord): boolean {
  const [fx, fy, fw, fh] = MAP_CONSTANTS.FINE_BOUNDS;
  return coord.x < fx || coord.x > fx + fw || coord.y < fy || coord.y > fy + fh;
}

/** Outer-Beijing Exploration Bonus (`远郊探索加成`): 1.0x inside 5th Ring, scaling 1.8x..3.0x across outer suburbs. */
export function getOuterExplorationMultiplier(coord: WorldCoord): number {
  if (!isOuterBeijing(coord)) return 1.0;
  const distFromCore = Math.hypot(
    coord.x - MAP_CONSTANTS.START_COORD.x,
    coord.y - MAP_CONSTANTS.START_COORD.y
  );
  const extra = Math.min(1.2, Math.max(0, (distFromCore - 1350) / 5400) * 1.2);
  return Math.round((1.8 + extra) * 100) / 100;
}

export function clampToSpawnBounds(x: number, y: number): WorldCoord {
  const b = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
  return {
    x: Math.max(b.minX + 120, Math.min(b.maxX - 120, x)),
    y: Math.max(b.minY + 120, Math.min(b.maxY - 120, y)),
  };
}

export function rollUpgradeDraftCards(
  rng: () => number,
  collectedStacks: ReadonlyMap<string, number>,
  guaranteedMinRarity?: UpgradeRarity
): UpgradeDef[] {
  const eligible = UPGRADES.filter((u) => (collectedStacks.get(u.id) ?? 0) < u.maxStacks);
  if (eligible.length <= 3) return [...eligible];

  const ownedArchetypes = new Map<string, number>();
  for (const [id, count] of collectedStacks) {
    const def = UPGRADE_BY_ID[id];
    if (def && count > 0) {
      ownedArchetypes.set(def.archetype, (ownedArchetypes.get(def.archetype) ?? 0) + count);
    }
  }

  const rarityWeight: Record<UpgradeRarity, number> = {
    common: 1.0, rare: 0.78, epic: 0.48, legendary: 0.28,
  };
  const pool = eligible.map((u) => ({
    def: u,
    weight: rarityWeight[u.rarity] * (1 + (ownedArchetypes.get(u.archetype) ?? 0) * 0.4),
  }));

  const chosen: UpgradeDef[] = [];
  if (guaranteedMinRarity) {
    const minOrder = RARITY_META[guaranteedMinRarity].sortOrder;
    const highPool = pool.filter((item) => RARITY_META[item.def.rarity].sortOrder >= minOrder);
    if (highPool.length > 0) {
      const picked = highPool[Math.floor(rng() * highPool.length)];
      chosen.push(picked.def);
      const idx = pool.indexOf(picked);
      if (idx >= 0) pool.splice(idx, 1);
    }
  }

  while (chosen.length < 3 && pool.length > 0) {
    const total = pool.reduce((sum, item) => sum + item.weight, 0);
    let pick = rng() * total;
    let idx = 0;
    for (let i = 0; i < pool.length; i++) {
      pick -= pool[i].weight;
      if (pick <= 0) { idx = i; break; }
    }
    chosen.push(pool[idx].def);
    pool.splice(idx, 1);
  }
  return chosen;
}

/** Rolls one non-maxed aerial skill from Expedition's 17-skill pool (returns null if all maxed). */
export function rollExpeditionRandomUpgrade(
  rng: () => number,
  collectedStacks: ReadonlyMap<string, number>
): UpgradeDef | null {
  const eligible = EXPEDITION_UPGRADE_POOL.filter(
    (u) => (collectedStacks.get(u.id) ?? 0) < u.maxStacks
  );
  if (eligible.length === 0) return null;
  const rarityWeight: Record<UpgradeRarity, number> = {
    common: 1.0, rare: 0.78, epic: 0.52, legendary: 0.34,
  };
  let total = 0;
  const weights = eligible.map((u) => {
    const w = rarityWeight[u.rarity];
    total += w;
    return w;
  });
  let pick = rng() * total;
  for (let i = 0; i < eligible.length; i++) {
    pick -= weights[i];
    if (pick <= 0) return eligible[i];
  }
  return eligible[eligible.length - 1];
}

export function pickLandmarkForContract(
  rng: () => number, origin: WorldCoord, tier: ContractTier,
  act: number, excludeIds: Set<string>, mods: UpgradeEffects
): LandmarkDef | null {
  const allowOuter =
    act >= 3 || (act === 2 && tier === 'imperial') ||
    (tier === 'imperial' && mods.imperialChanceMult > 0);
  const basePool = (allowOuter ? LANDMARKS : FINE_LANDMARKS).filter((l) => !excludeIds.has(l.id));
  if (basePool.length === 0) return null;

  let actMatched = basePool;
  if (act === 1) actMatched = basePool.filter((l) => l.actTier === 1 || l.regionTier === 'core');
  else if (act === 2) actMatched = basePool.filter((l) => l.actTier === 2 || l.regionTier === 'mid_ring');
  else actMatched = basePool.filter((l) => l.actTier === 3 || l.regionTier === 'outer');
  const pool = actMatched.length > 0 ? actMatched : basePool;

  const [minDist, maxDist] = act >= 3
    ? tier === 'hop' ? [360, 1400] : tier === 'express' ? [680, 2600] : [1100, 5600]
    : tier === 'hop' ? [150, 460] : tier === 'express' ? [340, 880] : [520, 2200];

  const inBand = pool.filter((l) => {
    const d = Math.hypot(l.coord.x - origin.x, l.coord.y - origin.y);
    return d >= minDist && d <= maxDist;
  });
  const candidates = inBand.length > 0 ? inBand : pool;
  return candidates[Math.floor(rng() * candidates.length)];
}

export function pickContractCondition(rng: () => number, tier: ContractTier, act: number): ContractCondition {
  if (tier === 'hop' && act === 1) return 'any';
  const roll = rng();
  if (tier === 'express') return roll < 0.45 ? 'low_pass' : roll < 0.72 ? 'boost_pass' : 'any';
  return roll < 0.35 ? 'low_pass' : roll < 0.7 ? 'dive_finish' : 'boost_pass';
}

function makeEntity(
  id: number, rng: () => number, type: WorldEntity['type'], x: number, y: number,
  radius: number, altTier: AltitudeTier = 'mid', vx = 0, vy = 0, heading = 0,
  outerBonus = false, isSkyCache = false
): WorldEntity {
  return {
    id, seed: Math.floor(rng() * 0x7fffffff), type, x, y, vx, vy, heading,
    altitudeTier: altTier, altitude01: ALTITUDE_TIER_VALUES[altTier],
    radius, age: 0, grazed: false, collected: false, outerBonus, isSkyCache,
  };
}

function spawnEntityFromCatalog(
  type: DynamicCatalogEntityType,
  id: number,
  rng: () => number,
  pt: WorldCoord,
  weather: WeatherState,
  threatLevel: number,
  headingHint: number,
  outer: boolean
): WorldEntity {
  const def = ENTITY_CATALOG[type];
  const isStormOrSnow =
    weather.phase === 'storm' || weather.nextPhase === 'storm' ||
    weather.phase === 'snow' || weather.nextPhase === 'snow';

  let altTier: AltitudeTier = def.spawn.altTiers[0] ?? 'mid';
  if (type === 'kite') {
    altTier = rng() < 0.58 ? 'low' : 'mid';
  } else if (type === 'storm_cell') {
    altTier = (isStormOrSnow || threatLevel >= 1.7) && rng() < 0.55 ? 'mid' : 'high';
  } else if (def.spawn.altTiers.length > 1) {
    altTier = def.spawn.altTiers[Math.floor(rng() * def.spawn.altTiers.length)];
  }

  let radius = def.spawn.radius;
  let vx = 0;
  let vy = 0;
  let heading = headingHint;
  let maxAge: number | undefined;

  if (def.spawn.windDriftFactor) {
    vx = weather.windX * def.spawn.windDriftFactor;
    vy = weather.windY * def.spawn.windDriftFactor;
  }
  if (type === 'kite') {
    vx = (rng() - 0.5) * 14 * threatLevel;
    vy = (rng() - 0.5) * 14 * threatLevel;
  } else if (def.spawn.speedRange) {
    const [minSpd, maxSpd] = def.spawn.speedRange;
    const fh = rng() * Math.PI * 2;
    const spd = (minSpd + rng() * (maxSpd - minSpd)) * Math.min(1.5, 0.85 + threatLevel * 0.25);
    heading = fh;
    vx = Math.cos(fh) * spd;
    vy = Math.sin(fh) * spd;
  }

  if (type === 'storm_cell') {
    const isGiant = rng() < 0.22;
    radius = isGiant ? 76 + rng() * 38 : 26 + Math.pow(rng(), 0.9) * 38;
    maxAge = isGiant ? 22 + rng() * 26 : 14 + rng() * 24;
  } else if (def.spawn.maxAgeRange) {
    const [minAge, maxAgeVal] = def.spawn.maxAgeRange;
    maxAge = minAge + rng() * (maxAgeVal - minAge);
  }

  const ent = makeEntity(
    id, rng, type, pt.x, pt.y, radius, altTier, vx, vy, heading, outer, type === 'sky_cache'
  );
  if (maxAge !== undefined) ent.maxAge = maxAge;
  return ent;
}

export function spawnRouteEntities(
  entities: WorldEntity[], nextId: () => number, rng: () => number,
  from: WorldCoord, to: WorldCoord, weather: WeatherState, mods: UpgradeEffects,
  threatLevel: number, profile: SpawnProfile = EXPRESS_SPAWN_PROFILE
): void {
  if (entities.length > 104) return;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 140) return;

  const nx = -dy / dist;
  const ny = dx / dist;
  const routeHeading = Math.atan2(dy, dx);
  const outer = isOuterBeijing(to) || dist > 1100;

  const ringCount = Math.min(outer ? 4 : 3, Math.max(2, Math.floor(dist / 260)));
  for (let i = 1; i <= ringCount; i++) {
    const t = i / (ringCount + 1);
    const jitter = (rng() - 0.5) * 46;
    const picked =
      (threatLevel >= 1.2 || outer) && i === Math.ceil(ringCount / 2) && rng() < 0.7
        ? 'slalom_gate'
        : pickWeightedSpawnType(profile.routePickupWeights, rng, { outer, weatherPhase: weather.phase, threatLevel }) ?? 'sky_ring';
    const pt = clampToSpawnBounds(from.x + dx * t + nx * jitter, from.y + dy * t + ny * jitter);
    const def = ENTITY_CATALOG[picked];
    entities.push(makeEntity(nextId(), rng, picked, pt.x, pt.y, def.spawn.radius, 'mid', 0, 0, routeHeading, outer));
  }

  if (profile.routeHazardWeights.length > 0 && threatLevel >= 1.1 && rng() < Math.min(0.85, 0.35 * threatLevel)) {
    const t = 0.45 + (rng() - 0.5) * 0.25;
    const hazType = pickWeightedSpawnType(profile.routeHazardWeights, rng, { outer, weatherPhase: weather.phase, threatLevel }) ?? 'kite';
    for (const side of [-26, 26]) {
      const pt = clampToSpawnBounds(from.x + dx * t + nx * side, from.y + dy * t + ny * side);
      entities.push(spawnEntityFromCatalog(hazType, nextId(), rng, pt, weather, 1.0, routeHeading, outer));
    }
  }

  const tokenCount = (outer ? 3 : 2) + mods.extraTokensPerRoute;
  const isLanternWeather =
    weather.phase === 'night' || weather.phase === 'sunset' || weather.phase === 'snow' ||
    weather.nextPhase === 'night' || outer;
  for (let i = 0; i < tokenCount; i++) {
    const t = 0.18 + (i / Math.max(1, tokenCount)) * 0.68;
    const pt = clampToSpawnBounds(from.x + dx * t + (rng() - 0.5) * 72, from.y + dy * t + (rng() - 0.5) * 72);
    const tokType: DynamicCatalogEntityType = isLanternWeather && rng() < 0.68 ? 'golden_lantern' : 'wind_token';
    entities.push(makeEntity(nextId(), rng, tokType, pt.x, pt.y, ENTITY_CATALOG[tokType].spawn.radius, 'mid', 0, 0, 0, outer));
  }
}

/**
 * Spawns a sweeping 5-7 ring suburban stunt arc with Slalom Gates and Golden Sky Caches
 * curving smoothly toward the nearest outer landmark ahead of the player.
 */
function spawnOuterRingChain(
  entities: WorldEntity[], nextId: () => number, rng: () => number,
  center: WorldCoord, headingHint?: number
): void {
  let targetHeading = headingHint !== undefined ? headingHint + (rng() - 0.5) * 0.48 : rng() * Math.PI * 2;
  let bestDist = 4200;
  for (const lm of LANDMARKS) {
    if (lm.regionTier !== 'outer') continue;
    const dx = lm.coord.x - center.x;
    const dy = lm.coord.y - center.y;
    const d = Math.hypot(dx, dy);
    if (d < 360 || d > bestDist) continue;
    const bearing = Math.atan2(dy, dx);
    if (headingHint !== undefined) {
      const diff = Math.abs(Math.atan2(Math.sin(bearing - headingHint), Math.cos(bearing - headingHint)));
      if (diff > 1.15) continue;
    }
    bestDist = d;
    targetHeading = bearing;
  }

  const ringCount = 4 + Math.floor(rng() * 2);
  const curveRate = (rng() - 0.5) * 0.22;
  const startDist = 240 + rng() * 140;
  let cx = center.x + Math.cos(targetHeading) * startDist;
  let cy = center.y + Math.sin(targetHeading) * startDist;
  let h = targetHeading;

  for (let i = 0; i < ringCount; i++) {
    const pt = clampToSpawnBounds(cx, cy);
    const isGate = i === Math.floor(ringCount / 2);
    entities.push(
      makeEntity(nextId(), rng, isGate ? 'slalom_gate' : 'sky_ring', pt.x, pt.y, isGate ? 40 : 34, 'mid', 0, 0, h, true)
    );
    if (i === ringCount - 1) {
      const lp = clampToSpawnBounds(pt.x + (rng() - 0.5) * 28, pt.y + (rng() - 0.5) * 28);
      entities.push(makeEntity(nextId(), rng, 'sky_cache', lp.x, lp.y, ENTITY_CATALOG.sky_cache.spawn.radius, 'mid', 0, 0, 0, true, true));
    }
    h += curveRate;
    cx += Math.cos(h) * 154;
    cy += Math.sin(h) * 154;
  }
}

export function spawnAmbientEntities(
  entities: WorldEntity[], nextId: () => number, rng: () => number, center: WorldCoord,
  weather: WeatherState, mods: UpgradeEffects, threatLevel: number, initial: boolean,
  playerHeading?: number, profile: SpawnProfile = EXPRESS_SPAWN_PROFILE
): void {
  const outer = isOuterBeijing(center);
  const isExpress = profile.id === 'express';
  const maxEntities = initial
    ? 44
    : Math.min(124, Math.round((outer ? (isExpress ? 76 : 86) : 70) + threatLevel * 16));
  if (entities.length >= maxEntities) return;

  const chainChance = isExpress ? 0.48 : 0.78;
  if (profile.enableOuterRingChains && outer && entities.length < maxEntities - 8 && (initial || rng() < chainChance)) {
    spawnOuterRingChain(entities, nextId, rng, center, playerHeading);
  }

  const count = initial ? 18 : Math.round((outer ? (isExpress ? 5.5 : 7) : 5) + threatLevel * 2.4);

  for (let i = 0; i < count; i++) {
    if (entities.length >= maxEntities) break;
    const angle = playerHeading !== undefined && rng() < 0.58
      ? playerHeading + (rng() - 0.5) * 1.45
      : rng() * Math.PI * 2;
    const dist = (initial ? 140 : 280) + rng() * (outer ? 720 : 540);
    const pt = clampToSpawnBounds(center.x + Math.cos(angle) * dist, center.y + Math.sin(angle) * dist);
    const picked = pickWeightedSpawnType(profile.ambientWeights, rng, {
      outer,
      weatherPhase: weather.phase,
      threatLevel,
    });
    if (!picked) continue;
    entities.push(spawnEntityFromCatalog(picked, nextId(), rng, pt, weather, threatLevel, angle, outer));
  }

  if (mods.extraTokensPerRoute > 0 && !initial && profile.ambientWeights.some((w) => w.type === 'golden_lantern')) {
    const a = rng() * Math.PI * 2;
    const d = 170 + rng() * 220;
    const pt = clampToSpawnBounds(center.x + Math.cos(a) * d, center.y + Math.sin(a) * d);
    entities.push(makeEntity(nextId(), rng, 'golden_lantern', pt.x, pt.y, ENTITY_CATALOG.golden_lantern.spawn.radius, 'mid', 0, 0, 0, outer));
  }
}
