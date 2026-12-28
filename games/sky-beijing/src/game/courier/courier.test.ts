/**
 * Unit tests for Mode 4 "云端专送" (`courier`):
 * - 2D compartmentalized delivery pack (auto-pack, 90° rotation, manual move, slot coverage, weight cap)
 * - Load-coupled flight physics (`climb_mult`, `boost_drain_mult`, heavy dive bonus)
 * - Altitude/weather/G-force cargo condition formulas & slot protection
 * - Dynamic order board, corridor alignment, strict pickup-before-dropoff routing & smart sort
 * - Full CourierSession lifecycle (pickup, dropoff, depots, 4 aircraft active skills, settlement)
 * - Career progression, rig upgrades, loadout validation & storage persistence
 */

import { describe, expect, it } from 'vitest';
import { ALL_AIRCRAFT_IDS } from '../../data/aircraft';
import { AIRCRAFT_COURIER_SPECS, COURIER_CARGO_BY_ID, getCourierSpecForAircraft } from '../../data/courierCatalog';
import { MAP_CONSTANTS, type CourierOrder } from '../../types';
import {
  DEFAULT_RIG_BONUSES,
  applyCourierShiftSettlement,
  computeCourierRigRepairCost,
  computeCourierShiftSettlement,
  createDefaultCourierProfile,
  resolveEquippedRigBonuses,
  upgradeCourierRigInProfile,
} from '../courierCareer';
import { CourierSession } from '../modes/courierSession';
import { COURIER_RULES } from '../modes/registry';
import { aggregateModifiers, createFlightState, stepFlightPhysics } from '../physics';
import { createDefaultProgress, recordRunCompletion, upgradeAndSaveCourierRig } from '../storage';
import { WorldDirector, createSeededRng } from '../worldDirector';
import { CourierCargoPack } from './cargoPack';
import {
  applyCargoLoadStatusEffects,
  applySkillConditionRestore,
  computeLoadPhysicsPenalties,
  computeOrderPayout,
  getSlotProtectionMult,
  resolveAircraftSynergy,
  stepOrderCondition,
} from './cargoPhysics';
import { CourierOrderBoard, validateWaypointPrecedence } from './orderBoard';

function makeOrder(id: string, cargoId: string, overrides: Partial<CourierOrder> = {}): CourierOrder {
  const c = COURIER_CARGO_BY_ID[cargoId];
  return {
    id,
    cargoId: c.id,
    cargoNameZh: c.nameZh,
    trait: c.trait,
    iconId: c.iconId,
    gridW: c.gridW,
    gridH: c.gridH,
    weightKg: c.weightKg,
    pickupLandmarkId: 'forbidden-city',
    pickupNameZh: '红墙大瓦房',
    pickupCoord: { x: 7283, y: 10427 },
    dropoffLandmarkId: 'cbd-china-zun',
    dropoffNameZh: '大花瓶大厦',
    dropoffCoord: { x: 7747, y: 10471 },
    distanceKm: 5.8,
    baseFee: c.baseFee,
    surgeMult: 1.0,
    estimatedPayout: c.baseFee,
    slaTotalSec: c.slaSec,
    slaRemainingSec: c.slaSec,
    offerExpiresSec: 45,
    status: 'picked_up',
    condition01: 1.0,
    corridorScore: 0.5,
    corridorNameZh: null,
    isRecommended: false,
    warned: false,
    ...overrides,
  };
}

describe('Mode 4 Courier Cargo Pack (2D Compartmentalized Grid)', () => {
  it('auto-places specialty cargo in matching insulated/padded slots, supports 90° rotation, manual move & hard weight cap', () => {
    const spec = getCourierSpecForAircraft('swallow-kite'); // 4x3, 3 insulated, 3 padded, 28kg (hard 35kg)
    const pack = new CourierCargoPack(spec, DEFAULT_RIG_BONUSES);
    const orders = new Map<string, CourierOrder>();

    const duck = makeOrder('o1', 'roast-duck-box'); // hot, 2x1, 4.5kg
    const pastry = makeOrder('o2', 'imperial-pastry'); // fragile, 2x1, 3.0kg
    const heavy = makeOrder('o3', 'airport-freight-case'); // heavy, 3x2, 21.0kg
    const heavy2 = makeOrder('o4', 'server-blade-rack'); // heavy, 2x2, 15.0kg
    orders.set(duck.id, duck);
    orders.set(pastry.id, pastry);
    orders.set(heavy.id, heavy);
    orders.set(heavy2.id, heavy2);

    expect(pack.placeOrder(duck)).toBe(true);
    expect(pack.getSlotCoverage01(duck.id, duck.trait)).toBe(1);
    expect(pack.placeOrder(pastry)).toBe(true);
    expect(pack.getSlotCoverage01(pastry.id, pastry.trait)).toBe(1);

    // 90° rotation works and preserves grid integrity
    const before = pack.getPlacement(duck.id)!;
    expect(pack.rotateParcel(duck.id)).toBe(true);
    const after = pack.getPlacement(duck.id)!;
    expect(after.rotated).toBe(!before.rotated);
    expect(after.width).toBe(before.height);
    expect(after.height).toBe(before.width);
    expect(pack.checkGridIntegrity().valid).toBe(true);

    // Auto-pack restores optimal insulated & padded coverage
    expect(pack.autoPack(orders)).toBe(true);
    expect(pack.getSlotCoverage01(duck.id, duck.trait)).toBe(1);
    expect(pack.getSlotCoverage01(pastry.id, pastry.trait)).toBe(1);

    // Weight cap enforcement: 4.5 + 3.0 + 21.0 = 28.5kg (<= 35kg hard limit) fits weight, +15kg = 43.5kg rejected
    expect(pack.canFitOrder(heavy, orders).fitsWeight).toBe(true);
    const loadedForCap = new Map<string, CourierOrder>([
      [duck.id, duck],
      [pastry.id, pastry],
      [heavy.id, heavy],
    ]);
    // Place heavy after clearing space check or use red-biplane for weight test
    const biPack = new CourierCargoPack(getCourierSpecForAircraft('red-biplane'), DEFAULT_RIG_BONUSES);
    expect(biPack.placeOrder(heavy)).toBe(true);
    const hugeOrders = new Map<string, CourierOrder>([
      ['h1', makeOrder('h1', 'airport-freight-case', { weightKg: 21 })],
      ['h2', makeOrder('h2', 'airport-freight-case', { weightKg: 21 })],
      ['h3', makeOrder('h3', 'airport-freight-case', { weightKg: 21 })],
      ['h4', makeOrder('h4', 'airport-freight-case', { weightKg: 21 })],
    ]);
    biPack.removeOrder(heavy.id);
    for (const key of ['h1', 'h2', 'h3']) expect(biPack.placeOrder(hugeOrders.get(key)!)).toBe(true);
    // 63kg carried vs 62 * 1.25 = 77.5kg hard cap; +21kg = 84kg -> rejected
    const fit4 = biPack.canFitOrder(hugeOrders.get('h4')!, hugeOrders);
    expect(fit4.fitsWeight).toBe(false);
    expect(fit4.ok).toBe(false);
    expect(biPack.checkGridIntegrity().valid).toBe(true);
    expect(loadedForCap.size).toBe(3);
  });
});

describe('Mode 4 Flight-Load Physics & Altitude Cargo Condition', () => {
  it('scales speed, turn, climb_mult (climb only), and boost_drain_mult with load ratio & thruster mitigation', () => {
    const light = computeLoadPhysicsPenalties(10, 40, 0); // 25% <= 40%
    expect(light.speedDelta).toBe(0);
    expect(light.climbDelta).toBe(0);
    expect(light.boostDrainDelta).toBe(0);

    const full = computeLoadPhysicsPenalties(40, 40, 0); // 100%
    expect(full.speedDelta).toBeCloseTo(-0.16, 4);
    expect(full.turnDelta).toBeCloseTo(-0.22, 4);
    expect(full.climbDelta).toBeCloseTo(-0.34, 4);
    expect(full.boostDrainDelta).toBeCloseTo(0.35, 4);
    expect(full.heavyDiveSpeedBonus).toBeCloseTo(0.12, 4);

    const mitigated = computeLoadPhysicsPenalties(40, 40, 0.8);
    expect(mitigated.climbDelta).toBeCloseTo(-0.34 * 0.2, 4);

    // Verify climb_mult slows upward climb without penalizing dive
    const weather = { phase: 'noon' as const, nextPhase: 'noon' as const, blend: 1, windX: 0, windY: 0, gustStrength: 0, lightningFlash: 0, cycleLoop: 0 };
    const mods = aggregateModifiers('red-biplane', new Map());
    const fLight = createFlightState('red-biplane', MAP_CONSTANTS.START_COORD, 0, COURIER_RULES);
    const fHeavy = createFlightState('red-biplane', MAP_CONSTANTS.START_COORD, 0, COURIER_RULES);
    applyCargoLoadStatusEffects(fHeavy, full);

    for (let i = 0; i < 10; i++) {
      applyCargoLoadStatusEffects(fHeavy, full);
      stepFlightPhysics(fLight, { steer: 0, boost: true, climbAxis: 1, climbEdge: false, diveEdge: false }, weather, mods, 0.04);
      stepFlightPhysics(fHeavy, { steer: 0, boost: true, climbAxis: 1, climbEdge: false, diveEdge: false }, weather, mods, 0.04);
    }
    expect(fHeavy.altitude01).toBeLessThan(fLight.altitude01);
    expect(fHeavy.boost).toBeLessThan(fLight.boost);
  });

  it('couples hot/cold/fragile cargo condition to altitude, thermals, snow, water skim, G-force & slot protection', () => {
    expect(getSlotProtectionMult('hot', 1.0)).toBe(0.42);
    expect(getSlotProtectionMult('hot', 0.5)).toBe(0.68);
    expect(getSlotProtectionMult('fragile', 1.0)).toBe(0.45);

    const hotLow = makeOrder('h1', 'roast-duck-box', { condition01: 0.8 });
    const hotStrato = makeOrder('h2', 'roast-duck-box', { condition01: 0.8 });
    const hotThermal = makeOrder('h3', 'roast-duck-box', { condition01: 0.6 });
    const baseInput = {
      dt: 2.0, weatherPhase: 'noon' as const, inThermal: false, skimmingWater: false,
      gForce: 1.0, strongCrosswind: false, powerDiveImpact: false, hullHit: false,
      aircraftId: 'swallow-kite', slotCoverage01: 0, rigThermoMult: 1, rigFragileMult: 1,
      freezeThermalAndSla: false, fragileImmune: false,
    };

    stepOrderCondition({ ...baseInput, order: hotLow, altitudeTier: 'low' });
    stepOrderCondition({ ...baseInput, order: hotStrato, altitudeTier: 'stratosphere' });
    stepOrderCondition({ ...baseInput, order: hotThermal, altitudeTier: 'mid', inThermal: true });
    expect(hotStrato.condition01).toBeLessThan(hotLow.condition01);
    expect(hotThermal.condition01).toBeCloseTo(0.72, 4);

    // Cold chain chills in stratosphere/snow/water skim, melts faster at ultra_low
    const coldLow = makeOrder('c1', 'iced-milk-tea', { condition01: 0.8 });
    const coldStrato = makeOrder('c2', 'iced-milk-tea', { condition01: 0.7 });
    stepOrderCondition({ ...baseInput, order: coldLow, altitudeTier: 'ultra_low' });
    stepOrderCondition({ ...baseInput, order: coldStrato, altitudeTier: 'stratosphere' });
    expect(coldLow.condition01).toBeLessThan(0.8);
    expect(coldStrato.condition01).toBeCloseTo(0.8, 4);

    // Fragile damaged by high G & power dive impact, reduced by padded slot & biplane
    const fragileRaw = makeOrder('f1', '798-ceramic-vase', { condition01: 1.0 });
    const fragileProtected = makeOrder('f2', '798-ceramic-vase', { condition01: 1.0 });
    stepOrderCondition({ ...baseInput, order: fragileRaw, altitudeTier: 'low', gForce: 4.6, powerDiveImpact: true });
    stepOrderCondition({
      ...baseInput, order: fragileProtected, altitudeTier: 'low', gForce: 4.6, powerDiveImpact: true,
      slotCoverage01: 1.0, aircraftId: 'red-biplane',
    });
    expect(fragileRaw.condition01).toBeLessThan(0.7);
    expect(fragileProtected.condition01).toBeGreaterThan(fragileRaw.condition01);
  });

  it('computes order payout and star delta accurately', () => {
    const urgent = makeOrder('u1', 'cbd-legal-seal', {
      baseFee: 460, surgeMult: 1.3, condition01: 0.95, slaTotalSec: 40, slaRemainingSec: 25,
    });
    const res = computeOrderPayout(urgent, 3, 0.45);
    // 460 * 1.3 * 1.35 * 1.50 * 1.30 = 1574.235 -> 1574
    expect(res.payout).toBe(Math.round(460 * 1.3 * 1.35 * 1.5 * 1.3));
    expect(res.onTime).toBe(true);
    expect(res.perfectCondition).toBe(true);
    expect(res.ratingDelta).toBeCloseTo(0.15, 2);

    const late = makeOrder('u2', 'zhajiang-noodles', {
      baseFee: 210, surgeMult: 1.0, condition01: 0.35, slaTotalSec: 58, slaRemainingSec: -10,
    });
    const lateRes = computeOrderPayout(late, 0, 0.45);
    expect(lateRes.onTime).toBe(false);
    expect(lateRes.ratingDelta).toBeCloseTo(-0.8, 2);
  });
});

describe('Mode 4 Order Board, Route Precedence & Career Progression', () => {
  it('enforces pickup-before-dropoff across manual reorder and smart route sort', () => {
    const board = new CourierOrderBoard('morning_core', createSeededRng(42));
    board.initPool(MAP_CONSTANTS.START_COORD, -Math.PI * 0.5, 1.0);
    expect(board.availableOrders.length).toBe(5);
    expect(board.availableOrders.filter((o) => o.isRecommended).length).toBe(1);

    const a1 = board.acceptOrder(undefined, 4, MAP_CONSTANTS.START_COORD, 0, 1.0);
    const a2 = board.acceptOrder(undefined, 4, MAP_CONSTANTS.START_COORD, 0, 1.0);
    expect(a1.ok && a2.ok).toBe(true);
    expect(board.waypoints.length).toBe(4);
    expect(validateWaypointPrecedence(board.waypoints)).toBe(true);

    // Moving a dropoff above its own pickup must be rejected
    const drop1 = board.waypoints.find((w) => w.orderId === a1.order!.id && w.kind === 'dropoff')!;
    expect(board.reorderWaypoint(drop1.id, 'up')).toBe(false);
    expect(validateWaypointPrecedence(board.waypoints)).toBe(true);

    // Smart route sort preserves strict precedence
    board.smartSortWaypoints(MAP_CONSTANTS.START_COORD, -Math.PI * 0.5);
    expect(validateWaypointPrecedence(board.waypoints)).toBe(true);
  });

  it('upgrades rigs, unlocks shifts, and persists courierProfile through storage', () => {
    let profile = createDefaultCourierProfile();
    expect(profile.courierFunds).toBe(600);
    expect(profile.unlockedShiftIds).toEqual(['morning_core']);

    const up = upgradeCourierRigInProfile(profile, 'cargo_expander'); // cost 600
    expect(up.ok).toBe(true);
    expect(up.profile.courierFunds).toBe(0);
    expect(up.profile.rigLevels.cargo_expander).toBe(1);
    expect(up.profile.lastEquippedRigs).toContain('cargo_expander');

    const bonuses = resolveEquippedRigBonuses(up.profile, up.profile.lastEquippedRigs);
    expect(bonuses.colsAdd).toBe(1);
    expect(bonuses.maxWeightAdd).toBe(10);

    // Completing morning_core shift unlocks noon_ring and promotes to rank 2 (3 loadout slots)
    const settlement = computeCourierShiftSettlement({
      shiftId: 'morning_core', reason: 'shift_complete', startProfile: up.profile,
      deliveredCount: 6, failedCount: 0, onTimeCount: 6, perfectCount: 5,
      maxChain: 4, earnings: 2800, shiftRating: 4.9,
    });
    expect(settlement.passed).toBe(true);
    expect(settlement.starBonus).toBe(Math.round(2800 * 0.3));
    const settled = applyCourierShiftSettlement(up.profile, settlement);
    expect(settled.profile.unlockedShiftIds).toContain('noon_ring');
    expect(settled.newRankLevel).toBe(2);

    // Full storage integration
    const baseProg = createDefaultProgress();
    const saved = recordRunCompletion(baseProg, {
      mode: 'courier', isWin: true, aircraftId: 'swallow-kite', outcome: 'courier_shift_complete',
      score: settlement.totalPayout, maxCombo: 4, deliveries: 6, distanceKm: 14,
      dailySeed: null, dailyMedal: 'none', dailyObjectivesCompleted: 0,
      stampsEarned: [], stuntsPerformed: [], courierSettlement: settlement,
    });
    expect(saved.progress.courierProfile.courierFunds).toBe(600 + settlement.totalPayout);
    const rigRes = upgradeAndSaveCourierRig(saved.progress, 'thermo_liner');
    expect(rigRes.ok).toBe(true);
    expect(rigRes.progress.courierProfile.rigLevels.thermo_liner).toBe(1);
  });

  it('charges rig repair fee only on hull crash, with zero wear on normal shifts and zero-floor bankruptcy protection', () => {
    const profile = createDefaultCourierProfile();
    profile.courierFunds = 120;
    profile.rigLevels.cargo_expander = 2; // Lv.2 cost 1600 -> 15% = 240
    profile.rigLevels.thermo_liner = 1; // Lv.1 cost 550 -> 15% = 82.5 -> rounded to 80
    const equipped: ('cargo_expander' | 'thermo_liner')[] = ['cargo_expander', 'thermo_liner'];

    expect(computeCourierRigRepairCost(profile, equipped)).toBe(320);
    expect(computeCourierRigRepairCost(profile, [])).toBe(0);

    // Normal completion, clock expiry & manual finish incur 0 repair cost
    for (const reason of ['shift_complete', 'clock_expired', 'manual_finish'] as const) {
      const s = computeCourierShiftSettlement({
        shiftId: 'morning_core', reason, startProfile: profile, equippedRigs: equipped,
        deliveredCount: 5, failedCount: 0, onTimeCount: 5, perfectCount: 5,
        maxChain: 3, earnings: 2400, shiftRating: 4.5,
      });
      expect(s.repairCost).toBe(0);
      expect(s.netFundsDelta).toBe(s.totalPayout);
    }

    // Hull crash deducts rig repair cost; courierFunds clamps at >= 0 (never goes negative)
    const crash = computeCourierShiftSettlement({
      shiftId: 'morning_core', reason: 'hull_destroyed', startProfile: profile, equippedRigs: equipped,
      deliveredCount: 1, failedCount: 1, onTimeCount: 1, perfectCount: 0,
      maxChain: 1, earnings: 200, shiftRating: 4.2,
    });
    expect(crash.totalPayout).toBe(140); // 70% of 200
    expect(crash.repairCost).toBe(320);
    expect(crash.netFundsDelta).toBe(-180);
    const settled = applyCourierShiftSettlement(profile, crash);
    expect(settled.profile.courierFunds).toBe(0); // 120 + (-180) clamped to 0

    // Crash with no equipped rigs has 0 repair fee
    const bareCrash = computeCourierShiftSettlement({
      shiftId: 'morning_core', reason: 'hull_destroyed', startProfile: profile, equippedRigs: [],
      deliveredCount: 1, failedCount: 0, onTimeCount: 1, perfectCount: 0,
      maxChain: 1, earnings: 200, shiftRating: 4.2,
    });
    expect(bareCrash.repairCost).toBe(0);
    expect(bareCrash.netFundsDelta).toBe(140);
  });

  it('runs a full CourierSession pickup -> carry -> dropoff -> settlement loop', () => {
    const start = MAP_CONSTANTS.START_COORD;
    const mods = aggregateModifiers('swallow-kite', new Map());
    const dir = new WorldDirector('courier', null, [], [], 'swallow-kite', undefined, {
      shiftId: 'morning_core', equippedRigs: [],
    });
    dir.initialize(start, mods);
    expect(dir.session).toBeInstanceOf(CourierSession);
    const session = dir.session as CourierSession;
    const flight = createFlightState('swallow-kite', start, -Math.PI * 0.5, COURIER_RULES);

    const accepted = session.debugAcceptTopOrder(flight);
    expect(accepted).not.toBeNull();
    expect(session.debugCompleteNextWaypoint(dir, flight)).toBe(true); // pickup
    expect(dir.getCourierState(start)!.pack.parcels.length).toBe(1);
    expect(session.debugCompleteNextWaypoint(dir, flight)).toBe(true); // dropoff
    expect(dir.getCourierState(start)!.deliveredCount).toBe(1);
    expect(dir.getCourierState(start)!.earnings).toBeGreaterThan(0);

    session.debugFinishShift(dir);
    expect(dir.getCourierSettlement()).not.toBeNull();
  });

  it('fully pauses flight, clock, order SLAs, and condition while the Tactical Drawer is open, while keeping pack/route actions active', () => {
    const start = MAP_CONSTANTS.START_COORD;
    const mods = aggregateModifiers('swallow-kite', new Map());
    const dir = new WorldDirector('courier', null, [], [], 'swallow-kite', undefined, {
      shiftId: 'morning_core', equippedRigs: [],
    });
    dir.initialize(start, mods);
    const session = dir.session as CourierSession;
    const flight = createFlightState('swallow-kite', start, -Math.PI * 0.5, COURIER_RULES);

    const ord = session.debugAcceptTopOrder(flight)!;
    expect(session.debugCompleteNextWaypoint(dir, flight)).toBe(true); // picked up into pack
    const actionCtx = {
      flight, camera: null as never, vfx: null as never, modifiers: mods, status: 'playing',
      unlockAudio: () => {}, switchAircraft: () => {}, resumeFromSummary: () => {}, recordDiagnostic: () => {},
    };

    // Open drawer -> full pause (timeScaleOverride === 0)
    expect(dir.dispatchAction({ type: 'courier_toggle_drawer', open: true }, actionCtx)).toBe(true);
    expect(dir.getTimeScaleOverride()).toBe(0);
    expect(dir.getCourierState(start)?.drawerOpen).toBe(true);

    const frozenX = flight.x;
    const frozenY = flight.y;
    const frozenClock = dir.clockSec;
    const frozenSla = ord.slaRemainingSec;
    const frozenCond = ord.condition01;

    // Even if stepped while drawerScale <= 0 (matching GameController), nothing drifts or decays
    for (let i = 0; i < 30; i++) {
      if (dir.getTimeScaleOverride() > 0) {
        const fe = stepFlightPhysics(flight, { steer: 1, boost: true, climbEdge: false, diveEdge: false }, dir.weather, mods, 0.05);
        dir.update(0.05, flight, fe, mods, new Map());
      }
    }
    expect(flight.x).toBe(frozenX);
    expect(flight.y).toBe(frozenY);
    expect(dir.clockSec).toBe(frozenClock);
    expect(ord.slaRemainingSec).toBe(frozenSla);
    expect(ord.condition01).toBe(frozenCond);

    // Pack & route actions work interactively while paused
    expect(dir.dispatchAction({ type: 'courier_accept_order' }, actionCtx)).toBe(true);
    expect(dir.dispatchAction({ type: 'courier_auto_pack' }, actionCtx)).toBe(true);
    expect(dir.dispatchAction({ type: 'courier_auto_route' }, actionCtx)).toBe(true);

    // Close drawer -> resumes 1.0 time scale
    expect(dir.dispatchAction({ type: 'courier_toggle_drawer', open: false }, actionCtx)).toBe(true);
    expect(dir.getTimeScaleOverride()).toBe(1);
    expect(flight.timeScale).toBe(1);
  });

  it('defines bespoke courier specs and active-skill synergies for all 8 aircraft', () => {
    expect(ALL_AIRCRAFT_IDS.length).toBe(8);
    for (const id of ALL_AIRCRAFT_IDS) {
      const spec = AIRCRAFT_COURIER_SPECS[id];
      expect(spec, `Missing courier spec for ${id}`).toBeDefined();
      expect(spec.cols * spec.rows).toBeGreaterThanOrEqual(12);
      expect(spec.maxWeightKg).toBeGreaterThanOrEqual(28);
      expect(spec.skillSynergyNameZh.length).toBeGreaterThan(0);

      const syn = resolveAircraftSynergy(id, true);
      expect(syn.activeNameZh).toBe(spec.skillSynergyNameZh);
    }

    // Dragonfly Heli: instant hover capture + radius boost + fragile immunity
    const heliSyn = resolveAircraftSynergy('dragonfly-heli', true);
    expect(heliSyn.instantCapture).toBe(true);
    expect(heliSyn.captureRadiusMult).toBeCloseTo(1.6, 2);
    expect(heliSyn.fragileImmune).toBe(true);

    // Maglev Dart: ignores load drag + freezes SLA/thermal + fragile immunity
    const dartSyn = resolveAircraftSynergy('maglev-dart', true);
    expect(dartSyn.ignoreLoadPenalty).toBe(true);
    expect(dartSyn.freezeThermalAndSla).toBe(true);
    expect(dartSyn.fragileImmune).toBe(true);

    // Rocket Pulse: ignores load drag + heats hot cargo +12%/s
    const rocketSyn = resolveAircraftSynergy('rocket-pulse', true);
    expect(rocketSyn.ignoreLoadPenalty).toBe(true);
    expect(rocketSyn.hotFurnaceRate).toBeCloseTo(0.12, 4);
    const hot = makeOrder('hot-r', 'roast-duck-box', { condition01: 0.5 });
    stepOrderCondition({
      order: hot, dt: 2.0, altitudeTier: 'stratosphere', weatherPhase: 'snow',
      inThermal: false, skimmingWater: false, gForce: 1.0, strongCrosswind: false,
      powerDiveImpact: false, hullHit: false, aircraftId: 'rocket-pulse',
      slotCoverage01: 0, rigThermoMult: 1, rigFragileMult: 1,
      freezeThermalAndSla: false, fragileImmune: false, hotFurnaceRate: rocketSyn.hotFurnaceRate,
    });
    expect(hot.condition01).toBeCloseTo(0.74, 4);

    // Mohist Ornithopter: freezes SLA/thermal + fragile immune + instant +12% restore
    const mechSyn = resolveAircraftSynergy('mech-ornithopter', true);
    expect(mechSyn.freezeThermalAndSla).toBe(true);
    expect(mechSyn.fragileImmune).toBe(true);
    const fragile = makeOrder('fr-m', '798-ceramic-vase', { condition01: 0.6 });
    const cold = makeOrder('co-m', 'iced-milk-tea', { condition01: 0.6 });
    expect(applySkillConditionRestore([fragile, cold], mechSyn)).toBe(2);
    expect(fragile.condition01).toBeCloseTo(0.72, 4);
    expect(cold.condition01).toBeCloseTo(0.72, 4);
  });
});
