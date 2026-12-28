/**
 * Mode 2 Asymmetric Extraction Point System.
 * Spawns 5 strategic Beijing extraction sites per raid covering all 4 archetypes:
 * - 2 `safe_corridor` (outer reliable, 5.0s hover)
 * - 1 `contested_flare` (central fast 3.0s hover after 8s signal flare perimeter countdown)
 * - 1 `smuggler_key` (silent 2.2s hover unlocked via Keycard OR Lever switch)
 * - 1 `lightweight_glider` (fast 2.5s hover gated at <= 18kg total cargo)
 * Also supports temporary lockdown shifts & `extract_flare` consumable beacons.
 */

import { getDistrictAt } from '../../data/expeditionDistricts';
import { EXTRACTION_POINTS } from '../../data/expeditionZones';
import { ALTITUDE_TIER_ORDER, MAP_CONSTANTS, type AltitudeTier, type WorldCoord } from '../../types/core';
import type {
  ActiveExtractionPoint,
  ExpeditionDistrictId,
  ExtractionPointDef,
} from '../../types/expedition';
import type { FlightState } from '../physics';

const LEVER_TRIGGER_RADIUS = 112;
const LEVER_MAX_ALT: AltitudeTier = 'mid';
const HOVER_DECAY_RATE = 1.5;
const FLARE_PERIMETER_SEC = 8.0;
export const FLARE_EXTRACT_NOISE = 35;

export type ExtractionBlockReason =
  | 'locked_timer'
  | 'locked_lever'
  | 'overweight'
  | 'altitude_too_high'
  | 'flare_countdown'
  | 'lockdown_paused';

export interface ExtractionUpdateInput {
  flight: Pick<FlightState, 'x' | 'y' | 'altitudeTier'>;
  currentCargoWeightKg: number;
  raidElapsedSec?: number;
  /** Available keycards (itemId -> count) that silently unlock `smuggler_key` pads. */
  availableKeycards?: Readonly<Record<string, number>>;
  /** Multiplier on hover extract speed (>1 from Relic Sets, <1 under Lockdown heat). */
  hoverSpeedMult?: number;
}

export interface ExtractionUpdateResult {
  activePoint: ActiveExtractionPoint | null;
  isHovering: boolean;
  extractProgress01: number;
  blockedPoint: ActiveExtractionPoint | null;
  blockedReason: ExtractionBlockReason | null;
  leverActivated: ActiveExtractionPoint[];
  keycardUnlocked: Array<{ point: ActiveExtractionPoint; keycardId: string }>;
  flareTriggered: ActiveExtractionPoint[];
  newlyOpened: ActiveExtractionPoint[];
  extractedPoint: ActiveExtractionPoint | null;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const isAltAtOrBelow = (tier: AltitudeTier, maxTier: AltitudeTier) =>
  ALTITUDE_TIER_ORDER.indexOf(tier) <= ALTITUDE_TIER_ORDER.indexOf(maxTier);
const distSq = (a: WorldCoord, b: WorldCoord) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

function assertFinite(label: string, v: number): void {
  if (import.meta.env?.DEV && !Number.isFinite(v)) {
    throw new Error(`[extractionSystem] Non-finite ${label}: ${v}`);
  }
}

function toActivePoint(def: ExtractionPointDef, idx: number): ActiveExtractionPoint {
  return {
    id: `ext-${idx + 1}-${def.id}`,
    defId: def.id,
    nameZh: def.nameZh,
    kind: def.kind,
    districtId: def.districtId ?? getDistrictAt(def.coord).id,
    coord: { ...def.coord },
    radius: def.radius,
    hoverDurationSec: def.hoverDurationSec,
    maxAlt: def.maxAlt,
    openAfterSec: def.openAfterSec,
    isOpen: def.kind !== 'smuggler_key' && def.openAfterSec <= 0,
    leverActivated: false,
    ...(def.leverCoord ? { leverCoord: { ...def.leverCoord } } : {}),
    ...(def.maxCargoWeight != null ? { maxCargoWeight: def.maxCargoWeight } : {}),
    ...(def.keycardId ? { keycardId: def.keycardId } : {}),
    ...(def.keyCost != null ? { keyCost: def.keyCost } : {}),
    flareActive: false,
    flareCountdownSec: 0,
    lockdownPaused: false,
    temporary: false,
    hoverProgressSec: 0,
    conditionZh: def.conditionZh,
  };
}

/** Picks 5 well-spread asymmetric sites covering all 4 extraction archetypes. */
export function selectRaidExtractionDefs(rng: () => number = Math.random): ExtractionPointDef[] {
  const safePads = EXTRACTION_POINTS.filter((p) => p.kind === 'safe_corridor');
  const flarePads = EXTRACTION_POINTS.filter((p) => p.kind === 'contested_flare');
  const smugglerPads = EXTRACTION_POINTS.filter((p) => p.kind === 'smuggler_key');
  const gliderPads = EXTRACTION_POINTS.filter((p) => p.kind === 'lightweight_glider');
  const chosen: ExtractionPointDef[] = [];

  if (safePads.length > 0) {
    const first = safePads[Math.floor(rng() * safePads.length) % safePads.length];
    chosen.push(first);
    const rest = safePads
      .filter((p) => p.id !== first.id)
      .sort((a, b) => distSq(b.coord, first.coord) - distSq(a.coord, first.coord));
    if (rest.length > 0) {
      const top = rest.slice(0, Math.min(2, rest.length));
      chosen.push(top[Math.floor(rng() * top.length) % top.length]);
    }
  }
  if (flarePads.length > 0) {
    chosen.push(flarePads[Math.floor(rng() * flarePads.length) % flarePads.length]);
  }
  if (smugglerPads.length > 0) {
    chosen.push(smugglerPads[Math.floor(rng() * smugglerPads.length) % smugglerPads.length]);
  }
  if (gliderPads.length > 0) {
    chosen.push(gliderPads[Math.floor(rng() * gliderPads.length) % gliderPads.length]);
  }
  return chosen;
}

export class ExtractionSystem {
  private readonly points: ActiveExtractionPoint[];
  private elapsedSec = 0;
  private tempSeq = 1;

  constructor(rng: () => number = Math.random, customDefs?: readonly ExtractionPointDef[]) {
    const defs = customDefs ? [...customDefs] : selectRaidExtractionDefs(rng);
    this.points = defs.map((def, idx) => toActivePoint(def, idx));
  }

  getPoints(): readonly ActiveExtractionPoint[] {
    return this.points;
  }
  getElapsedSec(): number {
    return this.elapsedSec;
  }

  /** Pauses non-temporary extraction pads inside an active `airspace_lockdown` district. */
  setLockdownDistrict(districtId: ExpeditionDistrictId | null): void {
    for (const pt of this.points) {
      pt.lockdownPaused = Boolean(districtId && !pt.temporary && pt.districtId === districtId);
    }
  }

  /** Spawns a temporary contested emergency extraction pad (for `extract_flare` consumable or lockdown). */
  spawnTemporaryFlarePad(
    coord: WorldCoord,
    nameZh = '紧急信号撤离点',
    immediateFlare = true
  ): ActiveExtractionPoint {
    const b = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
    const clamped: WorldCoord = {
      x: clamp(Number.isFinite(coord.x) ? coord.x : MAP_CONSTANTS.START_COORD.x, b.minX, b.maxX),
      y: clamp(Number.isFinite(coord.y) ? coord.y : MAP_CONSTANTS.START_COORD.y, b.minY, b.maxY),
    };
    const pt: ActiveExtractionPoint = {
      id: `ext-temp-${this.tempSeq++}`,
      defId: 'extract-temp-flare',
      nameZh,
      kind: 'contested_flare',
      districtId: getDistrictAt(clamped).id,
      coord: clamped,
      radius: 120,
      hoverDurationSec: 2.6,
      maxAlt: 'low',
      openAfterSec: 0,
      isOpen: true,
      leverActivated: true,
      flareActive: immediateFlare,
      flareCountdownSec: immediateFlare ? 6.0 : 0,
      lockdownPaused: false,
      temporary: true,
      hoverProgressSec: 0,
      conditionZh: '临时信号点 · 坚守警戒后低空快撤 2.6 秒',
    };
    this.points.push(pt);
    return pt;
  }

  isEligible(point: ActiveExtractionPoint, weightKg: number): boolean {
    return this.getEligibilityBlock(point, weightKg) === null;
  }

  getEligibilityBlock(
    point: ActiveExtractionPoint,
    weightKg: number
  ): Exclude<ExtractionBlockReason, 'altitude_too_high'> | null {
    if (point.lockdownPaused) return 'lockdown_paused';
    if (point.kind === 'smuggler_key' && !point.leverActivated) return 'locked_lever';
    if (!point.isOpen) return 'locked_timer';
    if (point.kind === 'contested_flare' && point.flareActive && (point.flareCountdownSec ?? 0) > 0) {
      return 'flare_countdown';
    }
    if (
      point.kind === 'lightweight_glider' &&
      point.maxCargoWeight != null &&
      weightKg > point.maxCargoWeight
    ) {
      return 'overweight';
    }
    return null;
  }

  getNearestPoint(coord: WorldCoord, weightKg = 0): ActiveExtractionPoint | null {
    let bestOpen: ActiveExtractionPoint | null = null;
    let bestOpenSq = Infinity;
    let bestAny: ActiveExtractionPoint | null = null;
    let bestAnySq = Infinity;
    for (const p of this.points) {
      if (p.lockdownPaused) continue;
      const dSq = distSq(coord, p.coord);
      if (dSq < bestAnySq) {
        bestAnySq = dSq;
        bestAny = p;
      }
      if (this.isEligible(p, weightKg) && dSq < bestOpenSq) {
        bestOpenSq = dSq;
        bestOpen = p;
      }
    }
    return bestOpen ?? bestAny ?? this.points[0] ?? null;
  }

  forceCompleteNearest(coord: WorldCoord): ActiveExtractionPoint | null {
    const target = this.getNearestPoint(coord, 0);
    if (!target) return null;
    target.isOpen = true;
    target.lockdownPaused = false;
    if (target.kind === 'smuggler_key') target.leverActivated = true;
    if (target.kind === 'contested_flare') {
      target.flareActive = true;
      target.flareCountdownSec = 0;
    }
    target.hoverProgressSec = target.hoverDurationSec;
    return target;
  }

  update(input: ExtractionUpdateInput, dt: number): ExtractionUpdateResult {
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    const hoverMult =
      input.hoverSpeedMult != null && Number.isFinite(input.hoverSpeedMult)
        ? clamp(input.hoverSpeedMult, 0.4, 2.2)
        : 1.0;

    this.elapsedSec =
      input.raidElapsedSec != null && Number.isFinite(input.raidElapsedSec)
        ? Math.max(0, input.raidElapsedSec)
        : this.elapsedSec + step;

    const player: WorldCoord = { x: input.flight.x, y: input.flight.y };
    const leverActivated: ActiveExtractionPoint[] = [];
    const keycardUnlocked: Array<{ point: ActiveExtractionPoint; keycardId: string }> = [];
    const flareTriggered: ActiveExtractionPoint[] = [];
    const newlyOpened: ActiveExtractionPoint[] = [];
    let extractedPoint: ActiveExtractionPoint | null = null;
    let activePoint: ActiveExtractionPoint | null = null;
    let isHovering = false;
    let blockedPoint: ActiveExtractionPoint | null = null;
    let blockedReason: ExtractionBlockReason | null = null;

    const canTripLever = isAltAtOrBelow(input.flight.altitudeTier, LEVER_MAX_ALT);
    const leverRSq = LEVER_TRIGGER_RADIUS * LEVER_TRIGGER_RADIUS;

    for (const point of this.points) {
      // Timed open
      if (point.kind !== 'smuggler_key' && !point.isOpen && this.elapsedSec >= point.openAfterSec) {
        point.isOpen = true;
        newlyOpened.push(point);
      }

      // Tick active signal flare perimeter countdown
      if (point.kind === 'contested_flare' && point.flareActive && (point.flareCountdownSec ?? 0) > 0) {
        point.flareCountdownSec = Math.max(0, (point.flareCountdownSec ?? 0) - step);
        assertFinite('flareCountdownSec', point.flareCountdownSec);
      }

      // Smuggler Lever switch
      if (point.kind === 'smuggler_key' && !point.leverActivated && point.leverCoord && canTripLever) {
        if (distSq(player, point.leverCoord) <= leverRSq) {
          point.leverActivated = true;
          if (this.elapsedSec >= point.openAfterSec && !point.isOpen) {
            point.isOpen = true;
            newlyOpened.push(point);
          }
          leverActivated.push(point);
        }
      } else if (
        point.kind === 'smuggler_key' &&
        point.leverActivated &&
        !point.isOpen &&
        this.elapsedSec >= point.openAfterSec
      ) {
        point.isOpen = true;
        newlyOpened.push(point);
      }

      const inRadius = distSq(player, point.coord) <= point.radius ** 2;
      const altOk = isAltAtOrBelow(input.flight.altitudeTier, point.maxAlt);

      // Smuggler silent keycard unlock directly at the pad
      if (
        inRadius &&
        altOk &&
        point.kind === 'smuggler_key' &&
        !point.leverActivated &&
        !point.lockdownPaused &&
        point.keycardId &&
        (input.availableKeycards?.[point.keycardId] ?? 0) > 0
      ) {
        point.leverActivated = true;
        point.isOpen = true;
        keycardUnlocked.push({ point, keycardId: point.keycardId });
      }

      // Contested Flare ignition on first low/mid entry
      if (
        inRadius &&
        canTripLever &&
        point.kind === 'contested_flare' &&
        point.isOpen &&
        !point.lockdownPaused &&
        !point.flareActive
      ) {
        point.flareActive = true;
        point.flareCountdownSec = FLARE_PERIMETER_SEC;
        flareTriggered.push(point);
      }

      const eligBlock = this.getEligibilityBlock(point, input.currentCargoWeightKg);

      if (inRadius && altOk && eligBlock === null) {
        point.hoverProgressSec = Math.min(point.hoverDurationSec, point.hoverProgressSec + step * hoverMult);
        assertFinite('hoverProgressSec', point.hoverProgressSec);
        isHovering = true;
        activePoint = point;
        if (point.hoverProgressSec >= point.hoverDurationSec && !extractedPoint) {
          extractedPoint = point;
        }
      } else {
        if (inRadius && !blockedPoint) {
          blockedPoint = point;
          blockedReason = eligBlock ?? 'altitude_too_high';
        }
        if (point.hoverProgressSec > 0) {
          point.hoverProgressSec = Math.max(0, point.hoverProgressSec - step * HOVER_DECAY_RATE);
        }
      }
    }

    if (!activePoint) {
      let best = 0;
      for (const p of this.points) {
        if (p.hoverProgressSec > best) {
          best = p.hoverProgressSec;
          activePoint = p;
        }
      }
    }
    const extractProgress01 =
      activePoint && activePoint.hoverDurationSec > 0
        ? clamp(activePoint.hoverProgressSec / activePoint.hoverDurationSec, 0, 1)
        : 0;

    return {
      activePoint,
      isHovering,
      extractProgress01,
      blockedPoint,
      blockedReason,
      leverActivated,
      keycardUnlocked,
      flareTriggered,
      newlyOpened,
      extractedPoint,
    };
  }
}
