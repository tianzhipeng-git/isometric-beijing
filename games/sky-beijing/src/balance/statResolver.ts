/**
 * Unified Pure Stat Pipeline for Cloud Wings:
 * Base Aircraft Stats -> 3-Track Meta Upgrades -> Mode Adapter -> Run/Loadout Buffs -> Smooth/Hard Safety Clamps.
 * Preserves per-aircraft identity rankings across all upgrade levels and buff stacks.
 */

import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { AIRCRAFT_COURIER_SPECS, COURIER_RIG_BY_ID } from '../data/courierCatalog';
import { AIRCRAFT_CARGO_SPECS, TACTICAL_GEAR_BY_ID } from '../data/expeditionLoadout';
import { computeHideoutBonuses } from '../data/expeditionMeta';
import { UPGRADE_BY_ID } from '../data/upgrades';
import type {
  AircraftId,
  AircraftStats,
  AircraftUpgradeState,
  CourierRigId,
  GameMode,
  ResolveAircraftBuildInput,
  ResolvedAircraftBuild,
  ResolvedCourierBuild,
  ResolvedExpeditionBuild,
  ResolvedExpressBuild,
  ResolvedFreeFlightBuild,
  UpgradeEffects,
  UpgradeTrackId,
  UpgradeTrackStatBonuses,
} from '../types';
import {
  META_GROWTH_CAPS,
  SAFETY_CLAMPS,
  TRACK_CUMULATIVE_BONUSES,
  UPGRADE_TRACK_ORDER,
} from './anchors';
import { EXPRESS_DIFFICULTY_BY_ID } from './modeContracts';
import {
  computeCompositeAircraftLevel,
  getTotalUpgradeSteps,
  sanitizeAircraftUpgrades,
} from './progression';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function roundInt(v: number, min: number, max: number): number {
  return Math.round(clamp(v, min, max));
}

/**
 * Smooth, strictly monotonic diminishing-return compression above `softKnee`.
 * For raw <= softKnee returns raw; above softKnee approaches `hardCap` asymptotically.
 */
export function softCapMultiplier(rawMult: number, softKnee: number, hardCap: number): number {
  if (!Number.isFinite(rawMult)) return 1;
  if (rawMult <= softKnee) return rawMult;
  const headroom = Math.max(0.001, hardCap - softKnee);
  const excess = rawMult - softKnee;
  return softKnee + headroom * (excess / (excess + headroom));
}

function createEmptyUpgradeEffects(): UpgradeEffects {
  return {
    unlockUltraLow: false,
    unlockStratosphere: false,
    ultraLowSpeedMult: 0,
    cruiseSpeedMult: 0,
    boostSpeedMult: 0,
    boostDrainMult: 0,
    lowAltSpeedMult: 0,
    highAltSpeedMult: 0,
    tailwindSpeedMult: 0,
    pickupRadiusMult: 0,
    magnetTetherRadius: 0,
    deliveryRadiusMult: 0,
    chainTimerBonus: 0,
    maxComboBonus: 0,
    feverThresholdDelta: 0,
    clockOnDelivery: 0,
    clockOnRing: 0,
    ringBoostBonus: 0,
    deliveryBurstSec: 0,
    extraTokensPerRoute: 0,
    waterSkimBoostMult: 0,
    waterExitSurgeSec: 0,
    diveDurationMult: 0,
    diveShockRadius: 0,
    thermalClockBonus: 0,
    thermalLiftMult: 0,
    skillCooldownMult: 0,
    skillExtraCharges: 0,
    skillDurationMult: 0,
    skillPowerMult: 0,
    maxHullBonus: 0,
    repairHullOnPick: 0,
    shieldCharges: 0,
    chainLightningRadius: 0,
    sonicAfterimage: false,
    boostShattersHazards: false,
    stormGrazeFullBoost: false,
    lowPassScoreMult: 0,
    contractScoreMult: 0,
    imperialChanceMult: 0,
    nearMissScoreBonus: 0,
    nearMissBoostBonus: 0,
  };
}

function mergePartialEffects(
  target: UpgradeEffects,
  partial: Partial<UpgradeEffects>,
  stacks = 1
): void {
  for (const [key, val] of Object.entries(partial)) {
    if (val === undefined) continue;
    const k = key as keyof UpgradeEffects;
    if (typeof val === 'boolean') {
      (target[k] as boolean) = Boolean(target[k]) || val;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      (target[k] as number) = (target[k] as number) + val * stacks;
    }
  }
}

export function aggregateMetaTrackBonuses(
  upgrades: AircraftUpgradeState
): UpgradeTrackStatBonuses {
  const p = TRACK_CUMULATIVE_BONUSES.propulsion[upgrades.propulsion];
  const a = TRACK_CUMULATIVE_BONUSES.airframe[upgrades.airframe];
  const v = TRACK_CUMULATIVE_BONUSES.avionics[upgrades.avionics];

  return {
    cruiseSpeedMult: Math.min(META_GROWTH_CAPS.maxSpeedGainMult, p.cruiseSpeedMult + a.cruiseSpeedMult + v.cruiseSpeedMult),
    boostSpeedMult: Math.min(META_GROWTH_CAPS.maxSpeedGainMult, p.boostSpeedMult + a.boostSpeedMult + v.boostSpeedMult),
    boostCapacityMult: Math.min(META_GROWTH_CAPS.maxBoostGainMult, p.boostCapacityMult + a.boostCapacityMult + v.boostCapacityMult),
    boostRegenMult: Math.min(META_GROWTH_CAPS.maxBoostGainMult, p.boostRegenMult + a.boostRegenMult + v.boostRegenMult),
    turnRateMult: p.turnRateMult + a.turnRateMult + v.turnRateMult,
    stabilityAdd: p.stabilityAdd + a.stabilityAdd + v.stabilityAdd,
    maxHullAdd: Math.min(META_GROWTH_CAPS.maxAirframeHullGain, p.maxHullAdd + a.maxHullAdd + v.maxHullAdd),
    shieldChargesAdd: p.shieldChargesAdd + a.shieldChargesAdd + v.shieldChargesAdd,
    skillCooldownMult: Math.max(-META_GROWTH_CAPS.maxSkillCdReduction, p.skillCooldownMult + a.skillCooldownMult + v.skillCooldownMult),
    pickupRadiusMult: Math.min(META_GROWTH_CAPS.maxPickupDeliveryGainMult, p.pickupRadiusMult + a.pickupRadiusMult + v.pickupRadiusMult),
    deliveryRadiusMult: Math.min(META_GROWTH_CAPS.maxPickupDeliveryGainMult, p.deliveryRadiusMult + a.deliveryRadiusMult + v.deliveryRadiusMult),
    payloadWeightMult: Math.min(META_GROWTH_CAPS.maxPayloadWeightGainMult, p.payloadWeightMult + a.payloadWeightMult + v.payloadWeightMult),
    expeditionScanSpeedMult: p.expeditionScanSpeedMult + a.expeditionScanSpeedMult + v.expeditionScanSpeedMult,
    expeditionSafeColsAdd: p.expeditionSafeColsAdd + a.expeditionSafeColsAdd + v.expeditionSafeColsAdd,
    courierInsulatedAdd: p.courierInsulatedAdd + a.courierInsulatedAdd + v.courierInsulatedAdd,
    courierPaddedAdd: p.courierPaddedAdd + a.courierPaddedAdd + v.courierPaddedAdd,
    courierThermoDecayMult: p.courierThermoDecayMult * a.courierThermoDecayMult * v.courierThermoDecayMult,
    courierFragileShockMult: p.courierFragileShockMult * a.courierFragileShockMult * v.courierFragileShockMult,
    courierDragMitigationAdd: p.courierDragMitigationAdd + a.courierDragMitigationAdd + v.courierDragMitigationAdd,
  };
}

function aggregateRelicOnlyEffects(
  runRelicStacks?: ReadonlyMap<string, number> | Record<string, number>
): UpgradeEffects {
  const relics = createEmptyUpgradeEffects();
  if (!runRelicStacks) return relics;
  const entries =
    runRelicStacks instanceof Map
      ? Array.from(runRelicStacks.entries())
      : Object.entries(runRelicStacks);
  for (const [id, rawStacks] of entries) {
    const def = UPGRADE_BY_ID[id];
    if (!def || !Number.isFinite(rawStacks) || rawStacks <= 0) continue;
    const stacks = Math.min(def.maxStacks, Math.round(rawStacks));
    mergePartialEffects(relics, def.effects, stacks);
  }
  return relics;
}

/**
 * Resolves the complete effective aircraft build across all 4 modes.
 *
 * Integration contract:
 * - When called WITHOUT `runRelicStacks`, `stats` reflects Base + Meta upgrades (clean for runtime `physics.ts`
 *   where in-run relic multipliers are applied separately), while `passiveMods` merges aircraft passives + Meta
 *   delivery/cooldown/shield bonuses.
 * - When called WITH `runRelicStacks`, `stats` ALSO folds in soft-clamped in-run relic effects so extreme
 *   buff matrices and previews remain guaranteed inside `SAFETY_CLAMPS`.
 */
export function resolveAircraftBuild(input: ResolveAircraftBuildInput): ResolvedAircraftBuild {
  const craft = AIRCRAFT_BY_ID[input.aircraftId] ?? AIRCRAFT_BY_ID['swallow-kite'];
  const upgrades = sanitizeAircraftUpgrades(input.upgrades);
  const meta = aggregateMetaTrackBonuses(upgrades);
  const compositeLevel = computeCompositeAircraftLevel(upgrades);
  const totalUpgradeSteps = getTotalUpgradeSteps(upgrades);

  // Stage 1 + 2: Base + Meta aircraft stats
  const baseStats = craft.handling.stats;
  const relics = aggregateRelicOnlyEffects(input.runRelicStacks);
  const hasRunRelics = input.runRelicStacks !== undefined;

  // Stage 3a: Express difficulty adapter
  const expDiff =
    EXPRESS_DIFFICULTY_BY_ID[input.expressDifficultyId ?? 'standard'] ??
    EXPRESS_DIFFICULTY_BY_ID.standard;
  const express: ResolvedExpressBuild = {
    difficultyId: expDiff.id,
    tier: expDiff.tier,
    recommendedLevel: expDiff.recommendedLevel,
    startingClockSec: expDiff.startingClockSec,
    clockGainMult: expDiff.clockGainMult,
    threatMult: expDiff.threatMult,
    hazardDensityMult: expDiff.hazardDensityMult,
    stormIntensityMult: expDiff.stormIntensityMult,
    scoreMult: expDiff.scoreMult,
    rewardMult: expDiff.rewardMult,
  };

  // Stage 3b: Expedition cargo / safebox / gear adapter
  const baseCargo = AIRCRAFT_CARGO_SPECS[craft.id] ?? AIRCRAFT_CARGO_SPECS['swallow-kite'];
  let extraSafeCols = meta.expeditionSafeColsAdd;
  let extraSafeRows = 0;
  let bountyDelaySec = 0;
  let hunterLockMult = 1.0;
  let revealRedRadiusPx = 0;
  let lightningDamageReduction = 0;
  let extraHullFromGear = 0;

  for (const gearId of new Set(input.tacticalGearIds ?? [])) {
    const def = TACTICAL_GEAR_BY_ID[gearId];
    if (!def) continue;
    if (def.effects.extraSafeCols) extraSafeCols += def.effects.extraSafeCols;
    if (def.effects.extraSafeRows) extraSafeRows += def.effects.extraSafeRows;
    if (def.effects.bountyDelaySec) bountyDelaySec += def.effects.bountyDelaySec;
    if (def.effects.hunterLockMult) hunterLockMult *= def.effects.hunterLockMult;
    if (def.effects.revealRedRadiusPx) revealRedRadiusPx = Math.max(revealRedRadiusPx, def.effects.revealRedRadiusPx);
    if (def.effects.lightningDamageReduction) lightningDamageReduction += def.effects.lightningDamageReduction;
    if (def.effects.extraHull) extraHullFromGear += def.effects.extraHull;
  }

  const expedition: ResolvedExpeditionBuild = {
    difficultyId: input.raidDifficultyId ?? 'hutong_knife',
    cargoCols: roundInt(baseCargo.cargoCols, SAFETY_CLAMPS.expedition.cargoCols.min, SAFETY_CLAMPS.expedition.cargoCols.max),
    cargoRows: roundInt(baseCargo.cargoRows, SAFETY_CLAMPS.expedition.cargoRows.min, SAFETY_CLAMPS.expedition.cargoRows.max),
    safeCols: roundInt(baseCargo.safeCols + extraSafeCols, SAFETY_CLAMPS.expedition.safeCols.min, SAFETY_CLAMPS.expedition.safeCols.max),
    safeRows: roundInt(baseCargo.safeRows + extraSafeRows, SAFETY_CLAMPS.expedition.safeRows.min, SAFETY_CLAMPS.expedition.safeRows.max),
    maxWeight: Number(
      clamp(
        baseCargo.maxWeight * (1 + meta.payloadWeightMult),
        SAFETY_CLAMPS.expedition.maxWeight.min,
        SAFETY_CLAMPS.expedition.maxWeight.max
      ).toFixed(1)
    ),
    scanSpeedMult: Number(
      clamp(
        1 + meta.expeditionScanSpeedMult,
        SAFETY_CLAMPS.expedition.scanSpeedMult.min,
        SAFETY_CLAMPS.expedition.scanSpeedMult.max
      ).toFixed(3)
    ),
    bountyDelaySec: Math.max(0, Math.round(bountyDelaySec)),
    hunterLockMult: Number(
      clamp(hunterLockMult, SAFETY_CLAMPS.expedition.hunterLockMult.min, SAFETY_CLAMPS.expedition.hunterLockMult.max).toFixed(3)
    ),
    revealRedRadiusPx: Math.max(0, Math.round(revealRedRadiusPx)),
    lightningDamageReduction: Number(
      clamp(
        lightningDamageReduction,
        SAFETY_CLAMPS.expedition.lightningDamageReduction.min,
        SAFETY_CLAMPS.expedition.lightningDamageReduction.max
      ).toFixed(3)
    ),
    extraHullFromGear: Math.max(0, Math.round(extraHullFromGear)),
  };

  // Stage 3c: Courier grid / weight / thermo / shock / rig adapter
  const baseCourier = AIRCRAFT_COURIER_SPECS[craft.id] ?? AIRCRAFT_COURIER_SPECS['swallow-kite'];
  let colsAdd = 0;
  let rowsAdd = 0;
  let maxWeightAdd = 0;
  let insulatedAdd = meta.courierInsulatedAdd;
  let paddedAdd = meta.courierPaddedAdd;
  let thermoDecayMult = meta.courierThermoDecayMult;
  let fragileShockMult = meta.courierFragileShockMult;
  let dragMitigation = meta.courierDragMitigationAdd;
  let extraMaxOrders = 0;
  let chainBonusCap = 0.45;
  let captureRadiusMult = 1 + meta.deliveryRadiusMult;
  let captureSpeedMult = 1.0;
  let depotCooldownMult = 1.0;

  const rigLevels = input.courierRigLevels ?? {};
  const equippedRigs = Array.from(new Set(input.equippedCourierRigs ?? [])) as CourierRigId[];
  for (const rigId of equippedRigs) {
    const lv = Math.max(0, Math.min(3, Math.round(rigLevels[rigId] ?? 0)));
    if (lv <= 0) continue;
    const eff = COURIER_RIG_BY_ID[rigId]?.effectsByLevel[lv - 1];
    if (!eff) continue;
    if (eff.colsAdd) colsAdd += eff.colsAdd;
    if (eff.rowsAdd) rowsAdd += eff.rowsAdd;
    if (eff.maxWeightAdd) maxWeightAdd += eff.maxWeightAdd;
    if (eff.insulatedConvert) insulatedAdd += eff.insulatedConvert;
    if (eff.paddedConvert) paddedAdd += eff.paddedConvert;
    if (eff.thermoDecayMult) thermoDecayMult *= eff.thermoDecayMult;
    if (eff.fragileShockMult) fragileShockMult *= eff.fragileShockMult;
    if (eff.dragMitigation) dragMitigation += eff.dragMitigation;
    if (eff.extraMaxOrders) extraMaxOrders += eff.extraMaxOrders;
    if (eff.chainBonusCap) chainBonusCap = Math.max(chainBonusCap, eff.chainBonusCap);
    if (eff.captureRadiusMult) captureRadiusMult *= eff.captureRadiusMult;
    if (eff.captureSpeedMult) captureSpeedMult *= eff.captureSpeedMult;
    if (eff.depotCooldownMult) depotCooldownMult *= eff.depotCooldownMult;
  }

  const courierCols = roundInt(baseCourier.cols + colsAdd, SAFETY_CLAMPS.courier.cols.min, SAFETY_CLAMPS.courier.cols.max);
  const courierRows = roundInt(baseCourier.rows + rowsAdd, SAFETY_CLAMPS.courier.rows.min, SAFETY_CLAMPS.courier.rows.max);
  const totalCourierCells = courierCols * courierRows;
  const rawInsulated = Math.max(0, Math.round(baseCourier.insulatedSlots + insulatedAdd));
  const rawPadded = Math.max(0, Math.round(baseCourier.paddedSlots + paddedAdd));
  let insulatedSlots = Math.min(totalCourierCells, rawInsulated);
  let paddedSlots = Math.min(Math.max(0, totalCourierCells - insulatedSlots), rawPadded);
  if (rawInsulated + rawPadded > totalCourierCells && rawInsulated > 0 && rawPadded > 0) {
    const scale = totalCourierCells / (rawInsulated + rawPadded);
    insulatedSlots = Math.floor(rawInsulated * scale);
    paddedSlots = Math.min(totalCourierCells - insulatedSlots, Math.floor(rawPadded * scale));
  }

  const courier: ResolvedCourierBuild = {
    shiftId: input.courierShiftId ?? 'morning_core',
    cols: courierCols,
    rows: courierRows,
    insulatedSlots,
    paddedSlots,
    maxWeightKg: Number(
      clamp(
        baseCourier.maxWeightKg * (1 + meta.payloadWeightMult) + maxWeightAdd,
        SAFETY_CLAMPS.courier.maxWeightKg.min,
        SAFETY_CLAMPS.courier.maxWeightKg.max
      ).toFixed(1)
    ),
    thermoDecayMult: Number(
      clamp(thermoDecayMult, SAFETY_CLAMPS.courier.thermoDecayMult.min, SAFETY_CLAMPS.courier.thermoDecayMult.max).toFixed(3)
    ),
    fragileShockMult: Number(
      clamp(fragileShockMult, SAFETY_CLAMPS.courier.fragileShockMult.min, SAFETY_CLAMPS.courier.fragileShockMult.max).toFixed(3)
    ),
    dragMitigation: Number(
      clamp(dragMitigation, SAFETY_CLAMPS.courier.dragMitigation.min, SAFETY_CLAMPS.courier.dragMitigation.max).toFixed(3)
    ),
    extraMaxOrders: roundInt(extraMaxOrders, SAFETY_CLAMPS.courier.extraMaxOrders.min, SAFETY_CLAMPS.courier.extraMaxOrders.max),
    chainBonusCap: Number(
      clamp(chainBonusCap, SAFETY_CLAMPS.courier.chainBonusCap.min, SAFETY_CLAMPS.courier.chainBonusCap.max).toFixed(3)
    ),
    captureRadiusMult: Number(
      clamp(captureRadiusMult, SAFETY_CLAMPS.courier.captureRadiusMult.min, SAFETY_CLAMPS.courier.captureRadiusMult.max).toFixed(3)
    ),
    captureSpeedMult: Number(
      clamp(captureSpeedMult, SAFETY_CLAMPS.courier.captureSpeedMult.min, SAFETY_CLAMPS.courier.captureSpeedMult.max).toFixed(3)
    ),
    depotCooldownMult: Number(
      clamp(depotCooldownMult, SAFETY_CLAMPS.courier.depotCooldownMult.min, SAFETY_CLAMPS.courier.depotCooldownMult.max).toFixed(3)
    ),
  };

  // Stage 3d: Free Flight & Skywriting sandbox adapter
  const isFreeFlight = input.mode === 'free-flight' || input.mode === 'skywriting';
  const freeFlight: ResolvedFreeFlightBuild = {
    unlockAllAltitudes: isFreeFlight,
    zeroSkillCooldown: isFreeFlight,
    infiniteBoost: isFreeFlight,
    invulnerable: isFreeFlight,
  };

  // Stage 4: Merge passiveMods + Meta non-stat mods + optional Run Relics
  const passiveMods = createEmptyUpgradeEffects();
  mergePartialEffects(passiveMods, craft.handling.passiveMods, 1);
  passiveMods.deliveryRadiusMult += meta.deliveryRadiusMult;
  passiveMods.skillCooldownMult += meta.skillCooldownMult;
  passiveMods.shieldCharges += meta.shieldChargesAdd;
  if (hasRunRelics) {
    mergePartialEffects(passiveMods, relics, 1);
  }
  passiveMods.skillCooldownMult = Number(
    clamp(passiveMods.skillCooldownMult, -(1 - SAFETY_CLAMPS.skillCooldownScale.min), 0).toFixed(4)
  );
  passiveMods.shieldCharges = roundInt(
    passiveMods.shieldCharges,
    SAFETY_CLAMPS.shieldCharges.min,
    SAFETY_CLAMPS.shieldCharges.max
  );

  // Stage 5: Smooth soft-caps + hard physical safety clamps on AircraftStats
  const relicCruiseMult = hasRunRelics ? softCapMultiplier(1 + Math.max(0, relics.cruiseSpeedMult), 1.18, 1.32) : 1;
  const relicBoostMult = hasRunRelics ? softCapMultiplier(1 + Math.max(0, relics.boostSpeedMult), 1.22, 1.34) : 1;
  const relicPickupMult = hasRunRelics ? softCapMultiplier(1 + Math.max(0, relics.pickupRadiusMult), 1.5, 2.0) : 1;
  const relicDrainScale = hasRunRelics ? clamp(1 + relics.boostDrainMult, 0.45, 1.2) : 1;
  const modeExtraHull = input.mode === 'expedition' ? expedition.extraHullFromGear : 0;
  const relicExtraHull = hasRunRelics ? Math.max(0, Math.round(relics.maxHullBonus)) : 0;

  const stats: AircraftStats = {
    ...baseStats,
    maxHull: roundInt(
      baseStats.maxHull + meta.maxHullAdd + modeExtraHull + relicExtraHull,
      SAFETY_CLAMPS.maxHull.min,
      SAFETY_CLAMPS.maxHull.max
    ),
    cruiseSpeed: Number(
      clamp(
        baseStats.cruiseSpeed * (1 + meta.cruiseSpeedMult) * relicCruiseMult,
        SAFETY_CLAMPS.cruiseSpeed.min,
        SAFETY_CLAMPS.cruiseSpeed.max
      ).toFixed(2)
    ),
    boostSpeed: Number(
      clamp(
        baseStats.boostSpeed * (1 + meta.boostSpeedMult) * relicBoostMult,
        SAFETY_CLAMPS.boostSpeed.min,
        SAFETY_CLAMPS.boostSpeed.max
      ).toFixed(2)
    ),
    turnRate: Number(
      clamp(
        baseStats.turnRate * (1 + meta.turnRateMult),
        SAFETY_CLAMPS.turnRate.min,
        SAFETY_CLAMPS.turnRate.max
      ).toFixed(3)
    ),
    accel: Number(
      clamp(
        baseStats.accel * (1 + meta.cruiseSpeedMult * 0.8),
        SAFETY_CLAMPS.accel.min,
        SAFETY_CLAMPS.accel.max
      ).toFixed(2)
    ),
    drift: Number(clamp(baseStats.drift, SAFETY_CLAMPS.drift.min, SAFETY_CLAMPS.drift.max).toFixed(3)),
    turnAccel: Number(
      clamp(
        baseStats.turnAccel * (1 + meta.turnRateMult * 0.5),
        SAFETY_CLAMPS.turnAccel.min,
        SAFETY_CLAMPS.turnAccel.max
      ).toFixed(2)
    ),
    boostCapacity: Number(
      clamp(
        baseStats.boostCapacity * (1 + meta.boostCapacityMult),
        SAFETY_CLAMPS.boostCapacity.min,
        SAFETY_CLAMPS.boostCapacity.max
      ).toFixed(1)
    ),
    boostDrain: Number(
      clamp(
        baseStats.boostDrain * relicDrainScale,
        SAFETY_CLAMPS.boostDrain.min,
        SAFETY_CLAMPS.boostDrain.max
      ).toFixed(2)
    ),
    boostRegen: Number(
      clamp(
        baseStats.boostRegen * (1 + meta.boostRegenMult),
        SAFETY_CLAMPS.boostRegen.min,
        SAFETY_CLAMPS.boostRegen.max
      ).toFixed(2)
    ),
    pickupRadius: Number(
      clamp(
        baseStats.pickupRadius * (1 + meta.pickupRadiusMult) * relicPickupMult,
        SAFETY_CLAMPS.pickupRadius.min,
        SAFETY_CLAMPS.pickupRadius.max
      ).toFixed(1)
    ),
    stability: Number(
      clamp(
        baseStats.stability + meta.stabilityAdd,
        SAFETY_CLAMPS.stability.min,
        SAFETY_CLAMPS.stability.max
      ).toFixed(3)
    ),
  };

  const baseCd = Math.max(SAFETY_CLAMPS.skillCooldownMinSec, input.baseSkillCooldownSec ?? 10);
  const skillCooldownScale = isFreeFlight
    ? 0
    : Number(
        clamp(
          1 + passiveMods.skillCooldownMult,
          SAFETY_CLAMPS.skillCooldownScale.min,
          SAFETY_CLAMPS.skillCooldownScale.max
        ).toFixed(4)
      );
  const effectiveSkillCooldownSec = isFreeFlight
    ? 0
    : Number(Math.max(SAFETY_CLAMPS.skillCooldownMinSec, baseCd * skillCooldownScale).toFixed(2));

  return {
    aircraftId: craft.id,
    mode: input.mode,
    compositeLevel,
    totalUpgradeSteps,
    upgrades,
    stats,
    passiveMods,
    skillCooldownScale,
    effectiveSkillCooldownSec,
    express,
    expedition,
    courier,
    freeFlight,
  };
}

/** Previews the exact before/after ResolvedAircraftBuild for a single track upgrade step (for Hangar UI). */
export function previewTrackUpgradeDelta(
  aircraftId: AircraftId,
  currentUpgrades: Partial<AircraftUpgradeState> | null | undefined,
  track: UpgradeTrackId,
  mode: GameMode = 'express'
): { current: ResolvedAircraftBuild; next: ResolvedAircraftBuild | null } {
  const clean = sanitizeAircraftUpgrades(currentUpgrades);
  const current = resolveAircraftBuild({ aircraftId, mode, upgrades: clean });
  if (clean[track] >= 3 || !UPGRADE_TRACK_ORDER.includes(track)) {
    return { current, next: null };
  }
  const nextUpgrades: AircraftUpgradeState = {
    ...clean,
    [track]: (clean[track] + 1) as AircraftUpgradeState[UpgradeTrackId],
  };
  return {
    current,
    next: resolveAircraftBuild({ aircraftId, mode, upgrades: nextUpgrades }),
  };
}

/** Applies Hideout facility bonuses to an Expedition build while honoring `SAFETY_CLAMPS`. */
export function applyHideoutToExpeditionBuild(
  exp: ResolvedExpeditionBuild,
  hideoutLevels?: Partial<Record<import('../types').HideoutFacilityId, number>>
): ResolvedExpeditionBuild {
  if (!hideoutLevels) return exp;
  const h = computeHideoutBonuses(hideoutLevels);
  return {
    ...exp,
    cargoCols: roundInt(exp.cargoCols + h.extraCargoCols, SAFETY_CLAMPS.expedition.cargoCols.min, SAFETY_CLAMPS.expedition.cargoCols.max),
    safeCols: roundInt(exp.safeCols + h.extraSafeCols, SAFETY_CLAMPS.expedition.safeCols.min, SAFETY_CLAMPS.expedition.safeCols.max),
    safeRows: roundInt(exp.safeRows + h.extraSafeRows, SAFETY_CLAMPS.expedition.safeRows.min, SAFETY_CLAMPS.expedition.safeRows.max),
    maxWeight: Number(clamp(exp.maxWeight + h.extraWeightKg, SAFETY_CLAMPS.expedition.maxWeight.min, SAFETY_CLAMPS.expedition.maxWeight.max).toFixed(1)),
    scanSpeedMult: Number(clamp(exp.scanSpeedMult * h.scanSpeedMult, SAFETY_CLAMPS.expedition.scanSpeedMult.min, SAFETY_CLAMPS.expedition.scanSpeedMult.max).toFixed(3)),
  };
}

/** Verifies every numeric output field in a ResolvedAircraftBuild is finite (zero NaN/Infinity). */
export function checkBuildOutputsFinite(build: ResolvedAircraftBuild): boolean {
  const checkObj = (obj: Record<string, unknown>): boolean => {
    for (const val of Object.values(obj)) {
      if (typeof val === 'number' && !Number.isFinite(val)) return false;
    }
    return true;
  };
  return (
    Number.isFinite(build.compositeLevel) &&
    Number.isFinite(build.totalUpgradeSteps) &&
    Number.isFinite(build.skillCooldownScale) &&
    Number.isFinite(build.effectiveSkillCooldownSec) &&
    checkObj(build.stats as unknown as Record<string, unknown>) &&
    checkObj(build.passiveMods as unknown as Record<string, unknown>) &&
    checkObj(build.express as unknown as Record<string, unknown>) &&
    checkObj(build.expedition as unknown as Record<string, unknown>) &&
    checkObj(build.courier as unknown as Record<string, unknown>)
  );
}
