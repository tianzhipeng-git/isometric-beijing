/**
 * Mode 2 Tactical AI Rival Manager.
 * Owns rival lifecycle, spawning (including dynamic world event squads),
 * structured damage/shield/frontal-armor/Expose resolution, Red-Loot bounty state,
 * and delegates 5-archetype flight & telegraph behaviors to `aiArchetypes.ts`.
 */

import {
  AI_RIVAL_COMBAT_BY_ID,
  AI_RIVAL_COMBAT_PROFILES,
  COMBAT_CONSTANTS,
  assertFiniteCombat,
} from '../../data/expeditionCombat';
import { LOOT_BY_ID, LOOT_BY_RARITY } from '../../data/expeditionLoot';
import { LANDMARKS } from '../../data/landmarks';
import { MAP_CONSTANTS, type WorldCoord } from '../../types/core';
import type {
  ActiveExtractionPoint,
  AiRivalArchetype,
  AiRivalProfile,
  AiRivalState,
  CombatTelegraph,
  DroppedLootBag,
  HeatTier,
  RaidDifficultyId,
} from '../../types/expedition';
import { normalizeAngle, type FlightState } from '../physics';
import {
  RIVAL_BASE_SPEED,
  clampRivalWorld,
  steerRival,
  stepActiveRivalTelegraph,
  stepRivalArchetype,
  type AiStolenLootEvent,
  type RivalAttackEmission,
  type RivalRuntime,
} from './aiArchetypes';
import type { CrateSystem } from './crateSystem';

export type { AiStolenLootEvent, RivalAttackEmission };

const SPAWN_SAFE_SQ = 480 * 480;

const DIFFICULTY_FALLBACK: Record<string, { aiCount: number; threatMult: number }> = {
  hutong_knife: { aiCount: 3, threatMult: 0.85 },
  ring_expedition: { aiCount: 5, threatMult: 1.15 },
  classified_beijing: { aiCount: 7, threatMult: 1.55 },
  blackout_apex: { aiCount: 9, threatMult: 1.85 },
};

export interface SmashedRivalEvent {
  rivalId: string;
  callsignZh: string;
  archetype: AiRivalArchetype;
  coord: WorldCoord;
  droppedItemIds: string[];
  hasRed: boolean;
  bag: DroppedLootBag | null;
}

export interface RivalDamageOptions {
  damage: number;
  shieldDamageMult?: number;
  armorPierce?: boolean;
  isTailHit?: boolean;
  isHighGround?: boolean;
  stunSec?: number;
  interruptTelegraph?: boolean;
  incomingHeadingRad?: number;
  crateSystem: CrateSystem;
  rng?: () => number;
}

export interface RivalDamageResult {
  hit: boolean;
  shieldAbsorbed: number;
  hullDamage: number;
  armorDeflected: boolean;
  shieldBroken: boolean;
  interruptedTelegraph: boolean;
  exposedBonus: boolean;
  downed: SmashedRivalEvent | null;
}

export interface AiRivalUpdateInput {
  flight: Pick<
    FlightState,
    'x' | 'y' | 'vx' | 'vy' | 'heading' | 'altitude01' | 'speedRatio' | 'boosting' | 'invulnTimer' | 'rules' | 'skill'
  >;
  crateSystem: CrateSystem;
  extractionPoints: readonly ActiveExtractionPoint[];
  playerHasUnsafedRed: boolean;
  playerCargoValue?: number;
  bountyDelaySec?: number;
  hunterLockMult?: number;
  playerSignatureMult?: number;
  heatTier?: HeatTier;
  lastNoiseCoord?: WorldCoord | null;
  lastNoiseAgeSec?: number;
  rng?: () => number;
}

export interface AiRivalUpdateResult {
  bountyActive: boolean;
  bountyDelayRemaining: number;
  bountyTriggeredThisTick: boolean;
  chasingHunterCount: number;
  stolenByAi: AiStolenLootEvent[];
  telegraphs: CombatTelegraph[];
  emittedAttacks: RivalAttackEmission[];
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const distSq = (ax: number, ay: number, bx: number, by: number) => (ax - bx) ** 2 + (ay - by) ** 2;

function rollFallbackItem(diffId: RaidDifficultyId, rng: () => number, isAce = false): string {
  const r = rng();
  if (isAce) {
    const redPool = LOOT_BY_RARITY.red;
    const goldPool = LOOT_BY_RARITY.gold;
    if (r < 0.25 && redPool.length > 0) return redPool[Math.floor(rng() * redPool.length) % redPool.length].id;
    return goldPool[Math.floor(rng() * goldPool.length) % goldPool.length].id;
  }
  const goldP = diffId === 'blackout_apex' ? 0.45 : diffId === 'classified_beijing' ? 0.34 : diffId === 'ring_expedition' ? 0.24 : 0.14;
  const pool = LOOT_BY_RARITY[r < goldP ? 'gold' : r < goldP + 0.42 ? 'purple' : 'blue'];
  return pool[Math.floor(rng() * pool.length) % pool.length].id;
}

function pickSpawnCoord(
  profile: AiRivalProfile,
  pads: readonly ActiveExtractionPoint[],
  rng: () => number,
  playerStartCoord: WorldCoord = MAP_CONSTANTS.START_COORD
): WorldCoord {
  const a = rng() * Math.PI * 2;
  if (profile.archetype === 'interceptor' && pads.length > 0) {
    const safePads = pads.filter((p) => distSq(p.coord.x, p.coord.y, playerStartCoord.x, playerStartCoord.y) >= SPAWN_SAFE_SQ);
    const padPool = safePads.length > 0 ? safePads : pads;
    const pad = padPool[Math.floor(rng() * padPool.length) % padPool.length];
    return clampRivalWorld({ x: pad.coord.x + Math.cos(a) * (pad.radius + 160), y: pad.coord.y + Math.sin(a) * (pad.radius + 160) });
  }
  const zone = profile.preferredZone === 'enclave' ? 'mid_ring' : profile.preferredZone;
  const filtered = LANDMARKS.filter(
    (lm) => lm.regionTier === zone && distSq(lm.coord.x, lm.coord.y, playerStartCoord.x, playerStartCoord.y) >= SPAWN_SAFE_SQ
  );
  const pool = filtered.length > 0 ? filtered : LANDMARKS;
  const lm = pool[Math.floor(rng() * pool.length) % pool.length];
  return clampRivalWorld({ x: lm.coord.x + Math.cos(a) * 150, y: lm.coord.y + Math.sin(a) * 150 });
}

export class AiRivalSystem {
  private readonly difficultyId: RaidDifficultyId;
  private readonly threatMult: number;
  private readonly rivals: AiRivalState[] = [];
  private readonly meta = new Map<string, RivalRuntime>();
  private bountyActive = false;
  private bountyPending = false;
  private bountyDelayRemaining = 0;
  private seq = 1;

  constructor(
    difficultyId: RaidDifficultyId,
    extractionPoints: readonly ActiveExtractionPoint[] = [],
    rng: () => number = Math.random,
    playerStartCoord: WorldCoord = MAP_CONSTANTS.START_COORD
  ) {
    this.difficultyId = difficultyId;
    const cfg = DIFFICULTY_FALLBACK[difficultyId] ?? DIFFICULTY_FALLBACK.hutong_knife;
    this.threatMult = cfg.threatMult;
    const count = Math.min(AI_RIVAL_COMBAT_PROFILES.length, Math.max(0, cfg.aiCount));
    let padIdx = 0;
    for (let i = 0; i < count; i++) {
      const profile = AI_RIVAL_COMBAT_PROFILES[i];
      const spawn = pickSpawnCoord(profile, extractionPoints, rng, playerStartCoord);
      const extractId =
        profile.archetype === 'interceptor' && extractionPoints.length > 0
          ? extractionPoints[padIdx++ % extractionPoints.length].id
          : null;
      this.spawnFromProfile(profile, spawn, extractId, false, rng);
    }
  }

  getRivals(): readonly AiRivalState[] { return this.rivals; }
  getRivalById(id: string): AiRivalState | undefined { return this.rivals.find((r) => r.id === id); }
  isBountyActive(): boolean { return this.bountyActive; }
  getBountyDelayRemaining(): number { return this.bountyDelayRemaining; }
  forceTriggerBounty(): void { this.bountyPending = false; this.bountyDelayRemaining = 0; this.bountyActive = true; }

  spawnEventSquad(center: WorldCoord, archetypes: readonly AiRivalArchetype[], rng: () => number = Math.random): AiRivalState[] {
    const spawned: AiRivalState[] = [];
    for (let i = 0; i < archetypes.length; i++) {
      const profile = AI_RIVAL_COMBAT_PROFILES.find((p) => p.archetype === archetypes[i]) ?? AI_RIVAL_COMBAT_PROFILES[1];
      const ang = (Math.PI * 2 * i) / Math.max(1, archetypes.length) + rng() * 0.5;
      const coord = clampRivalWorld({ x: center.x + Math.cos(ang) * 180, y: center.y + Math.sin(ang) * 180 });
      spawned.push(this.spawnFromProfile(profile, coord, null, true, rng));
    }
    return spawned;
  }

  exposeRival(rivalId: string, durationSec = COMBAT_CONSTANTS.EXPOSED_DURATION_SEC): boolean {
    const rival = this.getRivalById(rivalId);
    if (!rival || rival.behavior === 'downed') return false;
    rival.exposedTimerSec = Math.max(rival.exposedTimerSec, durationSec);
    if (rival.telegraphKind) {
      rival.telegraphKind = null;
      rival.telegraphProgress01 = 0;
      rival.telegraphRemainingSec = 0;
      rival.attackCooldownSec = Math.max(rival.attackCooldownSec, 1.8);
    }
    return true;
  }

  applyDamageToRival(rivalId: string, opts: RivalDamageOptions): RivalDamageResult {
    const empty: RivalDamageResult = {
      hit: false, shieldAbsorbed: 0, hullDamage: 0, armorDeflected: false,
      shieldBroken: false, interruptedTelegraph: false, exposedBonus: false, downed: null,
    };
    const rival = this.getRivalById(rivalId);
    const rt = rival ? this.meta.get(rival.id) : undefined;
    if (!rival || !rt || rival.behavior === 'downed') return empty;

    const rawDamage = Math.max(0, assertFiniteCombat(opts.damage, 'applyDamage.damage'));
    const shieldMult = opts.shieldDamageMult ?? 1.0;
    const exposedBonus = rival.exposedTimerSec > 0;
    const exposedMult = exposedBonus ? COMBAT_CONSTANTS.EXPOSED_DAMAGE_MULT : 1.0;

    let armorDeflected = false;
    let armorMult = 1.0;
    if (rival.frontalArmor && !opts.armorPierce && !opts.isTailHit && !opts.isHighGround && !exposedBonus) {
      const fromAngle = opts.incomingHeadingRad !== undefined ? normalizeAngle(opts.incomingHeadingRad + Math.PI) : rival.headingRad;
      if (Math.abs(normalizeAngle(fromAngle - rival.headingRad)) <= COMBAT_CONSTANTS.FRONTAL_ARMOR_HALF_RAD) {
        armorDeflected = true;
        armorMult = COMBAT_CONSTANTS.FRONTAL_ARMOR_DAMAGE_MULT;
      }
    }

    let remDmg = rawDamage * exposedMult;
    let shieldAbsorbed = 0;
    let shieldBroken = false;
    if (rival.shield > 0 && remDmg > 0) {
      const effSh = remDmg * shieldMult;
      if (effSh >= rival.shield) {
        shieldAbsorbed = rival.shield;
        remDmg *= 1 - rival.shield / Math.max(1e-4, effSh);
        rival.shield = 0;
        shieldBroken = true;
      } else {
        shieldAbsorbed = effSh;
        rival.shield = Math.max(0, rival.shield - effSh);
        remDmg = 0;
      }
    }

    const hullDamage = remDmg > 0 ? remDmg * armorMult : 0;
    rival.hull = Math.max(0, assertFiniteCombat(rival.hull - hullDamage, 'rival.hull'));
    rival.hitFlashSec = 0.22;
    rt.timeSinceDamagedSec = 0;

    let interruptedTelegraph = false;
    if ((opts.interruptTelegraph || (opts.stunSec ?? 0) >= 0.8) && rival.telegraphKind) {
      rival.telegraphKind = null;
      rival.telegraphProgress01 = 0;
      rival.telegraphRemainingSec = 0;
      interruptedTelegraph = true;
      rival.attackCooldownSec = Math.max(rival.attackCooldownSec, 2.0);
    }

    if ((opts.stunSec ?? 0) > 0 && rival.hull > 0) {
      rival.stunTimerSec = Math.max(rival.stunTimerSec, opts.stunSec!);
      rival.behavior = 'stunned';
    } else if (rival.archetype === 'scavenger' && rival.hull > 0) {
      rival.behavior = 'fleeing';
    }

    const downed = rival.hull <= 0 ? this.downRival(rival, rt, opts.crateSystem, opts.rng ?? Math.random) : null;
    return { hit: true, shieldAbsorbed, hullDamage, armorDeflected, shieldBroken, interruptedTelegraph, exposedBonus, downed };
  }

  update(input: AiRivalUpdateInput, dt: number): AiRivalUpdateResult {
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    const rng = input.rng ?? Math.random;
    const lockMult = clamp((input.hunterLockMult ?? 1.0) * (input.playerSignatureMult ?? 1.0), 0.22, 2.0);
    const player: WorldCoord = { x: input.flight.x, y: input.flight.y };

    const bountyTriggeredThisTick = this.stepBounty(
      input.playerHasUnsafedRed || input.heatTier === 'red_alert',
      Math.max(0, input.bountyDelaySec ?? 0), player, lockMult, step
    );

    const stolenByAi: AiStolenLootEvent[] = [];
    const telegraphs: CombatTelegraph[] = [];
    const emittedAttacks: RivalAttackEmission[] = [];
    let chasingHunterCount = 0;

    const ctx = {
      flight: input.flight, crateSystem: input.crateSystem, extractionPoints: input.extractionPoints,
      bountyActive: this.bountyActive, threatMult: this.threatMult, lockMult, heatTier: input.heatTier,
      lastNoiseCoord: input.lastNoiseCoord, lastNoiseAgeSec: input.lastNoiseAgeSec,
      step, rng, stolenByAi, telegraphs, emittedAttacks,
    };

    for (let i = this.rivals.length - 1; i >= 0; i--) {
      const rival = this.rivals[i];
      const profile = AI_RIVAL_COMBAT_BY_ID[rival.profileId];
      const rt = this.meta.get(rival.id);
      if (!profile || !rt) continue;

      rival.hitFlashSec = Math.max(0, rival.hitFlashSec - step);
      rival.exposedTimerSec = Math.max(0, rival.exposedTimerSec - step);
      rival.attackCooldownSec = Math.max(0, rival.attackCooldownSec - step);
      rt.recoveryTimerSec = Math.max(0, rt.recoveryTimerSec - step);
      rt.timeSinceDamagedSec += step;

      if (rival.behavior === 'downed') {
        rival.respawnTimerSec = Math.max(0, rival.respawnTimerSec - step);
        if (rival.respawnTimerSec <= 0) {
          if (rt.temporary) { this.rivals.splice(i, 1); this.meta.delete(rival.id); continue; }
          Object.assign(rival, {
            coord: pickSpawnCoord(profile, input.extractionPoints, rng), hull: rival.maxHull, shield: rival.maxShield,
            carriedItemIds: [], carryingRed: false, stunTimerSec: 0, exposedTimerSec: 0, attackCooldownSec: 2.0,
            telegraphKind: null, telegraphProgress01: 0, telegraphRemainingSec: 0, targetCrateId: null, targetCoord: null,
            behavior: profile.archetype === 'scavenger' ? 'looting' : 'patrolling',
          });
          rt.lootSec = 0;
          rt.strafeRemainingSec = 0;
        }
        continue;
      }

      if (rival.shield < rival.maxShield && rt.timeSinceDamagedSec >= 7.5 && (rival.archetype === 'ace_hunter' || rival.archetype === 'gunship')) {
        rival.shield = Math.min(rival.maxShield, rival.shield + 0.35 * step);
      }

      if (rival.stunTimerSec > 0) {
        rival.stunTimerSec = Math.max(0, rival.stunTimerSec - step);
        rival.behavior = 'stunned';
        rival.telegraphKind = null;
        const drift = rival.headingRad + 0.5 * step;
        steerRival(rival, profile, clampRivalWorld({ x: rival.coord.x + Math.cos(drift) * 120, y: rival.coord.y + Math.sin(drift) * 120 }), rival.altNorm, 0.45, this.threatMult, step);
        continue;
      }

      if (rt.strafeRemainingSec > 0) {
        rt.strafeRemainingSec = Math.max(0, rt.strafeRemainingSec - step);
        rival.behavior = 'attacking';
        const ahead = clampRivalWorld({ x: rival.coord.x + Math.cos(rt.strafeAngleRad) * 400, y: rival.coord.y + Math.sin(rt.strafeAngleRad) * 400 });
        steerRival(rival, profile, ahead, clamp(input.flight.altitude01, 0.16, 0.85), 1.65, this.threatMult, step);
        if (rt.strafeRemainingSec <= 0) { rt.recoveryTimerSec = 1.6; rival.attackCooldownSec = 2.6; }
        chasingHunterCount++;
        continue;
      }

      if (rival.telegraphKind) {
        stepActiveRivalTelegraph(rival, profile, rt, ctx);
        if (rival.archetype === 'ace_hunter' || rival.archetype === 'interceptor') chasingHunterCount++;
        continue;
      }

      stepRivalArchetype(rival, profile, rt, ctx);
      if ((rival.behavior === 'flanking' || rival.behavior === 'telegraphing' || rival.behavior === 'attacking') && rival.archetype !== 'scavenger' && rival.archetype !== 'jammer') {
        chasingHunterCount++;
      }
      assertFiniteCombat(rival.coord.x, `${rival.id}.x`);
      assertFiniteCombat(rival.coord.y, `${rival.id}.y`);
    }

    return { bountyActive: this.bountyActive, bountyDelayRemaining: this.bountyDelayRemaining, bountyTriggeredThisTick, chasingHunterCount, stolenByAi, telegraphs, emittedAttacks };
  }

  private spawnFromProfile(
    profile: AiRivalProfile, coord: WorldCoord, extractId: string | null, temporary: boolean, rng: () => number
  ): AiRivalState {
    const id = `rival-${this.seq++}-${profile.id}`;
    const state: AiRivalState = {
      id, profileId: profile.id, callsignZh: profile.callsignZh, archetype: profile.archetype,
      coord, headingRad: normalizeAngle((rng() * 2 - 1) * Math.PI), speed: RIVAL_BASE_SPEED * profile.speedMult,
      altNorm: profile.archetype === 'jammer' ? 0.62 : profile.archetype === 'ace_hunter' ? 0.48 : 0.28,
      hull: profile.hull, maxHull: profile.hull, shield: profile.maxShield, maxShield: profile.maxShield,
      frontalArmor: profile.frontalArmor, exposedTimerSec: 0,
      behavior: profile.archetype === 'scavenger' ? 'looting' : 'patrolling',
      targetCoord: null, targetCrateId: null, carriedItemIds: [], carryingRed: false,
      stunTimerSec: 0, respawnTimerSec: 0, attackCooldownSec: 1.5 + rng() * 1.5,
      telegraphKind: null, telegraphProgress01: 0, telegraphRemainingSec: 0, hitFlashSec: 0,
      accentColor: profile.accentColor, spritePath: profile.spritePath,
    };
    this.rivals.push(state);
    this.meta.set(id, {
      lootSec: 0, orbitSign: rng() < 0.5 ? 1 : -1, orbitRad: rng() * Math.PI * 2, patrolCoord: null,
      extractId, timeSinceDamagedSec: 10, telegraphAngleRad: state.headingRad, telegraphOrigin: { ...coord },
      telegraphRangePx: 320, telegraphColor: profile.accentColor, attackPatternToggle: 0,
      strafeRemainingSec: 0, strafeAngleRad: state.headingRad, recoveryTimerSec: 0, temporary,
    });
    return state;
  }

  private stepBounty(hasRed: boolean, delaySec: number, player: WorldCoord, lockMult: number, step: number): boolean {
    if (hasRed) {
      if (this.bountyActive) return false;
      if (!this.bountyPending) {
        if (delaySec <= 0) { this.bountyActive = true; this.bountyDelayRemaining = 0; return true; }
        this.bountyPending = true;
        this.bountyDelayRemaining = delaySec;
        return false;
      }
      this.bountyDelayRemaining = Math.max(0, this.bountyDelayRemaining - step);
      if (this.bountyDelayRemaining <= 0) { this.bountyPending = false; this.bountyActive = true; return true; }
      return false;
    }
    this.bountyPending = false;
    this.bountyDelayRemaining = 0;
    if (!this.bountyActive) return false;
    const seen = this.rivals.some((r) => {
      if (r.behavior === 'downed') return false;
      const p = AI_RIVAL_COMBAT_BY_ID[r.profileId];
      return Boolean(p?.bountyHunter && distSq(player.x, player.y, r.coord.x, r.coord.y) <= (p.aggroRange * lockMult) ** 2);
    });
    if (!seen) this.bountyActive = false;
    return false;
  }

  private downRival(rival: AiRivalState, rt: RivalRuntime, crateSystem: CrateSystem, rng: () => number): SmashedRivalEvent {
    const isAce = rival.archetype === 'ace_hunter';
    const droppedItemIds = rival.carriedItemIds.length > 0 ? [...rival.carriedItemIds] : [rollFallbackItem(this.difficultyId, rng, isAce)];
    const hasRed = droppedItemIds.some((id) => LOOT_BY_ID[id]?.rarity === 'red');
    const bag = crateSystem.spawnDroppedBag(rival.coord, droppedItemIds, `${rival.callsignZh}空投`);
    Object.assign(rival, {
      hull: 0, shield: 0, behavior: 'downed', respawnTimerSec: rt.temporary ? 2.5 : clamp(64 / Math.max(0.7, this.threatMult), 35, 75),
      carriedItemIds: [], carryingRed: false, targetCrateId: null, targetCoord: null,
      telegraphKind: null, telegraphProgress01: 0, telegraphRemainingSec: 0,
    });
    return { rivalId: rival.id, callsignZh: rival.callsignZh, archetype: rival.archetype, coord: { ...rival.coord }, droppedItemIds, hasRed, bag };
  }
}
