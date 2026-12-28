/**
 * Generic timed status-effect & declarative effect-payload pipeline for Cloud Wings.
 * Unifies positive buffs, negative debuffs, and instant pickup/hazard deltas so
 * FlightState physics and worldCollisions no longer need per-effect bespoke timers.
 */

export type StatusEffectKind =
  | 'speed_mult'
  | 'turn_mult'
  | 'climb_mult'
  | 'boost_drain_mult'
  | 'alt_force'
  | 'magnet_bonus'
  | 'invuln'
  | 'control_invert'
  | 'boost_regen_mult'
  | 'auto_boost';

export const STATUS_EFFECT_IDS = {
  DIVE_SURGE: 'dive_surge',
  WATER_EXIT_SURGE: 'water_exit_surge',
  DELIVERY_BURST: 'delivery_burst',
  HAZARD_SLOW: 'hazard_slow',
} as const;

export type EffectPolarity = 'positive' | 'negative';

export interface ActiveEffect {
  /** Stable key for deduplication/refresh (e.g. 'hazard_slow', 'headwind_curse'). */
  id: string;
  kind: StatusEffectKind;
  polarity: EffectPolarity;
  /**
   * Numeric payload:
   * - `speed_mult` / `turn_mult` / `boost_regen_mult`: additive delta to 1.0 (e.g. -0.32 => 0.68×, +0.25 => 1.25×)
   * - `alt_force`: vertical velocity bias in normAlt/s (+ climbs, - downdrafts)
   * - `magnet_bonus`: extra pickup pull radius in coarse px
   * - `invuln` / `control_invert`: 1 when active
   */
  magnitude: number;
  remainingSec: number;
  durationSec: number;
  labelZh?: string;
  color?: string;
}

export type StatusEffectInput = Omit<ActiveEffect, 'remainingSec'> & {
  remainingSec?: number;
};

/** Declarative instant + timed outcome emitted by pickups, negative items, or hazards. */
export interface EffectPayload {
  /** Base score before combo / fever / outer-Beijing multipliers. */
  scoreBase?: number;
  /** Whether `scoreBase` scales with current combo (default true). */
  scaleByCombo?: boolean;
  /** Whether `scoreBase` scales with outer-Beijing exploration multiplier (default true). */
  scaleByOuter?: boolean;
  /** Instant boost gauge delta (+/-). */
  boostDelta?: number;
  /** Instant Sky Clock delta in seconds (+/-). */
  clockDelta?: number;
  /** Instant hull integrity delta (+/-). */
  hullDelta?: number;
  /** Additive combo delta (e.g. +1). */
  comboDelta?: number;
  /** Multiplicative combo factor (e.g. 0.5 halves combo on damage). */
  comboMult?: number;
  /** Extends combo timer by seconds. */
  comboTimerDelta?: number;
  /** Resets combo timer to full duration. */
  resetComboTimer?: boolean;
  /** Multiplier on aircraft `skill.comboRefundSec` (e.g. 1.0 or 1.4). */
  skillRefundMult?: number;
  /** Timed status effects to attach to `FlightState`. */
  statusEffects?: readonly StatusEffectInput[];
}

export interface AggregatedStatusEffects {
  speedMult: number;
  turnMult: number;
  climbMult: number;
  boostDrainMult: number;
  altForce: number;
  magnetBonus: number;
  invuln: boolean;
  controlInvert: boolean;
  boostRegenMult: number;
  autoBoost: boolean;
}

export const NEUTRAL_STATUS_EFFECTS: Readonly<AggregatedStatusEffects> = {
  speedMult: 1,
  turnMult: 1,
  climbMult: 1,
  boostDrainMult: 1,
  altForce: 0,
  magnetBonus: 0,
  invuln: false,
  controlInvert: false,
  boostRegenMult: 1,
  autoBoost: false,
};

/** Adds or refreshes a timed status effect in place (preserving the longest remaining duration). */
export function addStatusEffect(
  effects: ActiveEffect[],
  input: StatusEffectInput
): void {
  const duration = Math.max(0, input.durationSec);
  const remaining = Math.max(0, input.remainingSec ?? duration);
  if (remaining <= 0) return;

  const existing = effects.find((e) => e.id === input.id);
  if (existing) {
    existing.kind = input.kind;
    existing.polarity = input.polarity;
    existing.magnitude = input.magnitude;
    existing.durationSec = Math.max(existing.durationSec, duration);
    existing.remainingSec = Math.max(existing.remainingSec, remaining);
    if (input.labelZh !== undefined) existing.labelZh = input.labelZh;
    if (input.color !== undefined) existing.color = input.color;
    return;
  }

  effects.push({
    id: input.id,
    kind: input.kind,
    polarity: input.polarity,
    magnitude: input.magnitude,
    remainingSec: remaining,
    durationSec: duration,
    labelZh: input.labelZh,
    color: input.color,
  });
}

/** Advances all active status effect timers in place and removes expired entries. */
export function stepStatusEffects(effects: ActiveEffect[], dt: number): void {
  if (dt <= 0 || effects.length === 0) return;
  for (let i = effects.length - 1; i >= 0; i--) {
    effects[i].remainingSec -= dt;
    if (effects[i].remainingSec <= 0) {
      effects.splice(i, 1);
    }
  }
}

/** Removes all negative status effects (useful for cleanse pickups or phase skills). */
export function clearNegativeStatusEffects(effects: ActiveEffect[]): void {
  for (let i = effects.length - 1; i >= 0; i--) {
    if (effects[i].polarity === 'negative') {
      effects.splice(i, 1);
    }
  }
}

/** Returns remaining duration (sec) for a named status effect, or 0 if inactive. */
export function getStatusEffectRemaining(
  effects: readonly ActiveEffect[],
  id: string
): number {
  for (const e of effects) {
    if (e.id === id && e.remainingSec > 0) return e.remainingSec;
  }
  return 0;
}

/** Returns true if a named status effect is currently active. */
export function hasStatusEffect(
  effects: readonly ActiveEffect[],
  id: string
): boolean {
  return getStatusEffectRemaining(effects, id) > 0;
}

/** Pure aggregation of active status effects into clamped flight-physics multipliers/flags. */
export function aggregateStatusEffects(
  effects: readonly ActiveEffect[],
  opts?: { ignoreNegative?: boolean }
): AggregatedStatusEffects {
  if (effects.length === 0) return { ...NEUTRAL_STATUS_EFFECTS };

  let speedDelta = 0;
  let turnDelta = 0;
  let climbDelta = 0;
  let boostDrainDelta = 0;
  let altForce = 0;
  let magnetBonus = 0;
  let invuln = false;
  let controlInvert = false;
  let boostRegenDelta = 0;
  let autoBoost = false;

  for (const e of effects) {
    if (e.remainingSec <= 0) continue;
    if (opts?.ignoreNegative && e.polarity === 'negative') continue;
    switch (e.kind) {
      case 'speed_mult':
        speedDelta += e.magnitude;
        break;
      case 'turn_mult':
        turnDelta += e.magnitude;
        break;
      case 'climb_mult':
        climbDelta += e.magnitude;
        break;
      case 'boost_drain_mult':
        boostDrainDelta += e.magnitude;
        break;
      case 'alt_force':
        altForce += e.magnitude;
        break;
      case 'magnet_bonus':
        magnetBonus += e.magnitude;
        break;
      case 'invuln':
        if (e.magnitude > 0) invuln = true;
        break;
      case 'control_invert':
        if (e.magnitude > 0) controlInvert = true;
        break;
      case 'boost_regen_mult':
        boostRegenDelta += e.magnitude;
        break;
      case 'auto_boost':
        if (e.magnitude > 0) autoBoost = true;
        break;
    }
  }

  return {
    speedMult: Math.max(0.25, 1 + speedDelta),
    turnMult: Math.max(0.35, 1 + turnDelta),
    climbMult: Math.max(0.25, 1 + climbDelta),
    boostDrainMult: Math.max(0.3, 1 + boostDrainDelta),
    altForce,
    magnetBonus: Math.max(0, magnetBonus),
    invuln,
    controlInvert,
    boostRegenMult: Math.max(0, 1 + boostRegenDelta),
    autoBoost,
  };
}
