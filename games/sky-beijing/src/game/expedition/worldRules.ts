/**
 * Expedition District Rules, Rotating Air-Defense Searchlights, CBD Wind Shear,
 * Royal Lakes Water-Cooling, and 4-Tier Alert Heat / Radar Signature Simulation.
 */

import {
  CBD_WIND_SHEAR_ZONES,
  FORBIDDEN_SEARCHLIGHTS,
  getDistrictAt,
} from '../../data/expeditionDistricts';
import {
  HEAT_TIER_META,
  type AltitudeTier,
  type DistrictCombatMods,
  type ExpeditionDistrictDef,
  type ExpeditionDistrictId,
  type HeatTier,
  type NoiseEventKind,
  type RaidHeatState,
  type SearchlightSweepState,
  type WorldCoord,
} from '../../types';
import { normalizeAngle, type FlightState } from '../physics';

const ALT_SIGNATURE: Record<AltitudeTier, number> = {
  ultra_low: 0.2,
  low: 0.35,
  mid: 0.65,
  high: 0.9,
  stratosphere: 1.0,
};

const BASE_HEAT_DECAY_PER_SEC = 2.4;
const SEARCHLIGHT_LOCK_SEC = 1.2;
const SEARCHLIGHT_ALERT_HEAT = 38;
const SEARCHLIGHT_COOLDOWN_SEC = 4.0;
const WATER_SKIM_COOL_PER_SEC = 14;
const ROYAL_LAKE_COOL_PER_SEC = 28;

export interface WorldRulesUpdateInput {
  flight: Pick<
    FlightState,
    'x' | 'y' | 'altitudeTier' | 'altitude01' | 'skimmingWater' | 'inWindCorridor' | 'corridorId' | 'corridorNameZh'
  >;
  raidElapsedSec: number;
  /** Multiplier on incoming heat spikes (<1 from stealth_baffle / hideout intel). */
  heatRateMult?: number;
  /** Multiplier on player radar signature (<1 from ecm_chaff / aircraft affinity). */
  stealthMult?: number;
  /** Extra heat per second from carried volatile contraband. */
  contrabandHeatPerSec?: number;
  /** Active lockdown district ID from WorldEventSystem, if any. */
  lockdownDistrictId?: ExpeditionDistrictId | null;
}

export interface WorldRulesUpdateResult {
  district: ExpeditionDistrictDef;
  enteredNewDistrict: ExpeditionDistrictDef | null;
  heat: RaidHeatState;
  heatTierEscalated: HeatTier | null;
  searchlightTriggered: SearchlightSweepState | null;
  windShearDelta: { dx: number; dy: number } | null;
  cbdTunnelBoost: boolean;
  waterCoolBoostBonus: number;
  districtScanSpeedMult: number;
  combatMods: DistrictCombatMods;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

function assertFinite(label: string, v: number): void {
  if (import.meta.env?.DEV && !Number.isFinite(v)) {
    throw new Error(`[worldRules] Non-finite ${label}: ${v}`);
  }
}

export function resolveHeatTier(heat: number): HeatTier {
  if (heat >= HEAT_TIER_META.red_alert.minHeat) return 'red_alert';
  if (heat >= HEAT_TIER_META.lockdown.minHeat) return 'lockdown';
  if (heat >= HEAT_TIER_META.alert.minHeat) return 'alert';
  return 'stealth';
}

export class ExpeditionWorldRules {
  private currentDistrict: ExpeditionDistrictDef;
  private readonly visitedDistricts = new Set<ExpeditionDistrictId>();
  private readonly searchlights: SearchlightSweepState[];
  private readonly searchlightCooldowns = new Map<string, number>();

  private heat = 0;
  private heatTier: HeatTier = 'stealth';
  private signature01 = 0.35;
  private noiseImpulse01 = 0;
  private jammedRemainingSec = 0;
  private coolingActive = false;
  private lastNoiseCoord: WorldCoord | null = null;
  private lastNoiseAgeSec = 999;

  constructor(startCoord: WorldCoord) {
    this.currentDistrict = getDistrictAt(startCoord);
    this.visitedDistricts.add(this.currentDistrict.id);
    this.searchlights = FORBIDDEN_SEARCHLIGHTS.map((cfg) => ({
      id: cfg.id,
      origin: { ...cfg.origin },
      angleRad: cfg.initialAngleRad,
      sweepHalfAngleRad: cfg.sweepHalfAngleRad,
      rangePx: cfg.rangePx,
      sweepSpeedRad: cfg.sweepSpeedRad,
      lockProgress01: 0,
      alerted: false,
    }));
  }

  getCurrentDistrict(): ExpeditionDistrictDef {
    return this.currentDistrict;
  }

  getVisitedDistricts(): ExpeditionDistrictId[] {
    return Array.from(this.visitedDistricts);
  }

  getSearchlights(): readonly SearchlightSweepState[] {
    return this.searchlights;
  }

  getHeatState(): RaidHeatState {
    const meta = HEAT_TIER_META[this.heatTier];
    return {
      heat: Math.round(this.heat * 10) / 10,
      tier: this.heatTier,
      tierLabelZh: meta.labelZh,
      tierColor: meta.color,
      signature01: Math.round(this.signature01 * 100) / 100,
      coolingActive: this.coolingActive,
      jammedRemainingSec: Math.round(this.jammedRemainingSec * 10) / 10,
      lastNoiseCoord: this.lastNoiseCoord ? { ...this.lastNoiseCoord } : null,
      lastNoiseAgeSec: Math.round(this.lastNoiseAgeSec * 10) / 10,
    };
  }

  getPlayerSignature(): number {
    return this.signature01;
  }

  /** Feeds loud combat, vault breach, flare, or contraband noise into citywide Alert Heat. */
  emitNoise(
    coord: WorldCoord,
    amount: number,
    _kind: NoiseEventKind,
    heatRateMult = 1.0
  ): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const jamScale = this.jammedRemainingSec > 0 ? 0.3 : 1.0;
    const safeMult = Number.isFinite(heatRateMult) ? clamp(heatRateMult, 0.2, 2.5) : 1.0;
    this.heat = clamp(this.heat + amount * safeMult * jamScale, 0, 100);
    this.noiseImpulse01 = clamp(this.noiseImpulse01 + (amount / 45) * jamScale, 0, 0.65);
    this.lastNoiseCoord = { x: coord.x, y: coord.y };
    this.lastNoiseAgeSec = 0;
    this.heatTier = resolveHeatTier(this.heat);
    assertFinite('heat', this.heat);
  }

  reduceHeat(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.heat = clamp(this.heat - amount, 0, 100);
    this.heatTier = resolveHeatTier(this.heat);
    assertFinite('heat', this.heat);
  }

  applySignalJam(durationSec: number): void {
    if (!Number.isFinite(durationSec) || durationSec <= 0) return;
    this.jammedRemainingSec = Math.max(this.jammedRemainingSec, durationSec);
  }

  update(input: WorldRulesUpdateInput, dt: number): WorldRulesUpdateResult {
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    const { flight } = input;
    const pos: WorldCoord = { x: flight.x, y: flight.y };
    const heatRateMult = Number.isFinite(input.heatRateMult)
      ? clamp(input.heatRateMult!, 0.25, 2.2)
      : 1.0;
    const stealthMult = Number.isFinite(input.stealthMult)
      ? clamp(input.stealthMult!, 0.25, 2.0)
      : 1.0;

    // 1. District resolution & transition tracking
    const nextDistrict = getDistrictAt(pos);
    let enteredNewDistrict: ExpeditionDistrictDef | null = null;
    if (nextDistrict.id !== this.currentDistrict.id) {
      this.currentDistrict = nextDistrict;
      enteredNewDistrict = nextDistrict;
    }
    this.visitedDistricts.add(nextDistrict.id);

    const isLow = flight.altitudeTier === 'ultra_low' || flight.altitudeTier === 'low';
    const inHutongStealth = nextDistrict.id === 'hutong_alley' && isLow;
    const inRoyalLakeSkim = nextDistrict.id === 'royal_lakes' && flight.skimmingWater;

    // 2. Timers & transient signature decay (damps faster in stealth/water)
    this.jammedRemainingSec = Math.max(0, this.jammedRemainingSec - step);
    const impulseDecay = inHutongStealth || flight.skimmingWater ? 0.55 : 0.22;
    this.noiseImpulse01 = Math.max(0, this.noiseImpulse01 - step * impulseDecay);
    this.lastNoiseAgeSec = Math.min(999, this.lastNoiseAgeSec + step);

    // 3. Player Radar Signature calculation
    const altBase = ALT_SIGNATURE[flight.altitudeTier] ?? 0.5;
    let distStealth = nextDistrict.stealthMult;
    if (nextDistrict.id === 'hutong_alley' && !isLow) {
      distStealth = 1.0; // Climbing breaks hutong stealth
    } else if (flight.skimmingWater) {
      distStealth = Math.min(distStealth, 0.5);
    }
    const jamMult = this.jammedRemainingSec > 0 ? 0.3 : 1.0;
    this.signature01 = clamp(
      altBase * distStealth * stealthMult * jamMult + this.noiseImpulse01,
      0.08,
      1.0
    );

    // 4. Heat evolution: contraband + lockdown + cooling / decay
    const prevTier = this.heatTier;
    const contrabandRate = Math.max(0, input.contrabandHeatPerSec ?? 0);
    if (contrabandRate > 0 && this.jammedRemainingSec <= 0) {
      this.heat = clamp(this.heat + contrabandRate * heatRateMult * step, 0, 100);
    }

    if (
      input.lockdownDistrictId &&
      nextDistrict.id === input.lockdownDistrictId &&
      !isLow
    ) {
      this.heat = clamp(this.heat + 3.2 * heatRateMult * step, 0, 100);
    }

    let decayRate = BASE_HEAT_DECAY_PER_SEC * (inHutongStealth ? nextDistrict.heatDecayMult : 1.0);
    let waterCoolBoostBonus = 0;
    if (inRoyalLakeSkim) {
      decayRate = Math.max(decayRate, ROYAL_LAKE_COOL_PER_SEC);
      waterCoolBoostBonus = 14 * step;
    } else if (flight.skimmingWater) {
      decayRate = Math.max(decayRate, WATER_SKIM_COOL_PER_SEC);
      waterCoolBoostBonus = 6 * step;
    } else if (nextDistrict.id !== 'hutong_alley') {
      decayRate = BASE_HEAT_DECAY_PER_SEC * nextDistrict.heatDecayMult;
    }
    if (this.jammedRemainingSec > 0) decayRate *= 1.5;

    this.coolingActive = inHutongStealth || flight.skimmingWater || this.jammedRemainingSec > 0;
    if (this.heat > 0) {
      this.heat = clamp(this.heat - decayRate * step, 0, 100);
    }

    // 5. Forbidden City Rotating Searchlights
    const searchlightTriggered = this.stepSearchlights(pos, isLow, flight.skimmingWater, heatRateMult, step);

    // 6. CBD Wind-Shear Gusts & Tunnel Boost
    let windShearDelta: { dx: number; dy: number } | null = null;
    let cbdTunnelBoost = false;
    if (nextDistrict.id === 'cbd_canyon') {
      if (flight.inWindCorridor && flight.corridorId === 'cbd-wind-tunnel') {
        cbdTunnelBoost = true;
      } else if (!isLow) {
        for (const wz of CBD_WIND_SHEAR_ZONES) {
          const dist = Math.hypot(pos.x - wz.center.x, pos.y - wz.center.y);
          if (dist > wz.radius) continue;
          const phase = input.raidElapsedSec % wz.cyclePeriodSec;
          if (phase < wz.activeDurationSec) {
            const strength = Math.sin((phase / wz.activeDurationSec) * Math.PI);
            windShearDelta = {
              dx: Math.cos(wz.baseAngleRad) * wz.pushForcePx * strength * step,
              dy: Math.sin(wz.baseAngleRad) * wz.pushForcePx * strength * step,
            };
          }
        }
      }
    }

    // 7. Resolve Heat Tier escalation
    const nextTier = resolveHeatTier(this.heat);
    const tierOrder: readonly HeatTier[] = ['stealth', 'alert', 'lockdown', 'red_alert'];
    const heatTierEscalated =
      tierOrder.indexOf(nextTier) > tierOrder.indexOf(prevTier) ? nextTier : null;
    this.heatTier = nextTier;

    assertFinite('heat', this.heat);
    assertFinite('signature01', this.signature01);

    const coolRateMult =
      nextDistrict.coolRateMult *
      (inRoyalLakeSkim ? 1.7 : flight.skimmingWater ? 1.35 : 1.0);
    const combatMods: DistrictCombatMods = {
      stealthMult: clamp(distStealth, 0.35, 1.4),
      coolRateMult,
      radarJammed: this.jammedRemainingSec > 0,
    };

    const districtScanSpeedMult =
      inRoyalLakeSkim || nextDistrict.id === 'royal_lakes'
        ? nextDistrict.scanSpeedMult
        : inHutongStealth
          ? nextDistrict.scanSpeedMult
          : 1.0;

    return {
      district: nextDistrict,
      enteredNewDistrict,
      heat: this.getHeatState(),
      heatTierEscalated,
      searchlightTriggered,
      windShearDelta,
      cbdTunnelBoost,
      waterCoolBoostBonus,
      districtScanSpeedMult,
      combatMods,
    };
  }

  private stepSearchlights(
    pos: WorldCoord,
    isLow: boolean,
    skimmingWater: boolean,
    heatRateMult: number,
    step: number
  ): SearchlightSweepState | null {
    let triggered: SearchlightSweepState | null = null;
    const speedScale =
      this.heatTier === 'red_alert' ? 1.45 : this.heatTier === 'lockdown' ? 1.25 : this.heatTier === 'alert' ? 1.1 : 1.0;

    for (const sl of this.searchlights) {
      sl.angleRad = normalizeAngle(sl.angleRad + sl.sweepSpeedRad * speedScale * step);
      const cd = Math.max(0, (this.searchlightCooldowns.get(sl.id) ?? 0) - step);
      this.searchlightCooldowns.set(sl.id, cd);
      sl.alerted = cd > 0;

      const dx = pos.x - sl.origin.x;
      const dy = pos.y - sl.origin.y;
      const dist = Math.hypot(dx, dy);
      const inCone =
        dist <= sl.rangePx &&
        Math.abs(normalizeAngle(Math.atan2(dy, dx) - sl.angleRad)) <= sl.sweepHalfAngleRad;

      if (inCone && !skimmingWater && cd <= 0) {
        const altFactor = isLow ? 0.35 : 1.0;
        const jamFactor = this.jammedRemainingSec > 0 ? 0.45 : 1.0;
        sl.lockProgress01 = clamp(
          sl.lockProgress01 + (step / SEARCHLIGHT_LOCK_SEC) * altFactor * jamFactor,
          0,
          1
        );
        if (sl.lockProgress01 >= 1) {
          sl.lockProgress01 = 0;
          sl.alerted = true;
          this.searchlightCooldowns.set(sl.id, SEARCHLIGHT_COOLDOWN_SEC);
          this.emitNoise(pos, SEARCHLIGHT_ALERT_HEAT, 'searchlight_lock', heatRateMult);
          triggered = sl;
        }
      } else {
        const decay = skimmingWater ? 2.4 : 0.9;
        sl.lockProgress01 = Math.max(0, sl.lockProgress01 - decay * step);
      }
      assertFinite(`searchlight:${sl.id}`, sl.lockProgress01);
    }
    return triggered;
  }
}
