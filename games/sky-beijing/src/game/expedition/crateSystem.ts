/**
 * Mode 2 Crate & Dropped Loot Bag Simulation.
 * District-aware landmark crate spawning, Qinghe enclave vaults, event/vault crate spawning,
 * low-altitude rarity-timed scan with 1.5s decay, and 45s dropped loot bags.
 */

import { getDistrictForLandmark } from '../../data/expeditionDistricts';
import { LOOT_BY_ID, LOOT_BY_RARITY, rollCrateLoot, rollGendouCrateLoot } from '../../data/expeditionLoot';
import { CRATE_BY_TIER, EXTRACTION_POINTS } from '../../data/expeditionZones';
import { ENCLAVE_BY_ID, LANDMARKS } from '../../data/landmarks';
import {
  ALTITUDE_TIER_ORDER,
  MAP_CONSTANTS,
  type AltitudeTier,
  type WorldCoord,
} from '../../types/core';
import type {
  ActiveCrate,
  CrateTier,
  DroppedLootBag,
  ExpeditionDistrictId,
  LootItemDef,
  LootRarity,
  LootScanSlot,
  LootScanState,
  LootZoneTier,
  RaidDifficultyId,
} from '../../types/expedition';
import type { FlightState } from '../physics';

const DECAY_SEC = 1.5;
const BAG_TTL_SEC = 45;
const BAG_PICKUP_SQ = 88 * 88;
export const GENDOU_DOWNTOWN_CRATE_ID = 'crate-gendou-downtown';
export const GENDOU_DOWNTOWN_CRATE_COORD: WorldCoord = { x: 12867, y: 17335 };
const SCAN_PULSE_INTERVAL: Record<LootRarity, number> = { green: 0.16, blue: 0.2, purple: 0.24, gold: 0.28, red: 0.34 };

export interface RevealedLootItem {
  crate: ActiveCrate;
  slotIndex: number;
  item: LootItemDef;
  rarity: LootRarity;
  isLastSlot: boolean;
}

export interface PickedUpLootBag {
  bag: DroppedLootBag;
  items: LootItemDef[];
}

export interface CrateUpdateResult {
  scanState: LootScanState;
  scanPulse: boolean;
  scanPulseRarity: LootRarity | null;
  scanPulseProgress01: number;
  revealedItems: RevealedLootItem[];
  crateDepleted: ActiveCrate[];
  pickedUpBags: PickedUpLootBag[];
  expiredBagIds: string[];
}

type FlightPos = Pick<FlightState, 'x' | 'y' | 'altitudeTier'>;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const altLeq = (tier: AltitudeTier, max: AltitudeTier) =>
  ALTITUDE_TIER_ORDER.indexOf(tier) <= ALTITUDE_TIER_ORDER.indexOf(max);
const firstUnrevealed = (c: ActiveCrate): LootScanSlot | null =>
  c.items.find((s) => !s.revealed && !s.taken) ?? null;

function assertFinite(label: string, v: number): void {
  if (import.meta.env?.DEV && !Number.isFinite(v)) {
    throw new Error(`[crateSystem] Non-finite ${label}: ${v}`);
  }
}

function clampCoord(coord: WorldCoord): WorldCoord {
  const b = MAP_CONSTANTS.HARD_WORLD_BOUNDS;
  return {
    x: Number.isFinite(coord.x) ? clamp(coord.x, b.minX, b.maxX) : MAP_CONSTANTS.START_COORD.x,
    y: Number.isFinite(coord.y) ? clamp(coord.y, b.minY, b.maxY) : MAP_CONSTANTS.START_COORD.y,
  };
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickCrateTier(
  zone: Exclude<LootZoneTier, 'enclave'>,
  districtId: ExpeditionDistrictId,
  diffId: RaidDifficultyId,
  rng: () => number
): CrateTier {
  const r = rng();
  const isApex = diffId === 'blackout_apex';
  const isClassified = diffId === 'classified_beijing' || isApex;
  const highValueDist =
    districtId === 'forbidden_citadel' ||
    districtId === 'cbd_canyon' ||
    districtId === 'airport_hangars';

  if (zone === 'core') {
    if (isApex) return r < 0.4 ? 'secret' : r < 0.85 ? 'royal' : 'common';
    if (isClassified) return r < (highValueDist ? 0.35 : 0.22) ? 'secret' : r < 0.76 ? 'royal' : 'common';
    return r < (diffId === 'ring_expedition' ? 0.48 : highValueDist ? 0.35 : 0.22) ? 'royal' : 'common';
  }
  if (zone === 'mid_ring') {
    if (isApex) return r < 0.62 ? 'secret' : 'royal';
    if (isClassified) return r < 0.48 ? 'secret' : 'royal';
    const secP = diffId === 'ring_expedition' ? 0.28 : 0.16;
    const royP = diffId === 'ring_expedition' ? 0.82 : 0.7;
    return r < secP ? 'secret' : r < royP ? 'royal' : 'common';
  }
  return r < (isApex ? 0.85 : isClassified ? 0.75 : diffId === 'ring_expedition' ? 0.55 : 0.36)
    ? 'secret'
    : 'royal';
}

function buildSlots(items: readonly LootItemDef[]): LootScanSlot[] {
  return items.map((item, slotIndex) => ({
    slotIndex,
    itemId: item.id,
    scanDurationSec: item.scanDurationSec,
    scannedSec: 0,
    revealed: false,
    taken: false,
  }));
}

export interface CrateExclusionZone {
  coord: WorldCoord;
  radius: number;
  landmarkId?: string;
}

const EXTRACTION_SEPARATION_BUFFER = 28;

function pushOutsideExclusionZones(
  coord: WorldCoord,
  crateRadius: number,
  zones: readonly CrateExclusionZone[]
): WorldCoord {
  let x = coord.x;
  let y = coord.y;
  for (let pass = 0; pass < 4; pass++) {
    let adjusted = false;
    for (const z of zones) {
      const minDist = z.radius + crateRadius + EXTRACTION_SEPARATION_BUFFER;
      const dx = x - z.coord.x;
      const dy = y - z.coord.y;
      const dist = Math.hypot(dx, dy);
      if (dist < minDist) {
        const ux = dist > 1e-3 ? dx / dist : 0;
        const uy = dist > 1e-3 ? dy / dist : -1;
        x = z.coord.x + ux * (minDist + 3);
        y = z.coord.y + uy * (minDist + 3);
        adjusted = true;
      }
    }
    if (!adjusted) break;
  }
  return clampCoord({ x, y });
}

export class CrateSystem {
  private readonly difficultyId: RaidDifficultyId;
  private readonly highTierBonus: number;
  private readonly exclusionZones: readonly CrateExclusionZone[];
  private readonly crates: ActiveCrate[] = [];
  private readonly droppedBags: DroppedLootBag[] = [];
  private activeCrateId: string | null = null;
  private scanPulseAccum = 0;
  private nextCrateSeq = 1;
  private nextBagSeq = 1;

  constructor(
    difficultyId: RaidDifficultyId,
    rng: () => number = Math.random,
    exclusionZones: readonly CrateExclusionZone[] = EXTRACTION_POINTS,
    highTierBonus = 0
  ) {
    this.difficultyId = difficultyId;
    this.highTierBonus = Math.max(0, highTierBonus);
    this.exclusionZones = exclusionZones;

    const counts: Record<Exclude<LootZoneTier, 'enclave'>, number> =
      difficultyId === 'blackout_apex'
        ? { core: 6, mid_ring: 10, outer: 12 }
        : difficultyId === 'classified_beijing'
          ? { core: 6, mid_ring: 9, outer: 11 }
          : difficultyId === 'ring_expedition'
            ? { core: 5, mid_ring: 8, outer: 9 }
            : { core: 5, mid_ring: 6, outer: 7 };

    const blockedLandmarkIds = new Set(
      exclusionZones.map((z) => z.landmarkId).filter((id): id is string => Boolean(id))
    );

    for (const zone of ['core', 'mid_ring', 'outer'] as const) {
      const zoneLandmarks = LANDMARKS.filter((lm) => lm.regionTier === zone);
      const clearLandmarks = zoneLandmarks.filter(
        (lm) =>
          !blockedLandmarkIds.has(lm.id) &&
          exclusionZones.every(
            (z) => Math.hypot(lm.coord.x - z.coord.x, lm.coord.y - z.coord.y) >= z.radius + 90
          )
      );
      const pool = clearLandmarks.length >= counts[zone] ? clearLandmarks : zoneLandmarks;
      const picks = shuffle(pool, rng).slice(0, counts[zone]);
      for (const lm of picks) {
        const district = getDistrictForLandmark(lm.id);
        const tier = pickCrateTier(zone, district.id, difficultyId, rng);
        const angle = rng() * Math.PI * 2;
        const dist = 18 + rng() * 18;
        const items = rollCrateLoot({ zone, difficultyId, crateTier: tier, districtId: district.id, landmarkId: lm.id, highTierBonus: this.highTierBonus, rng });
        const rawCoord = clampCoord({ x: lm.coord.x + Math.cos(angle) * dist, y: lm.coord.y + Math.sin(angle) * dist });
        const safeCoord = pushOutsideExclusionZones(rawCoord, CRATE_BY_TIER[tier].searchRadius, exclusionZones);
        this.crates.push({
          id: `crate-${this.nextCrateSeq++}`, tier, zone, districtId: district.id, landmarkId: lm.id,
          coord: safeCoord, items: buildSlots(items), opened: false, depleted: items.length === 0,
        });
      }
    }

    const gendouItems = rollGendouCrateLoot(difficultyId, this.highTierBonus, rng);
    this.crates.push({
      id: GENDOU_DOWNTOWN_CRATE_ID, tier: 'enclave_vault', zone: 'enclave', districtId: 'outer_suburbs',
      coord: pushOutsideExclusionZones(clampCoord(GENDOU_DOWNTOWN_CRATE_COORD), CRATE_BY_TIER.enclave_vault.searchRadius, exclusionZones),
      items: buildSlots(gendouItems), opened: false, depleted: gendouItems.length === 0,
    });
  }

  /** Spawns an idempotent `enclave_vault` on Qinghe discovery with high `qinghe-secret-dossier` affinity. */
  spawnEnclaveVault(
    enclaveId: string,
    rng: () => number = Math.random,
    difficultyId: RaidDifficultyId = this.difficultyId
  ): ActiveCrate | null {
    const existing = this.crates.find((c) => c.enclaveId === enclaveId);
    if (existing) return existing;
    const enclave = ENCLAVE_BY_ID[enclaveId];
    if (!enclave) return null;

    const rolled = rollCrateLoot({
      zone: 'enclave',
      difficultyId,
      crateTier: 'enclave_vault',
      districtId: 'qinghe_enclave',
      enclaveId,
      highTierBonus: this.highTierBonus,
      rng,
    });
    const dossier = LOOT_BY_ID['qinghe-secret-dossier'];
    const hasHigh = rolled.some((i) => i.rarity === 'gold' || i.rarity === 'red');
    const hasDossier = rolled.some((i) => i.id === 'qinghe-secret-dossier');
    if (dossier && rolled.length > 0 && (!hasHigh || (!hasDossier && rng() < 0.45))) {
      rolled[rolled.length - 1] = dossier;
    }

    const crate: ActiveCrate = {
      id: `crate-enclave-${this.nextCrateSeq++}`,
      tier: 'enclave_vault',
      zone: 'enclave',
      districtId: 'qinghe_enclave',
      enclaveId,
      coord: clampCoord(enclave.coord),
      items: buildSlots(rolled),
      opened: false,
      depleted: rolled.length === 0,
    };
    this.crates.push(crate);
    return crate;
  }

  /** Spawns a guaranteed Gold/Red `secret` vault crate when a Locked Vault or Blackbox Drop unlocks. */
  spawnHighValueCrate(
    coord: WorldCoord,
    districtId: ExpeditionDistrictId,
    landmarkId?: string,
    rng: () => number = Math.random
  ): ActiveCrate {
    const zone: LootZoneTier =
      districtId === 'qinghe_enclave'
        ? 'enclave'
        : districtId === 'airport_hangars' || districtId === 'greatwall_highlands'
          ? 'outer'
          : 'mid_ring';
    const rolled = rollCrateLoot({
      zone,
      difficultyId: this.difficultyId,
      crateTier: 'secret',
      districtId,
      landmarkId,
      highTierBonus: this.highTierBonus + 0.35,
      rng,
    });
    if (!rolled.some((i) => i.rarity === 'gold' || i.rarity === 'red') && rolled.length > 0) {
      const highPool =
        rng() < 0.4 && LOOT_BY_RARITY.red.length > 0 ? LOOT_BY_RARITY.red : LOOT_BY_RARITY.gold;
      rolled[rolled.length - 1] = highPool[Math.floor(rng() * highPool.length) % highPool.length];
    }
    const safeCoord = pushOutsideExclusionZones(
      clampCoord(coord),
      CRATE_BY_TIER.secret.searchRadius,
      this.exclusionZones
    );
    const crate: ActiveCrate = {
      id: `crate-vault-${this.nextCrateSeq++}`,
      tier: 'secret',
      zone,
      districtId,
      landmarkId,
      coord: safeCoord,
      items: buildSlots(rolled),
      opened: false,
      depleted: rolled.length === 0,
    };
    this.crates.push(crate);
    return crate;
  }

  addCrate(crate: ActiveCrate): void {
    this.crates.push(crate);
  }
  getCrates(): readonly ActiveCrate[] {
    return this.crates;
  }
  getDroppedBags(): readonly DroppedLootBag[] {
    return this.droppedBags;
  }
  getScanState(): LootScanState {
    return this.buildScanState(false);
  }

  markSlotTaken(crateId: string, slotIndex: number): boolean {
    const crate = this.crates.find((c) => c.id === crateId);
    const slot = crate?.items[slotIndex];
    if (!crate || !slot || slot.taken) return false;
    slot.taken = true;
    slot.revealed = true;
    crate.depleted = crate.items.every((s) => s.revealed || s.taken);
    return true;
  }

  /** Steals the next un-taken slot for an AI scavenger, marking it taken and updating crate depletion. */
  stealNextItemForAi(crateId: string, aiId: string): LootItemDef | null {
    const crate = this.crates.find((c) => c.id === crateId);
    if (!crate || crate.depleted) return null;
    const slot = crate.items.find((s) => !s.taken && !s.revealed) ?? crate.items.find((s) => !s.taken);
    if (!slot) {
      crate.depleted = true;
      return null;
    }
    slot.taken = true;
    crate.opened = true;
    crate.claimedByAiId = aiId;
    crate.depleted = crate.items.every((s) => s.revealed || s.taken);
    if (crate.depleted && this.activeCrateId === crate.id) {
      this.activeCrateId = null;
      this.scanPulseAccum = 0;
    }
    return LOOT_BY_ID[slot.itemId] ?? null;
  }

  /** Spawns a dropped loot bag (45s default; bags containing Red loot never expire during the raid). */
  spawnDroppedBag(
    coord: WorldCoord,
    itemIds: readonly string[],
    sourceLabelZh: string,
    ttlSec = BAG_TTL_SEC,
    options?: { pickupCooldownSec?: number }
  ): DroppedLootBag | null {
    const validIds = itemIds.filter((id) => Boolean(LOOT_BY_ID[id]));
    if (validIds.length === 0) return null;
    const hasRed = validIds.some((id) => LOOT_BY_ID[id]?.rarity === 'red');
    const cooldown = options?.pickupCooldownSec ?? 0;
    const bag: DroppedLootBag = {
      id: `bag-${this.nextBagSeq++}`,
      coord: clampCoord(coord),
      itemIds: [...validIds],
      expiresInSec: Math.max(1, ttlSec),
      hasRed,
      sourceLabelZh,
      ...(hasRed ? { neverExpires: true } : {}),
      ...(cooldown > 0 ? { pickupCooldownSec: cooldown } : {}),
    };
    this.droppedBags.push(bag);
    return bag;
  }

  /** Finds un-depleted crates with un-taken Red/Contraband loot or secret/enclave_vault tier within radiusPx. */
  findRedSignals(origin: WorldCoord, radiusPx: number): ActiveCrate[] {
    if (!Number.isFinite(radiusPx) || radiusPx <= 0) return [];
    const rSq = radiusPx * radiusPx;
    return this.crates.filter((c) => {
      if (c.depleted) return false;
      if ((c.coord.x - origin.x) ** 2 + (c.coord.y - origin.y) ** 2 > rSq) return false;
      return (
        c.tier === 'secret' ||
        c.tier === 'enclave_vault' ||
        c.items.some((s) => {
          if (s.taken) return false;
          const it = LOOT_BY_ID[s.itemId];
          return it?.rarity === 'red' || it?.itemKind === 'contraband';
        })
      );
    });
  }

  update(flight: FlightPos, dt: number, scanSpeedMult = 1): CrateUpdateResult {
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    const revealedItems: RevealedLootItem[] = [];
    const crateDepleted: ActiveCrate[] = [];
    const pickedUpBags: PickedUpLootBag[] = [];
    const expiredBagIds: string[] = [];
    let scanPulse = false;
    let scanPulseRarity: LootRarity | null = null;
    let scanPulseProgress01 = 0;

    const targetCrate = this.findScannableCrate(flight);
    const scanningId = targetCrate?.id ?? null;

    for (const crate of this.crates) {
      if (crate.id === scanningId) continue;
      for (const slot of crate.items) {
        if (!slot.revealed && !slot.taken && slot.scannedSec > 0) {
          slot.scannedSec = Math.max(
            0,
            slot.scannedSec - Math.max(0.1, slot.scanDurationSec / DECAY_SEC) * step
          );
        }
      }
    }

    let isScanning = false;
    if (targetCrate) {
      if (this.activeCrateId !== targetCrate.id) {
        this.activeCrateId = targetCrate.id;
        this.scanPulseAccum = 0;
      }
      const crateDef = CRATE_BY_TIER[targetCrate.tier];
      const slot = firstUnrevealed(targetCrate);
      if (slot) {
        isScanning = true;
        targetCrate.opened = true;
        const item = LOOT_BY_ID[slot.itemId];
        const rarity: LootRarity = item?.rarity ?? 'green';
        const safeScanMult = Number.isFinite(scanSpeedMult) && scanSpeedMult > 0 ? scanSpeedMult : 1;
        slot.scannedSec += step * crateDef.baseScanSpeedMult * safeScanMult;
        assertFinite('slot.scannedSec', slot.scannedSec);

        this.scanPulseAccum += step;
        const interval = SCAN_PULSE_INTERVAL[rarity];
        if (this.scanPulseAccum >= interval) {
          this.scanPulseAccum -= interval;
          scanPulse = true;
          scanPulseRarity = rarity;
          scanPulseProgress01 = clamp(slot.scannedSec / Math.max(0.05, slot.scanDurationSec), 0, 1);
        }
        if (slot.scannedSec >= slot.scanDurationSec) {
          slot.scannedSec = slot.scanDurationSec;
          slot.revealed = true;
          const isLastSlot = firstUnrevealed(targetCrate) === null;
          if (item) {
            revealedItems.push({ crate: targetCrate, slotIndex: slot.slotIndex, item, rarity, isLastSlot });
          }
          this.scanPulseAccum = 0;
          if (isLastSlot) {
            targetCrate.depleted = true;
            crateDepleted.push(targetCrate);
            this.activeCrateId = null;
            isScanning = false;
          }
        }
      }
    } else if (this.activeCrateId) {
      const prev = this.crates.find((c) => c.id === this.activeCrateId);
      const slot = prev ? firstUnrevealed(prev) : null;
      if (!prev || !slot || slot.scannedSec <= 0) {
        this.activeCrateId = null;
        this.scanPulseAccum = 0;
      }
    }

    const canPickBag = altLeq(flight.altitudeTier, 'mid');
    for (let i = this.droppedBags.length - 1; i >= 0; i--) {
      const bag = this.droppedBags[i];
      if (!bag.neverExpires) {
        bag.expiresInSec -= step;
        if (bag.expiresInSec <= 0) {
          expiredBagIds.push(bag.id);
          this.droppedBags.splice(i, 1);
          continue;
        }
      }
      if ((bag.pickupCooldownSec ?? 0) > 0) {
        bag.pickupCooldownSec = Math.max(0, (bag.pickupCooldownSec ?? 0) - step);
        continue;
      }
      if (canPickBag && (flight.x - bag.coord.x) ** 2 + (flight.y - bag.coord.y) ** 2 <= BAG_PICKUP_SQ) {
        pickedUpBags.push({
          bag,
          items: bag.itemIds.map((id) => LOOT_BY_ID[id]).filter((it): it is LootItemDef => Boolean(it)),
        });
        this.droppedBags.splice(i, 1);
      }
    }

    return {
      scanState: this.buildScanState(isScanning),
      scanPulse,
      scanPulseRarity,
      scanPulseProgress01,
      revealedItems,
      crateDepleted,
      pickedUpBags,
      expiredBagIds,
    };
  }

  private findScannableCrate(flight: FlightPos): ActiveCrate | null {
    if (this.activeCrateId) {
      const locked = this.crates.find((c) => c.id === this.activeCrateId);
      if (locked && this.canScanCrate(locked, flight)) return locked;
    }
    let best: ActiveCrate | null = null;
    let bestSq = Infinity;
    for (const c of this.crates) {
      if (!this.canScanCrate(c, flight)) continue;
      const dSq = (flight.x - c.coord.x) ** 2 + (flight.y - c.coord.y) ** 2;
      if (dSq < bestSq) {
        bestSq = dSq;
        best = c;
      }
    }
    return best;
  }

  private canScanCrate(crate: ActiveCrate, flight: FlightPos): boolean {
    if (crate.depleted || !firstUnrevealed(crate)) return false;
    const def = CRATE_BY_TIER[crate.tier];
    return (
      altLeq(flight.altitudeTier, def.maxSearchAlt) &&
      (flight.x - crate.coord.x) ** 2 + (flight.y - crate.coord.y) ** 2 <= def.searchRadius ** 2
    );
  }

  private buildScanState(isScanning: boolean): LootScanState {
    const crate = this.activeCrateId ? this.crates.find((c) => c.id === this.activeCrateId) : undefined;
    const slot = crate ? firstUnrevealed(crate) : null;
    if (!crate || !slot) {
      return {
        activeCrateId: null,
        activeSlotIndex: -1,
        isScanning: false,
        currentRarity: null,
        progress01: 0,
        totalRevealed: 0,
        totalSlots: 0,
      };
    }
    return {
      activeCrateId: crate.id,
      activeSlotIndex: slot.slotIndex,
      isScanning,
      currentRarity: LOOT_BY_ID[slot.itemId]?.rarity ?? null,
      progress01: slot.scanDurationSec > 0 ? clamp(slot.scannedSec / slot.scanDurationSec, 0, 1) : 0,
      totalRevealed: crate.items.filter((s) => s.revealed || s.taken).length,
      totalSlots: crate.items.length,
    };
  }
}
