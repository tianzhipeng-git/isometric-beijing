/**
 * Randomized fuzz invariant gate for Mode 4 "京城专送" (`courier`).
 * Covers all 3 shifts × all 4 aircraft with randomized flight controls, drawer slow-mo,
 * order accepts, parcel moves/rotations/auto-pack, waypoint reorders/smart-sort,
 * low-altitude pickups/dropoffs/depots, active skills, and shift settlement.
 */

import { describe, expect, it } from 'vitest';
import { VfxSystem } from '../../art/vfx';
import { AIRCRAFT_BY_ID, ALL_AIRCRAFT_IDS } from '../../data/aircraft';
import { ALL_COURIER_RIG_IDS, COURIER_SHIFTS } from '../../data/courierCatalog';
import { FlightCamera } from '../../engine/camera';
import { MAP_CONSTANTS, type CourierHudState, type CourierShiftId } from '../../types';
import { createDefaultCourierProfile } from '../courierCareer';
import { findNonFiniteCameraFields, findNonFiniteFlightFields } from '../devDiagnostics';
import { buildHudSnapshot } from '../hudBuilder';
import { CourierSession } from '../modes/courierSession';
import { getModeDef } from '../modes/registry';
import type { ModeActionContext } from '../modes/types';
import { aggregateModifiers, createFlightState, stepFlightPhysics } from '../physics';
import { createDefaultProgress } from '../storage';
import { WorldDirector, createSeededRng } from '../worldDirector';
import { validateWaypointPrecedence } from './orderBoard';

function assertFinite(v: number, label: string): void {
  if (!Number.isFinite(v)) throw new Error(`${label} non-finite: ${v}`);
}
function assertNonNeg(v: number, label: string): void {
  if (!Number.isFinite(v) || v < 0) throw new Error(`${label} must be >= 0, got ${v}`);
}
function assertUnit(v: number, label: string): void {
  if (!Number.isFinite(v) || v < 0 || v > 1) throw new Error(`${label} not in [0,1]: ${v}`);
}

function assertCourierHudInvariants(c: CourierHudState, session: CourierSession, ctx: string): void {
  assertNonNeg(c.earnings, `${ctx}.earnings`);
  assertNonNeg(c.deliveredCount, `${ctx}.deliveredCount`);
  assertFinite(c.surgeMult, `${ctx}.surgeMult`);
  if (c.shiftRating < 1.0 || c.shiftRating > 5.0 || !Number.isFinite(c.shiftRating)) {
    throw new Error(`${ctx}.shiftRating out of [1,5]: ${c.shiftRating}`);
  }
  if (!validateWaypointPrecedence(c.waypoints)) {
    throw new Error(`${ctx}: pickup-before-dropoff invariant violated`);
  }
  const gridCheck = session.pack.checkGridIntegrity();
  if (!gridCheck.valid) {
    throw new Error(`${ctx}: grid integrity failed: ${gridCheck.reason}`);
  }

  assertNonNeg(c.pack.carriedWeightKg, `${ctx}.pack.carriedWeightKg`);
  assertNonNeg(c.pack.loadRatio, `${ctx}.pack.loadRatio`);
  if (c.pack.usedCells < 0 || c.pack.usedCells > c.pack.totalCells) {
    throw new Error(`${ctx}.pack.usedCells out of bounds`);
  }
  for (const p of c.pack.parcels) {
    assertUnit(p.condition01, `${ctx}.parcel.${p.orderId}.condition01`);
    assertUnit(p.slotCoverage01, `${ctx}.parcel.${p.orderId}.slotCoverage01`);
    assertNonNeg(p.weightKg, `${ctx}.parcel.${p.orderId}.weightKg`);
  }
  for (const ord of [...c.availableOrders, ...c.activeOrders]) {
    assertUnit(ord.condition01, `${ctx}.ord.${ord.id}.condition01`);
    assertFinite(ord.pickupCoord.x, `${ctx}.ord.px`);
    assertFinite(ord.pickupCoord.y, `${ctx}.ord.py`);
    assertFinite(ord.dropoffCoord.x, `${ctx}.ord.dx`);
    assertFinite(ord.dropoffCoord.y, `${ctx}.ord.dy`);
    assertNonNeg(ord.distanceKm, `${ctx}.ord.dist`);
  }
  for (const pt of c.routePreviewCoords) {
    assertFinite(pt.x, `${ctx}.route.x`);
    assertFinite(pt.y, `${ctx}.route.y`);
  }
  for (const d of c.depots) {
    assertFinite(d.coord.x, `${ctx}.depot.x`);
    assertFinite(d.coord.y, `${ctx}.depot.y`);
    assertNonNeg(d.cooldownRemainingSec, `${ctx}.depot.cd`);
    assertUnit(d.hoverProgress01, `${ctx}.depot.hover`);
  }
  if (c.activeCapture) {
    assertUnit(c.activeCapture.progress01, `${ctx}.capture.progress01`);
  }
}

describe('Mode 4 Courier Randomized Fuzz Invariants', () => {
  it('maintains strict finite flight, grid, precedence, condition & HUD invariants across all shifts and aircraft', () => {
    const rng = createSeededRng(20261226);
    const shiftIds: CourierShiftId[] = COURIER_SHIFTS.map((s) => s.id);
    const vfx = new VfxSystem();
    const progress = createDefaultProgress();

    // Give fuzz profile all shifts unlocked & Lv.2 rigs to exercise rig bonuses too
    const fuzzProfile = createDefaultCourierProfile();
    fuzzProfile.unlockedShiftIds = [...shiftIds];
    fuzzProfile.rankLevel = 3;
    for (const r of ALL_COURIER_RIG_IDS) fuzzProfile.rigLevels[r] = 2;

    let deliveriesObserved = 0;
    let drawerToggles = 0;
    let routeSorts = 0;
    let autoPacks = 0;
    let depotResupplies = 0;

    let runIdx = 0;
    for (const shiftId of shiftIds) {
      for (const craftId of ALL_AIRCRAFT_IDS) {
        const rigOffset = runIdx++ % ALL_COURIER_RIG_IDS.length;
        const equippedRigs = [
          ALL_COURIER_RIG_IDS[rigOffset],
          ALL_COURIER_RIG_IDS[(rigOffset + 2) % ALL_COURIER_RIG_IDS.length],
        ];
        const upgrades = new Map<string, number>();
        const mods = aggregateModifiers(craftId, upgrades);
        const flight = createFlightState(
          craftId, MAP_CONSTANTS.START_COORD, -Math.PI * 0.5, getModeDef('courier').rules
        );
        const dir = new WorldDirector(
          'courier', null, [], [], craftId, undefined,
          { shiftId, equippedRigs }, fuzzProfile
        );
        dir.initialize(MAP_CONSTANTS.START_COORD, mods);
        expect(dir.session).toBeInstanceOf(CourierSession);
        const session = dir.session as CourierSession;

        const cam = new FlightCamera(flight.x, flight.y, 1280, 720);
        cam.snapTo({ x: flight.x, y: flight.y, vx: flight.vx, vy: flight.vy, altitude: flight.altitude01 });
        const actionCtx: Omit<ModeActionContext, 'host'> = {
          flight, camera: cam, vfx, modifiers: mods, status: 'playing',
          unlockAudio: () => {}, switchAircraft: () => {},
          resumeFromSummary: () => {}, recordDiagnostic: () => {},
        };
        const ctxTag = `${shiftId}/${craftId}`;

        for (let f = 0; f < 140 && dir.outcome === 'in_progress'; f++) {
          const dt = rng() < 0.04 ? 0 : 0.02 + rng() * 0.03;

          if (f === 4 || f === 12 || f === 30) {
            dir.dispatchAction({ type: 'courier_accept_order' }, actionCtx);
          }
          if (f === 16 && session.board.waypoints.length >= 2) {
            if (dir.dispatchAction({ type: 'courier_auto_route' }, actionCtx)) routeSorts++;
          }
          if (f >= 20 && f < 55) {
            const wp = session.board.waypoints[0];
            if (wp) {
              flight.x = wp.coord.x + (rng() - 0.5) * 20;
              flight.y = wp.coord.y + (rng() - 0.5) * 20;
              flight.altitude01 = 0.2;
              flight.altitudeTier = 'low';
            }
          } else if (f >= 60 && f < 90) {
            const depot = dir.getCourierState({ x: flight.x, y: flight.y })?.depots.find((d) => d.isReady);
            if (depot) {
              flight.x = depot.coord.x;
              flight.y = depot.coord.y;
              flight.altitude01 = 0.2;
              flight.altitudeTier = 'low';
            }
          } else if (f >= 92 && f < 125) {
            const wp = session.board.waypoints[0];
            if (wp) {
              flight.x = wp.coord.x;
              flight.y = wp.coord.y;
              flight.altitude01 = 0.16;
              flight.altitudeTier = 'low';
            }
          }

          if (rng() < 0.08) {
            if (dir.dispatchAction({ type: 'courier_toggle_drawer' }, actionCtx)) drawerToggles++;
          } else if (f === 18 || f === 58 || f === 90) {
            dir.dispatchAction({ type: 'courier_toggle_drawer', open: false }, actionCtx);
          }
          if (rng() < 0.06 && session.board.activeOrders.length > 0) {
            const picked = session.board.activeOrders.find((o) => o.status === 'picked_up');
            if (picked) {
              dir.dispatchAction({ type: 'courier_rotate_parcel', orderId: picked.id }, actionCtx);
              if (dir.dispatchAction({ type: 'courier_auto_pack' }, actionCtx)) autoPacks++;
            }
          }
          if (rng() < 0.05 && session.board.waypoints.length >= 2) {
            const w = session.board.waypoints[Math.floor(rng() * session.board.waypoints.length)];
            dir.dispatchAction({ type: 'courier_reorder_waypoint', waypointId: w.id, direction: rng() < 0.5 ? 'up' : 'down' }, actionCtx);
          }

          const drawerScale = dir.getTimeScaleOverride();
          if (drawerScale > 0) {
            const nav = dir.getPrimaryNavigationCoord({ x: flight.x, y: flight.y });
            const fe = stepFlightPhysics(
              flight,
              {
                steer: (rng() - 0.5) * 2,
                boost: rng() < 0.35,
                climbAxis: rng() < 0.25 ? 1 : rng() < 0.25 ? -1 : 0,
                climbEdge: false, diveEdge: false,
                powerDiveEdge: rng() < 0.08,
                skillEdge: rng() < 0.12,
              },
              dir.weather, mods, dt * drawerScale, nav, dir.activeCrosswindForce
            );
            if (drawerScale < 1) flight.timeScale = Math.min(flight.timeScale, drawerScale);

            const evs = dir.update(dt, flight, fe, mods, upgrades);
            if (evs.some((e) => e.kind === 'courier_depot')) depotResupplies++;

            const craft = AIRCRAFT_BY_ID[flight.aircraftId];
            cam.update(dt, {
              x: flight.x, y: flight.y, vx: flight.vx, vy: flight.vy, altitude: flight.altitude01,
              speedRatio: Math.min(1.5, (flight.speed / craft.handling.stats.boostSpeed) * flight.cameraPunch),
              bank: flight.bankAngle,
            });
          }

          const badF = findNonFiniteFlightFields(flight);
          const badC = findNonFiniteCameraFields(cam);
          if (badF.length > 0) throw new Error(`${ctxTag}#${f} flight: ${badF.join(',')}`);
          if (badC.length > 0) throw new Error(`${ctxTag}#${f} camera: ${badC.join(',')}`);

          const cState = dir.getCourierState({ x: flight.x, y: flight.y });
          if (!cState) throw new Error(`${ctxTag}#${f} missing courier state`);
          assertCourierHudInvariants(cState, session, `${ctxTag}#${f}`);

          if (f % 20 === 0 || f === 139) {
            const snap = buildHudSnapshot({
              status: 'playing', mode: 'courier', flight, director: dir, modifiers: mods, camera: cam,
              collectedUpgrades: upgrades, paintState: dir.getPaintState(),
              pointerSteerEnabled: false, postcard: null, progress,
              viewportW: 1280, viewportH: 720,
            });
            expect(snap.courier).not.toBeNull();
            assertFinite(snap.score, `${ctxTag}.snap.score`);
          }
        }

        deliveriesObserved += dir.getCourierState({ x: flight.x, y: flight.y })?.deliveredCount ?? 0;
        session.debugFinishShift(dir);
        expect(dir.getCourierSettlement()).not.toBeNull();
      }
    }

    expect(deliveriesObserved).toBeGreaterThan(0);
    expect(drawerToggles).toBeGreaterThan(0);
    expect(routeSorts).toBeGreaterThan(0);
    expect(autoPacks).toBeGreaterThan(0);
    expect(depotResupplies).toBeGreaterThan(0);
  });
});
