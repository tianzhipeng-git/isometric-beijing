/**
 * Mode 2 Long-Term Meta Catalog:
 * - 5 Upgradeable Hideout Facilities (Lv.0..4) + aggregated bonus calculator
 * - 3 Beijing Faction Contacts (Lv.1..5) × 15 progressive Contracts
 * - Deterministic Black Market rotation (4 barter/supply offers + 2 daily 1.35× hot items)
 * - Relic Set resonance bonus calculator
 */

import type {
  BlackMarketOffer,
  ContactDef,
  ContactId,
  ContractDef,
  ExpeditionCombatModifiers,
  ExpeditionStashState,
  HideoutBonusSummary,
  HideoutFacilityDef,
  HideoutFacilityId,
  RelicSetBonusEffects,
  RelicSetId,
} from '../types/expedition';
import { LOOT_TABLE, RELIC_SETS } from './expeditionLoot';

export const BLACK_MARKET_REFRESH_COST = 45_000;
export const HOT_DEMAND_VALUE_MULT = 1.35;

export const HIDEOUT_FACILITIES: readonly HideoutFacilityDef[] = [
  {
    id: 'safe_vault',
    nameZh: '钛金安全仓',
    accentColor: '#F5B82E',
    maxLevel: 4,
    levels: [
      { level: 1, costJingchao: 260_000, salvageCost: { 'salvage-titanium-alloy': 2 }, effectSummaryZh: '安全箱 +1 列（最高 4 列）' },
      { level: 2, costJingchao: 580_000, salvageCost: { 'salvage-titanium-alloy': 4, 'salvage-cipher-module': 1 }, effectSummaryZh: '稀世珍宝自动优先入安全箱' },
      { level: 3, costJingchao: 1_150_000, salvageCost: { 'salvage-titanium-alloy': 6, 'salvage-cipher-module': 3 }, effectSummaryZh: '安全箱 +1 行（最高 3 行）' },
      { level: 4, costJingchao: 2_100_000, salvageCost: { 'salvage-titanium-alloy': 10, 'salvage-cipher-module': 6 }, effectSummaryZh: '安全箱再 +1 列，满配保底' },
    ],
  },
  {
    id: 'armory_bench',
    nameZh: '整备军械库',
    accentColor: '#FF6B4A',
    maxLevel: 4,
    levels: [
      { level: 1, costJingchao: 220_000, salvageCost: { 'salvage-titanium-alloy': 2 }, effectSummaryZh: '武器与装备费用 -10%' },
      { level: 2, costJingchao: 520_000, salvageCost: { 'salvage-titanium-alloy': 3, 'salvage-cipher-module': 2 }, effectSummaryZh: '解锁第 2 消耗品槽，费用 -18%' },
      { level: 3, costJingchao: 980_000, salvageCost: { 'salvage-titanium-alloy': 5, 'salvage-cipher-module': 4 }, effectSummaryZh: '武器散热 +10%，费用 -24%' },
      { level: 4, costJingchao: 1_850_000, salvageCost: { 'salvage-titanium-alloy': 8, 'salvage-cipher-module': 6 }, effectSummaryZh: '武器散热 +18%，费用 -30%' },
    ],
  },
  {
    id: 'intel_center',
    nameZh: '黑市情报网',
    accentColor: '#38B8FF',
    maxLevel: 4,
    levels: [
      { level: 1, costJingchao: 200_000, salvageCost: { 'salvage-cipher-module': 1 }, effectSummaryZh: '开箱扫描 +8%，提前播报世界事件' },
      { level: 2, costJingchao: 480_000, salvageCost: { 'salvage-cipher-module': 3 }, effectSummaryZh: '扫描 +14%，警戒热度增速 -8%' },
      { level: 3, costJingchao: 920_000, salvageCost: { 'salvage-titanium-alloy': 3, 'salvage-cipher-module': 5 }, effectSummaryZh: '扫描 +20%，警戒热度增速 -14%' },
      { level: 4, costJingchao: 1_750_000, salvageCost: { 'salvage-titanium-alloy': 5, 'salvage-cipher-module': 8 }, effectSummaryZh: '扫描 +26%，警戒热度增速 -20%' },
    ],
  },
  {
    id: 'cargo_rig',
    nameZh: '改装货舱架',
    accentColor: '#4CD98A',
    maxLevel: 4,
    levels: [
      { level: 1, costJingchao: 240_000, salvageCost: { 'salvage-titanium-alloy': 2 }, effectSummaryZh: '摸金载重上限 +4kg' },
      { level: 2, costJingchao: 540_000, salvageCost: { 'salvage-titanium-alloy': 5 }, effectSummaryZh: '摸金载重上限 +8kg' },
      { level: 3, costJingchao: 1_050_000, salvageCost: { 'salvage-titanium-alloy': 7, 'salvage-cipher-module': 2 }, effectSummaryZh: '货舱容量 +1 列，载重 +12kg' },
      { level: 4, costJingchao: 1_900_000, salvageCost: { 'salvage-titanium-alloy': 10, 'salvage-cipher-module': 5 }, effectSummaryZh: '货舱容量 +1 列，载重 +16kg' },
    ],
  },
  {
    id: 'museum_wing',
    nameZh: '文物鉴赏室',
    accentColor: '#C985FF',
    maxLevel: 4,
    levels: [
      { level: 1, costJingchao: 280_000, salvageCost: { 'salvage-cipher-module': 2 }, effectSummaryZh: '带出珍宝估值 +4%' },
      { level: 2, costJingchao: 620_000, salvageCost: { 'salvage-titanium-alloy': 2, 'salvage-cipher-module': 4 }, effectSummaryZh: '带出珍宝估值 +8%' },
      { level: 3, costJingchao: 1_200_000, salvageCost: { 'salvage-titanium-alloy': 4, 'salvage-cipher-module': 6 }, effectSummaryZh: '带出珍宝估值 +12%' },
      { level: 4, costJingchao: 2_250_000, salvageCost: { 'salvage-titanium-alloy': 6, 'salvage-cipher-module': 9 }, effectSummaryZh: '带出珍宝估值 +16%' },
    ],
  },
];

export const HIDEOUT_FACILITY_BY_ID: Record<HideoutFacilityId, HideoutFacilityDef> = {
  safe_vault: HIDEOUT_FACILITIES[0],
  armory_bench: HIDEOUT_FACILITIES[1],
  intel_center: HIDEOUT_FACILITIES[2],
  cargo_rig: HIDEOUT_FACILITIES[3],
  museum_wing: HIDEOUT_FACILITIES[4],
};

export const CONTACTS: readonly ContactDef[] = [
  {
    id: 'curator_lu',
    nameZh: '陆沉',
    roleZh: '文博馆长',
    accentColor: '#F5B82E',
    repThresholds: [0, 120, 320, 620, 1050],
  },
  {
    id: 'broker_tie',
    nameZh: '铁爷',
    roleZh: '黑市中间人',
    accentColor: '#C985FF',
    repThresholds: [0, 120, 320, 620, 1050],
  },
  {
    id: 'hunter_shuang',
    nameZh: '霜刃',
    roleZh: '空域清道夫',
    accentColor: '#FF5A6E',
    repThresholds: [0, 120, 320, 620, 1050],
  },
];

export const CONTACT_BY_ID: Record<ContactId, ContactDef> = {
  curator_lu: CONTACTS[0],
  broker_tie: CONTACTS[1],
  hunter_shuang: CONTACTS[2],
};

export function computeContactLevel(contactId: ContactId, xp: number): 1 | 2 | 3 | 4 | 5 {
  const def = CONTACT_BY_ID[contactId];
  const cleanXp = Number.isFinite(xp) ? Math.max(0, Math.round(xp)) : 0;
  let lv: 1 | 2 | 3 | 4 | 5 = 1;
  for (let i = 0; i < def.repThresholds.length; i++) {
    if (cleanXp >= def.repThresholds[i]) lv = (i + 1) as 1 | 2 | 3 | 4 | 5;
  }
  return lv;
}

export const EXPEDITION_CONTRACTS: readonly ContractDef[] = [
  // --- 陆沉 (Curator · Collection & Recon Chain) ---
  {
    id: 'lu_01_hutong_recon', contactId: 'curator_lu', chainOrder: 1,
    titleZh: '内城巡线摸排', objectiveZh: '累计飞抵 3 个不同城区',
    kind: 'visit_districts', targetCount: 3, requiresExtract: false,
    reward: { jingchao: 120_000, repXp: 120, salvage: { 'salvage-cipher-module': 1 } },
  },
  {
    id: 'lu_02_royal_lakes', contactId: 'curator_lu', chainOrder: 2, prereqContractId: 'lu_01_hutong_recon',
    titleZh: '西湖园林寻珍', objectiveZh: '从西湖园林带出 2 件藏品',
    kind: 'extract_zone_loot', targetCount: 2, targetDistrictId: 'royal_lakes', requiresExtract: true,
    reward: { jingchao: 220_000, repXp: 160, salvage: { 'salvage-titanium-alloy': 2 } },
  },
  {
    id: 'lu_03_gold_haul', contactId: 'curator_lu', chainOrder: 3, prereqContractId: 'lu_02_royal_lakes',
    titleZh: '大金入馆鉴赏', objectiveZh: '累计带出 3 件大金及以上藏品',
    kind: 'extract_rarity_count', targetCount: 3, targetRarity: 'gold', requiresExtract: true,
    reward: { jingchao: 360_000, repXp: 210, keycards: { 'key-imperial-vault': 1 } },
  },
  {
    id: 'lu_04_set_resonance', contactId: 'curator_lu', chainOrder: 4, prereqContractId: 'lu_03_gold_haul',
    titleZh: '文物套装共鸣', objectiveZh: '在珍宝馆集齐任意 1 套文物套装',
    kind: 'activate_relic_set', targetCount: 1, requiresExtract: false,
    reward: { jingchao: 580_000, repXp: 280, salvage: { 'salvage-cipher-module': 3 } },
  },
  {
    id: 'lu_05_red_treasure', contactId: 'curator_lu', chainOrder: 5, prereqContractId: 'lu_04_set_resonance',
    titleZh: '镇馆大红归位', objectiveZh: '成功带出 2 件大红藏品',
    kind: 'extract_rarity_count', targetCount: 2, targetRarity: 'red', requiresExtract: true,
    reward: { jingchao: 950_000, repXp: 360, keycards: { 'key-blackout-pass': 1 } },
  },

  // --- 铁爷 (Black Market Broker · Extraction & Contraband Chain) ---
  {
    id: 'tie_01_light_glider', contactId: 'broker_tie', chainOrder: 1,
    titleZh: '轻装滑翔通道', objectiveZh: '经由轻载滑翔点成功撤离 1 次',
    kind: 'extract_via_kind', targetCount: 1, targetExtractKind: 'lightweight_glider', requiresExtract: true,
    reward: { jingchao: 150_000, repXp: 130, salvage: { 'salvage-titanium-alloy': 2 } },
  },
  {
    id: 'tie_02_relay_intel', contactId: 'broker_tie', chainOrder: 2, prereqContractId: 'tie_01_light_glider',
    titleZh: '截获北塔中继', objectiveZh: '累计骇入 2 座雷达中继站',
    kind: 'hack_relay', targetCount: 2, requiresExtract: false,
    reward: { jingchao: 260_000, repXp: 170, keycards: { 'key-cbd-safe': 1 } },
  },
  {
    id: 'tie_03_smuggler_exit', contactId: 'broker_tie', chainOrder: 3, prereqContractId: 'tie_02_relay_intel',
    titleZh: '暗巷密钥潜撤', objectiveZh: '开启密库 2 次或走暗巷撤离 1 次',
    kind: 'breach_vault', targetCount: 2, requiresExtract: false,
    reward: { jingchao: 420_000, repXp: 220, keycards: { 'key-airport-hangar': 1 } },
  },
  {
    id: 'tie_04_contraband_run', contactId: 'broker_tie', chainOrder: 4, prereqContractId: 'tie_03_smuggler_exit',
    titleZh: '高危违禁走私', objectiveZh: '完好带出 2 件高危违禁品',
    kind: 'extract_contraband', targetCount: 2, requiresExtract: true,
    reward: { jingchao: 680_000, repXp: 290, keycards: { 'key-blackout-pass': 1 } },
  },
  {
    id: 'tie_05_blackout_clear', contactId: 'broker_tie', chainOrder: 5, prereqContractId: 'tie_04_contraband_run',
    titleZh: '天网满载凯旋', objectiveZh: '单局带出估值达到 ¥1,800,000',
    kind: 'extract_value', targetCount: 1_800_000, requiresExtract: true,
    reward: { jingchao: 1_200_000, repXp: 400, salvage: { 'salvage-titanium-alloy': 5, 'salvage-cipher-module': 5 } },
  },

  // --- 霜刃 (Sky Hunter · Combat & Dynamic Events Chain) ---
  {
    id: 'shuang_01_first_blood', contactId: 'hunter_shuang', chainOrder: 1,
    titleZh: '清扫空域游匪', objectiveZh: '累计击落 3 架敌对飞行器',
    kind: 'kill_rivals', targetCount: 3, requiresExtract: false,
    reward: { jingchao: 140_000, repXp: 130, salvage: { 'salvage-titanium-alloy': 2 } },
  },
  {
    id: 'shuang_02_counter_ace', contactId: 'hunter_shuang', chainOrder: 2, prereqContractId: 'shuang_01_first_blood',
    titleZh: '红外反制演练', objectiveZh: '触发 3 次完美反制或电磁瘫痪',
    kind: 'perfect_counter', targetCount: 3, requiresExtract: false,
    reward: { jingchao: 280_000, repXp: 180, salvage: { 'salvage-cipher-module': 2 } },
  },
  {
    id: 'shuang_03_gunship_hunt', contactId: 'hunter_shuang', chainOrder: 3, prereqContractId: 'shuang_02_counter_ace',
    titleZh: '击破重装炮艇', objectiveZh: '击落 2 架重装炮艇或王牌猎手',
    kind: 'kill_archetype', targetCount: 2, targetArchetype: 'gunship', requiresExtract: false,
    reward: { jingchao: 460_000, repXp: 240, keycards: { 'key-airport-hangar': 1 } },
  },
  {
    id: 'shuang_04_world_event', contactId: 'hunter_shuang', chainOrder: 4, prereqContractId: 'shuang_03_gunship_hunt',
    titleZh: '截击高危事件', objectiveZh: '完成 2 次局内动态世界事件',
    kind: 'complete_event', targetCount: 2, requiresExtract: false,
    reward: { jingchao: 640_000, repXp: 300, keycards: { 'key-blackout-pass': 1 } },
  },
  {
    id: 'shuang_05_ace_takedown', contactId: 'hunter_shuang', chainOrder: 5, prereqContractId: 'shuang_04_world_event',
    titleZh: '猎杀赤锋王牌', objectiveZh: '击落 2 架赤锋王牌猎手',
    kind: 'kill_archetype', targetCount: 2, targetArchetype: 'ace_hunter', requiresExtract: false,
    reward: { jingchao: 1_100_000, repXp: 420, salvage: { 'salvage-cipher-module': 6 } },
  },
];

export const CONTRACT_BY_ID: Record<string, ContractDef> = Object.fromEntries(
  EXPEDITION_CONTRACTS.map((c) => [c.id, c])
);

export function computeHideoutBonuses(
  levels: Partial<Record<HideoutFacilityId, number>> | undefined
): HideoutBonusSummary {
  const lv = (id: HideoutFacilityId): number =>
    Math.max(0, Math.min(4, Math.round(levels?.[id] ?? 0)));

  const safeLv = lv('safe_vault');
  const armoryLv = lv('armory_bench');
  const intelLv = lv('intel_center');
  const cargoLv = lv('cargo_rig');
  const museumLv = lv('museum_wing');

  const loadoutDiscounts = [1.0, 0.9, 0.82, 0.76, 0.7];
  const weaponCoolBonuses = [1.0, 1.0, 1.0, 1.1, 1.18];
  const scanBonuses = [1.0, 1.08, 1.14, 1.2, 1.26];
  const heatMults = [1.0, 1.0, 0.92, 0.86, 0.8];

  return {
    extraSafeCols: safeLv >= 4 ? 2 : safeLv >= 1 ? 1 : 0,
    extraSafeRows: safeLv >= 3 ? 1 : 0,
    extraCargoCols: cargoLv >= 3 ? 1 : 0,
    extraWeightKg: cargoLv * 4,
    scanSpeedMult: scanBonuses[intelLv],
    lootValueMult: Number((1 + museumLv * 0.04).toFixed(2)),
    loadoutCostMult: loadoutDiscounts[armoryLv],
    consumableSlots: armoryLv >= 2 ? 2 : 1,
    weaponCoolMult: weaponCoolBonuses[armoryLv],
    heatRateMult: heatMults[intelLv],
    intelPreviewEnabled: intelLv >= 1,
    autoSafePurple: safeLv >= 2,
  };
}

export function getUnlockedRelicSetIds(stash: Pick<ExpeditionStashState, 'museum'>): RelicSetId[] {
  const unlocked: RelicSetId[] = [];
  for (const setDef of RELIC_SETS) {
    const complete = setDef.itemIds.every((id) => (stash.museum[id]?.extractedCount ?? 0) > 0);
    if (complete) unlocked.push(setDef.id);
  }
  return unlocked;
}

export function computeActiveRelicSetBonuses(
  stash: Pick<ExpeditionStashState, 'museum'>
): Required<RelicSetBonusEffects> {
  const out: Required<RelicSetBonusEffects> = {
    lootValueMult: 1.0,
    scanSpeedMult: 1.0,
    weaponCoolMult: 1.0,
    extractTimeMult: 1.0,
    consumableCostMult: 1.0,
    highTierWeightBonus: 0,
  };
  for (const setDef of RELIC_SETS) {
    const complete = setDef.itemIds.every((id) => (stash.museum[id]?.extractedCount ?? 0) > 0);
    if (!complete) continue;
    if (setDef.effects.lootValueMult) out.lootValueMult += setDef.effects.lootValueMult;
    if (setDef.effects.scanSpeedMult) out.scanSpeedMult += setDef.effects.scanSpeedMult;
    if (setDef.effects.weaponCoolMult) out.weaponCoolMult += setDef.effects.weaponCoolMult;
    if (setDef.effects.extractTimeMult) out.extractTimeMult *= setDef.effects.extractTimeMult;
    if (setDef.effects.consumableCostMult) out.consumableCostMult *= setDef.effects.consumableCostMult;
    if (setDef.effects.highTierWeightBonus) out.highTierWeightBonus += setDef.effects.highTierWeightBonus;
  }
  return out;
}

export function computeExpeditionCombatModifiers(
  stash: Pick<ExpeditionStashState, 'hideoutLevels' | 'museum'>,
  equippedGear: readonly import('../types/expedition').TacticalGearId[] = []
): ExpeditionCombatModifiers {
  const hideout = computeHideoutBonuses(stash.hideoutLevels);
  const sets = computeActiveRelicSetBonuses(stash);
  let extraFlares = 0;
  let stealthMult = hideout.heatRateMult;
  let weaponCoolMult = hideout.weaponCoolMult * sets.weaponCoolMult;

  if (equippedGear.includes('ecm_chaff')) extraFlares += 1;
  if (equippedGear.includes('stealth_baffle')) stealthMult *= 0.72;

  return {
    weaponCoolMult: Number(weaponCoolMult.toFixed(3)),
    heatGainMult: 1.0,
    extraFlares,
    empPowerMult: 1.0,
    stealthMult: Number(Math.max(0.45, stealthMult).toFixed(3)),
    damageMult: 1.0,
  };
}

export function getHighestContactLevel(stash: Pick<ExpeditionStashState, 'contacts'>): number {
  let maxLv = 1;
  for (const c of CONTACTS) {
    const lv = stash.contacts?.[c.id]?.level ?? 1;
    if (lv > maxLv) maxLv = lv;
  }
  return maxLv;
}

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministically rolls 2 daily high-demand collectibles (1.35× payout). */
export function rollHotDemandItemIds(seed: string): string[] {
  const eligible = LOOT_TABLE.filter(
    (i) => i.itemKind === 'collectible' && (i.rarity === 'purple' || i.rarity === 'gold')
  );
  if (eligible.length < 2) return eligible.map((i) => i.id);
  const h = hashSeed(`hot:${seed}`);
  const idxA = h % eligible.length;
  const idxB = (idxA + 1 + ((h >>> 8) % (eligible.length - 1))) % eligible.length;
  return [eligible[idxA].id, eligible[idxB].id];
}

/** Deterministically builds 4 rotating Black Market barter & keycard offers. */
export function buildBlackMarketOffers(
  seed: string,
  boughtIds: readonly string[] = []
): BlackMarketOffer[] {
  const bought = new Set(boughtIds);
  const h = hashSeed(`bm:${seed}`);
  const primaryKey = h % 2 === 0
    ? { id: 'key-imperial-vault', name: '红墙秘库密钥卡', cost: 210_000, color: '#F5B82E' }
    : { id: 'key-cbd-safe', name: '花瓶金库密钥卡', cost: 165_000, color: '#C985FF' };
  const secondaryKey = (h >>> 3) % 2 === 0
    ? { id: 'key-airport-hangar', name: '双港机库密钥卡', cost: 175_000, color: '#38B8FF' }
    : { id: 'key-blackout-pass', name: '天网绝密通行证', cost: 380_000, color: '#FF4655' };

  const offers: BlackMarketOffer[] = [
    {
      id: `bm_${seed}_key1`,
      kind: 'keycard',
      titleZh: primaryKey.name,
      detailZh: '静默开启对应加密金库 ×1',
      costJingchao: primaryKey.cost,
      grantKeycards: { [primaryKey.id]: 1 },
      accentColor: primaryKey.color,
    },
    {
      id: `bm_${seed}_key2`,
      kind: 'keycard',
      titleZh: secondaryKey.name,
      detailZh: '零件以物易物 · 换取高阶通行卡 ×1',
      costJingchao: Math.round(secondaryKey.cost * 0.55),
      salvageCost: { 'salvage-cipher-module': 1 },
      grantKeycards: { [secondaryKey.id]: 1 },
      accentColor: secondaryKey.color,
    },
    {
      id: `bm_${seed}_alloy`,
      kind: 'salvage_crate',
      titleZh: '军工钛合金补给箱',
      detailZh: '获取 钛合金结构件 ×3',
      costJingchao: 135_000,
      grantSalvage: { 'salvage-titanium-alloy': 3 },
      accentColor: '#4CD98A',
    },
    {
      id: `bm_${seed}_cipher`,
      kind: 'salvage_crate',
      titleZh: '加密航电备件箱',
      detailZh: '获取 加密航电芯 ×2',
      costJingchao: 175_000,
      grantSalvage: { 'salvage-cipher-module': 2 },
      accentColor: '#38B8FF',
    },
  ];

  return offers.map((o) => ({ ...o, purchased: bought.has(o.id) }));
}
