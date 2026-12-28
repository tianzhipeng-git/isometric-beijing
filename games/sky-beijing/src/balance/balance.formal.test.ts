import { describe, expect, it } from 'vitest';
import { AIRCRAFT_ROSTER, ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { COURIER_RIGS, COURIER_SHIFTS } from '../data/courierCatalog';
import { LOOT_TABLE } from '../data/expeditionLoot';
import { RAID_DIFFICULTIES, TACTICAL_GEAR_LIST } from '../data/expeditionZones';
import { BEIJING_ENCLAVES, LANDMARKS } from '../data/landmarks';
import { SKIN_ROSTER } from '../data/skins';
import type {
  AircraftId,
  CourierShiftId,
  EconomyState,
  ExpressDifficultyId,
  RaidDifficultyId,
  UpgradeTrackId,
} from '../types';
import {
  AIRCRAFT_TIER_UPGRADE_COST_MULT,
  COMPOSITE_LEVEL_THRESHOLDS,
  DIFFICULTY_TIER_ANCHORS,
  EXCHANGE_CONTRACTS,
  SKY_COINS_MAX,
  STARTER_AIRCRAFT_IDS,
  TARGET_VPM,
  TRACK_CUMULATIVE_BONUSES,
  UPGRADE_TRACK_ORDER,
  VPM_TOLERANCE_RATIO,
  deriveSkinPrice,
  deriveTrackUpgradeCost,
} from './anchors';
import {
  COURIER_SHIFT_TIER,
  EXPEDITION_DIFFICULTY_TIER,
  EXPEDITION_REFERENCE_HAUL,
  EXPRESS_DIFFICULTIES,
  MODE_ECONOMY_CONTRACTS,
  applyRunEconomySettlement,
  exchangeCourierFundsToSkyCoins,
  exchangeJingchaoToSkyCoins,
  previewCurrencyExchange,
  settleCourierShiftSkyCoins,
  settleExpeditionRunSkyCoins,
  settleExpressRunSkyCoins,
  settleFreeFlightSkyCoins,
} from './modeContracts';
import {
  AIRCRAFT_UNLOCK_SPECS,
  SKIN_UNLOCK_BY_ID,
  SKIN_UNLOCK_SPECS,
  canPurchaseAircraft,
  canPurchaseSkin,
  canUpgradeAircraftTrack,
  canUseAircraftInMode,
  claimEnclaveDiscoveryReward,
  claimLandmarkDiscoveryReward,
  claimMuseumDiscoveryRewards,
  computeCompositeAircraftLevel,
  createDefaultEconomyState,
  creditSkyCoins,
  getAircraftCompositeLevel,
  getAircraftPrice,
  getTrackStepSpec,
  getTrackUpgradeCost,
  isAircraftUnlocked,
  purchaseAircraft,
  purchaseSkin,
  upgradeAircraftTrack,
} from './progression';
import { analyzeArbitrageEnvelope, analyzeCrossModeVpm, createSeededRng } from './simulator';

const MAX_VPM_MULT = 1 + VPM_TOLERANCE_RATIO;
const MIN_VPM_MULT = 1 - VPM_TOLERANCE_RATIO;

function allSubsets<T>(items: readonly T[]): T[][] {
  const out: T[][] = [[]];
  for (const item of items) {
    for (let i = 0, n = out.length; i < n; i++) out.push([...out[i], item]);
  }
  return out;
}

const sumLines = (lines: readonly { amount: number }[]): number =>
  lines.reduce((s, l) => s + l.amount, 0);

describe('Formal Economic Invariants & No-Arbitrage Proofs', () => {
  describe('1. No-Arbitrage & Zero-Exploit Envelope', () => {
    it('passes the built-in arbitrage audit with zero violations', () => {
      const audit = analyzeArbitrageEnvelope();
      expect(audit.violations).toEqual([]);
      expect(audit.passed).toBe(true);
      expect(audit.maxObservedVpmRatio).toBeLessThanOrEqual(MAX_VPM_MULT);
    });

    it('proves all Expedition difficulty × valid gear subsets × exchange paths stay inside VPM envelope', () => {
      const gearSubsets = allSubsets(TACTICAL_GEAR_LIST);
      expect(gearSubsets).toHaveLength(2 ** TACTICAL_GEAR_LIST.length);

      for (const diff of RAID_DIFFICULTIES) {
        const tier = EXPEDITION_DIFFICULTY_TIER[diff.id];
        const targetVpm = DIFFICULTY_TIER_ANCHORS[tier].targetVpm;
        const durMin = diff.durationSec / 60;
        const gross = EXPEDITION_REFERENCE_HAUL[diff.id];
        for (const subset of gearSubsets) {
          const gearCost = subset.reduce((s, g) => s + g.cost, 0);
          expect(diff.entryFee).toBeGreaterThanOrEqual(0);
          expect(gearCost).toBeGreaterThanOrEqual(0);
          const direct = settleExpeditionRunSkyCoins({
            difficultyId: diff.id, extracted: true, extractedValue: gross,
            keptItemCount: 5, redExtractedCount: tier === 1 ? 0 : 1, durationSec: diff.durationSec,
          });
          expect(sumLines(direct.lines)).toBe(direct.directSkyCoins);
          const exchCoins = Math.max(0, gross - diff.entryFee - gearCost) / EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin;
          expect((direct.directSkyCoins + exchCoins) / durMin).toBeLessThanOrEqual(targetVpm * MAX_VPM_MULT);
        }
      }
    });

    it('proves Courier shifts × overflow exchange and rig costs stay arbitrage-free', () => {
      const payouts: Record<CourierShiftId, number> = { morning_core: 2_600, noon_ring: 5_200, storm_greater: 9_200 };
      for (const shift of COURIER_SHIFTS) {
        const targetVpm = DIFFICULTY_TIER_ANCHORS[COURIER_SHIFT_TIER[shift.id]].targetVpm;
        const payout = payouts[shift.id];
        const direct = settleCourierShiftSkyCoins({
          shiftId: shift.id, passed: true, deliveredCount: shift.targetOrders,
          totalPayout: payout, finalRating: 4.8, durationSec: shift.durationSec,
        });
        expect(sumLines(direct.lines)).toBe(direct.directSkyCoins);
        const totalVpm = (direct.directSkyCoins + payout / EXCHANGE_CONTRACTS.courierFunds.sourcePerSkyCoin) / (shift.durationSec / 60);
        expect(totalVpm).toBeLessThanOrEqual(targetVpm * MAX_VPM_MULT);
      }
      for (const rig of COURIER_RIGS) {
        expect(rig.costs[0]).toBeGreaterThan(0);
        expect(rig.costs[1]).toBeGreaterThan(rig.costs[0]);
        expect(rig.costs[2]).toBeGreaterThan(rig.costs[1]);
      }
    });

    it('blocks micro-session, early-extract, suicide-safebox, and invalid-duration exploits', () => {
      for (const badDur of [0, -10, Number.NaN, Number.NEGATIVE_INFINITY]) {
        expect(settleExpressRunSkyCoins({
          difficultyId: 'apex', deliveries: 10, victory: true, score: 30_000, maxCombo: 10, precisionDeliveries: 10, durationSec: badDur,
        }).directSkyCoins).toBe(0);
        expect(settleExpeditionRunSkyCoins({
          difficultyId: 'classified_beijing', extracted: true, extractedValue: 2_000_000, keptItemCount: 5, redExtractedCount: 1, durationSec: badDur,
        }).directSkyCoins).toBe(0);
        expect(settleCourierShiftSkyCoins({
          shiftId: 'storm_greater', passed: true, deliveredCount: 8, totalPayout: 9_000, finalRating: 5.0, durationSec: badDur,
        }).directSkyCoins).toBe(0);
      }

      // Expedition hutong_knife 60s fast extract (292.5k) & 45s grab (180k)
      const exp60 = settleExpeditionRunSkyCoins({
        difficultyId: 'hutong_knife', extracted: true, extractedValue: 292_500, keptItemCount: 4, redExtractedCount: 0, durationSec: 60,
      });
      expect(sumLines(exp60.lines)).toBe(exp60.directSkyCoins);
      expect((exp60.directSkyCoins + 292_500 / EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin) / 1.0).toBeLessThanOrEqual(TARGET_VPM * MAX_VPM_MULT);

      const exp45 = settleExpeditionRunSkyCoins({
        difficultyId: 'hutong_knife', extracted: true, extractedValue: 180_000, keptItemCount: 2, redExtractedCount: 0, durationSec: 45,
      });
      expect(sumLines(exp45.lines)).toBe(exp45.directSkyCoins);
      expect((exp45.directSkyCoins + 180_000 / EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin) / 0.75).toBeLessThanOrEqual(TARGET_VPM * MAX_VPM_MULT);

      // Expedition classified_beijing 45s suicide safebox (1.52M)
      const suicide = settleExpeditionRunSkyCoins({
        difficultyId: 'classified_beijing', extracted: false, extractedValue: 1_520_000, keptItemCount: 1, redExtractedCount: 1, durationSec: 45,
      });
      expect(sumLines(suicide.lines)).toBe(suicide.directSkyCoins);
      const netExch = Math.max(0, 1_520_000 - 450_000) / EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin;
      expect((suicide.directSkyCoins + netExch) / 0.75).toBeLessThanOrEqual(DIFFICULTY_TIER_ANCHORS[3].targetVpm * MAX_VPM_MULT);

      // Courier morning_core 45s 2-order early quit & Express apex 12s 1-stop crash
      const cour45 = settleCourierShiftSkyCoins({
        shiftId: 'morning_core', passed: false, deliveredCount: 2, totalPayout: 700, finalRating: 4.5, durationSec: 45,
      });
      expect(sumLines(cour45.lines)).toBe(cour45.directSkyCoins);
      expect((cour45.directSkyCoins + 700 / EXCHANGE_CONTRACTS.courierFunds.sourcePerSkyCoin) / 0.75).toBeLessThanOrEqual(TARGET_VPM * MAX_VPM_MULT);

      const expr12 = settleExpressRunSkyCoins({
        difficultyId: 'apex', deliveries: 1, victory: false, score: 4_000, maxCombo: 2, precisionDeliveries: 1, durationSec: 12,
      });
      expect(sumLines(expr12.lines)).toBe(expr12.directSkyCoins);
      expect(expr12.directSkyCoins / 0.2).toBeLessThanOrEqual(DIFFICULTY_TIER_ANCHORS[3].targetVpm * MAX_VPM_MULT);
    });

    it('proves Free Flight has zero time-farming, one-time discoveries never repeat, and exchange terminates at floor', () => {
      for (const dur of [0, 60, 600, 3600, 86400]) expect(settleFreeFlightSkyCoins(dur).directSkyCoins).toBe(0);

      let state = createDefaultEconomyState();
      const lm1 = claimLandmarkDiscoveryReward(state, LANDMARKS[0].id);
      expect(lm1.ok && lm1.gained > 0).toBe(true);
      const lm2 = claimLandmarkDiscoveryReward(lm1.state, LANDMARKS[0].id);
      expect(lm2.ok).toBe(false);
      expect(lm2.gained).toBe(0);

      const enc1 = claimEnclaveDiscoveryReward(lm1.state, BEIJING_ENCLAVES[0].id);
      expect(enc1.ok && enc1.gained > 0).toBe(true);
      expect(claimEnclaveDiscoveryReward(enc1.state, BEIJING_ENCLAVES[0].id).ok).toBe(false);

      state = enc1.state;
      let jingchao = 500_000;
      let loops = 0;
      while (loops < 50) {
        const res = exchangeJingchaoToSkyCoins(state, jingchao);
        if (!res.ok) break;
        expect(res.newSourceBalance).toBeGreaterThanOrEqual(EXCHANGE_CONTRACTS.jingchao.reserveFloor);
        expect(res.sourceSpent).toBe(res.skyCoinsGained * EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin);
        state = res.state;
        jingchao = res.newSourceBalance;
        loops++;
      }
      expect(loops).toBeLessThan(50);
      expect(previewCurrencyExchange('jingchao', jingchao).canExchange).toBe(false);
    });
  });

  describe('2. Cross-Mode VPM Fairness & Risk-Adjusted Tier Monotonicity', () => {
    it('proves all 3 active modes × 3 tiers stay within ±18% and scale strictly T1 < T2 < T3', () => {
      const rows = analyzeCrossModeVpm();
      expect(rows).toHaveLength(9);
      for (const row of rows) {
        expect(row.withinEnvelope).toBe(true);
        expect(row.directVpm).toBeGreaterThanOrEqual(row.targetVpm * MIN_VPM_MULT);
        expect(row.directVpm).toBeLessThanOrEqual(row.targetVpm * MAX_VPM_MULT);
        expect(row.totalVpm).toBeGreaterThanOrEqual(row.targetVpm * MIN_VPM_MULT);
        expect(row.totalVpm).toBeLessThanOrEqual(row.targetVpm * MAX_VPM_MULT);
      }
      for (const mode of ['express', 'expedition', 'courier'] as const) {
        const mr = rows.filter((r) => r.mode === mode).sort((a, b) => a.tier - b.tier);
        expect(mr[0].totalVpm).toBeLessThan(mr[1].totalVpm);
        expect(mr[1].totalVpm).toBeLessThan(mr[2].totalVpm);
        for (const d of MODE_ECONOMY_CONTRACTS[mode].difficulties) {
          expect(d.recommendedLevel).toBe(DIFFICULTY_TIER_ANCHORS[d.tier].recommendedLevel);
          expect(d.rewardMult).toBe(DIFFICULTY_TIER_ANCHORS[d.tier].rewardMult);
        }
      }
    });

    it('proves strictly increasing risk-adjusted expected VPM across Tier 1 -> Tier 2 -> Tier 3', () => {
      const exprEv = EXPRESS_DIFFICULTIES.map((diff, i) => {
        const p = [0.9, 0.78, 0.68][i];
        const win = settleExpressRunSkyCoins({
          difficultyId: diff.id, deliveries: 10, victory: true,
          score: 22_000 * diff.scoreMult, maxCombo: 7, precisionDeliveries: 5, durationSec: diff.expectedDurationSec,
        }).directSkyCoins;
        const fail = settleExpressRunSkyCoins({
          difficultyId: diff.id, deliveries: 6, victory: false,
          score: 12_000 * diff.scoreMult, maxCombo: 4, precisionDeliveries: 3, durationSec: diff.expectedDurationSec * 0.75,
        }).directSkyCoins;
        return (p * win + (1 - p) * fail) / ((p * diff.expectedDurationSec + (1 - p) * diff.expectedDurationSec * 0.75) / 60);
      });
      expect(exprEv[0]).toBeLessThan(exprEv[1]);
      expect(exprEv[1]).toBeLessThan(exprEv[2]);

      const expEv = RAID_DIFFICULTIES.slice(0, 3).map((diff, i) => {
        const p = [0.86, 0.76, 0.66][i];
        const ref = EXPEDITION_REFERENCE_HAUL[diff.id];
        const okDirect = settleExpeditionRunSkyCoins({
          difficultyId: diff.id, extracted: true, extractedValue: ref, keptItemCount: 5, redExtractedCount: i > 0 ? 1 : 0, durationSec: diff.durationSec,
        }).directSkyCoins;
        const okExch = Math.max(0, ref - diff.entryFee) / EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin;
        const failDirect = settleExpeditionRunSkyCoins({
          difficultyId: diff.id, extracted: false, extractedValue: ref * 0.22, keptItemCount: 2, redExtractedCount: 0, durationSec: diff.durationSec * 0.7,
        }).directSkyCoins;
        return (p * (okDirect + okExch) + (1 - p) * failDirect) / ((p * diff.durationSec + (1 - p) * diff.durationSec * 0.7) / 60);
      });
      expect(expEv[0]).toBeLessThan(expEv[1]);
      expect(expEv[1]).toBeLessThan(expEv[2]);

      const courEv = COURIER_SHIFTS.map((shift, i) => {
        const p = [0.88, 0.8, 0.72][i];
        const okPay = shift.targetEarnings * 1.08;
        const failPay = shift.targetEarnings * 0.6;
        const okDirect = settleCourierShiftSkyCoins({
          shiftId: shift.id, passed: true, deliveredCount: shift.targetOrders, totalPayout: okPay, finalRating: 4.5, durationSec: shift.durationSec,
        }).directSkyCoins;
        const failDirect = settleCourierShiftSkyCoins({
          shiftId: shift.id, passed: false, deliveredCount: Math.max(2, shift.targetOrders - 2), totalPayout: failPay, finalRating: 3.4, durationSec: shift.durationSec,
        }).directSkyCoins;
        const exch = (p * okPay + (1 - p) * failPay) / EXCHANGE_CONTRACTS.courierFunds.sourcePerSkyCoin;
        return (p * okDirect + (1 - p) * failDirect + exch) / (shift.durationSec / 60);
      });
      expect(courEv[0]).toBeLessThan(courEv[1]);
      expect(courEv[1]).toBeLessThan(courEv[2]);
    });
  });

  describe('3. Monotonicity & Smooth Marginal Value Curves', () => {
    it('proves aircraft prices, upgrade costs, composite thresholds, skins, and marginal power-per-coin are strictly monotonic', () => {
      expect(AIRCRAFT_UNLOCK_SPECS).toHaveLength(8);
      const starters = AIRCRAFT_UNLOCK_SPECS.filter((s) => s.tier === 'starter');
      const paid = AIRCRAFT_UNLOCK_SPECS.filter((s) => s.tier !== 'starter');
      expect(starters.map((s) => s.aircraftId)).toEqual([...STARTER_AIRCRAFT_IDS]);
      for (const s of starters) expect(s.price).toBe(0);
      for (let i = 0; i < paid.length; i++) {
        expect(paid[i].price).toBeGreaterThan(0);
        if (i > 0) {
          expect(paid[i].price).toBeGreaterThan(paid[i - 1].price);
          expect(paid[i].targetCumulativeHours).toBeGreaterThan(paid[i - 1].targetCumulativeHours);
          const ratio = paid[i].price / paid[i - 1].price;
          expect(ratio).toBeGreaterThanOrEqual(1.1);
          expect(ratio).toBeLessThanOrEqual(1.85);
        }
      }

      for (let i = 1; i < COMPOSITE_LEVEL_THRESHOLDS.length; i++) {
        expect(COMPOSITE_LEVEL_THRESHOLDS[i]).toBeGreaterThan(COMPOSITE_LEVEL_THRESHOLDS[i - 1]);
      }
      const seenLevels = new Set<number>();
      let prevLv = 1;
      for (let steps = 0; steps <= 9; steps++) {
        const lv = computeCompositeAircraftLevel({
          propulsion: Math.min(3, steps) as 0 | 1 | 2 | 3,
          airframe: Math.min(3, Math.max(0, steps - 3)) as 0 | 1 | 2 | 3,
          avionics: Math.min(3, Math.max(0, steps - 6)) as 0 | 1 | 2 | 3,
        });
        expect(lv).toBeGreaterThanOrEqual(prevLv);
        seenLevels.add(lv);
        prevLv = lv;
      }
      expect(Array.from(seenLevels).sort()).toEqual([1, 2, 3, 4, 5]);

      const tiers = ['starter', 'mid', 'flagship'] as const;
      for (let t = 0; t < tiers.length; t++) {
        const [c1, c2, c3] = ([1, 2, 3] as const).map((lv) => deriveTrackUpgradeCost(tiers[t], lv));
        expect(c1).toBeLessThan(c2);
        expect(c2).toBeLessThan(c3);
        if (t > 0) {
          expect(AIRCRAFT_TIER_UPGRADE_COST_MULT[tiers[t]]).toBeGreaterThan(AIRCRAFT_TIER_UPGRADE_COST_MULT[tiers[t - 1]]);
          expect(c1).toBeGreaterThan(deriveTrackUpgradeCost(tiers[t - 1], 1));
        }
      }

      for (const craft of AIRCRAFT_ROSTER) {
        for (const track of UPGRADE_TRACK_ORDER) {
          const ppc = ([1, 2, 3] as const).map((lv) => {
            const s = getTrackStepSpec(craft.id, track, lv);
            return s.marginalPowerScore / s.cost;
          });
          expect(ppc[0]).toBeGreaterThan(ppc[1]);
          expect(ppc[1]).toBeGreaterThan(ppc[2]);
        }
      }

      const pCost = ([1, 2, 3] as const).map((lv) => deriveTrackUpgradeCost('starter', lv));
      const spdDeltas = [
        TRACK_CUMULATIVE_BONUSES.propulsion[1].cruiseSpeedMult,
        TRACK_CUMULATIVE_BONUSES.propulsion[2].cruiseSpeedMult - TRACK_CUMULATIVE_BONUSES.propulsion[1].cruiseSpeedMult,
        TRACK_CUMULATIVE_BONUSES.propulsion[3].cruiseSpeedMult - TRACK_CUMULATIVE_BONUSES.propulsion[2].cruiseSpeedMult,
      ];
      expect(spdDeltas[0] / pCost[0]).toBeGreaterThan(spdDeltas[1] / pCost[1]);
      expect(spdDeltas[1] / pCost[1]).toBeGreaterThan(spdDeltas[2] / pCost[2]);

      expect(SKIN_UNLOCK_SPECS).toHaveLength(SKIN_ROSTER.length);
      expect(deriveSkinPrice('epic', 'starter')).toBeLessThan(deriveSkinPrice('epic', 'mid'));
      expect(deriveSkinPrice('epic', 'mid')).toBeLessThan(deriveSkinPrice('epic', 'flagship'));
      expect(deriveSkinPrice('legendary', 'starter')).toBeLessThan(deriveSkinPrice('legendary', 'mid'));
      expect(deriveSkinPrice('legendary', 'mid')).toBeLessThan(deriveSkinPrice('legendary', 'flagship'));
      for (const craft of AIRCRAFT_ROSTER) {
        const skins = SKIN_UNLOCK_SPECS.filter((s) => s.aircraftId === craft.id);
        const def = skins.find((s) => s.isDefault)!;
        const epic = skins.find((s) => !s.isDefault && !s.requiresMilestone)!;
        const leg = skins.find((s) => s.requiresMilestone)!;
        expect(def.price).toBe(0);
        expect(epic.price).toBeGreaterThan(0);
        expect(leg.price).toBeGreaterThan(epic.price);
      }
    });
  });

  describe('4. No Soft-Lock / Bankruptcy Recovery Proof', () => {
    it('proves worst-case (0, 0, 0, starter Lv.1) can enter every active mode for free and recover to full progression', () => {
      let state = createDefaultEconomyState();
      expect(state.skyCoins).toBe(0);
      expect(getAircraftCompositeLevel(state, 'swallow-kite')).toBe(1);

      for (const mode of ['express', 'expedition', 'courier'] as const) {
        expect(canUseAircraftInMode(state, 'swallow-kite', mode)).toBe(true);
        const t1 = MODE_ECONOMY_CONTRACTS[mode].difficulties.find((d) => d.tier === 1)!;
        expect(t1.entryFee).toBe(0);
        expect(t1.recommendedLevel).toBe(1);
      }

      const exprPay = settleExpressRunSkyCoins({
        difficultyId: 'standard', deliveries: 4, victory: false, score: 7_500, maxCombo: 3, precisionDeliveries: 1, durationSec: 120,
      });
      const expPay = settleExpeditionRunSkyCoins({
        difficultyId: 'hutong_knife', extracted: true, extractedValue: 160_000, keptItemCount: 3, redExtractedCount: 0, durationSec: 150,
      });
      const courPay = settleCourierShiftSkyCoins({
        shiftId: 'morning_core', passed: false, deliveredCount: 3, totalPayout: 1_200, finalRating: 3.5, durationSec: 210,
      });
      expect(exprPay.directSkyCoins).toBeGreaterThan(0);
      expect(expPay.directSkyCoins).toBeGreaterThan(0);
      expect(courPay.directSkyCoins).toBeGreaterThan(0);

      for (let runs = 0; state.skyCoins < getAircraftPrice('pigeon-jet') && runs < 30; runs++) {
        state = applyRunEconomySettlement(state, { mode: 'express', direct: exprPay }).state;
      }
      const buy = purchaseAircraft(state, 'pigeon-jet');
      expect(buy.ok).toBe(true);
      expect(isAircraftUnlocked(buy.state, 'pigeon-jet')).toBe(true);
    });
  });

  describe('5. Transaction Atomicity, Edge Hardening & Conservation (600-op Fuzz)', () => {
    it('rejects NaN/Infinity balances, milestone bypasses, and cap-burn exchanges with exact conservation', () => {
      const base = createDefaultEconomyState();
      for (const badBal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -100]) {
        const corrupt: EconomyState = { ...base, skyCoins: badBal };
        expect(canPurchaseAircraft(corrupt, 'pigeon-jet').ok).toBe(false);
        expect(purchaseAircraft(corrupt, 'pigeon-jet').ok).toBe(false);
        expect(canUpgradeAircraftTrack(corrupt, 'swallow-kite', 'propulsion').ok).toBe(false);
        expect(upgradeAircraftTrack(corrupt, 'swallow-kite', 'propulsion').ok).toBe(false);
        expect(canPurchaseSkin(corrupt, 'swallow-kite-sakura').ok).toBe(false);
        expect(purchaseSkin(corrupt, 'swallow-kite-sakura').ok).toBe(false);
      }

      const rich = creditSkyCoins(base, 50_000);
      expect(purchaseSkin(rich, 'swallow-kite-fenghuang', []).error).toBe('MILESTONE_NOT_MET');
      expect(purchaseSkin(rich, 'swallow-kite-fenghuang', ['swallow-kite']).ok).toBe(true);

      // Exact conservation at SKY_COINS_MAX headroom boundary
      const nearCap = creditSkyCoins(base, SKY_COINS_MAX - 9);
      const ex = exchangeJingchaoToSkyCoins(nearCap, 1_100_000, 1_000_000);
      expect(ex.ok).toBe(true);
      expect(ex.skyCoinsGained).toBe(9);
      expect(ex.newSkyCoins).toBe(SKY_COINS_MAX);
      expect(ex.sourceSpent).toBe(9 * EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin);
      expect(ex.newSourceBalance).toBe(1_100_000 - ex.sourceSpent);

      const atCap = creditSkyCoins(base, SKY_COINS_MAX);
      const exCap = exchangeCourierFundsToSkyCoins(atCap, 10_000, 5_000);
      expect(exCap.ok).toBe(false);
      expect(exCap.sourceSpent).toBe(0);
      expect(exCap.newSourceBalance).toBe(10_000);
    });

    it('preserves exact conservation laws & non-negative integers across 600 fuzzed operations', () => {
      const rng = createSeededRng(9021077);
      let state = createDefaultEconomyState();
      let jingchao = 200_000;
      let courierFunds = 600;
      let totalInflow = 0;
      let totalOutflow = 0;

      const skinIds = SKIN_ROSTER.map((s) => s.id);
      const expressDiffs: readonly ExpressDifficultyId[] = ['standard', 'gale', 'apex'];
      const raidDiffs: readonly RaidDifficultyId[] = ['hutong_knife', 'ring_expedition', 'classified_beijing'];
      const shiftIds: readonly CourierShiftId[] = ['morning_core', 'noon_ring', 'storm_greater'];

      for (let step = 0; step < 600; step++) {
        const beforeSnap = JSON.stringify(state);
        const op = Math.floor(rng() * 8);

        if (op === 0) {
          const m = Math.floor(rng() * 3);
          const direct =
            m === 0
              ? settleExpressRunSkyCoins({
                  difficultyId: expressDiffs[Math.floor(rng() * 3)], deliveries: Math.floor(rng() * 12),
                  victory: rng() < 0.6, score: Math.floor(rng() * 30_000), maxCombo: Math.floor(rng() * 12),
                  precisionDeliveries: Math.floor(rng() * 8), durationSec: 60 + Math.floor(rng() * 200),
                })
              : m === 1
                ? settleExpeditionRunSkyCoins({
                    difficultyId: raidDiffs[Math.floor(rng() * 3)], extracted: rng() < 0.75,
                    extractedValue: Math.floor(rng() * 1_500_000), keptItemCount: Math.floor(rng() * 6),
                    redExtractedCount: rng() < 0.2 ? 1 : 0, durationSec: 60 + Math.floor(rng() * 180),
                  })
                : settleCourierShiftSkyCoins({
                    shiftId: shiftIds[Math.floor(rng() * 3)], passed: rng() < 0.75,
                    deliveredCount: Math.floor(rng() * 10), totalPayout: Math.floor(rng() * 8_000),
                    finalRating: 2 + rng() * 3, durationSec: 90 + Math.floor(rng() * 180),
                  });
          if (m === 1) jingchao += Math.floor(rng() * 600_000);
          if (m === 2) courierFunds += Math.floor(rng() * 4_000);
          const res = applyRunEconomySettlement(state, {
            mode: m === 0 ? 'express' : m === 1 ? 'expedition' : 'courier',
            direct,
            newLandmarkIds: rng() < 0.25 ? [LANDMARKS[Math.floor(rng() * LANDMARKS.length)].id] : [],
            newEnclaveIds: rng() < 0.05 ? [BEIJING_ENCLAVES[Math.floor(rng() * BEIJING_ENCLAVES.length)].id] : [],
            newMuseumItemIds: rng() < 0.2 ? [LOOT_TABLE[Math.floor(rng() * LOOT_TABLE.length)].id] : [],
          });
          expect(JSON.stringify(state)).toBe(beforeSnap);
          const gain = res.state.skyCoins - state.skyCoins;
          expect(gain).toBe(Math.min(SKY_COINS_MAX - state.skyCoins, res.breakdown.totalSkyCoins));
          totalInflow += gain;
          state = res.state;
        } else if (op === 1) {
          const craftId: AircraftId = ALL_AIRCRAFT_IDS[Math.floor(rng() * ALL_AIRCRAFT_IDS.length)];
          const res = purchaseAircraft(state, craftId);
          expect(JSON.stringify(state)).toBe(beforeSnap);
          if (res.ok) {
            expect(res.spent).toBe(getAircraftPrice(craftId));
            expect(state.skyCoins - res.state.skyCoins).toBe(res.spent);
            totalOutflow += res.spent;
          } else {
            expect(res.spent).toBe(0);
          }
          state = res.state;
        } else if (op === 2) {
          const craftId: AircraftId = ALL_AIRCRAFT_IDS[Math.floor(rng() * ALL_AIRCRAFT_IDS.length)];
          const track: UpgradeTrackId = UPGRADE_TRACK_ORDER[Math.floor(rng() * 3)];
          const expCost = getTrackUpgradeCost(craftId, track, state.aircraftUpgrades[craftId][track]);
          const res = upgradeAircraftTrack(state, craftId, track);
          expect(JSON.stringify(state)).toBe(beforeSnap);
          if (res.ok) {
            expect(res.spent).toBe(expCost);
            expect(state.skyCoins - res.state.skyCoins).toBe(res.spent);
            totalOutflow += res.spent;
          } else {
            expect(res.spent).toBe(0);
          }
          state = res.state;
        } else if (op === 3) {
          const skinId = skinIds[Math.floor(rng() * skinIds.length)];
          const res = purchaseSkin(state, skinId, []);
          expect(JSON.stringify(state)).toBe(beforeSnap);
          if (res.ok) {
            expect(res.spent).toBe(SKIN_UNLOCK_BY_ID[skinId].price);
            expect(state.skyCoins - res.state.skyCoins).toBe(res.spent);
            totalOutflow += res.spent;
          } else {
            expect(res.spent).toBe(0);
          }
          state = res.state;
        } else if (op === 4 || op === 5) {
          const isJc = op === 4;
          const res = isJc
            ? exchangeJingchaoToSkyCoins(state, jingchao, rng() < 0.5 ? undefined : Math.floor((rng() - 0.1) * 400_000))
            : exchangeCourierFundsToSkyCoins(state, courierFunds, rng() < 0.5 ? undefined : Math.floor((rng() - 0.1) * 4_000));
          expect(JSON.stringify(state)).toBe(beforeSnap);
          const contract = EXCHANGE_CONTRACTS[isJc ? 'jingchao' : 'courierFunds'];
          if (res.ok) {
            expect(res.newSourceBalance).toBeGreaterThanOrEqual(contract.reserveFloor);
            expect(res.sourceSpent).toBe(res.skyCoinsGained * contract.sourcePerSkyCoin);
            expect(res.newSkyCoins - state.skyCoins).toBe(res.skyCoinsGained);
            totalInflow += res.skyCoinsGained;
            if (isJc) jingchao = res.newSourceBalance;
            else courierFunds = res.newSourceBalance;
          } else {
            expect(res.sourceSpent).toBe(0);
            expect(res.skyCoinsGained).toBe(0);
          }
          state = res.state;
        } else if (op === 6) {
          const res = claimLandmarkDiscoveryReward(state, LANDMARKS[Math.floor(rng() * LANDMARKS.length)].id);
          totalInflow += res.state.skyCoins - state.skyCoins;
          state = res.state;
        } else {
          const res = claimMuseumDiscoveryRewards(state, [LOOT_TABLE[Math.floor(rng() * LOOT_TABLE.length)].id]);
          totalInflow += res.state.skyCoins - state.skyCoins;
          state = res.state;
        }

        expect(Number.isInteger(state.skyCoins)).toBe(true);
        expect(state.skyCoins).toBeGreaterThanOrEqual(0);
        expect(state.skyCoins).toBeLessThanOrEqual(SKY_COINS_MAX);
        expect(state.skyCoins).toBe(totalInflow - totalOutflow);
        expect(new Set(state.unlockedAircraft).size).toBe(state.unlockedAircraft.length);
        expect(new Set(state.unlockedSkins).size).toBe(state.unlockedSkins.length);
        expect(new Set(state.claimedLandmarkRewards).size).toBe(state.claimedLandmarkRewards.length);
        expect(new Set(state.claimedEnclaveRewards).size).toBe(state.claimedEnclaveRewards.length);
        expect(new Set(state.claimedMuseumRewards).size).toBe(state.claimedMuseumRewards.length);
        expect(jingchao).toBeGreaterThanOrEqual(0);
        expect(courierFunds).toBeGreaterThanOrEqual(0);
      }
    });
  });
});
