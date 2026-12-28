import { describe, expect, it } from 'vitest';
import { LOOT_BY_ID, LOOT_TABLE } from '../../data/expeditionLoot';
import { AIRCRAFT_CARGO_SPECS, CRATE_BY_TIER, EXTRACTION_BY_ID } from '../../data/expeditionZones';
import type { ActiveCrate } from '../../types/expedition';
import { collectExpeditionLootItem } from '../modes/expeditionSessionHelpers';
import { createFlightState, type FlightState } from '../physics';
import { AiRivalSystem } from './aiRivals';
import { CargoManager } from './cargoGrid';
import { ExpeditionCombatSystem } from './combatSystem';
import { CrateSystem } from './crateSystem';
import { ExtractionSystem } from './extractionSystem';
import { InteractableSystem } from './interactables';
import { WorldEventSystem } from './worldEvents';
import { ExpeditionWorldRules } from './worldRules';

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const makeFlight = (overrides: Partial<FlightState> = {}): FlightState => ({
  ...createFlightState('swallow-kite'),
  ...overrides,
});

describe('CrateSystem', () => {
  it('spawns core/mid_ring/outer crates and idempotent Qinghe enclave vaults', () => {
    const sys = new CrateSystem('ring_expedition', makeRng(42));
    const zones = new Set(sys.getCrates().map((c) => c.zone));
    expect(zones.has('core') && zones.has('mid_ring') && zones.has('outer')).toBe(true);

    const vault = sys.spawnEnclaveVault('qinghe-west-exclave', makeRng(7), 'ring_expedition');
    expect(vault?.tier).toBe('enclave_vault');
    expect(vault?.items.some((s) => ['gold', 'red'].includes(LOOT_BY_ID[s.itemId].rarity))).toBe(true);
    expect(sys.spawnEnclaveVault('qinghe-west-exclave', makeRng(9))).toBe(vault);
  });

  it('never spawns crates overlapping active extraction zones across all raid difficulties', () => {
    for (const diff of ['hutong_knife', 'ring_expedition', 'classified_beijing', 'blackout_apex'] as const) {
      for (let seed = 1; seed <= 20; seed++) {
        const rng = makeRng(seed * 97 + diff.length);
        const extraction = new ExtractionSystem(rng);
        const points = extraction.getPoints();
        const crates = new CrateSystem(diff, rng, points);
        for (const crate of crates.getCrates()) {
          const searchRadius = CRATE_BY_TIER[crate.tier].searchRadius;
          for (const pt of points) {
            const dist = Math.hypot(crate.coord.x - pt.coord.x, crate.coord.y - pt.coord.y);
            expect(dist).toBeGreaterThanOrEqual(pt.radius + searchRadius);
          }
        }
      }
    }
  });

  it('progresses rarity-timed scans, emits pulses/reveals, decays over 1.5s, and handles DroppedLootBag', () => {
    const sys = new CrateSystem('hutong_knife', makeRng(11));
    const green = LOOT_BY_ID['hutong-pigeon-feather'];
    const red = LOOT_BY_ID['imperial-nine-dragon-seal'];
    const custom: ActiveCrate = {
      id: 'crate-custom-1', tier: 'common', zone: 'core', coord: { x: 7000, y: 10000 },
      items: [
        { slotIndex: 0, itemId: green.id, scanDurationSec: green.scanDurationSec, scannedSec: 0, revealed: false, taken: false },
        { slotIndex: 1, itemId: red.id, scanDurationSec: red.scanDurationSec, scannedSec: 0, revealed: false, taken: false },
      ],
      opened: false, depleted: false,
    };
    sys.addCrate(custom);

    const high = makeFlight({ x: 7000, y: 10000, altitudeTier: 'high' });
    const low = makeFlight({ x: 7000, y: 10000, altitudeTier: 'low' });
    expect(sys.update(high, 0.2).scanState.isScanning).toBe(false);

    let sawPulse = false;
    const revealed: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = sys.update(low, 0.1);
      if (r.scanPulse) sawPulse = true;
      r.revealedItems.forEach((it) => revealed.push(it.item.id));
    }
    expect(sawPulse).toBe(true);
    expect(revealed).toEqual([green.id]);

    for (let i = 0; i < 12; i++) sys.update(low, 0.1);
    const midProg = sys.getScanState().progress01;
    expect(midProg).toBeGreaterThan(0.45);

    const decayed = sys.update(high, 0.3);
    expect(decayed.scanState.isScanning).toBe(false);
    expect(decayed.scanState.progress01).toBeGreaterThan(0.2);
    expect(decayed.scanState.progress01).toBeLessThan(midProg);

    let depleted = 0;
    for (let i = 0; i < 30; i++) {
      const r = sys.update(low, 0.1);
      r.revealedItems.forEach((it) => revealed.push(it.item.id));
      depleted += r.crateDepleted.length;
    }
    expect(revealed).toEqual([green.id, red.id]);
    expect(depleted).toBe(1);

    const bagA = sys.spawnDroppedBag({ x: 6500, y: 9500 }, ['shichahai-gold-whistle'], '测试包');
    const bagB = sys.spawnDroppedBag({ x: 8500, y: 9500 }, ['sugar-hulu-charm'], '过期包', 1.2);
    expect(sys.update(makeFlight({ x: 6500, y: 9500, altitudeTier: 'high' }), 0.1).pickedUpBags).toHaveLength(0);
    expect(sys.update(makeFlight({ x: 6500, y: 9500, altitudeTier: 'mid' }), 0.1).pickedUpBags[0].bag.id).toBe(bagA!.id);
    let expired: string[] = [];
    for (let i = 0; i < 8; i++) expired = expired.concat(sys.update(high, 0.2).expiredBagIds);
    expect(expired).toContain(bagB!.id);
  });
});

describe('AiRivalSystem & Tactical Combat Integration', () => {
  it('steals crates via scavenger, resolves structured damage & drops DroppedLootBag on takedown', () => {
    const rng = makeRng(21);
    const crates = new CrateSystem('ring_expedition', rng);
    const extract = new ExtractionSystem(makeRng(22));
    const ai = new AiRivalSystem('ring_expedition', extract.getPoints(), makeRng(23));

    const scav = ai.getRivals().find((r) => r.archetype === 'scavenger')!;
    const crate = crates.getCrates()[0];
    scav.coord = { ...crate.coord };
    scav.targetCrateId = crate.id;

    const far = makeFlight({ x: 2000, y: 2000, altitude01: 0.5 });
    let stolen = 0;
    for (let i = 0; i < 20; i++) {
      stolen += ai.update({ flight: far, crateSystem: crates, extractionPoints: extract.getPoints(), playerHasUnsafedRed: false, rng }, 0.1).stolenByAi.length;
    }
    expect(stolen).toBeGreaterThanOrEqual(1);
    expect(crate.items.some((s) => s.taken)).toBe(true);

    const carried = [...scav.carriedItemIds];
    const dmgRes = ai.applyDamageToRival(scav.id, { damage: 10, crateSystem: crates, rng });
    expect(dmgRes.downed?.droppedItemIds).toEqual(carried);
    expect(scav.behavior).toBe('downed');
    expect(crates.getDroppedBags()).toHaveLength(1);
  });

  it('activates Red-Loot bounty, respects ecm_chaff delay, and clears when safed out of sight', () => {
    const crates = new CrateSystem('ring_expedition', makeRng(31));
    const extract = new ExtractionSystem(makeRng(32));
    const ai = new AiRivalSystem('ring_expedition', extract.getPoints(), makeRng(33));
    const player = makeFlight({ x: 7000, y: 10000, altitude01: 0.4 });

    let res = ai.update({
      flight: player, crateSystem: crates, extractionPoints: extract.getPoints(),
      playerHasUnsafedRed: true, bountyDelaySec: 18, hunterLockMult: 0.65,
    }, 0.1);
    expect(res.bountyActive).toBe(false);
    expect(res.bountyDelayRemaining).toBeCloseTo(18, 1);

    let triggers = 0;
    for (let i = 0; i < 92; i++) {
      res = ai.update({
        flight: player, crateSystem: crates, extractionPoints: extract.getPoints(),
        playerHasUnsafedRed: true, bountyDelaySec: 18, hunterLockMult: 0.65,
      }, 0.2);
      if (res.bountyTriggeredThisTick) triggers++;
    }
    expect(triggers).toBe(1);
    expect(res.bountyActive).toBe(true);

    for (const r of ai.getRivals()) r.coord = { x: 12000, y: 10000 };
    res = ai.update({ flight: player, crateSystem: crates, extractionPoints: extract.getPoints(), playerHasUnsafedRed: false, hunterLockMult: 1.0 }, 0.1);
    expect(res.bountyActive).toBe(false);
  });
});

describe('ExtractionSystem & 500-step Combined Stability Fuzz', () => {
  it('enforces asymmetric 5-pad spawn, openAfterSec, lever activation, weight gate, hover completion and 1.5x decay', () => {
    const defPts = new ExtractionSystem(makeRng(99)).getPoints();
    expect(defPts).toHaveLength(5);
    expect(defPts.filter((p) => p.kind === 'safe_corridor')).toHaveLength(2);
    expect(defPts.filter((p) => p.kind === 'contested_flare')).toHaveLength(1);
    expect(defPts.filter((p) => p.kind === 'smuggler_key')).toHaveLength(1);
    expect(defPts.filter((p) => p.kind === 'lightweight_glider')).toHaveLength(1);

    const sys = new ExtractionSystem(makeRng(1), [
      EXTRACTION_BY_ID['extract-tiananmen-south'],
      EXTRACTION_BY_ID['extract-summer-palace-dock'],
      EXTRACTION_BY_ID['extract-yongding-glider'],
    ]);
    const [flarePad, smugglerPad, lightPad] = sys.getPoints();

    expect(sys.update({ flight: makeFlight({ x: flarePad.coord.x, y: flarePad.coord.y, altitudeTier: 'low' }), currentCargoWeightKg: 10, raidElapsedSec: 15 }, 0.1).blockedReason).toBe('locked_timer');
    expect(sys.update({ flight: makeFlight({ x: flarePad.coord.x, y: flarePad.coord.y, altitudeTier: 'low' }), currentCargoWeightKg: 10, raidElapsedSec: 31 }, 0.1).newlyOpened[0].defId).toBe(flarePad.defId);

    const leverRes = sys.update({ flight: makeFlight({ x: smugglerPad.leverCoord!.x, y: smugglerPad.leverCoord!.y, altitudeTier: 'mid' }), currentCargoWeightKg: 10, raidElapsedSec: 32 }, 0.1);
    expect(leverRes.leverActivated[0].defId).toBe(smugglerPad.defId);
    expect(smugglerPad.isOpen).toBe(true);

    expect(sys.update({ flight: makeFlight({ x: lightPad.coord.x, y: lightPad.coord.y, altitudeTier: 'low' }), currentCargoWeightKg: 22, raidElapsedSec: 33 }, 0.2).blockedReason).toBe('overweight');

    const hover = makeFlight({ x: lightPad.coord.x, y: lightPad.coord.y, altitudeTier: 'low' });
    for (let i = 0; i < 8; i++) sys.update({ flight: hover, currentCargoWeightKg: 14, raidElapsedSec: 34 + i * 0.2 }, 0.2);
    expect(lightPad.hoverProgressSec).toBeCloseTo(1.6, 2);

    sys.update({ flight: { ...hover, altitudeTier: 'high' }, currentCargoWeightKg: 14, raidElapsedSec: 36.2 }, 0.2);
    expect(lightPad.hoverProgressSec).toBeCloseTo(1.3, 2);

    let extractedId: string | null = null;
    for (let i = 0; i < 10; i++) {
      const r = sys.update({ flight: hover, currentCargoWeightKg: 14, raidElapsedSec: 36.4 + i * 0.2 }, 0.2);
      if (r.extractedPoint) extractedId = r.extractedPoint.defId;
    }
    expect(extractedId).toBe(lightPad.defId);
  });

  it('maintains finite numbers across a 500-step combined world + combat + extraction simulation fuzz', () => {
    const rng = makeRng(2026);
    const extract = new ExtractionSystem(rng);
    const interactables = new InteractableSystem('classified_beijing', extract.getPoints(), rng);
    const crates = new CrateSystem('classified_beijing', rng, extract.getPoints());
    const worldRules = new ExpeditionWorldRules({ x: 7283, y: 10427 });
    const worldEvents = new WorldEventSystem('classified_beijing');
    const ai = new AiRivalSystem('classified_beijing', extract.getPoints(), rng);
    const combat = new ExpeditionCombatSystem('swallow-kite', 'pulse_cannon');
    const flight = makeFlight({ x: 7283, y: 10427, altitude01: 0.25, altitudeTier: 'low' });

    for (let step = 0; step < 500; step++) {
      flight.x += (rng() - 0.5) * 90;
      flight.y += (rng() - 0.5) * 90;
      flight.altitude01 = 0.05 + rng() * 1.1;
      flight.altitudeTier = flight.altitude01 < 0.32 ? 'low' : flight.altitude01 < 0.7 ? 'mid' : 'high';
      flight.boosting = rng() < 0.2;
      flight.skill.activeRemaining = rng() < 0.05 ? 1.0 : 0;
      combat.setFiring(rng() < 0.25);

      const evRes = worldEvents.update({ flight, raidElapsedSec: step * 0.3, interactables: interactables.getInteractables(), rng }, 0.05);
      const wr = worldRules.update({ flight, raidElapsedSec: step * 0.3, lockdownDistrictId: evRes.lockdownDistrictId }, 0.05);
      const iRes = interactables.update({ flight, vipUnlockedVaultId: evRes.vipUnlockedVaultId }, 0.05);
      const cRes = crates.update(flight, 0.05, wr.districtScanSpeedMult);
      const aRes = ai.update({
        flight, crateSystem: crates, extractionPoints: extract.getPoints(),
        playerHasUnsafedRed: step > 100 && step < 300, bountyDelaySec: 4,
        hunterLockMult: 0.85, heatTier: wr.heat.tier, rng,
      }, 0.05);
      const cbRes = combat.update({
        flight, rivalSystem: ai, crateSystem: crates,
        emittedAttacks: aRes.emittedAttacks, activeTelegraphs: aRes.telegraphs,
        districtMods: wr.combatMods, rng,
      }, 0.05);
      const eRes = extract.update({ flight, currentCargoWeightKg: 12 + (step % 15) }, 0.05);

      expect(
        Number.isFinite(cRes.scanState.progress01) &&
        Number.isFinite(aRes.bountyDelayRemaining) &&
        Number.isFinite(eRes.extractProgress01) &&
        Number.isFinite(wr.heat.heat) &&
        Number.isFinite(cbRes.hud.heat01) &&
        Number.isFinite(iRes.relayRevealRemainingSec)
      ).toBe(true);
      for (const r of ai.getRivals()) {
        expect(Number.isFinite(r.coord.x) && Number.isFinite(r.coord.y) && Number.isFinite(r.headingRad) && Number.isFinite(r.speed) && Number.isFinite(r.altNorm)).toBe(true);
      }
    }
  });

  it('preserves uncollected Red loot as non-expiring ground bags with pickup cooldown', () => {
    const crates = new CrateSystem('hutong_knife', makeRng(99));
    const cargo = new CargoManager({
      spec: { ...AIRCRAFT_CARGO_SPECS['swallow-kite'], cargoCols: 3, cargoRows: 3, safeCols: 1, safeRows: 1, maxWeight: 80 },
      equippedGear: [],
      lootMult: 1,
    });
    const redsByValue = LOOT_TABLE.filter((it) => it.rarity === 'red' && it.gridW * it.gridH >= 2).sort((a, b) => a.baseValue - b.baseValue);
    const lowRed = redsByValue[0];
    const topRed = redsByValue[redsByValue.length - 1];
    const cheapGold = LOOT_TABLE.find((it) => it.rarity === 'gold')!;
    const tinyGreen = LOOT_TABLE.find((it) => it.rarity === 'green' && it.gridW === 1 && it.gridH === 1)!;

    // 1. Fill bay with tiny green items so Red loot (size >= 2, won't fit 1x1 safe) triggers quick_swap, then gets superseded
    const swapRef: { current: { x: number; y: number } | null } = { current: null };
    for (let i = 0; i < 9; i++) cargo.addItem(tinyGreen);
    const coord = { x: 8500, y: 8500 };

    const resFirst = collectExpeditionLootItem(cargo, crates, {}, swapRef, lowRed, coord);
    expect(resFirst.status).toBe('quick_swap');
    expect(crates.getDroppedBags().length).toBe(0);

    // Next item supersedes pending quick_swap -> previous Red drops onto ground as neverExpires
    const resSecond = collectExpeditionLootItem(cargo, crates, {}, swapRef, topRed, coord);
    expect(resSecond.status).toBe('quick_swap');
    expect(crates.getDroppedBags().length).toBe(1);
    expect(crates.getDroppedBags()[0].itemIds).toEqual([lowRed.id]);
    expect(crates.getDroppedBags()[0].hasRed).toBe(true);
    expect(crates.getDroppedBags()[0].neverExpires).toBe(true);
    expect((crates.getDroppedBags()[0].pickupCooldownSec ?? 0)).toBeGreaterThan(0);

    // 2. Accept topRed (now fills bay with high value), then non-red full item does NOT spawn a bag
    cargo.acceptQuickSwap();
    const resGold = collectExpeditionLootItem(cargo, crates, {}, swapRef, cheapGold, coord);
    if (resGold.status === 'full') {
      expect(crates.getDroppedBags().length).toBe(1);
    }

    // 3. Hovering right over the Red bag during cooldown does not pick it up, and it never expires after 120s
    const hovering = makeFlight({ x: coord.x, y: coord.y, altitudeTier: 'low' });
    const immediate = crates.update(hovering, 0.2);
    expect(immediate.pickedUpBags.length).toBe(0);

    const farAway = makeFlight({ x: 2000, y: 2000, altitudeTier: 'high' });
    for (let i = 0; i < 600; i++) crates.update(farAway, 0.2);
    expect(crates.getDroppedBags().length).toBe(1);
    expect(crates.getDroppedBags()[0].expiresInSec).toBeGreaterThan(0);

    // 4. Returning after cooldown picks the Red bag back up
    const ret = crates.update(hovering, 0.2);
    expect(ret.pickedUpBags.length).toBe(1);
    expect(ret.pickedUpBags[0].items[0].id).toBe(lowRed.id);
  });
});
