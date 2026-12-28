import { describe, expect, it } from 'vitest';
import { applyHideoutToExpeditionBuild, resolveAircraftBuild, SAFETY_CLAMPS } from '../../balance';
import { LOOT_BY_ID, RELIC_SETS } from '../../data/expeditionLoot';
import { AIRCRAFT_CARGO_SPECS } from '../../data/expeditionLoadout';
import {
  BLACK_MARKET_REFRESH_COST,
  buildBlackMarketOffers,
  computeActiveRelicSetBonuses,
  computeHideoutBonuses,
} from '../../data/expeditionMeta';
import { CargoManager } from './cargoGrid';
import { ExpeditionConsumableSystem, SCAN_PULSE_RADIUS_PX } from './consumableSystem';
import { ExpeditionContractTracker } from './contractTracker';
import {
  canEnterDifficulty,
  claimContractRewardInStash,
  createDefaultExpeditionStash,
  deductRaidCost,
  purchaseBlackMarketOfferInStash,
  refreshBlackMarketInStash,
  toggleActiveContractInStash,
  upgradeHideoutFacilityInStash,
} from '../expeditionStash';

describe('Expedition Meta Progression — Hideout, Contracts, Consumables & Black Market', () => {
  it('upgrades Hideout facilities with cash + salvage and enforces SAFETY_CLAMPS', () => {
    let stash = createDefaultExpeditionStash('2026-05-01');
    stash.jingchao = 10_000_000;
    stash.salvage['salvage-titanium-alloy'] = 40;
    stash.salvage['salvage-cipher-module'] = 40;

    for (let i = 0; i < 4; i++) {
      const res = upgradeHideoutFacilityInStash(stash, 'safe_vault');
      expect(res.ok).toBe(true);
      stash = res.stash;
    }
    expect(stash.hideoutLevels.safe_vault).toBe(4);
    expect(upgradeHideoutFacilityInStash(stash, 'safe_vault').ok).toBe(false);

    const bonuses = computeHideoutBonuses(stash.hideoutLevels);
    expect(bonuses.extraSafeCols).toBe(2);
    expect(bonuses.extraSafeRows).toBe(1);
    expect(bonuses.autoSafePurple).toBe(true);

    const baseExp = resolveAircraftBuild({ aircraftId: 'red-biplane', mode: 'expedition' }).expedition;
    const upgraded = applyHideoutToExpeditionBuild(baseExp, stash.hideoutLevels);
    expect(upgraded.safeCols).toBeLessThanOrEqual(SAFETY_CLAMPS.expedition.safeCols.max);
    expect(upgraded.safeRows).toBeLessThanOrEqual(SAFETY_CLAMPS.expedition.safeRows.max);
  });

  it('tracks and claims faction contract chains, awarding rep XP, cash, keycards, and unlocking follow-ups', () => {
    let stash = createDefaultExpeditionStash('2026-05-01');
    const tracker = new ExpeditionContractTracker(stash);
    const mgr = new CargoManager({ spec: AIRCRAFT_CARGO_SPECS['swallow-kite'] });
    mgr.addItem(LOOT_BY_ID['shichahai-gold-whistle']);
    const settlement = mgr.buildRunSettlement(true, 'hutong_knife', [], 0, 0);

    const delta = tracker.evaluateSettlement(
      settlement,
      {
        districtsVisited: ['forbidden_citadel', 'hutong_alley', 'cbd_canyon'],
        vaultsBreached: 0,
        relaysHacked: 0,
        eventsCompleted: 0,
        extractedViaKind: 'lightweight_glider',
      },
      {
        killsByArchetype: { scavenger: 2, interceptor: 1, gunship: 0, jammer: 0, ace_hunter: 0 },
        totalKills: 3,
        perfectCounters: 0,
        tailCrits: 0,
        highGroundHits: 0,
        empStuns: 0,
        aceDowned: 0,
      }
    );

    expect(delta.newlyReachedIds).toContain('lu_01_hutong_recon');
    expect(delta.newlyReachedIds).toContain('tie_01_light_glider');
    expect(delta.newlyReachedIds).toContain('shuang_01_first_blood');

    stash.contractProgress = { ...stash.contractProgress, ...delta.updatedProgress };
    const claimed = claimContractRewardInStash(stash, 'lu_01_hutong_recon');
    expect(claimed.ok).toBe(true);
    expect(claimed.stash.completedContractIds).toContain('lu_01_hutong_recon');
    expect(claimed.stash.contacts.curator_lu.level).toBe(2);
    expect(claimed.stash.activeContractIds).toContain('lu_02_royal_lakes');

    // Cannot toggle locked prereq contract
    expect(toggleActiveContractInStash(claimed.stash, 'lu_05_red_treasure').ok).toBe(false);
  });

  it('gates T4 blackout_apex behind keycard or Contact Lv.4 and consumes keycard when rep < 4', () => {
    const stash = createDefaultExpeditionStash('2026-05-01');
    stash.jingchao = 2_000_000;
    expect(canEnterDifficulty(stash, 'blackout_apex').ok).toBe(false);

    stash.keycards['key-blackout-pass'] = 1;
    expect(canEnterDifficulty(stash, 'blackout_apex').ok).toBe(true);
    const ded = deductRaidCost(stash, 'blackout_apex', [], 'pulse_cannon', [], []);
    expect(ded.ok).toBe(true);
    expect(ded.consumedKeycardId).toBe('key-blackout-pass');
    expect(ded.stash.keycards['key-blackout-pass']).toBeUndefined();

    // Rep Lv.4 unlocks blackout_apex without consuming keycards
    const repStash = createDefaultExpeditionStash('2026-05-01');
    repStash.jingchao = 2_000_000;
    repStash.contacts.curator_lu = { xp: 700, level: 4 };
    expect(canEnterDifficulty(repStash, 'blackout_apex').usesKeycard).toBeUndefined();
    expect(deductRaidCost(repStash, 'blackout_apex', [], 'pulse_cannon').ok).toBe(true);
  });

  it('operates Black Market barter offers, manual refresh, and Relic Set resonance', () => {
    let stash = createDefaultExpeditionStash('2026-05-01');
    stash.jingchao = 1_000_000;
    const offers = buildBlackMarketOffers(stash.blackMarketSeed, stash.blackMarketBoughtIds);
    expect(offers).toHaveLength(4);

    const buy = purchaseBlackMarketOfferInStash(stash, offers[2].id); // Titanium alloy crate
    expect(buy.ok).toBe(true);
    expect(buy.stash.salvage['salvage-titanium-alloy']).toBe(3);
    expect(purchaseBlackMarketOfferInStash(buy.stash, offers[2].id).ok).toBe(false);

    const beforeRefresh = buy.stash.jingchao;
    const ref = refreshBlackMarketInStash(buy.stash);
    expect(ref.ok).toBe(true);
    expect(ref.stash.jingchao).toBe(beforeRefresh - BLACK_MARKET_REFRESH_COST);
    expect(ref.stash.blackMarketBoughtIds).toHaveLength(0);

    // Relic Set resonance activates once all items in set are extracted
    const firstSet = RELIC_SETS[0];
    for (const id of firstSet.itemIds) {
      stash.museum[id] = { itemId: id, firstExtractedAt: '2026-05-01', extractedCount: 1, highestValue: 100_000 };
    }
    const setBonuses = computeActiveRelicSetBonuses(stash);
    expect(setBonuses.lootValueMult).toBeGreaterThan(1.0);
  });

  it('executes tactical consumable slots with cooldowns and active timers', () => {
    const belt = new ExpeditionConsumableSystem([
      { id: 'repair_kit', count: 2 },
      { id: 'scan_pulse', count: 1 },
    ]);
    const r1 = belt.useSlot(0);
    expect(r1?.healHull).toBe(1);
    expect(r1?.boostAdd).toBe(35);
    expect(belt.useSlot(0)).toBeNull(); // On cooldown

    const p1 = belt.useSlot(1);
    expect(p1?.scanPulseDurationSec).toBe(12);
    expect(belt.isScanPulseActive()).toBe(true);
    expect(belt.getScanPulseRadius()).toBe(SCAN_PULSE_RADIUS_PX);

    belt.update(10.5);
    expect(belt.useSlot(0)?.healHull).toBe(1); // 2nd charge ready after 10s CD
    belt.update(2.0);
    expect(belt.isScanPulseActive()).toBe(false);
  });
});
