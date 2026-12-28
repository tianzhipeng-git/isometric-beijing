/**
 * Persistent Mode 4 "云端专送" career progression, rig upgrades, loadout validation,
 * and shift settlement accounting.
 */

import {
  ALL_COURIER_RIG_IDS,
  COURIER_RIG_BY_ID,
  COURIER_SHIFT_BY_ID,
} from '../data/courierCatalog';
import {
  COURIER_RANK_META,
  type CourierLoadoutConfig,
  type CourierProfile,
  type CourierRankMeta,
  type CourierRigId,
  type CourierShiftId,
  type CourierShiftSettlement,
  type FlightPostcardData,
} from '../types';
import type { ModeSummaryModel } from './modes/types';

export const COURIER_PROFILE_VERSION = 1;
export const STARTING_COURIER_FUNDS = 600;
export const MAX_RIG_LEVEL = 3;
/** Accident repair rate applied per equipped rig (as fraction of current-level rig cost) on hull crash. */
export const COURIER_RIG_REPAIR_RATE = 0.15;

export function computeCourierRigRepairCost(
  profile: Pick<CourierProfile, 'rigLevels'>,
  equippedRigs: readonly CourierRigId[]
): number {
  let total = 0;
  const seen = new Set<CourierRigId>();
  for (const id of equippedRigs) {
    if (seen.has(id)) continue;
    const lv = profile.rigLevels[id] ?? 0;
    if (lv <= 0) continue;
    const def = COURIER_RIG_BY_ID[id];
    if (!def) continue;
    seen.add(id);
    const levelCost = def.costs[Math.min(MAX_RIG_LEVEL, lv) - 1] ?? 0;
    total += Math.round((levelCost * COURIER_RIG_REPAIR_RATE) / 10) * 10;
  }
  return total;
}

export interface ResolvedRigBonuses {
  colsAdd: number;
  rowsAdd: number;
  maxWeightAdd: number;
  insulatedConvert: number;
  paddedConvert: number;
  thermoDecayMult: number;
  fragileShockMult: number;
  dragMitigation: number;
  extraMaxOrders: number;
  chainBonusCap: number;
  captureRadiusMult: number;
  captureSpeedMult: number;
  depotCooldownMult: number;
}

export const DEFAULT_RIG_BONUSES: Readonly<ResolvedRigBonuses> = {
  colsAdd: 0,
  rowsAdd: 0,
  maxWeightAdd: 0,
  insulatedConvert: 0,
  paddedConvert: 0,
  thermoDecayMult: 1,
  fragileShockMult: 1,
  dragMitigation: 0,
  extraMaxOrders: 0,
  chainBonusCap: 0.45,
  captureRadiusMult: 1,
  captureSpeedMult: 1,
  depotCooldownMult: 1,
};

function createEmptyRigLevels(): Record<CourierRigId, number> {
  return {
    cargo_expander: 0,
    thermo_liner: 0,
    gyro_cradle: 0,
    heavy_thruster: 0,
    smart_dispatch: 0,
    quick_winch: 0,
  };
}

export function createDefaultCourierProfile(): CourierProfile {
  return {
    version: COURIER_PROFILE_VERSION,
    courierFunds: STARTING_COURIER_FUNDS,
    rankLevel: 1,
    careerRating: 5.0,
    completedShifts: 0,
    totalDelivered: 0,
    totalEarnings: 0,
    bestShiftEarnings: 0,
    unlockedShiftIds: ['morning_core'],
    rigLevels: createEmptyRigLevels(),
    lastShiftId: 'morning_core',
    lastEquippedRigs: [],
  };
}

export function cloneCourierProfile(profile: CourierProfile): CourierProfile {
  return {
    ...profile,
    unlockedShiftIds: [...profile.unlockedShiftIds],
    rigLevels: { ...profile.rigLevels },
    lastEquippedRigs: [...profile.lastEquippedRigs],
  };
}

export function getCourierRankMeta(rankLevel: number): CourierRankMeta {
  const clamped = Math.max(1, Math.min(COURIER_RANK_META.length, Math.round(rankLevel)));
  return COURIER_RANK_META[clamped - 1] ?? COURIER_RANK_META[0];
}

export function getMaxLoadoutSlots(rankLevel: number): number {
  return getCourierRankMeta(rankLevel).maxLoadoutSlots;
}

export function computeCourierRankLevel(completedShifts: number, totalDelivered: number): number {
  let level = 1;
  for (const meta of COURIER_RANK_META) {
    if (completedShifts >= meta.minCompletedShifts && totalDelivered >= meta.minTotalDelivered) {
      level = meta.level;
    }
  }
  return level;
}

function isShiftId(v: unknown): v is CourierShiftId {
  return typeof v === 'string' && v in COURIER_SHIFT_BY_ID;
}

function isRigId(v: unknown): v is CourierRigId {
  return typeof v === 'string' && v in COURIER_RIG_BY_ID;
}

export function sanitizeCourierProfile(raw: unknown): CourierProfile {
  const base = createDefaultCourierProfile();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<CourierProfile>;

  const rigLevels = createEmptyRigLevels();
  if (obj.rigLevels && typeof obj.rigLevels === 'object') {
    for (const id of ALL_COURIER_RIG_IDS) {
      const lv = obj.rigLevels[id];
      if (typeof lv === 'number' && Number.isFinite(lv)) {
        rigLevels[id] = Math.max(0, Math.min(MAX_RIG_LEVEL, Math.round(lv)));
      }
    }
  }

  const completedShifts =
    typeof obj.completedShifts === 'number' && Number.isFinite(obj.completedShifts)
      ? Math.max(0, Math.round(obj.completedShifts))
      : 0;
  const totalDelivered =
    typeof obj.totalDelivered === 'number' && Number.isFinite(obj.totalDelivered)
      ? Math.max(0, Math.round(obj.totalDelivered))
      : 0;
  const rankLevel = computeCourierRankLevel(completedShifts, totalDelivered);
  const maxSlots = getMaxLoadoutSlots(rankLevel);

  const unlockedSet = new Set<CourierShiftId>(['morning_core']);
  if (Array.isArray(obj.unlockedShiftIds)) {
    for (const id of obj.unlockedShiftIds) {
      if (isShiftId(id)) unlockedSet.add(id);
    }
  }

  const lastShiftId: CourierShiftId =
    isShiftId(obj.lastShiftId) && unlockedSet.has(obj.lastShiftId)
      ? obj.lastShiftId
      : 'morning_core';

  const lastEquippedRigs: CourierRigId[] = [];
  if (Array.isArray(obj.lastEquippedRigs)) {
    for (const id of obj.lastEquippedRigs) {
      if (isRigId(id) && rigLevels[id] > 0 && !lastEquippedRigs.includes(id)) {
        lastEquippedRigs.push(id);
        if (lastEquippedRigs.length >= maxSlots) break;
      }
    }
  }

  return {
    version: COURIER_PROFILE_VERSION,
    courierFunds:
      typeof obj.courierFunds === 'number' && Number.isFinite(obj.courierFunds)
        ? Math.max(0, Math.round(obj.courierFunds))
        : base.courierFunds,
    rankLevel,
    careerRating:
      typeof obj.careerRating === 'number' && Number.isFinite(obj.careerRating)
        ? Math.round(Math.max(1.0, Math.min(5.0, obj.careerRating)) * 10) / 10
        : base.careerRating,
    completedShifts,
    totalDelivered,
    totalEarnings:
      typeof obj.totalEarnings === 'number' && Number.isFinite(obj.totalEarnings)
        ? Math.max(0, Math.round(obj.totalEarnings))
        : 0,
    bestShiftEarnings:
      typeof obj.bestShiftEarnings === 'number' && Number.isFinite(obj.bestShiftEarnings)
        ? Math.max(0, Math.round(obj.bestShiftEarnings))
        : 0,
    unlockedShiftIds: Array.from(unlockedSet),
    rigLevels,
    lastShiftId,
    lastEquippedRigs,
  };
}

export function sanitizeCourierLoadout(
  profile: CourierProfile,
  requested?: Partial<CourierLoadoutConfig>
): CourierLoadoutConfig {
  const unlocked = new Set(profile.unlockedShiftIds);
  const shiftId: CourierShiftId =
    requested?.shiftId && isShiftId(requested.shiftId) && unlocked.has(requested.shiftId)
      ? requested.shiftId
      : unlocked.has(profile.lastShiftId)
        ? profile.lastShiftId
        : 'morning_core';

  const maxSlots = getMaxLoadoutSlots(profile.rankLevel);
  const sourceRigs = requested?.equippedRigs ?? profile.lastEquippedRigs;
  const equippedRigs: CourierRigId[] = [];
  for (const id of sourceRigs) {
    if (isRigId(id) && (profile.rigLevels[id] ?? 0) > 0 && !equippedRigs.includes(id)) {
      equippedRigs.push(id);
      if (equippedRigs.length >= maxSlots) break;
    }
  }
  return { shiftId, equippedRigs };
}

export function resolveEquippedRigBonuses(
  profile: CourierProfile,
  equippedRigs: readonly CourierRigId[]
): ResolvedRigBonuses {
  const out: ResolvedRigBonuses = { ...DEFAULT_RIG_BONUSES };
  const maxSlots = getMaxLoadoutSlots(profile.rankLevel);
  const seen = new Set<CourierRigId>();

  for (const id of equippedRigs) {
    if (seen.has(id) || seen.size >= maxSlots) continue;
    const lv = profile.rigLevels[id] ?? 0;
    if (lv <= 0) continue;
    const def = COURIER_RIG_BY_ID[id];
    const eff = def?.effectsByLevel[Math.min(MAX_RIG_LEVEL, lv) - 1];
    if (!eff) continue;
    seen.add(id);

    if (eff.colsAdd) out.colsAdd += eff.colsAdd;
    if (eff.rowsAdd) out.rowsAdd += eff.rowsAdd;
    if (eff.maxWeightAdd) out.maxWeightAdd += eff.maxWeightAdd;
    if (eff.insulatedConvert) out.insulatedConvert += eff.insulatedConvert;
    if (eff.paddedConvert) out.paddedConvert += eff.paddedConvert;
    if (eff.thermoDecayMult) out.thermoDecayMult *= eff.thermoDecayMult;
    if (eff.fragileShockMult) out.fragileShockMult *= eff.fragileShockMult;
    if (eff.dragMitigation) out.dragMitigation = Math.min(0.9, out.dragMitigation + eff.dragMitigation);
    if (eff.extraMaxOrders) out.extraMaxOrders += eff.extraMaxOrders;
    if (eff.chainBonusCap) out.chainBonusCap = Math.max(out.chainBonusCap, eff.chainBonusCap);
    if (eff.captureRadiusMult) out.captureRadiusMult *= eff.captureRadiusMult;
    if (eff.captureSpeedMult) out.captureSpeedMult *= eff.captureSpeedMult;
    if (eff.depotCooldownMult) out.depotCooldownMult *= eff.depotCooldownMult;
  }

  return out;
}

export function getNextRigUpgradeCost(profile: CourierProfile, rigId: CourierRigId): number | null {
  const def = COURIER_RIG_BY_ID[rigId];
  if (!def) return null;
  const lv = profile.rigLevels[rigId] ?? 0;
  if (lv >= MAX_RIG_LEVEL) return null;
  return def.costs[lv];
}

export function upgradeCourierRigInProfile(
  profile: CourierProfile,
  rigId: CourierRigId
): { ok: boolean; profile: CourierProfile; newLevel: number; cost: number } {
  const cost = getNextRigUpgradeCost(profile, rigId);
  if (cost === null || profile.courierFunds < cost) {
    return { ok: false, profile, newLevel: profile.rigLevels[rigId] ?? 0, cost: cost ?? 0 };
  }
  const next = cloneCourierProfile(profile);
  const newLevel = (next.rigLevels[rigId] ?? 0) + 1;
  next.courierFunds -= cost;
  next.rigLevels[rigId] = newLevel;
  const maxSlots = getMaxLoadoutSlots(next.rankLevel);
  if (!next.lastEquippedRigs.includes(rigId) && next.lastEquippedRigs.length < maxSlots) {
    next.lastEquippedRigs.push(rigId);
  }
  return { ok: true, profile: next, newLevel, cost };
}

export function updateCourierLoadoutInProfile(
  profile: CourierProfile,
  config: CourierLoadoutConfig
): CourierProfile {
  const next = cloneCourierProfile(profile);
  const clean = sanitizeCourierLoadout(next, config);
  next.lastShiftId = clean.shiftId;
  next.lastEquippedRigs = clean.equippedRigs;
  return next;
}

export function creditCourierFunds(profile: CourierProfile, amount: number): CourierProfile {
  const next = cloneCourierProfile(profile);
  next.courierFunds = Math.max(0, Math.round(next.courierFunds + amount));
  return next;
}

export function applyCourierShiftSettlement(
  profile: CourierProfile,
  settlement: CourierShiftSettlement
): { profile: CourierProfile; newlyUnlockedShiftIds: CourierShiftId[]; newRankLevel: number } {
  const next = cloneCourierProfile(profile);
  const hadShifts = next.completedShifts > 0 || next.totalDelivered > 0;
  const fundsDelta = settlement.netFundsDelta ?? (settlement.totalPayout - (settlement.repairCost ?? 0));
  next.courierFunds = Math.max(0, Math.round(next.courierFunds + fundsDelta));
  next.totalDelivered += Math.max(0, settlement.deliveredCount);
  next.totalEarnings += Math.max(0, fundsDelta);
  if (settlement.totalPayout > next.bestShiftEarnings) {
    next.bestShiftEarnings = settlement.totalPayout;
  }
  if (settlement.passed) {
    next.completedShifts += 1;
  }

  const blendedRating = hadShifts
    ? next.careerRating * 0.65 + settlement.finalRating * 0.35
    : settlement.finalRating;
  next.careerRating = Math.round(Math.max(1.0, Math.min(5.0, blendedRating)) * 10) / 10;

  const newRankLevel = computeCourierRankLevel(next.completedShifts, next.totalDelivered);
  next.rankLevel = newRankLevel;

  const newlyUnlockedShiftIds: CourierShiftId[] = [];
  const unlock = (id: CourierShiftId) => {
    if (!next.unlockedShiftIds.includes(id)) {
      next.unlockedShiftIds.push(id);
      newlyUnlockedShiftIds.push(id);
    }
  };

  if (
    (settlement.passed && settlement.shiftId === 'morning_core') ||
    (next.completedShifts >= 1 && next.careerRating >= 3.8)
  ) {
    unlock('noon_ring');
  }
  if (
    (settlement.passed && settlement.shiftId === 'noon_ring') ||
    (next.completedShifts >= 2 && next.careerRating >= 4.3)
  ) {
    unlock('storm_greater');
  }

  return { profile: next, newlyUnlockedShiftIds, newRankLevel };
}

export interface CourierSettlementInput {
  shiftId: CourierShiftId;
  reason: CourierShiftSettlement['reason'];
  startProfile: CourierProfile;
  equippedRigs?: readonly CourierRigId[];
  deliveredCount: number;
  failedCount: number;
  onTimeCount: number;
  perfectCount: number;
  maxChain: number;
  earnings: number;
  shiftRating: number;
}

export function computeCourierShiftSettlement(inp: CourierSettlementInput): CourierShiftSettlement {
  const shift = COURIER_SHIFT_BY_ID[inp.shiftId];
  const crashedOrAborted = inp.reason === 'hull_destroyed' || inp.reason === 'manual_finish';
  const rawRating = crashedOrAborted ? inp.shiftRating - 0.3 : inp.shiftRating;
  const finalRating = Math.round(Math.max(1.0, Math.min(5.0, rawRating)) * 10) / 10;
  const passed = inp.reason === 'shift_complete' && inp.deliveredCount >= shift.targetOrders && finalRating >= 3.0;
  const penaltyFactor = crashedOrAborted ? 0.7 : 1.0;
  const baseSettled = Math.round(inp.earnings * penaltyFactor);
  const starBonusRate = passed ? (finalRating >= 4.8 ? 0.3 : finalRating >= 4.3 ? 0.15 : 0) : 0;
  const starBonus = Math.round(baseSettled * starBonusRate);
  const totalPayout = baseSettled + starBonus;
  const rawRigs = inp.equippedRigs ?? inp.startProfile.lastEquippedRigs;
  const equippedRigs = Array.from(
    new Set(rawRigs.filter((id) => isRigId(id) && (inp.startProfile.rigLevels[id] ?? 0) > 0))
  );
  const repairCost =
    inp.reason === 'hull_destroyed'
      ? computeCourierRigRepairCost(inp.startProfile, equippedRigs)
      : 0;
  const netFundsDelta = totalPayout - repairCost;

  const draft: CourierShiftSettlement = {
    shiftId: inp.shiftId,
    shiftNameZh: shift.nameZh,
    passed,
    reason: inp.reason,
    deliveredCount: inp.deliveredCount,
    targetOrders: shift.targetOrders,
    failedOrAbandonedCount: inp.failedCount,
    onTimeCount: inp.onTimeCount,
    perfectConditionCount: inp.perfectCount,
    maxChain: inp.maxChain,
    orderEarnings: inp.earnings,
    starBonus,
    penaltyFactor,
    totalPayout,
    repairCost,
    netFundsDelta,
    equippedRigs,
    finalRating,
    ratingDelta: Math.round((finalRating - inp.startProfile.careerRating) * 10) / 10,
    previousRankLevel: inp.startProfile.rankLevel,
    newRankLevel: inp.startProfile.rankLevel,
    newlyUnlockedShiftIds: [],
  };
  const projected = applyCourierShiftSettlement(inp.startProfile, draft);
  draft.newRankLevel = projected.newRankLevel;
  draft.newlyUnlockedShiftIds = projected.newlyUnlockedShiftIds;
  return draft;
}

export function buildCourierSummaryModel(
  s: CourierShiftSettlement,
  data: FlightPostcardData
): ModeSummaryModel {
  const fmtYuan = (n: number): string => `¥${Math.max(0, Math.round(n)).toLocaleString()}`;
  const fmtSignedYuan = (n: number): string => `${n >= 0 ? '+' : '-'}¥${Math.abs(Math.round(n)).toLocaleString()}`;
  const sec = Math.max(0, Math.round(data.durationSec));
  const distVal = `${data.distanceKm.toFixed(1)}km · ${Math.floor(sec / 60)}:${(sec % 60).toString().padStart(2, '0')}`;
  const onTimeRate = s.deliveredCount > 0 ? Math.round((s.onTimeCount / s.deliveredCount) * 100) : 0;
  const hasRepair = s.repairCost > 0;
  return {
    titleZh: s.passed ? '班次达标' : '班次结算',
    subtitleZh: `${s.shiftNameZh} · ${s.deliveredCount}/${s.targetOrders} 单`,
    ribbonText: s.passed ? '专送达标' : '未达标',
    ribbonBg: s.passed ? '#18C4B0' : '#B83326',
    ribbonFg: s.passed ? '#071F1C' : '#FFF5E8',
    heroVariant: s.passed ? 'victory' : 'ended',
    crestKind: 'seal',
    crestText: `${s.finalRating.toFixed(1)}★`,
    crestAccent: s.passed ? 'jade' : 'gold',
    headlineLabelZh: hasRepair ? '本班净入账' : '本班总收入',
    headlineLabelEn: hasRepair ? '净入账' : '本班收入',
    headlineValue: hasRepair ? fmtSignedYuan(s.netFundsDelta) : fmtYuan(s.totalPayout),
    headlineSubtext: hasRepair
      ? `折算 ${fmtYuan(s.totalPayout)} · 维修 -${fmtYuan(s.repairCost)}`
      : s.starBonus > 0
        ? `含星级奖金 +${fmtYuan(s.starBonus)}`
        : `订单结算 ${fmtYuan(s.orderEarnings)}`,
    metrics: [
      { labelZh: '完成单量', labelEn: '完成单量', value: `${s.deliveredCount}/${s.targetOrders}`, color: '#F5B82E' },
      { labelZh: '准点率', labelEn: '准点率', value: `${onTimeRate}%`, color: '#4CD98A' },
      { labelZh: '完美品相', labelEn: '完美品相', value: `${s.perfectConditionCount}`, color: '#38C8FF' },
      { labelZh: '航程 / 时长', labelEn: '航程', value: distVal, color: '#C985FF' },
    ],
  };
}
