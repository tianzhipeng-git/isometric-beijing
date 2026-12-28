/**
 * Expedition (Mode 2) Combat & Tactical AI TypeScript contracts.
 * Strictly isolated to Expedition mode — zero impact on shared aircraft stats or other 4 modes.
 */

import type { WorldCoord } from './core';
import type { AircraftId } from './progression';
import type { ExpeditionDistrictId } from './expeditionWorld';
import type { LootZoneTier } from './expedition';

export type ExpeditionWeaponId =
  | 'pulse_cannon'
  | 'homing_missile'
  | 'emp_disruptor'
  | 'rail_lance';

export interface ExpeditionWeaponDef {
  id: ExpeditionWeaponId;
  nameZh: string;
  shortTagZh: string;
  descZh: string;
  cost: number;
  accentColor: string;
  /** Firing/lock cone full angle in degrees. */
  coneDeg: number;
  rangePx: number;
  damage: number;
  shieldDamageMult: number;
  armorPierce: boolean;
  fireIntervalSec: number;
  /** Heat added per shot (0..100 scale). */
  heatPerShot: number;
  /** Lock-on hold duration in seconds (0 = instant fire). */
  lockDurationSec: number;
  /** EMP/disruption stun duration in seconds (0 = none). */
  stunDurationSec: number;
  /** Alert heat noise emitted per shot. */
  noisePerShot: number;
  projectileSpeed: number;
}

export interface AircraftCombatAffinity {
  aircraftId: AircraftId;
  stealthMult: number;
  heatCapMult: number;
  coolRateMult: number;
  lockTimeMult: number;
  extraFlares: number;
  coneBonusDeg: number;
  rangeMult: number;
  tailCritBonus: number;
  driftHeatVent: number;
  shieldAbsorbsMissile: boolean;
  noteZh: string;
}

/** Combat modifiers derived from Hideout, Relic Sets, and Tactical Gear. */
export interface ExpeditionCombatModifiers {
  weaponCoolMult: number;
  heatGainMult: number;
  extraFlares: number;
  empPowerMult: number;
  stealthMult: number;
  damageMult: number;
}

/** District-level environmental modifiers fed from WorldRules into CombatSystem. */
export interface DistrictCombatMods {
  stealthMult: number;
  coolRateMult: number;
  radarJammed: boolean;
}

export type AiRivalArchetype =
  | 'scavenger'
  | 'interceptor'
  | 'gunship'
  | 'jammer'
  | 'ace_hunter';

export type AiRivalBehavior =
  | 'looting'
  | 'patrolling'
  | 'flanking'
  | 'telegraphing'
  | 'attacking'
  | 'jamming'
  | 'fleeing'
  | 'extracting'
  | 'stunned'
  | 'downed';

export type CombatTelegraphKind =
  | 'laser_sight'
  | 'missile_lock'
  | 'flak_cone'
  | 'ecm_ring'
  | 'strafe_corridor';

export type CombatProjectileKind =
  | 'pulse_bolt'
  | 'homing_missile'
  | 'emp_beam'
  | 'rail_slug'
  | 'flak_burst'
  | 'enemy_burst'
  | 'enemy_missile';

export interface AiRivalProfile {
  id: string;
  callsignZh: string;
  titleZh: string;
  archetype: AiRivalArchetype;
  aircraftId: AircraftId;
  spritePath: string;
  accentColor: string;
  speedMult: number;
  /** Aggro/intercept detection radius in coarse px. */
  aggroRange: number;
  hull: number;
  maxShield: number;
  /** Reduces frontal kinetic damage by 50%; bypassed by tailing, high-ground, EMP, or armorPierce. */
  frontalArmor: boolean;
  preferredZone: LootZoneTier;
  preferredDistrict?: ExpeditionDistrictId;
  /** Prioritized to pursue players carrying Red loot or at Red Alert heat. */
  bountyHunter: boolean;
}

export interface AiRivalState {
  id: string;
  profileId: string;
  callsignZh: string;
  archetype: AiRivalArchetype;
  coord: WorldCoord;
  headingRad: number;
  speed: number;
  altNorm: number;
  hull: number;
  maxHull: number;
  shield: number;
  maxShield: number;
  frontalArmor: boolean;
  /** Remaining Expose debuff seconds (+50% damage taken after Perfect Counter). */
  exposedTimerSec: number;
  behavior: AiRivalBehavior;
  targetCoord: WorldCoord | null;
  targetCrateId: string | null;
  carriedItemIds: string[];
  carryingRed: boolean;
  stunTimerSec: number;
  respawnTimerSec: number;
  attackCooldownSec: number;
  telegraphKind: CombatTelegraphKind | null;
  telegraphProgress01: number;
  telegraphRemainingSec: number;
  hitFlashSec: number;
  accentColor: string;
  spritePath: string;
}

export interface CombatProjectile {
  id: string;
  kind: CombatProjectileKind;
  fromPlayer: boolean;
  ownerId: string;
  coord: WorldCoord;
  vx: number;
  vy: number;
  headingRad: number;
  altNorm: number;
  damage: number;
  shieldDamageMult: number;
  armorPierce: boolean;
  stunSec: number;
  targetId?: string;
  turnRateRad?: number;
  remainingSec: number;
  radius: number;
  color: string;
}

export interface CombatTelegraph {
  id: string;
  kind: CombatTelegraphKind;
  ownerId: string;
  origin: WorldCoord;
  angleRad: number;
  coneHalfAngleRad?: number;
  rangePx: number;
  widthPx?: number;
  altNorm: number;
  progress01: number;
  remainingSec: number;
  durationSec: number;
  /** True during the final 0.45s Perfect Counter window. */
  inCounterWindow: boolean;
  color: string;
}

export interface FlareDecoy {
  id: string;
  coord: WorldCoord;
  vx: number;
  vy: number;
  remainingSec: number;
  radius: number;
  perfect: boolean;
}

export interface ExpeditionCombatHudState {
  weaponId: ExpeditionWeaponId;
  weaponNameZh: string;
  /** 0..1 weapon barrel heat ratio. */
  heat01: number;
  overheated: boolean;
  overheatRemainingSec: number;
  lockTargetId: string | null;
  lockProgress01: number;
  /** True when a hostile is inside nose cone but outside altitude engagement band. */
  altMisaligned: boolean;
  altHint: 'climb' | 'dive' | null;
  flareCharges: number;
  maxFlareCharges: number;
  /** 0..1 recharge progress toward next flare charge. */
  flareCooldown01: number;
  flareActiveRemainingSec: number;
  incomingLockWarning: boolean;
  counterWindowActive: boolean;
  perfectCounterFeedbackSec: number;
  /** 0..1 recent combat noise intensity fed into Alert Heat. */
  combatNoise01: number;
}

export interface ExpeditionCombatStats {
  killsByArchetype: Record<AiRivalArchetype, number>;
  totalKills: number;
  perfectCounters: number;
  tailCrits: number;
  highGroundHits: number;
  empStuns: number;
  aceDowned: number;
}
