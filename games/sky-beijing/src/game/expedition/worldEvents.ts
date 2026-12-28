/**
 * Dynamic Mid-Raid World Event Director (`supply_convoy`, `blackbox_drop`,
 * `vip_vault_unlock`, `airspace_lockdown`).
 * Creates mid-raid route improvisation and "greed vs extract now" dilemmas.
 */

import { EXPEDITION_DISTRICT_BY_ID } from '../../data/expeditionDistricts';
import { LOOT_BY_RARITY } from '../../data/expeditionLoot';
import { CONVOY_ROUTES, RAID_DIFFICULTY_BY_ID } from '../../data/expeditionZones';
import { LANDMARK_BY_ID } from '../../data/landmarks';
import {
  type ActiveInteractable,
  type ActiveWorldEvent,
  type ExpeditionDistrictId,
  type RaidDifficultyId,
  type WorldCoord,
  type WorldEventKind,
} from '../../types';
import type { FlightState } from '../physics';

const PREVIEW_SEC = 10;
const CONVOY_SPEED_PX = 76;
const CONVOY_HIJACK_RADIUS = 122;
const CONVOY_HIJACK_SEC = 3.2;

const BLACKBOX_LANDMARKS = [
  'birds-nest',
  'chaoyang-park',
  'summer-palace',
  'shougang-park',
  'beijing-west-stn',
  '798-art-zone',
] as const;

const LOCKDOWN_DISTRICTS: readonly ExpeditionDistrictId[] = [
  'forbidden_citadel',
  'cbd_canyon',
  'olympic_corridor',
];

export interface WorldEventUpdateInput {
  flight: Pick<FlightState, 'x' | 'y' | 'altitudeTier'>;
  raidElapsedSec: number;
  interactables: readonly ActiveInteractable[];
  rng?: () => number;
}

export interface WorldEventUpdateResult {
  activeEvent: ActiveWorldEvent | null;
  startedPreview: ActiveWorldEvent | null;
  activatedEvent: ActiveWorldEvent | null;
  completedEvent: ActiveWorldEvent | null;
  expiredEvent: ActiveWorldEvent | null;
  /** Spawn a high-value `secret` crate here when `blackbox_drop` lands. */
  spawnBlackboxAt: { coord: WorldCoord; landmarkId: string } | null;
  /** Spawn a Gold/Red dropped loot bag when `supply_convoy` is intercepted. */
  spawnConvoyLootAt: { coord: WorldCoord; itemIds: string[] } | null;
  /** Active lockdown district (pauses standard extraction pads inside). */
  lockdownDistrictId: ExpeditionDistrictId | null;
  /** Vault ID temporarily unlocked without keycard by `vip_vault_unlock`. */
  vipUnlockedVaultId: string | null;
  /** Temporary emergency extraction coord spawned during `airspace_lockdown`. */
  spawnLockdownEmergencyPad: { coord: WorldCoord; districtId: ExpeditionDistrictId } | null;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

function assertFinite(label: string, v: number): void {
  if (import.meta.env?.DEV && !Number.isFinite(v)) {
    throw new Error(`[worldEvents] Non-finite ${label}: ${v}`);
  }
}

function sampleRoute(
  points: readonly WorldCoord[],
  t01: number
): { coord: WorldCoord; headingRad: number } {
  if (points.length < 2) {
    return { coord: points[0] ?? { x: 7287, y: 10512 }, headingRad: 0 };
  }
  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const l = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    segLens.push(l);
    total += l;
  }
  const targetDist = clamp(t01, 0, 1) * Math.max(1, total);
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const segLen = Math.max(1e-3, segLens[i]);
    if (acc + segLen >= targetDist || i === segLens.length - 1) {
      const localT = clamp((targetDist - acc) / segLen, 0, 1);
      const a = points[i];
      const b = points[i + 1];
      return {
        coord: { x: a.x + (b.x - a.x) * localT, y: a.y + (b.y - a.y) * localT },
        headingRad: Math.atan2(b.y - a.y, b.x - a.x),
      };
    }
    acc += segLen;
  }
  const last = points[points.length - 1];
  return { coord: { ...last }, headingRad: 0 };
}

export class WorldEventSystem {
  private readonly difficultyId: RaidDifficultyId;
  private readonly triggerTimes: number[];
  private readonly usedKinds = new Set<WorldEventKind>();
  private nextScheduleIdx = 0;
  private eventSeq = 1;
  private active: ActiveWorldEvent | null = null;
  private activeRoute: readonly WorldCoord[] = [];
  private activeLandmarkId: string | null = null;
  private activeVaultId: string | null = null;
  private convoyTraveledPx = 0;
  private convoyTotalLenPx = 1;
  private convoyHijackSec = 0;
  private completedCount = 0;

  constructor(difficultyId: RaidDifficultyId) {
    this.difficultyId = difficultyId;
    const diff = RAID_DIFFICULTY_BY_ID[difficultyId];
    const count = diff?.eventCount ?? (difficultyId === 'hutong_knife' ? 1 : 2);
    this.triggerTimes =
      count >= 2
        ? [difficultyId === 'classified_beijing' || difficultyId === 'blackout_apex' ? 38 : 46, 118]
        : [54];
  }

  getActiveEvent(): ActiveWorldEvent | null {
    return this.active ? { ...this.active } : null;
  }

  getCompletedCount(): number {
    return this.completedCount;
  }

  getLockdownDistrictId(): ExpeditionDistrictId | null {
    if (this.active?.kind === 'airspace_lockdown' && this.active.phase === 'active') {
      return this.active.districtId ?? null;
    }
    return null;
  }

  getVipUnlockedVaultId(): string | null {
    if (this.active?.kind === 'vip_vault_unlock' && this.active.phase === 'active') {
      return this.activeVaultId;
    }
    return null;
  }

  /** Returns live convoy target for combat weapons / Dive intercept, or null. */
  getConvoyTarget(): { coord: WorldCoord; radius: number; hull: number; maxHull: number } | null {
    if (this.active?.kind !== 'supply_convoy' || this.active.phase !== 'active') return null;
    return {
      coord: { ...this.active.coord },
      radius: this.active.radius,
      hull: this.active.hull ?? 1,
      maxHull: this.active.maxHull ?? 6,
    };
  }

  /** Allows combat weapons or Power Dive to damage an active supply convoy. */
  damageConvoy(damage: number): boolean {
    if (
      this.active?.kind !== 'supply_convoy' ||
      this.active.phase !== 'active' ||
      !Number.isFinite(damage) ||
      damage <= 0
    ) {
      return false;
    }
    this.active.hull = Math.max(0, (this.active.hull ?? 6) - damage);
    this.active.progress01 = clamp(1 - this.active.hull / Math.max(1, this.active.maxHull ?? 6), 0, 1);
    return this.active.hull <= 0;
  }

  /** Called by session when a VIP-unlocked vault or blackbox crate is claimed. */
  notifyObjectiveClaimed(kind: 'vip_vault' | 'blackbox'): ActiveWorldEvent | null {
    if (!this.active || this.active.phase !== 'active') return null;
    if (
      (kind === 'vip_vault' && this.active.kind === 'vip_vault_unlock') ||
      (kind === 'blackbox' && this.active.kind === 'blackbox_drop')
    ) {
      return this.finishActive('completed');
    }
    return null;
  }

  forceTriggerEvent(
    kind: WorldEventKind,
    interactables: readonly ActiveInteractable[],
    rng: () => number = Math.random
  ): ActiveWorldEvent {
    this.active = this.createEvent(kind, interactables, rng);
    this.usedKinds.add(kind);
    return { ...this.active };
  }

  update(input: WorldEventUpdateInput, dt: number): WorldEventUpdateResult {
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    const rng = input.rng ?? Math.random;
    let startedPreview: ActiveWorldEvent | null = null;
    let activatedEvent: ActiveWorldEvent | null = null;
    let completedEvent: ActiveWorldEvent | null = null;
    let expiredEvent: ActiveWorldEvent | null = null;
    let spawnBlackboxAt: { coord: WorldCoord; landmarkId: string } | null = null;
    let spawnConvoyLootAt: { coord: WorldCoord; itemIds: string[] } | null = null;
    let spawnLockdownEmergencyPad: { coord: WorldCoord; districtId: ExpeditionDistrictId } | null = null;

    // 1. Trigger next scheduled event when none is active
    if (
      !this.active &&
      this.nextScheduleIdx < this.triggerTimes.length &&
      input.raidElapsedSec >= this.triggerTimes[this.nextScheduleIdx]
    ) {
      this.nextScheduleIdx += 1;
      const kind = this.pickEventKind(input.interactables, rng);
      this.active = this.createEvent(kind, input.interactables, rng);
      this.usedKinds.add(kind);
      startedPreview = { ...this.active };
    }

    if (this.active) {
      this.active.remainingSec = Math.max(0, this.active.remainingSec - step);
      assertFinite('event.remainingSec', this.active.remainingSec);

      if (this.active.phase === 'preview') {
        this.active.progress01 = clamp(1 - this.active.remainingSec / PREVIEW_SEC, 0, 1);
        if (this.active.remainingSec <= 0) {
          this.active.phase = 'active';
          this.active.remainingSec = this.active.durationSec;
          this.active.progress01 = 0;
          activatedEvent = { ...this.active };

          if (this.active.kind === 'blackbox_drop' && this.activeLandmarkId) {
            spawnBlackboxAt = { coord: { ...this.active.coord }, landmarkId: this.activeLandmarkId };
          } else if (this.active.kind === 'airspace_lockdown' && this.active.districtId) {
            const padCoord = this.active.targetCoord ?? {
              x: this.active.coord.x + 360,
              y: this.active.coord.y - 240,
            };
            spawnLockdownEmergencyPad = { coord: padCoord, districtId: this.active.districtId };
          }
        }
      } else if (this.active.phase === 'active') {
        if (this.active.kind === 'supply_convoy') {
          this.convoyTraveledPx += CONVOY_SPEED_PX * step;
          const t01 = clamp(this.convoyTraveledPx / Math.max(1, this.convoyTotalLenPx), 0, 1);
          const pos = sampleRoute(this.activeRoute, t01);
          this.active.coord = pos.coord;
          this.active.headingRad = pos.headingRad;

          // Close-range low/mid hijack option (works even without weapon kills)
          const dist = Math.hypot(
            input.flight.x - this.active.coord.x,
            input.flight.y - this.active.coord.y
          );
          const canHijack =
            dist <= CONVOY_HIJACK_RADIUS &&
            (input.flight.altitudeTier === 'ultra_low' ||
              input.flight.altitudeTier === 'low' ||
              input.flight.altitudeTier === 'mid');
          if (canHijack) {
            this.convoyHijackSec += step;
          } else {
            this.convoyHijackSec = Math.max(0, this.convoyHijackSec - step * 0.7);
          }

          const hullProg = 1 - (this.active.hull ?? 6) / Math.max(1, this.active.maxHull ?? 6);
          const hijackProg = clamp(this.convoyHijackSec / CONVOY_HIJACK_SEC, 0, 1);
          this.active.progress01 = Math.max(hullProg, hijackProg);

          if ((this.active.hull ?? 6) <= 0 || this.convoyHijackSec >= CONVOY_HIJACK_SEC) {
            spawnConvoyLootAt = {
              coord: { ...this.active.coord },
              itemIds: this.rollConvoyRewards(rng),
            };
            completedEvent = this.finishActive('completed');
          } else if (t01 >= 1 || this.active.remainingSec <= 0) {
            expiredEvent = this.finishActive('expired');
          }
        } else if (this.active.remainingSec <= 0) {
          expiredEvent = this.finishActive('expired');
        } else {
          this.active.progress01 = clamp(
            1 - this.active.remainingSec / Math.max(1, this.active.durationSec),
            0,
            1
          );
        }
      }
    }

    return {
      activeEvent: this.active ? { ...this.active } : null,
      startedPreview,
      activatedEvent,
      completedEvent,
      expiredEvent,
      spawnBlackboxAt,
      spawnConvoyLootAt,
      lockdownDistrictId: this.getLockdownDistrictId(),
      vipUnlockedVaultId: this.getVipUnlockedVaultId(),
      spawnLockdownEmergencyPad,
    };
  }

  private finishActive(phase: 'completed' | 'expired'): ActiveWorldEvent {
    const done: ActiveWorldEvent = { ...this.active!, phase, remainingSec: 0 };
    if (phase === 'completed') this.completedCount += 1;
    this.active = null;
    this.activeVaultId = null;
    this.activeLandmarkId = null;
    this.convoyHijackSec = 0;
    return done;
  }

  private pickEventKind(
    interactables: readonly ActiveInteractable[],
    rng: () => number
  ): WorldEventKind {
    const hasUnusedVault = interactables.some((it) => it.kind === 'locked_vault' && !it.used);
    const all: WorldEventKind[] = ['supply_convoy', 'blackbox_drop', 'airspace_lockdown'];
    if (hasUnusedVault) all.push('vip_vault_unlock');
    const fresh = all.filter((k) => !this.usedKinds.has(k));
    const pool = fresh.length > 0 ? fresh : all;
    return pool[Math.floor(rng() * pool.length) % pool.length];
  }

  private createEvent(
    kind: WorldEventKind,
    interactables: readonly ActiveInteractable[],
    rng: () => number
  ): ActiveWorldEvent {
    const id = `evt-${this.eventSeq++}-${kind}`;
    this.activeRoute = [];
    this.activeLandmarkId = null;
    this.activeVaultId = null;
    this.convoyTraveledPx = 0;
    this.convoyHijackSec = 0;

    if (kind === 'supply_convoy') {
      const route = CONVOY_ROUTES[Math.floor(rng() * CONVOY_ROUTES.length) % CONVOY_ROUTES.length];
      this.activeRoute = route.points;
      let totalLen = 0;
      for (let i = 0; i < route.points.length - 1; i++) {
        totalLen += Math.hypot(
          route.points[i + 1].x - route.points[i].x,
          route.points[i + 1].y - route.points[i].y
        );
      }
      this.convoyTotalLenPx = Math.max(100, totalLen);
      const start = sampleRoute(route.points, 0);
      const maxHull = this.difficultyId === 'hutong_knife' ? 4 : 6;
      return {
        id,
        kind,
        phase: 'preview',
        titleZh: '装甲补给编队',
        subtitleZh: `${route.nameZh} · 击毁或贴近劫掠掉落大金大红`,
        accentColor: '#F5B82E',
        coord: start.coord,
        targetCoord: { ...route.points[route.points.length - 1] },
        radius: CONVOY_HIJACK_RADIUS,
        remainingSec: PREVIEW_SEC,
        durationSec: Math.min(62, Math.ceil(totalLen / CONVOY_SPEED_PX) + 4),
        progress01: 0,
        headingRad: start.headingRad,
        hull: maxHull,
        maxHull,
        routeCoords: route.points,
      };
    }

    if (kind === 'blackbox_drop') {
      const lmId =
        BLACKBOX_LANDMARKS[Math.floor(rng() * BLACKBOX_LANDMARKS.length) % BLACKBOX_LANDMARKS.length];
      const lm = LANDMARK_BY_ID[lmId];
      this.activeLandmarkId = lmId;
      return {
        id,
        kind,
        phase: 'preview',
        titleZh: '黑匣子加密空投',
        subtitleZh: `${lm?.nameZh ?? '中环'}即将空投绝密箱，附近敌机同步争夺`,
        accentColor: '#FF4655',
        coord: lm ? { ...lm.coord } : { x: 7284, y: 9759 },
        radius: 135,
        remainingSec: PREVIEW_SEC,
        durationSec: 50,
        progress01: 0,
      };
    }

    if (kind === 'vip_vault_unlock') {
      const vaults = interactables.filter((it) => it.kind === 'locked_vault' && !it.used);
      const pick = vaults.length > 0 ? vaults[Math.floor(rng() * vaults.length) % vaults.length] : null;
      this.activeVaultId = pick?.id ?? null;
      return {
        id,
        kind,
        phase: 'preview',
        titleZh: '密库临时解封',
        subtitleZh: `${pick?.nameZh ?? '红墙核心金库'}即将免密钥开放 45 秒`,
        accentColor: '#38E8D8',
        coord: pick ? { ...pick.coord } : { x: 7283, y: 10427 },
        districtId: pick?.districtId ?? 'forbidden_citadel',
        radius: 110,
        remainingSec: PREVIEW_SEC,
        durationSec: 45,
        progress01: 0,
      };
    }

    // airspace_lockdown
    const distId =
      LOCKDOWN_DISTRICTS[Math.floor(rng() * LOCKDOWN_DISTRICTS.length) % LOCKDOWN_DISTRICTS.length];
    const dist = EXPEDITION_DISTRICT_BY_ID[distId];
    const emergencyCoord: WorldCoord = {
      x: dist.center.x + (distId === 'cbd_canyon' ? -380 : 380),
      y: dist.center.y - 260,
    };
    return {
      id,
      kind: 'airspace_lockdown',
      phase: 'preview',
      titleZh: `空域封锁 · ${dist.shortNameZh}`,
      subtitleZh: '区域撤离暂闭，外围临时开放应急快撤点',
      accentColor: '#FF6B4A',
      coord: { ...dist.center },
      targetCoord: emergencyCoord,
      districtId: distId,
      radius: dist.radius + 45,
      remainingSec: PREVIEW_SEC,
      durationSec: 40,
      progress01: 0,
    };
  }

  private rollConvoyRewards(rng: () => number): string[] {
    const golds = LOOT_BY_RARITY.gold;
    const reds = LOOT_BY_RARITY.red;
    const out: string[] = [];
    if (golds.length > 0) {
      out.push(golds[Math.floor(rng() * golds.length) % golds.length].id);
    }
    const redChance =
      this.difficultyId === 'blackout_apex'
        ? 0.85
        : this.difficultyId === 'classified_beijing'
          ? 0.65
          : this.difficultyId === 'ring_expedition'
            ? 0.4
            : 0.22;
    if (reds.length > 0 && rng() < redChance) {
      out.push(reds[Math.floor(rng() * reds.length) % reds.length].id);
    } else if (golds.length > 1) {
      out.push(golds[Math.floor(rng() * golds.length) % golds.length].id);
    }
    return out;
  }
}
