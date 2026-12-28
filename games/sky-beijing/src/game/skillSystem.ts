/**
 * Relic modifier aggregation and 4-aircraft signature Active Skill state machine
 * (`gale_snap`, `barrel_ram`, `mach_burst`, `celestial_phase`).
 * Supports zero-cooldown instant activation in Free-Flight sandbox mode.
 */

import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { UPGRADE_BY_ID } from '../data/upgrades';
import {
  RARITY_META,
  type ActiveSkillId,
  type ActiveSkillState,
  type AircraftId,
  type ResolvedAircraftBuild,
  type UpgradeDef,
  type UpgradeEffects,
} from '../types';
import type { FlightState } from './physics';
import { getUnlockedAltitudeRange } from './flightZones';
import { getSkillSpec } from './skills/registry';

export function createEmptyModifiers(): UpgradeEffects {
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

function applyPartialModifiers(
  target: UpgradeEffects,
  partial: Partial<UpgradeEffects>,
  stacks = 1
): void {
  for (const [key, val] of Object.entries(partial)) {
    if (val === undefined) continue;
    const k = key as keyof UpgradeEffects;
    if (typeof val === 'boolean') {
      (target[k] as boolean) = Boolean(target[k]) || val;
    } else if (typeof val === 'number') {
      (target[k] as number) = (target[k] as number) + val * stacks;
    }
  }
}

/** Aggregates aircraft passive modifiers (including Meta upgrades if provided) and collected relic stacks. */
export function aggregateModifiers(
  aircraftId: AircraftId,
  upgradeStacks: ReadonlyMap<string, number> | Record<string, number>,
  resolvedBuild?: ResolvedAircraftBuild | null
): UpgradeEffects {
  const mods = createEmptyModifiers();
  const craft = AIRCRAFT_BY_ID[aircraftId];
  if (resolvedBuild) {
    applyPartialModifiers(mods, resolvedBuild.passiveMods, 1);
  } else if (craft) {
    applyPartialModifiers(mods, craft.handling.passiveMods, 1);
  }

  const entries =
    upgradeStacks instanceof Map
      ? Array.from(upgradeStacks.entries())
      : Object.entries(upgradeStacks);

  for (const [id, stacks] of entries) {
    if (stacks <= 0) continue;
    const def = UPGRADE_BY_ID[id];
    if (def) applyPartialModifiers(mods, def.effects, stacks);
  }
  return mods;
}

export function createInitialSkillState(
  aircraftId: AircraftId,
  freeFlight = false,
  resolvedBuild?: ResolvedAircraftBuild | null
): ActiveSkillState {
  const skillDef = getSkillSpec(AIRCRAFT_BY_ID[aircraftId].skillId);
  return {
    id: skillDef.id,
    charges: 1,
    maxCharges: 1,
    cooldownRemaining: 0,
    cooldownMax: freeFlight ? 0 : (resolvedBuild?.effectiveSkillCooldownSec ?? skillDef.cooldownSec),
    activeRemaining: 0,
    activeDuration: skillDef.durationSec,
    ready01: 1,
    isReady: true,
    isActive: false,
  };
}

export function syncSkillDerivedFields(
  skill: ActiveSkillState,
  freeFlight = false
): void {
  skill.isActive = skill.activeRemaining > 0;
  if (freeFlight) {
    skill.cooldownMax = 0;
    skill.cooldownRemaining = 0;
    skill.charges = Math.max(1, skill.maxCharges);
    skill.isReady = true;
    skill.ready01 = 1;
    return;
  }
  skill.isReady = skill.charges > 0 && !skill.isActive;
  if (skill.isActive) {
    skill.ready01 =
      skill.activeDuration > 0 ? Math.max(0, skill.activeRemaining / skill.activeDuration) : 0;
  } else if (skill.charges > 0) {
    skill.ready01 = 1;
  } else {
    skill.ready01 =
      skill.cooldownMax > 0
        ? Math.max(0, Math.min(1, 1 - skill.cooldownRemaining / skill.cooldownMax))
        : 1;
  }
}

export function syncUpgradedSkillCaps(
  state: FlightState,
  mods: UpgradeEffects,
  freeFlight = state.rules.zeroSkillCooldown
): void {
  const skillDef = getSkillSpec(AIRCRAFT_BY_ID[state.aircraftId].skillId);
  const nextMaxCharges = 1 + Math.max(0, Math.round(mods.skillExtraCharges));
  if (nextMaxCharges > state.skill.maxCharges) {
    const gained = nextMaxCharges - state.skill.maxCharges;
    state.skill.maxCharges = nextMaxCharges;
    state.skill.charges = Math.min(nextMaxCharges, state.skill.charges + gained);
  }
  state.skill.cooldownMax = freeFlight
    ? 0
    : Math.max(2.5, skillDef.cooldownSec * Math.max(0.4, 1 + mods.skillCooldownMult));
  if (freeFlight) {
    state.skill.cooldownRemaining = 0;
    state.skill.charges = Math.max(1, state.skill.maxCharges);
  }
  state.skill.activeDuration = skillDef.durationSec * (1 + mods.skillDurationMult);
}

export function refundSkillCooldown(state: FlightState, seconds: number): void {
  if (seconds <= 0) return;
  const skill = state.skill;
  if (state.rules.zeroSkillCooldown || skill.charges >= skill.maxCharges) {
    skill.cooldownRemaining = 0;
    syncSkillDerivedFields(skill, state.rules.zeroSkillCooldown);
    return;
  }
  skill.cooldownRemaining = Math.max(0, skill.cooldownRemaining - seconds);
  if (skill.cooldownRemaining <= 0) {
    skill.charges = Math.min(skill.maxCharges, skill.charges + 1);
    skill.cooldownRemaining = skill.charges < skill.maxCharges ? skill.cooldownMax : 0;
  }
  syncSkillDerivedFields(skill, state.rules.zeroSkillCooldown);
}

/**
 * Triggers the aircraft's signature Active Skill.
 * In Free Flight, cooldown is zero and skills fire instantaneously on demand.
 */
export function tryActivateSkill(
  state: FlightState,
  mods: UpgradeEffects,
  freeFlight = state.rules.zeroSkillCooldown
): ActiveSkillId | null {
  const craft = AIRCRAFT_BY_ID[state.aircraftId];
  const skillDef = getSkillSpec(craft.skillId);
  const skill = state.skill;

  syncUpgradedSkillCaps(state, mods, freeFlight);
  if (!freeFlight && (skill.charges <= 0 || skill.activeRemaining > 0)) return null;

  if (freeFlight) {
    skill.charges = Math.max(1, skill.maxCharges);
    skill.cooldownRemaining = 0;
  } else {
    skill.charges -= 1;
    if (skill.cooldownRemaining <= 0) {
      skill.cooldownRemaining = skill.cooldownMax;
    }
  }
  skill.activeDuration = skillDef.durationSec * (1 + mods.skillDurationMult);
  skill.activeRemaining = skill.activeDuration;
  syncSkillDerivedFields(skill, freeFlight);

  const power = 1 + mods.skillPowerMult;
  skillDef.onActivate?.(state, craft, power);

  return skill.id;
}

/**
 * Applies immediate runtime effects of acquiring an upgrade (used by both Express draft
 * and Expedition aerial skill orbs): syncs skill caps, altitude range, maxHull (preserving
 * Expedition gear extraHull), instant hull repair, and Jade Shield charges.
 */
export function applyUpgradeImmediateEffects(
  upgradeId: string,
  flight: FlightState,
  modifiers: UpgradeEffects
): void {
  const def = UPGRADE_BY_ID[upgradeId];
  syncUpgradedSkillCaps(flight, modifiers);
  flight.unlockedAltitudeRange = getUnlockedAltitudeRange(
    flight.aircraftId,
    modifiers,
    flight.rules.unlockAllAltitudes
  );
  const hullPickBonus = def?.effects.maxHullBonus
    ? Math.max(0, Math.round(def.effects.maxHullBonus))
    : 0;
  const baselineMaxHull =
    flight.effectiveStats.maxHull + Math.max(0, Math.round(modifiers.maxHullBonus));
  flight.maxHull = Math.max(flight.maxHull + hullPickBonus, baselineMaxHull);
  if (def?.effects.repairHullOnPick) {
    flight.hull = Math.min(flight.maxHull, flight.hull + def.effects.repairHullOnPick);
  }
  if (modifiers.shieldCharges > flight.maxShields) {
    flight.shields = Math.min(
      modifiers.shieldCharges,
      flight.shields + (modifiers.shieldCharges - flight.maxShields)
    );
    flight.maxShields = modifiers.shieldCharges;
  }
}

export interface SkillOrbOutcome {
  picked: UpgradeDef | null;
  color: string;
  bannerTitleZh: string;
  bannerSubtitleZh: string;
  sealGlyph?: string;
  popupText: string;
  popupSubtext: string;
}

/** Applies an Expedition random aerial skill orb pickup (or full-boost + CD refund fallback when maxed). */
export function resolveExpeditionSkillOrbPickup(
  picked: UpgradeDef | null,
  flight: FlightState,
  mods: UpgradeEffects,
  collectedStacks: Map<string, number>,
  resolvedBuild?: ResolvedAircraftBuild | null
): SkillOrbOutcome {
  if (!picked) {
    flight.boost = flight.boostMax;
    refundSkillCooldown(flight, Math.max(4, flight.skill.cooldownMax * 0.6));
    return {
      picked: null,
      color: '#F5B82E',
      bannerTitleZh: '秘技满载 · 气流过载',
      bannerSubtitleZh: '气流回满 · 主动技能冷却大幅缩减',
      popupText: '秘技满载 · 气流回满',
      popupSubtext: '主动技能大幅减CD',
    };
  }
  collectedStacks.set(picked.id, (collectedStacks.get(picked.id) ?? 0) + 1);
  Object.assign(mods, aggregateModifiers(flight.aircraftId, collectedStacks, resolvedBuild));
  applyUpgradeImmediateEffects(picked.id, flight, mods);
  return {
    picked,
    color: RARITY_META[picked.rarity].accentColor,
    bannerTitleZh: `获得秘技 · ${picked.nameZh}`,
    bannerSubtitleZh: picked.effectSummary,
    sealGlyph: picked.iconGlyph,
    popupText: `秘技 · ${picked.nameZh}`,
    popupSubtext: picked.visualTagZh,
  };
}
