import { describe, expect, it } from 'vitest';
import { AIRCRAFT_BY_ID, AIRCRAFT_ROSTER, ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { ALL_COURIER_RIG_IDS, COURIER_SHIFTS } from '../data/courierCatalog';
import { RAID_DIFFICULTIES, TACTICAL_GEAR_LIST } from '../data/expeditionZones';
import { UPGRADES } from '../data/upgrades';
import { getSkillSpec } from '../game/skills/registry';
import type {
  AircraftUpgradeState,
  CourierRigId,
  GameMode,
  TacticalGearId,
} from '../types';
import { META_GROWTH_CAPS, SAFETY_CLAMPS, UPGRADE_TRACK_ORDER } from './anchors';
import { EXPRESS_DIFFICULTIES } from './modeContracts';
import {
  checkBuildOutputsFinite,
  previewTrackUpgradeDelta,
  resolveAircraftBuild,
  softCapMultiplier,
} from './statResolver';

const ALL_MODES: readonly GameMode[] = ['express', 'expedition', 'courier', 'free-flight'];

const UPGRADE_PROFILES: readonly { label: string; expectedLevel: number; upgrades: AircraftUpgradeState }[] = [
  { label: 'Lv1', expectedLevel: 1, upgrades: { propulsion: 0, airframe: 0, avionics: 0 } },
  { label: 'Lv2-3', expectedLevel: 3, upgrades: { propulsion: 2, airframe: 1, avionics: 1 } },
  { label: 'Lv4', expectedLevel: 4, upgrades: { propulsion: 3, airframe: 2, avionics: 2 } },
  { label: 'Lv5', expectedLevel: 5, upgrades: { propulsion: 3, airframe: 3, avionics: 3 } },
];

const MAX_RELIC_STACKS: Record<string, number> = Object.fromEntries(
  UPGRADES.map((u) => [u.id, u.maxStacks])
);
const ALL_TACTICAL_GEARS: readonly TacticalGearId[] = TACTICAL_GEAR_LIST.map((g) => g.id);
const MAX_COURIER_RIG_LEVELS: Record<CourierRigId, number> = Object.fromEntries(
  ALL_COURIER_RIG_IDS.map((id) => [id, 3])
) as Record<CourierRigId, number>;

describe('Exhaustive Aircraft × Upgrade × Mode × Buff Matrix & Identity Preservation', () => {
  it('enforces all SAFETY_CLAMPS across all 8 aircraft × 4 upgrade profiles × 4 modes × baseline & extreme max buffs (256+ builds)', () => {
    let evaluated = 0;

    for (const craft of AIRCRAFT_ROSTER) {
      const baseSkillCd = getSkillSpec(craft.skillId).cooldownSec;

      for (const profile of UPGRADE_PROFILES) {
        for (const mode of ALL_MODES) {
          for (const extremeBuffs of [false, true]) {
            const build = resolveAircraftBuild({
              aircraftId: craft.id,
              mode,
              upgrades: profile.upgrades,
              baseSkillCooldownSec: baseSkillCd,
              expressDifficultyId: extremeBuffs ? 'apex' : 'standard',
              raidDifficultyId: extremeBuffs ? 'classified_beijing' : 'hutong_knife',
              courierShiftId: extremeBuffs ? 'storm_greater' : 'morning_core',
              ...(extremeBuffs
                ? {
                    runRelicStacks: MAX_RELIC_STACKS,
                    tacticalGearIds: ALL_TACTICAL_GEARS,
                    courierRigLevels: MAX_COURIER_RIG_LEVELS,
                    equippedCourierRigs: ALL_COURIER_RIG_IDS,
                  }
                : {}),
            });
            evaluated++;

            expect(checkBuildOutputsFinite(build)).toBe(true);
            expect(build.compositeLevel).toBe(profile.expectedLevel);

            // Core AircraftStats bounds
            const s = build.stats;
            expect(s.maxHull).toBeGreaterThanOrEqual(SAFETY_CLAMPS.maxHull.min);
            expect(s.maxHull).toBeLessThanOrEqual(SAFETY_CLAMPS.maxHull.max);
            expect(s.cruiseSpeed).toBeGreaterThanOrEqual(SAFETY_CLAMPS.cruiseSpeed.min);
            expect(s.cruiseSpeed).toBeLessThanOrEqual(SAFETY_CLAMPS.cruiseSpeed.max);
            expect(s.boostSpeed).toBeGreaterThanOrEqual(SAFETY_CLAMPS.boostSpeed.min);
            expect(s.boostSpeed).toBeLessThanOrEqual(SAFETY_CLAMPS.boostSpeed.max);
            expect(s.boostSpeed).toBeGreaterThan(s.cruiseSpeed);
            expect(s.turnRate).toBeGreaterThanOrEqual(SAFETY_CLAMPS.turnRate.min);
            expect(s.turnRate).toBeLessThanOrEqual(SAFETY_CLAMPS.turnRate.max);
            expect(s.accel).toBeGreaterThanOrEqual(SAFETY_CLAMPS.accel.min);
            expect(s.accel).toBeLessThanOrEqual(SAFETY_CLAMPS.accel.max);
            expect(s.drift).toBeGreaterThanOrEqual(SAFETY_CLAMPS.drift.min);
            expect(s.drift).toBeLessThanOrEqual(SAFETY_CLAMPS.drift.max);
            expect(s.turnAccel).toBeGreaterThanOrEqual(SAFETY_CLAMPS.turnAccel.min);
            expect(s.turnAccel).toBeLessThanOrEqual(SAFETY_CLAMPS.turnAccel.max);
            expect(s.boostCapacity).toBeGreaterThanOrEqual(SAFETY_CLAMPS.boostCapacity.min);
            expect(s.boostCapacity).toBeLessThanOrEqual(SAFETY_CLAMPS.boostCapacity.max);
            expect(s.boostDrain).toBeGreaterThanOrEqual(SAFETY_CLAMPS.boostDrain.min);
            expect(s.boostDrain).toBeLessThanOrEqual(SAFETY_CLAMPS.boostDrain.max);
            expect(s.boostRegen).toBeGreaterThanOrEqual(SAFETY_CLAMPS.boostRegen.min);
            expect(s.boostRegen).toBeLessThanOrEqual(SAFETY_CLAMPS.boostRegen.max);
            expect(s.pickupRadius).toBeGreaterThanOrEqual(SAFETY_CLAMPS.pickupRadius.min);
            expect(s.pickupRadius).toBeLessThanOrEqual(SAFETY_CLAMPS.pickupRadius.max);
            expect(s.stability).toBeGreaterThanOrEqual(SAFETY_CLAMPS.stability.min);
            expect(s.stability).toBeLessThanOrEqual(SAFETY_CLAMPS.stability.max);

            // Active skill CD floor & Free Flight override
            if (mode === 'free-flight') {
              expect(build.skillCooldownScale).toBe(0);
              expect(build.effectiveSkillCooldownSec).toBe(0);
              expect(build.freeFlight.unlockAllAltitudes).toBe(true);
            } else {
              expect(build.skillCooldownScale).toBeGreaterThanOrEqual(SAFETY_CLAMPS.skillCooldownScale.min);
              expect(build.skillCooldownScale).toBeLessThanOrEqual(SAFETY_CLAMPS.skillCooldownScale.max);
              expect(build.effectiveSkillCooldownSec).toBeGreaterThanOrEqual(SAFETY_CLAMPS.skillCooldownMinSec);
            }

            // Expedition bounds
            const ex = build.expedition;
            expect(ex.cargoCols).toBeGreaterThanOrEqual(SAFETY_CLAMPS.expedition.cargoCols.min);
            expect(ex.cargoCols).toBeLessThanOrEqual(SAFETY_CLAMPS.expedition.cargoCols.max);
            expect(ex.cargoRows).toBeGreaterThanOrEqual(SAFETY_CLAMPS.expedition.cargoRows.min);
            expect(ex.cargoRows).toBeLessThanOrEqual(SAFETY_CLAMPS.expedition.cargoRows.max);
            expect(ex.safeCols).toBeGreaterThanOrEqual(SAFETY_CLAMPS.expedition.safeCols.min);
            expect(ex.safeCols).toBeLessThanOrEqual(SAFETY_CLAMPS.expedition.safeCols.max);
            expect(ex.safeRows).toBeGreaterThanOrEqual(SAFETY_CLAMPS.expedition.safeRows.min);
            expect(ex.safeRows).toBeLessThanOrEqual(SAFETY_CLAMPS.expedition.safeRows.max);
            expect(ex.maxWeight).toBeGreaterThanOrEqual(SAFETY_CLAMPS.expedition.maxWeight.min);
            expect(ex.maxWeight).toBeLessThanOrEqual(SAFETY_CLAMPS.expedition.maxWeight.max);
            expect(ex.scanSpeedMult).toBeGreaterThanOrEqual(SAFETY_CLAMPS.expedition.scanSpeedMult.min);
            expect(ex.scanSpeedMult).toBeLessThanOrEqual(SAFETY_CLAMPS.expedition.scanSpeedMult.max);
            expect(ex.hunterLockMult).toBeGreaterThanOrEqual(SAFETY_CLAMPS.expedition.hunterLockMult.min);
            expect(ex.hunterLockMult).toBeLessThanOrEqual(SAFETY_CLAMPS.expedition.hunterLockMult.max);
            expect(ex.lightningDamageReduction).toBeLessThanOrEqual(
              SAFETY_CLAMPS.expedition.lightningDamageReduction.max
            );

            // Courier bounds
            const co = build.courier;
            expect(co.cols).toBeGreaterThanOrEqual(SAFETY_CLAMPS.courier.cols.min);
            expect(co.cols).toBeLessThanOrEqual(SAFETY_CLAMPS.courier.cols.max);
            expect(co.rows).toBeGreaterThanOrEqual(SAFETY_CLAMPS.courier.rows.min);
            expect(co.rows).toBeLessThanOrEqual(SAFETY_CLAMPS.courier.rows.max);
            expect(co.insulatedSlots + co.paddedSlots).toBeLessThanOrEqual(co.cols * co.rows);
            expect(co.maxWeightKg).toBeGreaterThanOrEqual(SAFETY_CLAMPS.courier.maxWeightKg.min);
            expect(co.maxWeightKg).toBeLessThanOrEqual(SAFETY_CLAMPS.courier.maxWeightKg.max);
            expect(co.thermoDecayMult).toBeGreaterThanOrEqual(SAFETY_CLAMPS.courier.thermoDecayMult.min);
            expect(co.thermoDecayMult).toBeLessThanOrEqual(SAFETY_CLAMPS.courier.thermoDecayMult.max);
            expect(co.fragileShockMult).toBeGreaterThanOrEqual(SAFETY_CLAMPS.courier.fragileShockMult.min);
            expect(co.fragileShockMult).toBeLessThanOrEqual(SAFETY_CLAMPS.courier.fragileShockMult.max);
            expect(co.dragMitigation).toBeGreaterThanOrEqual(SAFETY_CLAMPS.courier.dragMitigation.min);
            expect(co.dragMitigation).toBeLessThanOrEqual(SAFETY_CLAMPS.courier.dragMitigation.max);
            expect(co.captureRadiusMult).toBeLessThanOrEqual(SAFETY_CLAMPS.courier.captureRadiusMult.max);
            expect(co.captureSpeedMult).toBeLessThanOrEqual(SAFETY_CLAMPS.courier.captureSpeedMult.max);
            expect(co.depotCooldownMult).toBeGreaterThanOrEqual(SAFETY_CLAMPS.courier.depotCooldownMult.min);
          }
        }
      }
    }

    expect(evaluated).toBe(256);
  });

  it('enforces META_GROWTH_CAPS and monotonic upgrade progression across all 8 aircraft', () => {
    for (const craft of AIRCRAFT_ROSTER) {
      const builds = UPGRADE_PROFILES.map((p) =>
        resolveAircraftBuild({ aircraftId: craft.id, mode: 'express', upgrades: p.upgrades })
      );
      const lv1 = builds[0];
      const lv5 = builds[3];

      // Bounded meta growth caps (Lv1 -> Lv5 without run relics)
      expect(lv5.stats.cruiseSpeed / lv1.stats.cruiseSpeed).toBeLessThanOrEqual(
        1 + META_GROWTH_CAPS.maxSpeedGainMult + 1e-3
      );
      expect(lv5.stats.boostSpeed / lv1.stats.boostSpeed).toBeLessThanOrEqual(
        1 + META_GROWTH_CAPS.maxSpeedGainMult + 1e-3
      );
      expect(lv5.stats.boostCapacity / lv1.stats.boostCapacity).toBeLessThanOrEqual(
        1 + META_GROWTH_CAPS.maxBoostGainMult + 1e-3
      );
      expect(lv5.stats.boostRegen / lv1.stats.boostRegen).toBeLessThanOrEqual(
        1 + META_GROWTH_CAPS.maxBoostGainMult + 1e-3
      );
      expect(lv1.skillCooldownScale - lv5.skillCooldownScale).toBeLessThanOrEqual(
        META_GROWTH_CAPS.maxSkillCdReduction + 1e-3
      );
      expect(lv5.stats.pickupRadius / lv1.stats.pickupRadius).toBeLessThanOrEqual(
        1 + META_GROWTH_CAPS.maxPickupDeliveryGainMult + 1e-2
      );
      expect(lv5.stats.maxHull - lv1.stats.maxHull).toBeLessThanOrEqual(META_GROWTH_CAPS.maxAirframeHullGain);
      expect(lv5.expedition.maxWeight / lv1.expedition.maxWeight).toBeLessThanOrEqual(
        1 + META_GROWTH_CAPS.maxPayloadWeightGainMult + 1e-2
      );

      // Strict non-regression across Lv1 -> Lv2-3 -> Lv4 -> Lv5
      for (let i = 1; i < builds.length; i++) {
        expect(builds[i].stats.cruiseSpeed).toBeGreaterThanOrEqual(builds[i - 1].stats.cruiseSpeed);
        expect(builds[i].stats.boostSpeed).toBeGreaterThanOrEqual(builds[i - 1].stats.boostSpeed);
        expect(builds[i].stats.turnRate).toBeGreaterThanOrEqual(builds[i - 1].stats.turnRate);
        expect(builds[i].stats.maxHull).toBeGreaterThanOrEqual(builds[i - 1].stats.maxHull);
        expect(builds[i].skillCooldownScale).toBeLessThanOrEqual(builds[i - 1].skillCooldownScale);
        expect(builds[i].expedition.maxWeight).toBeGreaterThanOrEqual(builds[i - 1].expedition.maxWeight);
        expect(builds[i].courier.maxWeightKg).toBeGreaterThanOrEqual(builds[i - 1].courier.maxWeightKg);
      }

      // Preview matches actual upgrade and returns null at Lv.3
      for (const track of UPGRADE_TRACK_ORDER) {
        const prev0 = previewTrackUpgradeDelta(craft.id, { propulsion: 0, airframe: 0, avionics: 0 }, track);
        expect(prev0.next).not.toBeNull();
        expect(prev0.next!.upgrades[track]).toBe(1);
        const prevMax = previewTrackUpgradeDelta(craft.id, { propulsion: 3, airframe: 3, avionics: 3 }, track);
        expect(prevMax.next).toBeNull();
      }
    }
  });

  it('proves Identity Preservation Theorem: aircraft archetypes retain defining rankings at Lv.1, Lv.5, and max buffs', () => {
    const checkProfileIdentity = (upgrades: AircraftUpgradeState, withMaxBuffs: boolean) => {
      const byId = Object.fromEntries(
        ALL_AIRCRAFT_IDS.map((id) => [
          id,
          resolveAircraftBuild({
            aircraftId: id,
            mode: 'express',
            upgrades,
            ...(withMaxBuffs
              ? {
                  runRelicStacks: MAX_RELIC_STACKS,
                  tacticalGearIds: ALL_TACTICAL_GEARS,
                  courierRigLevels: MAX_COURIER_RIG_LEVELS,
                  equippedCourierRigs: ALL_COURIER_RIG_IDS,
                }
              : {}),
          }),
        ])
      );

      // 1. Agility archetype: dragonfly-heli & swallow-kite strictly out-turn heavy/interceptor craft
      expect(byId['swallow-kite'].stats.turnRate).toBeGreaterThan(byId['red-biplane'].stats.turnRate);
      expect(byId['dragonfly-heli'].stats.turnRate).toBeGreaterThan(byId['red-biplane'].stats.turnRate);
      expect(byId['swallow-kite'].stats.turnRate).toBeGreaterThan(byId['pigeon-jet'].stats.turnRate);
      expect(byId['swallow-kite'].stats.turnRate).toBeGreaterThan(byId['rocket-pulse'].stats.turnRate);

      // 2. Heavy payload & hull archetype: red-biplane & dragonfly-heli strictly heavier than swallow-kite & maglev-dart
      expect(byId['red-biplane'].expedition.maxWeight).toBeGreaterThan(byId['swallow-kite'].expedition.maxWeight);
      expect(byId['red-biplane'].courier.maxWeightKg).toBeGreaterThan(byId['swallow-kite'].courier.maxWeightKg);
      expect(byId['dragonfly-heli'].expedition.maxWeight).toBeGreaterThan(byId['swallow-kite'].expedition.maxWeight);
      expect(byId['red-biplane'].stats.maxHull).toBeGreaterThan(byId['swallow-kite'].stats.maxHull);

      // 3. Top-speed interceptor class: pigeon-jet / rocket-pulse / maglev-dart strictly top cruise & boost speed
      for (const fastId of ['pigeon-jet', 'rocket-pulse', 'maglev-dart'] as const) {
        for (const slowId of ['swallow-kite', 'dragonfly-heli', 'red-biplane', 'mech-ornithopter'] as const) {
          expect(byId[fastId].stats.cruiseSpeed).toBeGreaterThan(byId[slowId].stats.cruiseSpeed);
          expect(byId[fastId].stats.boostSpeed).toBeGreaterThan(byId[slowId].stats.boostSpeed);
        }
      }

      // 4. Altitude & passive identity preserved
      expect(byId['swallow-kite'].passiveMods.unlockUltraLow).toBe(true);
      expect(byId['mech-ornithopter'].passiveMods.unlockUltraLow).toBe(true);
      expect(byId['imperial-crane'].passiveMods.unlockStratosphere).toBe(true);
      expect(byId['rocket-pulse'].passiveMods.unlockStratosphere).toBe(true);
      expect(byId['imperial-crane'].passiveMods.shieldCharges).toBeGreaterThanOrEqual(1);
    };

    for (const profile of UPGRADE_PROFILES) {
      checkProfileIdentity(profile.upgrades, false);
      checkProfileIdentity(profile.upgrades, true);
    }

    // 5. Pairwise Rank-Order Invariance Theorem: every strict Lv.1 stat ranking holds identically at Lv.5
    const lv1 = Object.fromEntries(
      ALL_AIRCRAFT_IDS.map((id) => [id, resolveAircraftBuild({ aircraftId: id, mode: 'express' })])
    );
    const lv5 = Object.fromEntries(
      ALL_AIRCRAFT_IDS.map((id) => [
        id,
        resolveAircraftBuild({
          aircraftId: id,
          mode: 'express',
          upgrades: { propulsion: 3, airframe: 3, avionics: 3 },
        }),
      ])
    );

    const metrics: readonly ((id: string, map: typeof lv1) => number)[] = [
      (id, m) => m[id].stats.cruiseSpeed,
      (id, m) => m[id].stats.boostSpeed,
      (id, m) => m[id].stats.turnRate,
      (id, m) => m[id].expedition.maxWeight,
      (id, m) => m[id].courier.maxWeightKg,
    ];

    for (const metric of metrics) {
      for (let i = 0; i < ALL_AIRCRAFT_IDS.length; i++) {
        for (let j = i + 1; j < ALL_AIRCRAFT_IDS.length; j++) {
          const a = ALL_AIRCRAFT_IDS[i];
          const b = ALL_AIRCRAFT_IDS[j];
          if (metric(a, lv1) > metric(b, lv1)) {
            expect(metric(a, lv5)).toBeGreaterThan(metric(b, lv5));
          } else if (metric(a, lv1) < metric(b, lv1)) {
            expect(metric(a, lv5)).toBeLessThan(metric(b, lv5));
          }
        }
      }
    }
  });

  it('verifies softCapMultiplier is strictly monotonic & bounded and all mode difficulties resolve cleanly', () => {
    let prev = softCapMultiplier(1.0, 1.2, 1.35);
    for (const raw of [1.1, 1.2, 1.3, 1.5, 2.0, 4.0, 10.0]) {
      const cur = softCapMultiplier(raw, 1.2, 1.35);
      expect(cur).toBeGreaterThan(prev);
      expect(cur).toBeLessThan(1.35);
      prev = cur;
    }

    for (const diff of EXPRESS_DIFFICULTIES) {
      const b = resolveAircraftBuild({ aircraftId: 'pigeon-jet', mode: 'express', expressDifficultyId: diff.id });
      expect(b.express.difficultyId).toBe(diff.id);
      expect(b.express.rewardMult).toBe(diff.rewardMult);
    }
    for (const diff of RAID_DIFFICULTIES) {
      const b = resolveAircraftBuild({ aircraftId: 'red-biplane', mode: 'expedition', raidDifficultyId: diff.id });
      expect(b.expedition.difficultyId).toBe(diff.id);
    }
    for (const shift of COURIER_SHIFTS) {
      const b = resolveAircraftBuild({ aircraftId: 'dragonfly-heli', mode: 'courier', courierShiftId: shift.id });
      expect(b.courier.shiftId).toBe(shift.id);
    }
    expect(Object.keys(AIRCRAFT_BY_ID)).toHaveLength(8);
  });
});
