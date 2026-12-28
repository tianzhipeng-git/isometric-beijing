/**
 * Pure helper builders for `ExpeditionSession`:
 * - Raid meta/gear/hideout/relic-set bundle resolution
 * - ModeMarker projection (extractions, levers, world events, interactables)
 * - ModeSummaryModel formatting (concise Chinese, zero English fluff)
 */

import {
  computeActiveRelicSetBonuses,
  computeExpeditionCombatModifiers,
  computeHideoutBonuses,
} from '../../data/expeditionMeta';
import { RAID_DIFFICULTY_BY_ID, TACTICAL_GEAR_BY_ID } from '../../data/expeditionZones';
import type {
  ActiveInteractable,
  ActiveWorldEvent,
  ConsumableLoadoutSlot,
  ExpeditionCombatModifiers,
  ExpeditionStashState,
  ExpeditionWeaponId,
  FlightPostcardData,
  HideoutBonusSummary,
  LootItemDef,
  RaidDifficultyId,
  RelicSetBonusEffects,
  ResolvedAircraftBuild,
  TacticalGearId,
  WorldCoord,
} from '../../types';
import type { AddItemResult, CargoManager, ExpeditionRunSettlement } from '../expedition/cargoGrid';
import type { CrateSystem } from '../expedition/crateSystem';
import type { ExtractionSystem } from '../expedition/extractionSystem';
import { computeRaidCostForStash, createDefaultExpeditionStash } from '../expeditionStash';
import type { ExpeditionRaidConfig, ModeMarker, ModeSummaryModel } from './types';

export const fmtYuan = (n: number): string => `¥${Math.max(0, Math.round(n)).toLocaleString()}`;
export const fmtSignedYuan = (n: number): string =>
  `${n >= 0 ? '+' : '-'}¥${Math.abs(Math.round(n)).toLocaleString()}`;
export const fmtDur = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
};

export interface RaidMetaBundle {
  stash: ExpeditionStashState;
  difficultyId: RaidDifficultyId;
  equippedGear: TacticalGearId[];
  weaponId: ExpeditionWeaponId;
  consumables: ConsumableLoadoutSlot[];
  entryCost: number;
  gearCost: number;
  weaponCost: number;
  consumableCost: number;
  hideout: HideoutBonusSummary;
  relicSets: Required<RelicSetBonusEffects>;
  combatMods: ExpeditionCombatModifiers;
  revealRedRadiusPx: number;
  bountyDelaySec: number;
  hunterLockMult: number;
  extraHull: number;
  lightningDamageReduction: number;
  scanSpeedMult: number;
  heatRateMult: number;
  overloadPenaltyMult: number;
  contrabandStabilityMult: number;
  startingKeycards: Record<string, number>;
  activeContractIds: string[];
}

export function resolveRaidMetaBundle(
  raidConfig: ExpeditionRaidConfig | undefined,
  expeditionStash: ExpeditionStashState | undefined,
  resolvedBuild: ResolvedAircraftBuild | undefined
): RaidMetaBundle {
  const stash = expeditionStash ?? createDefaultExpeditionStash();
  const hideout = computeHideoutBonuses(stash.hideoutLevels);
  const relicSets = computeActiveRelicSetBonuses(stash);
  const rawDiff = raidConfig?.difficultyId;
  const difficultyId: RaidDifficultyId =
    rawDiff && rawDiff in RAID_DIFFICULTY_BY_ID ? rawDiff : 'hutong_knife';
  const cost = computeRaidCostForStash(
    stash,
    difficultyId,
    raidConfig?.equippedGear ?? [],
    raidConfig?.weaponId ?? stash.lastWeaponId ?? 'pulse_cannon',
    raidConfig?.consumables ?? []
  );

  const equippedGear = cost.gearIds;
  const combatMods = computeExpeditionCombatModifiers(stash, equippedGear);

  let revealRed = 0;
  let bountyDelay = 0;
  let lockMult = 1.0;
  let extraHull = 0;
  let lightningRed = 0;
  let heatRateMult = hideout.heatRateMult;
  let overloadPenaltyMult = 1.0;
  let contrabandStabilityMult = 1.0;

  for (const id of equippedGear) {
    const eff = TACTICAL_GEAR_BY_ID[id]?.effects;
    if (!eff) continue;
    if (eff.revealRedRadiusPx) revealRed = Math.max(revealRed, eff.revealRedRadiusPx);
    if (eff.bountyDelaySec) bountyDelay += eff.bountyDelaySec;
    if (eff.hunterLockMult) lockMult *= eff.hunterLockMult;
    if (eff.extraHull) extraHull += eff.extraHull;
    if (eff.lightningDamageReduction) lightningRed = Math.min(0.9, lightningRed + eff.lightningDamageReduction);
    if (eff.heatRateMult) heatRateMult *= eff.heatRateMult;
    if (eff.overloadPenaltyMult) overloadPenaltyMult *= eff.overloadPenaltyMult;
    if (eff.contrabandStabilityMult) contrabandStabilityMult *= eff.contrabandStabilityMult;
  }

  const exp = resolvedBuild?.expedition;
  const scanSpeedMult = (exp ? exp.scanSpeedMult : hideout.scanSpeedMult) * relicSets.scanSpeedMult;

  const startingKeycards: Record<string, number> = {};
  const chosenKeys =
    raidConfig?.keycardIds && raidConfig.keycardIds.length > 0
      ? raidConfig.keycardIds
      : Object.keys(stash.keycards);
  for (const keyId of chosenKeys) {
    const count = stash.keycards[keyId] ?? 0;
    if (count > 0) startingKeycards[keyId] = count;
  }

  return {
    stash,
    difficultyId,
    equippedGear,
    weaponId: cost.weaponId,
    consumables: cost.consumables,
    entryCost: cost.entryCost,
    gearCost: cost.gearCost,
    weaponCost: cost.weaponCost,
    consumableCost: cost.consumableCost,
    hideout,
    relicSets,
    combatMods,
    revealRedRadiusPx: exp ? Math.max(exp.revealRedRadiusPx, revealRed) : revealRed,
    bountyDelaySec: exp ? Math.max(exp.bountyDelaySec, bountyDelay) : bountyDelay,
    hunterLockMult: exp ? Math.min(exp.hunterLockMult, lockMult) : lockMult,
    extraHull: exp ? exp.extraHullFromGear : extraHull,
    lightningDamageReduction: exp ? Math.max(exp.lightningDamageReduction, lightningRed) : lightningRed,
    scanSpeedMult,
    heatRateMult: Math.max(0.35, heatRateMult),
    overloadPenaltyMult: Math.max(0.25, overloadPenaltyMult),
    contrabandStabilityMult: Math.max(0.35, contrabandStabilityMult),
    startingKeycards,
    activeContractIds: raidConfig?.activeContractIds ?? stash.activeContractIds,
  };
}

export function buildExpeditionMarkers(
  extraction: ExtractionSystem,
  interactables: readonly ActiveInteractable[],
  activeEvent: ActiveWorldEvent | null,
  totalWeight: number,
  playerCoord: WorldCoord
): ModeMarker[] {
  const nearestExt = extraction.getNearestPoint(playerCoord, totalWeight);
  const markers: ModeMarker[] = [];

  for (const pt of extraction.getPoints()) {
    const eligible = extraction.isEligible(pt, totalWeight);
    const kindColor = pt.lockdownPaused
      ? '#7B889E'
      : pt.kind === 'contested_flare'
        ? '#FF8A54'
        : pt.kind === 'smuggler_key'
          ? eligible
            ? '#38E8D8'
            : '#F5B82E'
          : pt.kind === 'lightweight_glider'
            ? '#1EE0C2'
            : eligible
              ? '#4CD98A'
              : '#F5B82E';
    const badge = pt.lockdownPaused
      ? '封锁暂闭'
      : pt.kind === 'contested_flare'
        ? pt.flareActive && (pt.flareCountdownSec ?? 0) > 0
          ? `坚守 ${Math.ceil(pt.flareCountdownSec ?? 0)}s`
          : '信号强撤'
        : pt.kind === 'smuggler_key'
          ? pt.leverActivated
            ? '静默撤离'
            : '密钥/拉闸'
          : pt.kind === 'lightweight_glider'
            ? `≤${pt.maxCargoWeight ?? 18}kg`
            : eligible
              ? '安全撤离'
              : '待开放';

    markers.push({
      id: pt.id,
      landmarkId: pt.defId,
      coord: pt.coord,
      radius: pt.radius,
      nameZh: pt.nameZh,
      nameEn: pt.nameZh,
      visual: 'extract_point',
      isPrimary: nearestExt?.id === pt.id,
      color: kindColor,
      compassTier: eligible ? 'imperial' : 'express',
      condition: 'low_pass',
      radarKind: 'extract_point',
      badgeText: badge,
    });
    if (pt.kind === 'smuggler_key' && !pt.leverActivated && pt.leverCoord) {
      markers.push({
        id: `${pt.id}-lever`,
        landmarkId: `${pt.defId}-lever`,
        coord: pt.leverCoord,
        radius: 90,
        nameZh: `${pt.nameZh}拉闸`,
        nameEn: '拉闸',
        visual: 'extract_lever',
        isPrimary: false,
        color: '#38B8FF',
        compassTier: 'hop',
        condition: 'low_pass',
        radarKind: 'extract_lever',
        badgeText: '拉闸',
      });
    }
  }

  if (activeEvent && (activeEvent.phase === 'preview' || activeEvent.phase === 'active')) {
    markers.push({
      id: activeEvent.id,
      landmarkId: activeEvent.id,
      coord: activeEvent.coord,
      radius: activeEvent.radius,
      nameZh: activeEvent.titleZh,
      nameEn: activeEvent.titleZh,
      visual: 'world_event',
      isPrimary: true,
      color: activeEvent.accentColor,
      compassTier: 'imperial',
      condition: 'any',
      radarKind: 'world_event',
      badgeText: activeEvent.phase === 'preview' ? '事件预警' : '进行中',
      urgent: true,
    });
  }

  for (const it of interactables) {
    if (it.used || it.kind === 'repair_buoy') continue;
    markers.push({
      id: it.id,
      landmarkId: it.id,
      coord: it.coord,
      radius: it.radius,
      nameZh: it.nameZh,
      nameEn: it.nameZh,
      visual: it.kind,
      isPrimary: false,
      color: it.accentColor,
      compassTier: 'hop',
      condition: 'low_pass',
      radarKind: it.kind,
      badgeText: it.kind === 'locked_vault' ? '金库' : '中继',
    });
  }

  return markers;
}

export function buildExpeditionSummaryModel(
  data: FlightPostcardData,
  settlement: ExpeditionRunSettlement,
  rivalsDowned: number
): ModeSummaryModel {
  const diff = RAID_DIFFICULTY_BY_ID[settlement.difficultyId] ?? RAID_DIFFICULTY_BY_ID.hutong_knife;
  const distVal = `${data.distanceKm.toFixed(1)}km · ${fmtDur(data.durationSec)}`;
  const peakSpeedKmh =
    typeof data.maxSpeedKmh === 'number' && data.maxSpeedKmh > 0
      ? Math.round(data.maxSpeedKmh)
      : data.durationSec > 0
        ? Math.round((data.distanceKm / data.durationSec) * 3600)
        : 0;
  const maxSpeedVal = peakSpeedKmh > 0 ? `${peakSpeedKmh} km/h` : '—';

  if (settlement.extracted) {
    return {
      titleZh: '成功撤离',
      subtitleZh: `${diff.nameZh} · 带出 ${settlement.keptItems.length} 件藏品`,
      ribbonText: '撤离成功',
      ribbonBg: '#18C4B0',
      ribbonFg: '#071F1C',
      heroVariant: 'victory',
      crestKind: 'seal',
      crestText: '撤离',
      crestAccent: 'jade',
      headlineLabelZh: '本局净盈亏',
      headlineLabelEn: '净盈亏',
      headlineValue: fmtSignedYuan(settlement.netProfit),
      headlineSubtext: `带出 ${fmtYuan(settlement.totalExtractedValue)} · 战备 ${fmtYuan(settlement.totalCost)}`,
      metrics: [
        { labelZh: '最快航速', labelEn: '最快航速', value: maxSpeedVal, color: '#F5B82E' },
        { labelZh: '安全箱保底', labelEn: '安全箱', value: fmtYuan(settlement.safeKeptValue), color: '#4CD98A' },
        { labelZh: '击溃敌机', labelEn: '击溃', value: `${rivalsDowned}`, color: '#FF8A54' },
        { labelZh: '航程 / 时长', labelEn: '航程', value: distVal, color: '#38B8FF' },
      ],
    };
  }

  const titleZh =
    data.outcome === 'hull_destroyed'
      ? '机身损毁 · 撤离失败'
      : data.outcome === 'clock_expired'
        ? '航时耗尽 · 撤离失败'
        : '中止行动 · 撤离失败';
  return {
    titleZh,
    subtitleZh: `安全箱保底 ${fmtYuan(settlement.safeKeptValue)} · 货舱遗失 ${settlement.lostItems.length} 件`,
    ribbonText: '撤离失败',
    ribbonBg: '#B83326',
    ribbonFg: '#FFF5E8',
    heroVariant: 'ended',
    crestKind: 'seal',
    crestText: '失利',
    headlineLabelZh: '本局净盈亏',
    headlineLabelEn: '净盈亏',
    headlineValue: fmtSignedYuan(settlement.netProfit),
    headlineSubtext: `保底 ${fmtYuan(settlement.safeKeptValue)} · 战备 ${fmtYuan(settlement.totalCost)}`,
    metrics: [
      { labelZh: '最快航速', labelEn: '最快航速', value: maxSpeedVal, color: '#F5B82E' },
      { labelZh: '货舱遗失', labelEn: '遗失', value: fmtYuan(settlement.lostValue), color: '#FF4655' },
      { labelZh: '击溃敌机', labelEn: '击溃', value: `${rivalsDowned}`, color: '#FF8A54' },
      { labelZh: '航程 / 时长', labelEn: '航程', value: distVal, color: '#38B8FF' },
    ],
  };
}

export const RED_DROP_PICKUP_COOLDOWN_SEC = 3.5;

export function preserveRedLootToGround(
  crates: CrateSystem,
  item: LootItemDef,
  coord: WorldCoord,
  labelZh: string
): void {
  if (item.rarity !== 'red') return;
  crates.spawnDroppedBag(coord, [item.id], labelZh, undefined, {
    pickupCooldownSec: RED_DROP_PICKUP_COOLDOWN_SEC,
  });
}

export function collectExpeditionLootItem(
  cargo: CargoManager,
  crates: CrateSystem,
  availableKeycards: Record<string, number>,
  pendingSwapCoordRef: { current: WorldCoord | null },
  item: LootItemDef,
  coord: WorldCoord
): AddItemResult {
  const prevSwap = cargo.getPendingQuickSwap();
  const prevCoord = pendingSwapCoordRef.current;
  const added = cargo.addItem(item);
  if (added.status === 'placed') {
    if (item.itemKind === 'keycard') {
      availableKeycards[item.id] = (availableKeycards[item.id] ?? 0) + 1;
    }
    return added;
  }
  if (added.status === 'quick_swap') {
    if (prevSwap && prevSwap !== added.proposal) {
      preserveRedLootToGround(crates, prevSwap.incomingItem, prevCoord ?? coord, '大红暂落');
    }
    pendingSwapCoordRef.current = { x: coord.x, y: coord.y };
    return added;
  }
  preserveRedLootToGround(crates, item, coord, '大红满舱暂落');
  return added;
}
