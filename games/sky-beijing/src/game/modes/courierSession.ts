/**
 * Mode 4 Plugin: 京城专送 (`courier`).
 * Wires CourierOrderBoard, CourierCargoPack, load-coupled flight physics,
 * altitude/weather cargo condition, 5 supply depots, 4 aircraft active-skill synergies,
 * slow-mo tactical drawer (0.22x), and shift settlement.
 */

import { soundEngine } from '../../audio/soundEngine';
import {
  COURIER_SHIFT_BY_ID,
  COURIER_SUPPLY_DEPOTS,
  getCourierSpecForAircraft,
} from '../../data/courierCatalog';
import type { TelegraphScheduleEntry } from '../../data/entities';
import {
  CARGO_TRAIT_META,
  type AircraftId,
  type CourierActiveCapture,
  type CourierActiveDepot,
  type CourierDeliveryToast,
  type CourierHudState,
  type CourierLoadoutConfig,
  type CourierOrder,
  type CourierProfile,
  type CourierRigId,
  type CourierShiftId,
  type CourierShiftSettlement,
  type FlightPostcardData,
  type ResolvedAircraftBuild,
  type RunStageInfo,
  type UpgradeEffects,
  type WorldCoord,
} from '../../types';
import {
  applyCargoLoadStatusEffects, applySkillConditionRestore, buildCourierAlerts, buildCourierMarkers,
  computeLoadPhysicsPenalties, computeOrderPayout, resolveAircraftSynergy, stepOrderCondition,
  type AircraftSynergyState, type CargoLoadPenalties,
} from '../courier/cargoPhysics';
import { CourierCargoPack } from '../courier/cargoPack';
import { CourierOrderBoard } from '../courier/orderBoard';
import {
  buildCourierSummaryModel, computeCourierShiftSettlement, createDefaultCourierProfile,
  resolveEquippedRigBonuses, sanitizeCourierLoadout, type ResolvedRigBonuses,
} from '../courierCareer';
import type { FlightState, FlightStepEvents } from '../physics';
import { shiftWeatherPhase } from '../runArc';
import type { WorldEvent } from '../worldSpawner';
import type {
  ModeAction, ModeActionContext, ModeMarker, ModeRules, ModeSession,
  ModeSimulationHost, ModeSummaryModel,
} from './types';

const LOW_ALT_CAPTURE_MAX = 0.34;
const PICKUP_BASE_RADIUS = 64;
const DROPOFF_BASE_RADIUS = 68;
const PICKUP_HOVER_SEC = 0.85;
const PICKUP_ULTRA_LOW_SEC = 0.45;
const DROPOFF_HOVER_SEC = 0.65;
const DEPOT_BASE_COOLDOWN = 25;
const SLA_FORFEIT_GRACE_SEC = -30;

const fmtYuan = (n: number): string => `¥${Math.max(0, Math.round(n)).toLocaleString()}`;
const clampRating = (v: number): number => Math.round(Math.max(1.0, Math.min(5.0, v)) * 100) / 100;

export class CourierSession implements ModeSession {
  readonly mode = 'courier' as const;
  readonly rules: ModeRules;
  readonly dailySeed: string | null = null;
  readonly aircraftId: AircraftId;
  readonly shiftId: CourierShiftId;
  readonly equippedRigs: CourierRigId[];

  private readonly startProfile: CourierProfile;
  private readonly bonuses: ResolvedRigBonuses;
  private readonly resolvedBuild?: ResolvedAircraftBuild;
  private readonly maxConcurrentOrders: number;

  pack!: CourierCargoPack;
  board!: CourierOrderBoard;
  private depots: CourierActiveDepot[] = [];

  private drawerOpen = false;
  private surgeMult = 1.0;
  private rushActive = false;
  private earnings = 0;
  private shiftRating = 5.0;
  private deliveredCount = 0;
  private onTimeCount = 0;
  private perfectCount = 0;
  private failedCount = 0;
  private chainCount = 0;
  private maxChain = 0;
  private weatherStageIdx = 0;
  private prevHull = -1;
  private prevSkillActive = false;
  private activeCapture: CourierActiveCapture | null = null;
  private captureTargetId: string | null = null;
  private captureProgressSec = 0;
  private lastDelivery: CourierDeliveryToast | null = null;
  private feedbackNotice: string | null = null;
  private feedbackNoticeTimer = 0;
  private skillSynergyActiveNameZh: string | null = null;
  private lastPenalties: CargoLoadPenalties = {
    loadRatio: 0, speedDelta: 0, turnDelta: 0, climbDelta: 0, boostDrainDelta: 0, heavyDiveSpeedBonus: 0,
  };
  private settlement: CourierShiftSettlement | null = null;

  constructor(
    rules: ModeRules,
    aircraftId: AircraftId = 'swallow-kite',
    courierConfig?: CourierLoadoutConfig,
    courierProfile?: CourierProfile,
    resolvedBuild?: ResolvedAircraftBuild
  ) {
    this.rules = rules;
    this.aircraftId = aircraftId;
    this.resolvedBuild = resolvedBuild;
    this.startProfile = courierProfile ?? createDefaultCourierProfile();
    const loadout = sanitizeCourierLoadout(this.startProfile, courierConfig);
    this.shiftId = loadout.shiftId;
    this.equippedRigs = loadout.equippedRigs;
    if (resolvedBuild) {
      const c = resolvedBuild.courier;
      this.bonuses = {
        colsAdd: 0, rowsAdd: 0, maxWeightAdd: 0, insulatedConvert: 0, paddedConvert: 0,
        thermoDecayMult: c.thermoDecayMult, fragileShockMult: c.fragileShockMult,
        dragMitigation: c.dragMitigation, extraMaxOrders: c.extraMaxOrders,
        chainBonusCap: c.chainBonusCap, captureRadiusMult: c.captureRadiusMult,
        captureSpeedMult: c.captureSpeedMult, depotCooldownMult: c.depotCooldownMult,
      };
    } else {
      this.bonuses = resolveEquippedRigBonuses(this.startProfile, this.equippedRigs);
    }
    this.maxConcurrentOrders = 4 + this.bonuses.extraMaxOrders;
  }

  init(host: ModeSimulationHost, startCoord: WorldCoord, _mods: UpgradeEffects): void {
    const shift = COURIER_SHIFT_BY_ID[this.shiftId];
    host.clockSec = shift.durationSec;
    host.setWeatherManual(shift.weatherSequence[0]);

    const cBuild = this.resolvedBuild?.courier;
    const baseSpec = getCourierSpecForAircraft(this.aircraftId);
    const packSpec = cBuild
      ? { ...baseSpec, cols: cBuild.cols, rows: cBuild.rows, maxWeightKg: cBuild.maxWeightKg, insulatedSlots: cBuild.insulatedSlots, paddedSlots: cBuild.paddedSlots }
      : baseSpec;
    this.pack = new CourierCargoPack(packSpec, this.bonuses);
    this.board = new CourierOrderBoard(this.shiftId, () => host.nextRandom());
    this.surgeMult = shift.baseSurge;
    this.rushActive = false;
    this.board.initPool(startCoord, -Math.PI * 0.5, this.surgeMult);

    const depotCdMax = Math.round(DEPOT_BASE_COOLDOWN * this.bonuses.depotCooldownMult * 10) / 10;
    this.depots = COURIER_SUPPLY_DEPOTS
      .filter((d) => !d.outerOnly || this.shiftId === 'storm_greater')
      .map((d) => ({
        id: d.id, nameZh: d.nameZh, landmarkId: d.landmarkId, coord: { ...d.coord },
        radius: d.radius, cooldownRemainingSec: 0, cooldownMaxSec: depotCdMax,
        isReady: true, hoverProgress01: 0,
      }));

    this.drawerOpen = false; this.earnings = 0; this.shiftRating = 5.0;
    this.deliveredCount = 0; this.onTimeCount = 0; this.perfectCount = 0; this.failedCount = 0;
    this.chainCount = 0; this.maxChain = 0; this.weatherStageIdx = 0; this.prevHull = -1;
    this.prevSkillActive = false; this.resetCapture(); this.lastDelivery = null;
    this.feedbackNotice = null; this.feedbackNoticeTimer = 0; this.skillSynergyActiveNameZh = null;
    this.settlement = null;
    this.lastPenalties = computeLoadPhysicsPenalties(0, this.pack.maxWeightKg, this.bonuses.dragMitigation);
    host.stage = this.getStageInfo(host);
  }

  getTimeScaleOverride(): number { return this.drawerOpen ? 0 : 1.0; }

  update(
    dt: number,
    host: ModeSimulationHost,
    flight: FlightState,
    flightEvents: FlightStepEvents,
    _mods: UpgradeEffects,
    _collectedStacks: ReadonlyMap<string, number>,
    events: WorldEvent[]
  ): void {
    if (this.drawerOpen) {
      flight.timeScale = 0;
      return;
    }

    if (this.feedbackNoticeTimer > 0 && (this.feedbackNoticeTimer -= dt) <= 0) {
      this.feedbackNotice = null;
    }

    const simStep = dt * flight.timeScale;
    const playerCoord = { x: flight.x, y: flight.y };
    const hullHit = this.prevHull >= 0 && flight.hull < this.prevHull;
    this.prevHull = flight.hull;

    const skillActive = flight.skill.isActive;
    const skillEdge = skillActive && !this.prevSkillActive;
    this.prevSkillActive = skillActive;
    const syn = resolveAircraftSynergy(flight.aircraftId, skillActive);
    this.skillSynergyActiveNameZh = syn.activeNameZh;
    if (skillEdge && applySkillConditionRestore(this.board.activeOrders, syn) > 0) {
      this.setNotice(`${syn.activeNameZh ?? '专送技'} · 在途品相已稳固`);
    }

    this.stepShiftSchedule(host, playerCoord, events);

    const carriedKg = this.pack.getCarriedWeightKg(this.board.ordersById);
    this.lastPenalties = syn.ignoreLoadPenalty
      ? { loadRatio: Math.min(1.35, carriedKg / Math.max(1, this.pack.maxWeightKg)), speedDelta: 0, turnDelta: 0, climbDelta: 0, boostDrainDelta: 0, heavyDiveSpeedBonus: 0 }
      : computeLoadPhysicsPenalties(carriedKg, this.pack.maxWeightKg, this.bonuses.dragMitigation);
    if (!syn.ignoreLoadPenalty) applyCargoLoadStatusEffects(flight, this.lastPenalties);

    this.stepActiveOrders(simStep, host, flight, flightEvents, hullHit, syn, events);
    this.board.tickPool(simStep, playerCoord, flight.heading, this.surgeMult);
    this.stepDepotsAndCaptures(simStep, host, flight, syn, events);

    host.score = this.earnings;
    host.deliveries = this.deliveredCount;
    host.combo = this.chainCount;
    host.maxCombo = Math.max(host.maxCombo, this.maxChain);
    host.stage = this.getStageInfo(host);
  }

  onAction(action: ModeAction, ctx: ModeActionContext): boolean {
    const pos = { x: ctx.flight.x, y: ctx.flight.y };
    switch (action.type) {
      case 'courier_toggle_drawer':
        this.drawerOpen = action.open !== undefined ? action.open : !this.drawerOpen;
        ctx.flight.timeScale = this.drawerOpen ? 0 : 1.0;
        return true;
      case 'courier_accept_order': {
        const res = this.board.acceptOrder(action.orderId, this.maxConcurrentOrders, pos, ctx.flight.heading, this.surgeMult);
        if (!res.ok || !res.order) {
          if (res.reason) this.setNotice(res.reason);
          return false;
        }
        this.setNotice(`已接单 · ${res.order.cargoNameZh}`);
        soundEngine.playSfx('courier_accept');
        ctx.recordDiagnostic('courier.accept', res.order.id);
        return true;
      }
      case 'courier_cancel_order': {
        const removed = this.board.completeOrRemoveOrder(action.orderId, 'abandoned');
        if (!removed) return false;
        this.pack.removeOrder(action.orderId);
        this.failedCount += 1;
        this.chainCount = 0;
        this.shiftRating = clampRating(this.shiftRating - 0.45);
        this.setNotice(`已弃单 · ${removed.cargoNameZh} (-0.45★)`);
        return true;
      }
      case 'courier_reorder_waypoint':
        return this.board.reorderWaypoint(action.waypointId, action.direction);
      case 'courier_auto_route': {
        const ok = this.board.smartSortWaypoints(pos, ctx.flight.heading);
        if (ok) this.setNotice('已按顺路与时限重排航线');
        return ok;
      }
      case 'courier_move_parcel':
        return this.pack.moveParcel(action.orderId, action.col, action.row, action.rotated);
      case 'courier_rotate_parcel':
        return this.pack.rotateParcel(action.orderId);
      case 'courier_auto_pack': {
        const ok = this.pack.autoPack(this.board.ordersById);
        if (ok) this.setNotice('智能理货完成');
        return ok;
      }
      default:
        return false;
    }
  }

  getStageInfo(_host: ModeSimulationHost): RunStageInfo {
    const shift = COURIER_SHIFT_BY_ID[this.shiftId];
    return {
      act: this.rushActive ? 2 : 1,
      titleZh: shift.nameZh, titleEn: shift.nameZh,
      subtitleZh: `已送 ${this.deliveredCount}/${shift.targetOrders} 单 · ${fmtYuan(this.earnings)}`,
      mechanicTagZh: this.rushActive ? `高峰 ${this.surgeMult.toFixed(2)}×` : shift.badgeZh,
      stageStopsDone: this.deliveredCount, stageStopsTarget: shift.targetOrders,
      totalStopsDone: this.deliveredCount, victoryTargetStops: shift.targetOrders,
      endlessOverdrive: false,
      threatLevel: this.shiftId === 'storm_greater' ? 1.55 : this.shiftId === 'noon_ring' ? 1.2 : 0.9,
      accentColor: shift.accentColor,
    };
  }

  getTelegraphSchedule(): readonly TelegraphScheduleEntry[] {
    if (this.shiftId === 'morning_core') return [{ kind: 'crosswind_gust', intervalSec: 22, minDurationSec: 70 }];
    if (this.shiftId === 'noon_ring') return [{ kind: 'crosswind_gust', intervalSec: 15, minDurationSec: 45 }];
    return this.rules.spawnProfile.telegraphs;
  }

  getPrimaryNavTarget(coord: WorldCoord): WorldCoord | null {
    if (this.board.waypoints.length > 0) return this.board.waypoints[0].coord;
    return this.board.getRecommendedOrder()?.pickupCoord ?? this.depots[0]?.coord ?? coord;
  }

  getMarkers(_playerCoord: WorldCoord): ModeMarker[] {
    return buildCourierMarkers(this.board.waypoints, this.depots, PICKUP_BASE_RADIUS, DROPOFF_BASE_RADIUS);
  }

  getCourierState(playerCoord: WorldCoord): CourierHudState {
    const shift = COURIER_SHIFT_BY_ID[this.shiftId];
    const rec = this.board.getRecommendedOrder();
    return {
      shiftId: this.shiftId, shiftNameZh: shift.nameZh, shiftBadgeZh: shift.badgeZh,
      equippedRigs: [...this.equippedRigs], surgeMult: this.surgeMult, rushActive: this.rushActive,
      rushStartsInSec: this.rushActive ? 0 : Math.max(0, Math.round(shift.rushStartSec)),
      deliveredCount: this.deliveredCount, targetOrders: shift.targetOrders,
      targetEarnings: shift.targetEarnings, earnings: this.earnings,
      shiftRating: Math.round(this.shiftRating * 10) / 10, chainCount: this.chainCount,
      maxChain: this.maxChain, maxConcurrentOrders: this.maxConcurrentOrders,
      activeOrderCount: this.board.activeOrders.length, drawerOpen: this.drawerOpen,
      pack: this.pack.getSummary(this.board.ordersById, this.lastPenalties),
      availableOrders: this.board.availableOrders.map((o) => ({ ...o })),
      activeOrders: this.board.activeOrders.map((o) => ({ ...o })),
      recommendedOrder: rec ? { ...rec } : null,
      waypoints: this.board.waypoints.map((w) => ({ ...w })),
      routePreviewCoords: this.board.getRoutePreviewCoords(playerCoord),
      depots: this.depots.map((d) => ({ ...d })),
      activeCapture: this.activeCapture ? { ...this.activeCapture } : null,
      activeAlerts: buildCourierAlerts(this.board.activeOrders),
      lastDelivery: this.lastDelivery ? { ...this.lastDelivery } : null,
      feedbackNotice: this.feedbackNotice,
      skillSynergyActiveNameZh: this.skillSynergyActiveNameZh,
      settlement: this.settlement ? { ...this.settlement } : null,
    };
  }

  getCourierSettlement(): CourierShiftSettlement | null { return this.settlement; }
  onFinishEarly(host: ModeSimulationHost): void { host.outcome = 'manual_finish'; this.finalize(host, 'manual_finish'); }
  onHullDestroyed(host: ModeSimulationHost): void { this.finalize(host, 'hull_destroyed'); }

  onClockExpired(host: ModeSimulationHost, flight: FlightState, events: WorldEvent[]): void {
    const shift = COURIER_SHIFT_BY_ID[this.shiftId];
    const passed = this.deliveredCount >= shift.targetOrders && this.shiftRating >= 3.0;
    host.outcome = passed ? 'courier_shift_complete' : 'clock_expired';
    this.finalize(host, passed ? 'shift_complete' : 'clock_expired');
    events.push({
      kind: 'courier_shift_done', x: flight.x, y: flight.y, soundEvent: 'courier_shift_done',
      text: passed ? '班次达标收工' : '班次时间结束', color: passed ? '#4CD98A' : '#F5B82E',
    });
  }

  buildSummaryModel(data: FlightPostcardData): ModeSummaryModel {
    const s = this.settlement ?? this.buildSettlement('manual_finish');
    return buildCourierSummaryModel(s, data);
  }

  debugAcceptTopOrder(flight: FlightState): CourierOrder | null {
    return this.board.acceptOrder(undefined, this.maxConcurrentOrders, { x: flight.x, y: flight.y }, flight.heading, this.surgeMult).order;
  }

  debugCompleteNextWaypoint(host: ModeSimulationHost, flight: FlightState, events: WorldEvent[] = []): boolean {
    const wp = this.board.waypoints[0];
    const ord = wp ? this.board.ordersById.get(wp.orderId) : null;
    if (!wp || !ord) return false;
    if (wp.kind === 'pickup') {
      if (!this.pack.placeOrder(ord)) return false;
      this.board.markPickedUp(ord.id);
      return true;
    }
    this.completeDelivery(ord, host, events);
    host.score = this.earnings;
    host.deliveries = this.deliveredCount;
    return true;
  }

  debugTriggerRushWave(host: ModeSimulationHost): void {
    const shift = COURIER_SHIFT_BY_ID[this.shiftId];
    this.rushActive = true;
    this.surgeMult = shift.rushSurge;
    host.pushBanner('phase', '高峰爆单浪潮', '', `全城运价 ×${this.surgeMult.toFixed(2)}`, '', '#F5B82E');
  }

  debugFinishShift(host: ModeSimulationHost): void {
    const shift = COURIER_SHIFT_BY_ID[this.shiftId];
    const passed = this.deliveredCount >= shift.targetOrders && this.shiftRating >= 3.0;
    host.outcome = passed ? 'courier_shift_complete' : 'clock_expired';
    this.finalize(host, passed ? 'shift_complete' : 'clock_expired');
  }

  private stepShiftSchedule(host: ModeSimulationHost, pos: WorldCoord, events: WorldEvent[]): void {
    const shift = COURIER_SHIFT_BY_ID[this.shiftId];
    if (!this.rushActive && host.durationSec >= shift.rushStartSec) {
      this.rushActive = true;
      this.surgeMult = shift.rushSurge;
      host.pushBanner('phase', '高峰爆单浪潮', '', `全城运价 ×${this.surgeMult.toFixed(2)}`, '', '#F5B82E');
    }
    const seq = shift.weatherSequence;
    if (seq.length > 1) {
      const targetIdx = Math.min(seq.length - 1, Math.floor((host.durationSec / shift.durationSec) * seq.length));
      if (targetIdx > this.weatherStageIdx) {
        this.weatherStageIdx = targetIdx;
        shiftWeatherPhase(this.rules.autoWeather, host.weather, seq[targetIdx], pos, events);
      }
    }
  }

  private stepActiveOrders(
    simStep: number, host: ModeSimulationHost, flight: FlightState, fe: FlightStepEvents,
    hullHit: boolean, syn: AircraftSynergyState, events: WorldEvent[]
  ): void {
    const strongCrosswind = Math.hypot(host.weather.windX, host.weather.windY) >= 24;
    for (let i = this.board.activeOrders.length - 1; i >= 0; i--) {
      const ord = this.board.activeOrders[i];
      if (!syn.freezeThermalAndSla) ord.slaRemainingSec -= simStep;
      if (ord.status === 'picked_up') {
        stepOrderCondition({
          order: ord, dt: simStep, altitudeTier: flight.altitudeTier, weatherPhase: host.weather.nextPhase,
          inThermal: flight.inThermal, skimmingWater: flight.skimmingWater, gForce: flight.gForce,
          strongCrosswind, powerDiveImpact: fe.powerDiveImpact, hullHit, aircraftId: flight.aircraftId,
          slotCoverage01: this.pack.getSlotCoverage01(ord.id, ord.trait),
          rigThermoMult: this.bonuses.thermoDecayMult, rigFragileMult: this.bonuses.fragileShockMult,
          freezeThermalAndSla: syn.freezeThermalAndSla, fragileImmune: syn.fragileImmune,
          hotFurnaceRate: syn.hotFurnaceRate,
        });
      }
      if (!ord.warned && (ord.condition01 < 0.3 || ord.slaRemainingSec < 12)) {
        ord.warned = true;
        events.push({
          kind: 'courier_warn', x: flight.x, y: flight.y, soundEvent: 'courier_warn',
          text: CARGO_TRAIT_META[ord.trait].alertHintZh, color: CARGO_TRAIT_META[ord.trait].color,
        });
      }
      if (ord.slaRemainingSec <= SLA_FORFEIT_GRACE_SEC) {
        this.pack.removeOrder(ord.id);
        this.board.completeOrRemoveOrder(ord.id, 'expired');
        this.failedCount += 1;
        this.chainCount = 0;
        this.shiftRating = clampRating(this.shiftRating - 0.6);
        this.setNotice(`${ord.cargoNameZh} 超时退单 -0.6★`);
        host.pushBanner('warning', '订单超时退单', '', `${ord.cargoNameZh} · -0.6★`, '', '#FF4655');
        events.push({ kind: 'courier_warn', x: flight.x, y: flight.y, soundEvent: 'courier_warn', color: '#FF4655' });
      }
    }
  }

  private stepDepotsAndCaptures(
    simStep: number, host: ModeSimulationHost, flight: FlightState, syn: AircraftSynergyState, events: WorldEvent[]
  ): void {
    const radMult = this.bonuses.captureRadiusMult * syn.captureRadiusMult;
    const speedMult = this.bonuses.captureSpeedMult;
    const instantCapture = syn.instantCapture;
    for (const d of this.depots) {
      if (d.cooldownRemainingSec > 0) {
        d.cooldownRemainingSec = Math.max(0, d.cooldownRemainingSec - simStep);
        d.isReady = d.cooldownRemainingSec <= 0;
      }
      d.hoverProgress01 = 0;
    }
    if (flight.altitude01 > LOW_ALT_CAPTURE_MAX) {
      this.resetCapture();
      return;
    }

    let hitWp: (typeof this.board.waypoints)[number] | null = null;
    let hitDistSq = Infinity;
    for (const wp of this.board.waypoints) {
      const ord = this.board.ordersById.get(wp.orderId);
      if (!ord) continue;
      if ((wp.kind === 'pickup' && ord.status !== 'accepted') || (wp.kind === 'dropoff' && ord.status !== 'picked_up')) continue;
      const r = (wp.kind === 'pickup' ? PICKUP_BASE_RADIUS : DROPOFF_BASE_RADIUS) * radMult;
      const dSq = (flight.x - wp.coord.x) ** 2 + (flight.y - wp.coord.y) ** 2;
      if (dSq <= r * r && dSq < hitDistSq) { hitDistSq = dSq; hitWp = wp; }
    }

    if (hitWp) {
      const ord = this.board.ordersById.get(hitWp.orderId)!;
      if (hitWp.kind === 'pickup') {
        const fit = this.pack.canFitOrder(ord, this.board.ordersById);
        if (!fit.ok) {
          this.activeCapture = { kind: 'pickup', targetId: hitWp.id, nameZh: hitWp.nameZh, progress01: 0, blockedReason: fit.reason };
          this.setNotice(fit.reason ?? '货箱空间不足，按 Tab 理货');
          return;
        }
        const reqSec = instantCapture ? 0 : flight.altitudeTier === 'ultra_low' ? PICKUP_ULTRA_LOW_SEC : PICKUP_HOVER_SEC;
        if (this.advanceCapture(hitWp.id, simStep * speedMult, reqSec)) {
          this.pack.placeOrder(ord);
          this.board.markPickedUp(ord.id);
          this.activeCapture = null;
          this.setNotice(`已装仓 · ${ord.cargoNameZh}`);
          events.push({
            kind: 'courier_pickup', x: hitWp.coord.x, y: hitWp.coord.y, soundEvent: 'courier_pickup',
            text: `取件 · ${ord.cargoNameZh}`, color: '#F5B82E',
            vfxEvent: { kind: 'courier_pickup_burst', x: hitWp.coord.x, y: hitWp.coord.y, color: '#F5B82E', radius: 64 },
          });
        } else {
          this.activeCapture = { kind: 'pickup', targetId: hitWp.id, nameZh: hitWp.nameZh, progress01: Math.min(1, this.captureProgressSec / Math.max(0.01, reqSec)), blockedReason: null };
        }
        return;
      }

      const reqSec = instantCapture || flight.altitudeTier === 'ultra_low' ? 0 : DROPOFF_HOVER_SEC;
      if (this.advanceCapture(hitWp.id, simStep * speedMult, reqSec)) {
        this.activeCapture = null;
        this.completeDelivery(ord, host, events);
      } else {
        this.activeCapture = { kind: 'dropoff', targetId: hitWp.id, nameZh: hitWp.nameZh, progress01: Math.min(1, this.captureProgressSec / Math.max(0.01, reqSec)), blockedReason: null };
      }
      return;
    }

    for (const d of this.depots) {
      if (!d.isReady) continue;
      const r = d.radius * radMult;
      if ((flight.x - d.coord.x) ** 2 + (flight.y - d.coord.y) ** 2 > r * r) continue;
      const reqSec = instantCapture ? 0 : 0.9;
      if (this.advanceCapture(d.id, simStep * speedMult, reqSec)) {
        d.cooldownRemainingSec = d.cooldownMaxSec;
        d.isReady = false;
        this.activeCapture = null;
        flight.boost = Math.min(flight.boostMax, flight.boost + flight.boostMax * 0.4);
        flight.hull = Math.min(flight.maxHull, flight.hull + 1);
        for (const ord of this.board.activeOrders) {
          if (ord.status === 'picked_up' && (ord.trait === 'hot' || ord.trait === 'cold')) {
            ord.condition01 = Math.min(1, ord.condition01 + 0.25);
          }
        }
        this.board.spawnDepotOffers(d.coord, flight.heading, this.surgeMult, 2);
        this.setNotice(`${d.nameZh} · 补能回温并刷新 2 单`);
        host.pushBanner('objective', `${d.nameZh} 补给完成`, '', '气流 +40% · 耐久 +1 · 温控 +25%', '', '#38C8FF');
        events.push({
          kind: 'courier_depot', x: d.coord.x, y: d.coord.y, soundEvent: 'courier_depot',
          text: `${d.nameZh} 补给`, color: '#38C8FF',
          vfxEvent: { kind: 'courier_depot_burst', x: d.coord.x, y: d.coord.y, color: '#38C8FF', radius: 74 },
        });
      } else {
        const prog = Math.min(1, this.captureProgressSec / Math.max(0.01, reqSec));
        d.hoverProgress01 = prog;
        this.activeCapture = { kind: 'depot', targetId: d.id, nameZh: d.nameZh, progress01: prog, blockedReason: null };
      }
      return;
    }
    this.resetCapture();
  }

  private resetCapture(): void {
    this.activeCapture = null;
    this.captureTargetId = null;
    this.captureProgressSec = 0;
  }

  private advanceCapture(targetId: string, delta: number, reqSec: number): boolean {
    if (reqSec <= 0) { this.resetCapture(); return true; }
    if (this.captureTargetId !== targetId) { this.captureTargetId = targetId; this.captureProgressSec = 0; }
    this.captureProgressSec += delta;
    if (this.captureProgressSec >= reqSec) { this.resetCapture(); return true; }
    return false;
  }

  private completeDelivery(ord: CourierOrder, host: ModeSimulationHost, events: WorldEvent[]): void {
    const res = computeOrderPayout(ord, this.chainCount, this.bonuses.chainBonusCap);
    this.pack.removeOrder(ord.id);
    this.board.completeOrRemoveOrder(ord.id, 'delivered');
    this.earnings += res.payout;
    this.deliveredCount += 1;
    if (res.onTime) { this.onTimeCount += 1; this.chainCount += 1; this.maxChain = Math.max(this.maxChain, this.chainCount); }
    else this.chainCount = 0;
    if (res.perfectCondition) this.perfectCount += 1;
    this.shiftRating = clampRating(this.shiftRating + res.ratingDelta);
    this.lastDelivery = {
      orderId: ord.id, cargoNameZh: ord.cargoNameZh, payout: res.payout, ratingDelta: res.ratingDelta,
      onTime: res.onTime, perfectCondition: res.perfectCondition, chainCount: this.chainCount, atSec: host.durationSec,
    };
    events.push({
      kind: 'courier_dropoff', x: ord.dropoffCoord.x, y: ord.dropoffCoord.y, scoreDelta: res.payout,
      soundEvent: 'courier_dropoff', text: `送达 +${fmtYuan(res.payout)}`,
      subtext: `${ord.cargoNameZh}${res.perfectCondition ? ' · 完好' : ''}`, color: '#4CD98A',
      vfxEvent: { kind: 'courier_dropoff_burst', x: ord.dropoffCoord.x, y: ord.dropoffCoord.y, color: '#4CD98A', radius: 72 },
    });
  }

  private buildSettlement(reason: CourierShiftSettlement['reason']): CourierShiftSettlement {
    return computeCourierShiftSettlement({
      shiftId: this.shiftId, reason, startProfile: this.startProfile, equippedRigs: this.equippedRigs,
      deliveredCount: this.deliveredCount, failedCount: this.failedCount,
      onTimeCount: this.onTimeCount, perfectCount: this.perfectCount,
      maxChain: this.maxChain, earnings: this.earnings, shiftRating: this.shiftRating,
    });
  }

  private finalize(host: ModeSimulationHost, reason: CourierShiftSettlement['reason']): void {
    this.drawerOpen = false;
    this.settlement = this.buildSettlement(reason);
    host.score = this.settlement.totalPayout;
  }

  private setNotice(msg: string): void {
    this.feedbackNotice = msg;
    this.feedbackNoticeTimer = 2.8;
  }
}
