/**
 * Pure persistent stash v2, Hideout facilities, Contacts/Contracts, Black Market,
 * raid loadout cost deduction, and Museum Vault helpers for Mode 2 Expedition.
 */

import { KEYCARD_ITEM_IDS, LOOT_BY_ID, LOOT_TABLE, SALVAGE_ITEM_IDS } from '../data/expeditionLoot';
import {
  EXPEDITION_CONSUMABLE_BY_ID,
  EXPEDITION_WEAPON_BY_ID,
  INITIAL_EXPEDITION_JINGCHAO,
  MAX_ACTIVE_CONTRACTS,
  MAX_TACTICAL_GEAR_SLOTS,
  RAID_DIFFICULTY_BY_ID,
  TACTICAL_GEAR_BY_ID,
} from '../data/expeditionLoadout';
import {
  CONTACTS,
  CONTRACT_BY_ID,
  HIDEOUT_FACILITIES,
  computeActiveRelicSetBonuses,
  computeContactLevel,
  computeHideoutBonuses,
  getHighestContactLevel,
  rollHotDemandItemIds,
} from '../data/expeditionMeta';
import {
  LOOT_RARITY_ORDER,
  type ConsumableLoadoutSlot,
  type ContactId,
  type ContactProgressState,
  type ExpeditionConsumableId,
  type ExpeditionStashState,
  type ExpeditionWeaponId,
  type LootRarity,
  type MuseumEntry,
  type RaidDifficultyId,
  type TacticalGearId,
} from '../types/expedition';
import type { ExpeditionRunSettlement } from './expedition/cargoGrid';

export const EXPEDITION_STASH_VERSION = 2;

export interface RaidCostOptions {
  weaponId?: ExpeditionWeaponId;
  consumables?: readonly ConsumableLoadoutSlot[];
  loadoutCostMult?: number;
  consumableCostMult?: number;
}

export interface RaidCostBreakdown {
  difficultyId: RaidDifficultyId;
  gearIds: TacticalGearId[];
  weaponId: ExpeditionWeaponId;
  consumables: ConsumableLoadoutSlot[];
  entryCost: number;
  gearCost: number;
  weaponCost: number;
  consumableCost: number;
  totalCost: number;
}

export interface DeductRaidCostResult {
  ok: boolean;
  stash: ExpeditionStashState;
  cost: RaidCostBreakdown;
  consumedKeycardId?: string;
}

export interface ApplyRaidSettlementResult {
  stash: ExpeditionStashState;
  newlyUnlockedItemIds: string[];
  addedJingchao: number;
  stashedSalvage: Record<string, number>;
  stashedKeycards: Record<string, number>;
}

export interface MuseumRarityProgress { unlocked: number; total: number; }
export interface MuseumProgress {
  unlockedCount: number;
  totalCount: number;
  completionRatio01: number;
  totalExtractedItems: number;
  byRarity: Record<LootRarity, MuseumRarityProgress>;
}

const isValidDifficulty = (v: unknown): v is RaidDifficultyId =>
  typeof v === 'string' && v in RAID_DIFFICULTY_BY_ID;
const isValidGear = (v: unknown): v is TacticalGearId =>
  typeof v === 'string' && v in TACTICAL_GEAR_BY_ID;
const isValidWeapon = (v: unknown): v is ExpeditionWeaponId =>
  typeof v === 'string' && v in EXPEDITION_WEAPON_BY_ID;
const isValidConsumable = (v: unknown): v is ExpeditionConsumableId =>
  typeof v === 'string' && v in EXPEDITION_CONSUMABLE_BY_ID;
const nonNegInt = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : fallback;

function getTodaySeed(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function createDefaultExpeditionStash(seed: string = getTodaySeed()): ExpeditionStashState {
  return {
    version: EXPEDITION_STASH_VERSION,
    jingchao: INITIAL_EXPEDITION_JINGCHAO,
    totalRaids: 0,
    totalExtractions: 0,
    redExtractedCount: 0,
    bestRaidValue: 0,
    museum: {},
    lastDifficultyId: 'hutong_knife',
    lastGearIds: [],
    lastWeaponId: 'pulse_cannon',
    lastConsumables: [],
    lastKeycardIds: [],
    hideoutLevels: {
      safe_vault: 0,
      armory_bench: 0,
      intel_center: 0,
      cargo_rig: 0,
      museum_wing: 0,
    },
    salvage: { 'salvage-titanium-alloy': 0, 'salvage-cipher-module': 0 },
    keycards: {},
    contacts: {
      curator_lu: { xp: 0, level: 1 },
      broker_tie: { xp: 0, level: 1 },
      hunter_shuang: { xp: 0, level: 1 },
    },
    activeContractIds: ['lu_01_hutong_recon', 'tie_01_light_glider', 'shuang_01_first_blood'],
    completedContractIds: [],
    contractProgress: {},
    blackMarketSeed: seed,
    blackMarketRefreshCount: 0,
    blackMarketBoughtIds: [],
    hotDemandItemIds: rollHotDemandItemIds(seed),
  };
}

export function cloneExpeditionStash(stash: ExpeditionStashState): ExpeditionStashState {
  const museum: Record<string, MuseumEntry> = {};
  for (const [id, entry] of Object.entries(stash.museum)) museum[id] = { ...entry };
  const contacts = {} as Record<ContactId, ContactProgressState>;
  for (const c of CONTACTS) contacts[c.id] = { ...(stash.contacts?.[c.id] ?? { xp: 0, level: 1 }) };
  return {
    ...stash,
    museum,
    lastGearIds: [...stash.lastGearIds],
    lastConsumables: stash.lastConsumables.map((c) => ({ ...c })),
    lastKeycardIds: [...stash.lastKeycardIds],
    hideoutLevels: { ...stash.hideoutLevels },
    salvage: { ...stash.salvage },
    keycards: { ...stash.keycards },
    contacts,
    activeContractIds: [...stash.activeContractIds],
    completedContractIds: [...stash.completedContractIds],
    contractProgress: { ...stash.contractProgress },
    blackMarketBoughtIds: [...stash.blackMarketBoughtIds],
    hotDemandItemIds: [...stash.hotDemandItemIds],
  };
}

export function sanitizeExpeditionStash(raw: unknown): ExpeditionStashState {
  const base = createDefaultExpeditionStash();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<ExpeditionStashState>;

  const museum: Record<string, MuseumEntry> = {};
  if (obj.museum && typeof obj.museum === 'object') {
    for (const [key, val] of Object.entries(obj.museum)) {
      if (!val || typeof val !== 'object') continue;
      const itemId = typeof val.itemId === 'string' && val.itemId in LOOT_BY_ID ? val.itemId : key;
      const itemDef = LOOT_BY_ID[itemId];
      if (!itemDef) continue;
      const extractedCount = nonNegInt(val.extractedCount, 0);
      if (extractedCount <= 0) continue;
      museum[itemId] = {
        itemId,
        firstExtractedAt: typeof val.firstExtractedAt === 'string' ? val.firstExtractedAt : '',
        extractedCount,
        highestValue: nonNegInt(val.highestValue, itemDef.baseValue),
      };
    }
  }

  const hideoutLevels = { ...base.hideoutLevels };
  if (obj.hideoutLevels && typeof obj.hideoutLevels === 'object') {
    for (const f of HIDEOUT_FACILITIES) {
      hideoutLevels[f.id] = Math.min(f.maxLevel, nonNegInt(obj.hideoutLevels[f.id], 0));
    }
  }

  const salvage: Record<string, number> = { ...base.salvage };
  if (obj.salvage && typeof obj.salvage === 'object') {
    for (const id of SALVAGE_ITEM_IDS) salvage[id] = nonNegInt(obj.salvage[id], 0);
  }

  const keycards: Record<string, number> = {};
  if (obj.keycards && typeof obj.keycards === 'object') {
    for (const id of KEYCARD_ITEM_IDS) {
      const cnt = nonNegInt(obj.keycards[id], 0);
      if (cnt > 0) keycards[id] = cnt;
    }
  }

  const contacts = { ...base.contacts };
  if (obj.contacts && typeof obj.contacts === 'object') {
    for (const c of CONTACTS) {
      const xp = nonNegInt(obj.contacts[c.id]?.xp, 0);
      contacts[c.id] = { xp, level: computeContactLevel(c.id, xp) };
    }
  }

  const completedContractIds = Array.isArray(obj.completedContractIds)
    ? Array.from(new Set(obj.completedContractIds.filter((id): id is string => typeof id === 'string' && id in CONTRACT_BY_ID)))
    : [];
  const completedSet = new Set(completedContractIds);

  const activeContractIds = Array.isArray(obj.activeContractIds)
    ? Array.from(new Set(obj.activeContractIds.filter((id): id is string => typeof id === 'string' && id in CONTRACT_BY_ID && !completedSet.has(id)))).slice(0, MAX_ACTIVE_CONTRACTS)
    : base.activeContractIds.filter((id) => !completedSet.has(id));

  const contractProgress: Record<string, number> = {};
  if (obj.contractProgress && typeof obj.contractProgress === 'object') {
    for (const [id, val] of Object.entries(obj.contractProgress)) {
      if (id in CONTRACT_BY_ID) contractProgress[id] = nonNegInt(val, 0);
    }
  }

  const lastConsumables: ConsumableLoadoutSlot[] = Array.isArray(obj.lastConsumables)
    ? obj.lastConsumables
        .filter((c): c is ConsumableLoadoutSlot => Boolean(c) && isValidConsumable(c.id))
        .slice(0, 2)
        .map((c) => ({
          id: c.id,
          count: Math.max(1, Math.min(EXPEDITION_CONSUMABLE_BY_ID[c.id].maxStack, nonNegInt(c.count, 1))),
        }))
    : [];

  const seed = typeof obj.blackMarketSeed === 'string' && obj.blackMarketSeed.length > 0
    ? obj.blackMarketSeed
    : base.blackMarketSeed;

  return {
    version: EXPEDITION_STASH_VERSION,
    jingchao: nonNegInt(obj.jingchao, INITIAL_EXPEDITION_JINGCHAO),
    totalRaids: nonNegInt(obj.totalRaids, 0),
    totalExtractions: nonNegInt(obj.totalExtractions, 0),
    redExtractedCount: nonNegInt(obj.redExtractedCount, 0),
    bestRaidValue: nonNegInt(obj.bestRaidValue, 0),
    museum,
    lastDifficultyId: isValidDifficulty(obj.lastDifficultyId) ? obj.lastDifficultyId : 'hutong_knife',
    lastGearIds: Array.isArray(obj.lastGearIds)
      ? Array.from(new Set(obj.lastGearIds.filter(isValidGear))).slice(0, MAX_TACTICAL_GEAR_SLOTS)
      : [],
    lastWeaponId: isValidWeapon(obj.lastWeaponId) ? obj.lastWeaponId : 'pulse_cannon',
    lastConsumables,
    lastKeycardIds: Array.isArray(obj.lastKeycardIds)
      ? Array.from(new Set(obj.lastKeycardIds.filter((id): id is string => typeof id === 'string' && (keycards[id] ?? 0) > 0)))
      : [],
    hideoutLevels,
    salvage,
    keycards,
    contacts,
    activeContractIds,
    completedContractIds,
    contractProgress,
    blackMarketSeed: seed,
    blackMarketRefreshCount: nonNegInt(obj.blackMarketRefreshCount, 0),
    blackMarketBoughtIds: Array.isArray(obj.blackMarketBoughtIds)
      ? Array.from(new Set(obj.blackMarketBoughtIds.filter((s): s is string => typeof s === 'string')))
      : [],
    hotDemandItemIds: Array.isArray(obj.hotDemandItemIds) && obj.hotDemandItemIds.length > 0
      ? obj.hotDemandItemIds.filter((id): id is string => typeof id === 'string' && id in LOOT_BY_ID).slice(0, 2)
      : rollHotDemandItemIds(seed),
  };
}

export function canEnterDifficulty(
  stash: ExpeditionStashState,
  difficultyId: RaidDifficultyId
): { ok: boolean; reasonZh?: string; usesKeycard?: string } {
  const def = RAID_DIFFICULTY_BY_ID[difficultyId];
  if (!def) return { ok: false, reasonZh: '未知行动险级' };
  if (def.entryFee > 0 && stash.jingchao < def.entryFee) {
    return { ok: false, reasonZh: '云钞不足' };
  }
  if (def.requiredKeycardId) {
    const repMet = (def.minContactRepLevel ?? 99) <= getHighestContactLevel(stash);
    const hasKey = (stash.keycards[def.requiredKeycardId] ?? 0) > 0;
    if (!repMet && !hasKey) {
      return { ok: false, reasonZh: `需通行证或声望 Lv.${def.minContactRepLevel}` };
    }
    if (!repMet && hasKey) return { ok: true, usesKeycard: def.requiredKeycardId };
  }
  return { ok: true };
}

export function computeRaidCost(
  difficultyId: RaidDifficultyId,
  gearIds: readonly TacticalGearId[] = [],
  options: RaidCostOptions = {}
): RaidCostBreakdown {
  const safeDiff: RaidDifficultyId = isValidDifficulty(difficultyId) ? difficultyId : 'hutong_knife';
  const uniqueGear = Array.from(new Set(gearIds.filter(isValidGear))).slice(0, MAX_TACTICAL_GEAR_SLOTS);
  const weaponId: ExpeditionWeaponId = isValidWeapon(options.weaponId) ? options.weaponId : 'pulse_cannon';
  const loadoutMult = options.loadoutCostMult ?? 1.0;
  const consMult = (options.consumableCostMult ?? 1.0) * loadoutMult;

  const cleanConsumables: ConsumableLoadoutSlot[] = [];
  const seenCons = new Set<ExpeditionConsumableId>();
  for (const c of options.consumables ?? []) {
    if (!c || !isValidConsumable(c.id) || seenCons.has(c.id)) continue;
    const maxS = EXPEDITION_CONSUMABLE_BY_ID[c.id].maxStack;
    const count = Math.max(0, Math.min(maxS, Math.round(c.count)));
    if (count <= 0) continue;
    seenCons.add(c.id);
    cleanConsumables.push({ id: c.id, count });
    if (cleanConsumables.length >= 2) break;
  }

  const entryCost = safeDiff === 'hutong_knife' ? 0 : RAID_DIFFICULTY_BY_ID[safeDiff].entryFee;
  const gearCost = uniqueGear.reduce((s, id) => s + Math.round(TACTICAL_GEAR_BY_ID[id].cost * loadoutMult), 0);
  const weaponCost = Math.round(EXPEDITION_WEAPON_BY_ID[weaponId].cost * loadoutMult);
  const consumableCost = cleanConsumables.reduce(
    (s, c) => s + Math.round(EXPEDITION_CONSUMABLE_BY_ID[c.id].cost * c.count * consMult),
    0
  );

  return {
    difficultyId: safeDiff,
    gearIds: uniqueGear,
    weaponId,
    consumables: cleanConsumables,
    entryCost,
    gearCost,
    weaponCost,
    consumableCost,
    totalCost: entryCost + gearCost + weaponCost + consumableCost,
  };
}

export function computeRaidCostForStash(
  stash: ExpeditionStashState,
  difficultyId: RaidDifficultyId,
  gearIds: readonly TacticalGearId[] = [],
  weaponId: ExpeditionWeaponId = 'pulse_cannon',
  consumables: readonly ConsumableLoadoutSlot[] = []
): RaidCostBreakdown {
  const hideout = computeHideoutBonuses(stash.hideoutLevels);
  const sets = computeActiveRelicSetBonuses(stash);
  return computeRaidCost(difficultyId, gearIds, {
    weaponId,
    consumables: consumables.slice(0, hideout.consumableSlots),
    loadoutCostMult: hideout.loadoutCostMult,
    consumableCostMult: sets.consumableCostMult,
  });
}

export function canAffordRaid(
  stash: ExpeditionStashState,
  difficultyId: RaidDifficultyId,
  gearIds: readonly TacticalGearId[] = [],
  weaponId: ExpeditionWeaponId = 'pulse_cannon',
  consumables: readonly ConsumableLoadoutSlot[] = []
): boolean {
  const gate = canEnterDifficulty(stash, difficultyId);
  if (!gate.ok) return false;
  const cost = computeRaidCostForStash(stash, difficultyId, gearIds, weaponId, consumables);
  return cost.totalCost === 0 || stash.jingchao >= cost.totalCost;
}

export function deductRaidCost(
  stash: ExpeditionStashState,
  difficultyId: RaidDifficultyId,
  gearIds: readonly TacticalGearId[] = [],
  weaponId: ExpeditionWeaponId = 'pulse_cannon',
  consumables: readonly ConsumableLoadoutSlot[] = [],
  keycardIds: readonly string[] = []
): DeductRaidCostResult {
  const gate = canEnterDifficulty(stash, difficultyId);
  const cost = computeRaidCostForStash(stash, difficultyId, gearIds, weaponId, consumables);
  const next = cloneExpeditionStash(stash);
  if (!gate.ok || (cost.totalCost > 0 && next.jingchao < cost.totalCost)) {
    return { ok: false, stash: next, cost };
  }
  next.jingchao = Math.max(0, next.jingchao - cost.totalCost);
  let consumedKeycardId: string | undefined;
  if (gate.usesKeycard && (next.keycards[gate.usesKeycard] ?? 0) > 0) {
    next.keycards[gate.usesKeycard] -= 1;
    if (next.keycards[gate.usesKeycard] <= 0) delete next.keycards[gate.usesKeycard];
    consumedKeycardId = gate.usesKeycard;
  }
  next.lastDifficultyId = cost.difficultyId;
  next.lastGearIds = [...cost.gearIds];
  next.lastWeaponId = cost.weaponId;
  next.lastConsumables = cost.consumables.map((c) => ({ ...c }));
  next.lastKeycardIds = keycardIds.filter((id) => (next.keycards[id] ?? 0) > 0);
  return { ok: true, stash: next, cost, consumedKeycardId };
}

export function applyRaidSettlement(
  stash: ExpeditionStashState,
  settlement: ExpeditionRunSettlement,
  timestampIso: string = new Date().toISOString(),
  contractProgressUpdates?: Record<string, number>,
  consumedKeycards?: readonly string[]
): ApplyRaidSettlementResult {
  const next = cloneExpeditionStash(stash);
  const newlyUnlockedItemIds: string[] = [];
  const addedJingchao = Math.max(0, Math.round(settlement.totalExtractedValue));

  next.totalRaids += 1;
  if (settlement.extracted) next.totalExtractions += 1;
  next.jingchao += addedJingchao;
  next.redExtractedCount += Math.max(0, Math.round(settlement.redExtractedCount));
  if (addedJingchao > next.bestRaidValue) next.bestRaidValue = addedJingchao;

  for (const usedKey of consumedKeycards ?? []) {
    if ((next.keycards[usedKey] ?? 0) > 0) {
      next.keycards[usedKey] -= 1;
      if (next.keycards[usedKey] <= 0) delete next.keycards[usedKey];
    }
  }

  const stashedSalvage: Record<string, number> = {};
  const stashedKeycards: Record<string, number> = {};
  for (const item of settlement.keptItems) {
    const def = LOOT_BY_ID[item.itemId];
    if (!def) continue;
    if (def.itemKind === 'salvage') {
      next.salvage[item.itemId] = (next.salvage[item.itemId] ?? 0) + 1;
      stashedSalvage[item.itemId] = (stashedSalvage[item.itemId] ?? 0) + 1;
    } else if (def.itemKind === 'keycard') {
      next.keycards[item.itemId] = (next.keycards[item.itemId] ?? 0) + 1;
      stashedKeycards[item.itemId] = (stashedKeycards[item.itemId] ?? 0) + 1;
    }
    const itemValue = Math.max(0, Math.round(item.value));
    const existing = next.museum[item.itemId];
    if (!existing) {
      next.museum[item.itemId] = { itemId: item.itemId, firstExtractedAt: timestampIso, extractedCount: 1, highestValue: itemValue };
      newlyUnlockedItemIds.push(item.itemId);
    } else {
      existing.extractedCount += 1;
      if (itemValue > existing.highestValue) existing.highestValue = itemValue;
    }
  }

  if (contractProgressUpdates) {
    for (const [id, val] of Object.entries(contractProgressUpdates)) {
      if (id in CONTRACT_BY_ID) {
        next.contractProgress[id] = Math.max(next.contractProgress[id] ?? 0, nonNegInt(val, 0));
      }
    }
  }

  // Auto-rotate Black Market every 3 raids
  if (next.totalRaids % 3 === 0) {
    next.blackMarketRefreshCount += 1;
    const nextSeed = `${getTodaySeed()}-r${next.blackMarketRefreshCount}`;
    next.blackMarketSeed = nextSeed;
    next.blackMarketBoughtIds = [];
    next.hotDemandItemIds = rollHotDemandItemIds(nextSeed);
  }

  return { stash: next, newlyUnlockedItemIds, addedJingchao, stashedSalvage, stashedKeycards };
}

export {
  upgradeHideoutFacilityInStash,
  toggleActiveContractInStash,
  claimContractRewardInStash,
  purchaseBlackMarketOfferInStash,
  refreshBlackMarketInStash,
} from './expeditionActions';

export function creditJingchao(stash: ExpeditionStashState, amount: number): ExpeditionStashState {
  const next = cloneExpeditionStash(stash);
  if (Number.isFinite(amount)) next.jingchao = Math.max(0, Math.round(next.jingchao + amount));
  return next;
}

export function getMuseumProgress(stash: ExpeditionStashState): MuseumProgress {
  const byRarity = Object.fromEntries(
    LOOT_RARITY_ORDER.map((r) => [r, { unlocked: 0, total: 0 }])
  ) as Record<LootRarity, MuseumRarityProgress>;

  let unlockedCount = 0;
  let totalExtractedItems = 0;
  for (const item of LOOT_TABLE) {
    byRarity[item.rarity].total += 1;
    const entry = stash.museum[item.id];
    if (entry && entry.extractedCount > 0) {
      unlockedCount += 1;
      byRarity[item.rarity].unlocked += 1;
      totalExtractedItems += entry.extractedCount;
    }
  }
  const totalCount = LOOT_TABLE.length;
  return {
    unlockedCount,
    totalCount,
    completionRatio01: totalCount > 0 ? unlockedCount / totalCount : 0,
    totalExtractedItems,
    byRarity,
  };
}
