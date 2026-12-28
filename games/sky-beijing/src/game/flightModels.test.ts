import { describe, expect, it } from 'vitest';
import { ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { WEATHER_META, WEATHER_ORDER } from '../types';
import { aggregateModifiers, createFlightState, stepFlightPhysics } from './physics';

const CALM_WEATHER = {
  phase: 'noon' as const,
  nextPhase: 'noon' as const,
  blend: 1,
  windX: 0,
  windY: 0,
  gustStrength: 0,
  lightningFlash: 0,
  cycleLoop: 0,
};

const IDLE_INPUT = {
  steer: 0,
  boost: false,
  climbAxis: 0,
  climbEdge: false,
  diveEdge: false,
};

describe('Bespoke flight models tuning', () => {
  describe('rocket-pulse (pulse_ballistic) charge feel', () => {
    it('keeps ~95% cruise speed while charging and hits full pressure in <= 0.65s', () => {
      const rocket = createFlightState('rocket-pulse', { x: 7600, y: 10400 }, 0);
      const mods = aggregateModifiers('rocket-pulse', new Map());
      const baseCruise = rocket.effectiveStats.cruiseSpeed;

      for (let i = 0; i < 16; i++) {
        stepFlightPhysics(rocket, { ...IDLE_INPUT, boost: true }, CALM_WEATHER, mods, 0.04);
      }
      expect(rocket.modelRuntime.rocketCharging).toBe(true);
      expect(rocket.modelRuntime.rocketCharge01).toBeGreaterThanOrEqual(0.95);
      expect(rocket.speed).toBeGreaterThanOrEqual(baseCruise * 0.93);
    });

    it('does not slam-brake residual blast speed when starting a new charge', () => {
      const rocket = createFlightState('rocket-pulse', { x: 7600, y: 10400 }, 0);
      const mods = aggregateModifiers('rocket-pulse', new Map());
      const baseCruise = rocket.effectiveStats.cruiseSpeed;

      // Simulate high residual speed right after a blast
      rocket.speed = baseCruise * 1.8;
      rocket.vx = rocket.speed;
      rocket.vy = 0;

      for (let i = 0; i < 6; i++) {
        stepFlightPhysics(rocket, { ...IDLE_INPUT, boost: true }, CALM_WEATHER, mods, 0.04);
      }
      expect(rocket.modelRuntime.rocketCharging).toBe(true);
      expect(rocket.speed).toBeGreaterThan(baseCruise * 1.35);
    });

    it('auto-fires full rocket blast around 1.20s hold', () => {
      const rocket = createFlightState('rocket-pulse', { x: 7600, y: 10400 }, 0);
      const mods = aggregateModifiers('rocket-pulse', new Map());

      let firedAtSec = -1;
      for (let i = 1; i <= 40; i++) {
        const ev = stepFlightPhysics(rocket, { ...IDLE_INPUT, boost: true }, CALM_WEATHER, mods, 0.04);
        if (ev.triggeredRocketBlast) {
          firedAtSec = i * 0.04;
          expect(ev.rocketBlastFull).toBe(true);
          break;
        }
      }
      expect(firedAtSec).toBeGreaterThanOrEqual(1.16);
      expect(firedAtSec).toBeLessThanOrEqual(1.24);
    });
  });

  describe('dragonfly-heli (vtol) hover & steering speed floor', () => {
    it('does not stall into hover when steering normally in open airspace', () => {
      const heli = createFlightState('dragonfly-heli', { x: 7600, y: 10400 }, 0);
      const mods = aggregateModifiers('dragonfly-heli', new Map());
      const baseCruise = heli.effectiveStats.cruiseSpeed;

      for (let i = 0; i < 40; i++) {
        stepFlightPhysics(heli, { ...IDLE_INPUT, steer: 1 }, CALM_WEATHER, mods, 0.04);
      }
      expect(heli.hoverFactor01).toBeLessThan(0.05);
      expect(heli.speed).toBeGreaterThanOrEqual(baseCruise * 0.75);
    });

    it('does not auto-hover when passing over an objective at mid/high altitude', () => {
      const heli = createFlightState('dragonfly-heli', { x: 7600, y: 10400 }, 0);
      const mods = aggregateModifiers('dragonfly-heli', new Map());
      const baseCruise = heli.effectiveStats.cruiseSpeed;
      heli.altitude01 = 0.72;

      for (let i = 0; i < 30; i++) {
        stepFlightPhysics(heli, IDLE_INPUT, CALM_WEATHER, mods, 0.04, { x: heli.x + 20, y: heli.y });
      }
      expect(heli.hoverFactor01).toBeLessThan(0.05);
      expect(heli.speed).toBeGreaterThan(baseCruise * 0.9);
    });

    it('hovers intentionally at low altitude near objective and recovers promptly on climb or release', () => {
      const heli = createFlightState('dragonfly-heli', { x: 7600, y: 10400 }, 0);
      const mods = aggregateModifiers('dragonfly-heli', new Map());
      const baseCruise = heli.effectiveStats.cruiseSpeed;
      heli.altitude01 = 0.2;

      // Hover at low altitude near objective
      for (let i = 0; i < 30; i++) {
        stepFlightPhysics(heli, IDLE_INPUT, CALM_WEATHER, mods, 0.04, { x: heli.x + 20, y: heli.y });
      }
      expect(heli.hoverFactor01).toBeGreaterThan(0.8);
      expect(heli.speed).toBeLessThan(18);

      // Climbing (W) exits objective hover quickly
      for (let i = 0; i < 20; i++) {
        stepFlightPhysics(heli, { ...IDLE_INPUT, climbAxis: 1 }, CALM_WEATHER, mods, 0.04, { x: heli.x + 20, y: heli.y });
      }
      expect(heli.hoverFactor01).toBeLessThan(0.15);
      expect(heli.speed).toBeGreaterThan(baseCruise * 0.75);
    });
  });

  describe('All-aircraft physics property invariants (dt-invariance, no-stall, recovery)', () => {
    const STORM_HEADWIND = {
      phase: 'storm' as const,
      nextPhase: 'storm' as const,
      blend: 1,
      windX: -24,
      windY: 0,
      gustStrength: 0.9,
      lightningFlash: 0,
      cycleLoop: 0,
    };

    it('is frame-rate invariant across 30Hz, 60Hz, and 120Hz for all 8 aircraft', () => {
      const totalSec = 2.0;
      const rates = [30, 60, 120] as const;

      for (const aircraftId of ALL_AIRCRAFT_IDS) {
        const mods = aggregateModifiers(aircraftId, new Map());
        const results = rates.map((hz) => {
          const dt = 1 / hz;
          const steps = Math.round(totalSec * hz);
          const flight = createFlightState(aircraftId, { x: 7600, y: 10400 }, 0);
          flight.speed = 12;
          flight.vx = 12;
          flight.vy = 0;
          for (let i = 0; i < steps; i++) {
            stepFlightPhysics(flight, IDLE_INPUT, STORM_HEADWIND, mods, dt);
          }
          return {
            hz,
            speed: flight.speed,
            groundSpeed: Math.hypot(flight.vx, flight.vy),
            dx: flight.x - 7600,
          };
        });

        const ref = results[1]; // 60Hz baseline
        for (const r of results) {
          expect(Math.abs(r.speed - ref.speed) / ref.speed, `${aircraftId} speed @${r.hz}Hz`).toBeLessThan(0.06);
          expect(
            Math.abs(r.groundSpeed - ref.groundSpeed) / ref.groundSpeed,
            `${aircraftId} groundSpeed @${r.hz}Hz`
          ).toBeLessThan(0.06);
          expect(Math.abs(r.dx - ref.dx) / Math.max(1, ref.dx), `${aircraftId} dx @${r.hz}Hz`).toBeLessThan(0.08);
        }
      }
    });

    it('never stalls into headwind across all 8 aircraft × all 6 weather phases at 120Hz', () => {
      for (const aircraftId of ALL_AIRCRAFT_IDS) {
        const mods = aggregateModifiers(aircraftId, new Map());
        for (const phase of WEATHER_ORDER) {
          const meta = WEATHER_META[phase];
          const heading = Math.hypot(meta.windX, meta.windY) > 1e-3
            ? Math.atan2(-meta.windY, -meta.windX)
            : 0;
          const weather = {
            phase,
            nextPhase: phase,
            blend: 1,
            windX: meta.windX,
            windY: meta.windY,
            gustStrength: meta.gustStrength,
            lightningFlash: 0,
            cycleLoop: 0,
          };
          const flight = createFlightState(aircraftId, { x: 7600, y: 10400 }, heading);
          const baseCruise = flight.effectiveStats.cruiseSpeed;

          for (let i = 0; i < 360; i++) {
            stepFlightPhysics(flight, IDLE_INPUT, weather, mods, 1 / 120);
          }
          const forwardGround = flight.vx * Math.cos(heading) + flight.vy * Math.sin(heading);
          const windMag = Math.hypot(meta.windX, meta.windY);
          const windResist = (1 - flight.effectiveStats.stability * 0.68) / Math.max(0.55, flight.effectiveStats.weight);
          const expectedGround = Math.max(baseCruise * 0.45, baseCruise - windMag * windResist);
          expect(flight.speed, `${aircraftId}/${phase} speed`).toBeGreaterThanOrEqual(baseCruise * 0.85);
          expect(forwardGround, `${aircraftId}/${phase} forwardGround`).toBeGreaterThanOrEqual(expectedGround * 0.9);
        }
      }
    });

    it('recovers promptly from low-speed cross-slip perturbation in storm headwind at 120Hz', () => {
      for (const aircraftId of ALL_AIRCRAFT_IDS) {
        const mods = aggregateModifiers(aircraftId, new Map());
        const flight = createFlightState(aircraftId, { x: 7600, y: 10400 }, 0);
        const baseCruise = flight.effectiveStats.cruiseSpeed;

        flight.speed = 6;
        flight.vx = -4;
        flight.vy = 4;

        for (let i = 0; i < 240; i++) {
          stepFlightPhysics(flight, IDLE_INPUT, STORM_HEADWIND, mods, 1 / 120);
        }
        const windResist = (1 - flight.effectiveStats.stability * 0.68) / Math.max(0.55, flight.effectiveStats.weight);
        const expectedGround = Math.max(baseCruise * 0.45, baseCruise - 24 * windResist);
        expect(flight.speed, `${aircraftId} recovery speed`).toBeGreaterThanOrEqual(baseCruise * 0.85);
        expect(flight.vx, `${aircraftId} recovery vx`).toBeGreaterThanOrEqual(expectedGround * 0.9);
      }
    });
  });
});
