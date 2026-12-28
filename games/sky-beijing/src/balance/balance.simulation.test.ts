import { describe, expect, it } from 'vitest';
import { ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { SKIN_ROSTER } from '../data/skins';
import { SKY_COINS_MAX } from './anchors';
import { getTotalEconomyCompletionCost } from './progression';
import {
  ALL_PLAYER_ARCHETYPES,
  runMonteCarloSuite,
  simulatePlayerJourney,
} from './simulator';

describe('Monte Carlo Multi-Archetype Player Journey Simulations', () => {
  it('is 100% deterministic for a fixed seed and obeys exact coin accounting across all 5 personas', () => {
    for (const archetype of ALL_PLAYER_ARCHETYPES) {
      const runA = simulatePlayerJourney(archetype, { seed: 20260401, simulatedHours: 12 });
      const runB = simulatePlayerJourney(archetype, { seed: 20260401, simulatedHours: 12 });

      expect(runA).toEqual(runB);
      expect(runA.bankruptcies).toBe(0);
      expect(runA.runsCompleted).toBeGreaterThan(50);
      expect(runA.endingSkyCoins).toBe(runA.totalSkyCoinsEarned - runA.totalSkyCoinsSpent);
      expect(runA.endingSkyCoins).toBeGreaterThanOrEqual(0);
      expect(runA.endingSkyCoins).toBeLessThan(SKY_COINS_MAX);
      expect(runA.unlockedAircraftCount).toBe(ALL_AIRCRAFT_IDS.length);
    }
  });

  it('satisfies P10/P50/P90 pacing, zero bankruptcy, cross-persona fairness, and anti-inflation bounds over 0h..12h', () => {
    const suite = runMonteCarloSuite({
      trialsPerArchetype: 40,
      simulatedHours: 12,
      baseSeed: 20260401,
    });

    const avgVpms: number[] = [];

    for (const archetype of ALL_PLAYER_ARCHETYPES) {
      const summary = suite.archetypes[archetype];
      avgVpms.push(summary.avgEffectiveVpm);

      // 1. Zero bankruptcy rate across all 40 Monte Carlo trials
      expect(summary.bankruptcyRate).toBe(0);

      // 2. First new aircraft unlock within ~10–30 min (P50 strictly within 12–30 min = 0.20h–0.50h)
      expect(summary.firstNewAircraftHr.p10).not.toBeNull();
      expect(summary.firstNewAircraftHr.p50).not.toBeNull();
      expect(summary.firstNewAircraftHr.p90).not.toBeNull();
      expect(summary.firstNewAircraftHr.p10!).toBeGreaterThanOrEqual(0.15);
      expect(summary.firstNewAircraftHr.p50!).toBeGreaterThanOrEqual(0.20);
      expect(summary.firstNewAircraftHr.p50!).toBeLessThanOrEqual(0.50);
      expect(summary.firstNewAircraftHr.p90!).toBeLessThanOrEqual(0.55);

      // 3. First Lv.3 aircraft milestone within ~24–66 min (unlocks Tier 2 comfort smoothly)
      expect(summary.firstLevel3Hr.p50).not.toBeNull();
      expect(summary.firstLevel3Hr.p50!).toBeGreaterThanOrEqual(0.40);
      expect(summary.firstLevel3Hr.p50!).toBeLessThanOrEqual(1.10);

      // 4. All 8 aircraft unlocked within ~2.0h–4.5h across P10/P50/P90
      expect(summary.all8AircraftHr.p10).not.toBeNull();
      expect(summary.all8AircraftHr.p50).not.toBeNull();
      expect(summary.all8AircraftHr.p90).not.toBeNull();
      expect(summary.all8AircraftHr.p10!).toBeGreaterThanOrEqual(2.0);
      expect(summary.all8AircraftHr.p50!).toBeGreaterThanOrEqual(2.0);
      expect(summary.all8AircraftHr.p50!).toBeLessThanOrEqual(4.5);
      expect(summary.all8AircraftHr.p90!).toBeLessThanOrEqual(4.5);
      expect(summary.unlockedAircraftAtEnd.p10).toBe(ALL_AIRCRAFT_IDS.length);

      // 5. No runaway inflation at 12h horizon (ending balance well below cap)
      expect(summary.endingSkyCoins.p10).toBeGreaterThanOrEqual(0);
      expect(summary.endingSkyCoins.p90).toBeLessThan(80_000);
      expect(summary.avgEffectiveVpm).toBeGreaterThanOrEqual(115);
      expect(summary.avgEffectiveVpm).toBeLessThanOrEqual(220);
    }

    // 6. Cross-persona VPM fairness: no single playstyle dominates by >1.45x
    const minVpm = Math.min(...avgVpms);
    const maxVpm = Math.max(...avgVpms);
    expect(maxVpm / minVpm).toBeLessThanOrEqual(1.45);
  });

  it('proves 100% completion (8 aircraft, all Lv.5, all 24 skins) is realistically achievable within 15h for every persona', () => {
    const completionCost = getTotalEconomyCompletionCost();
    expect(completionCost.grandTotal).toBeGreaterThan(80_000);
    expect(completionCost.grandTotal).toBeLessThan(200_000);

    for (const archetype of ALL_PLAYER_ARCHETYPES) {
      const res = simulatePlayerJourney(archetype, { seed: 777001, simulatedHours: 15 });
      expect(res.bankruptcies).toBe(0);
      expect(res.unlockedAircraftCount).toBe(ALL_AIRCRAFT_IDS.length);
      expect(res.maxedAircraftCount).toBe(ALL_AIRCRAFT_IDS.length);
      expect(res.unlockedSkinsCount).toBe(SKIN_ROSTER.length);
      expect(res.milestones.fullCompletionHr).not.toBeNull();
      expect(res.milestones.fullCompletionHr!).toBeGreaterThanOrEqual(7.5);
      expect(res.milestones.fullCompletionHr!).toBeLessThanOrEqual(15.0);
    }
  });
});
