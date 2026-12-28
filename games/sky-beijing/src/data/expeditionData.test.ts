import { describe, expect, it } from 'vitest';
import { MAP_CONSTANTS } from '../types/core';
import type { LootZoneTier, RaidDifficultyId } from '../types/expedition';
import { ALL_AIRCRAFT_IDS } from './aircraft';
import { BEIJING_ENCLAVES, ENCLAVE_BY_ID, LANDMARK_BY_ID } from './landmarks';
import {
  KEYCARD_ITEM_IDS,
  LOOT_BY_ID,
  LOOT_TABLE,
  RELIC_SETS,
  SALVAGE_ITEM_IDS,
  rollCrateLoot,
  rollSingleLoot,
} from './expeditionLoot';
import {
  EXPEDITION_CONSUMABLES,
  EXPEDITION_WEAPONS,
} from './expeditionLoadout';
import { CONTACTS, EXPEDITION_CONTRACTS, HIDEOUT_FACILITIES } from './expeditionMeta';
import {
  AI_RIVAL_PROFILES,
  AIRCRAFT_CARGO_SPECS,
  CRATE_DEFS,
  EXTRACTION_POINTS,
  RAID_DIFFICULTIES,
  TACTICAL_GEAR_LIST,
} from './expeditionZones';

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Expedition Loot Table, Sets & Meta Catalog Contracts', () => {
  it('contains 52 unique curated items covering collectibles, contraband, keycards, and salvage', () => {
    expect(LOOT_TABLE).toHaveLength(52);
    const uniqueIds = new Set(LOOT_TABLE.map((item) => item.id));
    expect(uniqueIds.size).toBe(52);
    expect(Object.keys(LOOT_BY_ID)).toHaveLength(52);

    const contraband = LOOT_TABLE.filter((i) => i.itemKind === 'contraband');
    expect(contraband).toHaveLength(6);
    for (const c of contraband) {
      expect(c.safeBoxAllowed).toBe(false);
      expect(c.volatility).toBeDefined();
      expect(c.volatility!.heatPerSec).toBeGreaterThan(0);
    }

    expect(KEYCARD_ITEM_IDS).toHaveLength(4);
    expect(SALVAGE_ITEM_IDS).toHaveLength(2);
    expect(RELIC_SETS).toHaveLength(6);
    for (const setDef of RELIC_SETS) {
      expect(setDef.itemIds.length).toBeGreaterThanOrEqual(4);
      for (const id of setDef.itemIds) {
        expect(LOOT_BY_ID[id], `Missing relic set item ${id}`).toBeDefined();
      }
    }
  });

  it('enforces valid grid dimensions, iconPath format, positive values/weights, and scan durations', () => {
    for (const item of LOOT_TABLE) {
      expect([1, 2, 3]).toContain(item.gridW);
      expect([1, 2, 3]).toContain(item.gridH);
      expect(item.gridW * item.gridH).toBeGreaterThanOrEqual(1);
      expect(item.gridW * item.gridH).toBeLessThanOrEqual(6);
      expect(item.iconPath).toBe(`/assets/icons/loot/${item.id}.webp`);
      expect(item.weight).toBeGreaterThan(0);
      expect(item.baseValue).toBeGreaterThanOrEqual(8_000);
      expect(item.scanDurationSec).toBeGreaterThanOrEqual(0.25);
      expect(item.scanDurationSec).toBeLessThanOrEqual(2.5);
    }
  });

  it('references only valid landmark IDs from LANDMARKS and enclave IDs from BEIJING_ENCLAVES', () => {
    for (const item of LOOT_TABLE) {
      for (const landmarkId of item.landmarkIds) {
        expect(LANDMARK_BY_ID[landmarkId], `Missing landmarkId "${landmarkId}" on ${item.id}`).toBeDefined();
      }
      if (item.enclaveIds) {
        expect(BEIJING_ENCLAVES.length).toBeGreaterThan(0);
        for (const enclaveId of item.enclaveIds) {
          expect(ENCLAVE_BY_ID[enclaveId], `Missing enclaveId "${enclaveId}" on ${item.id}`).toBeDefined();
        }
      }
    }
  });

  it('defines valid Hideout facilities, Contacts, Contracts, Weapons, and Consumables', () => {
    expect(HIDEOUT_FACILITIES).toHaveLength(5);
    expect(CONTACTS).toHaveLength(3);
    expect(EXPEDITION_CONTRACTS).toHaveLength(15);
    expect(EXPEDITION_WEAPONS).toHaveLength(4);
    expect(EXPEDITION_CONSUMABLES).toHaveLength(5);
    expect(RAID_DIFFICULTIES).toHaveLength(4);
    expect(TACTICAL_GEAR_LIST).toHaveLength(6);
    expect(CRATE_DEFS).toHaveLength(4);
  });
});

describe('Expedition Zones, Cargo Specs & AI Profiles', () => {
  it('anchors all asymmetric extraction points inside FULL_WORLD_BOUNDS with valid landmarks', () => {
    const { minX, maxX, minY, maxY } = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
    expect(EXTRACTION_POINTS.length).toBeGreaterThanOrEqual(6);

    const kinds = new Set(EXTRACTION_POINTS.map((p) => p.kind));
    expect(kinds.has('safe_corridor')).toBe(true);
    expect(kinds.has('contested_flare')).toBe(true);
    expect(kinds.has('smuggler_key')).toBe(true);
    expect(kinds.has('lightweight_glider')).toBe(true);

    for (const point of EXTRACTION_POINTS) {
      expect(LANDMARK_BY_ID[point.landmarkId], `Invalid landmarkId on ${point.id}`).toBeDefined();
      expect(point.coord.x).toBeGreaterThanOrEqual(minX);
      expect(point.coord.x).toBeLessThanOrEqual(maxX);
      expect(point.coord.y).toBeGreaterThanOrEqual(minY);
      expect(point.coord.y).toBeLessThanOrEqual(maxY);
      if (point.kind === 'smuggler_key' && point.leverCoord) {
        expect(point.leverLandmarkId).toBeDefined();
        expect(LANDMARK_BY_ID[point.leverLandmarkId!]).toBeDefined();
      }
      if (point.kind === 'lightweight_glider') {
        expect(point.maxCargoWeight).toBeGreaterThan(0);
      }
    }
  });

  it('defines cargo specs for every aircraft in ALL_AIRCRAFT_IDS and valid AI rival aircraft IDs', () => {
    expect(ALL_AIRCRAFT_IDS).toHaveLength(8);
    const validAircraftSet = new Set(ALL_AIRCRAFT_IDS);
    for (const aircraftId of ALL_AIRCRAFT_IDS) {
      const spec = AIRCRAFT_CARGO_SPECS[aircraftId];
      expect(spec).toBeDefined();
      expect(spec.cargoCols).toBeGreaterThanOrEqual(3);
      expect(spec.cargoRows).toBeGreaterThanOrEqual(3);
      expect(spec.safeCols).toBeGreaterThanOrEqual(1);
      expect(spec.safeRows).toBeGreaterThanOrEqual(1);
      expect(spec.maxWeight).toBeGreaterThanOrEqual(20);
    }

    expect(AI_RIVAL_PROFILES.length).toBeGreaterThanOrEqual(5);
    for (const rival of AI_RIVAL_PROFILES) {
      expect(validAircraftSet.has(rival.aircraftId)).toBe(true);
      expect(rival.speedMult).toBeGreaterThan(0.5);
      expect(rival.aggroRange).toBeGreaterThan(200);
    }
  });
});

describe('Monte Carlo Loot Roll Distribution', () => {
  const SAMPLES = 12_000;

  function measureRedRate(zone: LootZoneTier, difficultyId: RaidDifficultyId, seed: number): number {
    const rng = makeSeededRng(seed);
    let redCount = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const item = rollSingleLoot({ zone, difficultyId, crateTier: 'common', rng });
      if (item.rarity === 'red') redCount++;
    }
    return redCount / SAMPLES;
  }

  it('climbs strictly in Red drop rate from core -> mid_ring -> outer -> enclave', () => {
    const coreRed = measureRedRate('core', 'ring_expedition', 101);
    const midRed = measureRedRate('mid_ring', 'ring_expedition', 202);
    const outerRed = measureRedRate('outer', 'ring_expedition', 303);
    const enclaveRed = measureRedRate('enclave', 'ring_expedition', 404);

    expect(coreRed).toBeGreaterThan(0.005);
    expect(midRed).toBeGreaterThan(coreRed * 1.5);
    expect(outerRed).toBeGreaterThan(midRed * 1.5);
    expect(enclaveRed).toBeGreaterThan(outerRed * 1.5);
  });

  it('grants strictly higher Red drop rate on blackout_apex > classified_beijing > hutong_knife', () => {
    const knifeRed = measureRedRate('mid_ring', 'hutong_knife', 501);
    const classifiedRed = measureRedRate('mid_ring', 'classified_beijing', 601);
    const blackoutRed = measureRedRate('mid_ring', 'blackout_apex', 701);
    expect(classifiedRed).toBeGreaterThan(knifeRed * 1.3);
    expect(blackoutRed).toBeGreaterThan(classifiedRed * 1.15);
  });

  it('rolls crate slot counts within crate bounds and avoids duplicate Red items in a single crate', () => {
    const rng = makeSeededRng(999);
    for (let i = 0; i < 400; i++) {
      const items = rollCrateLoot({
        zone: 'enclave',
        difficultyId: 'blackout_apex',
        crateTier: 'enclave_vault',
        rng,
      });
      expect(items.length).toBeGreaterThanOrEqual(4);
      expect(items.length).toBeLessThanOrEqual(5);
      const redIds = items.filter((item) => item.rarity === 'red').map((item) => item.id);
      expect(new Set(redIds).size).toBe(redIds.length);
    }
  });
});
