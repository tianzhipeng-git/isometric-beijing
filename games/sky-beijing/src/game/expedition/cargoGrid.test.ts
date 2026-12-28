import { describe, expect, it } from 'vitest';
import { LOOT_BY_ID, LOOT_TABLE } from '../../data/expeditionLoot';
import { AIRCRAFT_CARGO_SPECS, INITIAL_EXPEDITION_JINGCHAO } from '../../data/expeditionLoadout';
import { CargoManager, tryPlaceInContainer } from './cargoGrid';
import {
  applyRaidSettlement,
  canAffordRaid,
  cloneExpeditionStash,
  computeRaidCost,
  createDefaultExpeditionStash,
  deductRaidCost,
  getMuseumProgress,
  sanitizeExpeditionStash,
} from '../expeditionStash';

const item = (id: string) => LOOT_BY_ID[id];

describe('cargoGrid — 2D placement, safe box, contraband & quick-swap', () => {
  it('auto-rotates 90° when unrotated orientation does not fit', () => {
    expect(tryPlaceInContainer({ cols: 2, rows: 1 }, [], item('olympic-torch-gold'))).toEqual({
      col: 0, row: 0, width: 2, height: 1, rotated: true,
    });
    expect(tryPlaceInContainer({ cols: 3, rows: 1 }, [], item('great-wall-dragon-blade'))).toEqual({
      col: 0, row: 0, width: 3, height: 1, rotated: true,
    });
  });

  it('routes red/gold to Safe Box first and performs smart safe-upgrade on lower VPC items', () => {
    const mgr = new CargoManager({ spec: AIRCRAFT_CARGO_SPECS['swallow-kite'] });
    const first = mgr.addItem(item('olympic-torch-gold'));
    expect(first.status).toBe('placed');
    if (first.status === 'placed') expect([first.container, first.placement.rotated]).toEqual(['safe', true]);

    const upgrade = mgr.addItem(item('shichahai-gold-whistle'));
    expect(upgrade.status).toBe('placed');
    if (upgrade.status === 'placed') {
      expect(upgrade.container).toBe('safe');
      expect(upgrade.displacedToBay.map((p) => p.itemId)).toEqual(['olympic-torch-gold']);
    }

    const seal = mgr.addItem(item('imperial-nine-dragon-seal'));
    expect(seal.status === 'placed' && seal.container).toBe('cargo');
    expect(mgr.getCargoSummary().hasBayRedItem).toBe(true);
    expect(mgr.getCargoSummary().hasAnyRedItem).toBe(true);
  });

  it('forbids volatile contraband from entering Safe Box and tracks hit stability/explosion', () => {
    const mgr = new CargoManager({ spec: AIRCRAFT_CARGO_SPECS['imperial-crane'] }); // 2x2 safe
    const reactor = mgr.addItem(item('volatile-reactor-cell')); // 2x2 red contraband, safeBoxAllowed: false
    expect(reactor.status).toBe('placed');
    if (reactor.status === 'placed') {
      expect(reactor.container).toBe('cargo');
      expect(reactor.placement.stability01).toBe(1);
      expect(mgr.moveToSafe(reactor.placement.instanceId)).toBe(false);
    }
    expect(mgr.getCargoSummary().hasContraband).toBe(true);
    expect(mgr.getCargoSummary().contrabandHeatPerSec).toBeGreaterThan(0);

    // 3 hits with 45 loss/hit -> explodes on 3rd hit (45 -> 90 -> 135)
    const h1 = mgr.damageContrabandOnHit(1.0);
    expect(h1.destroyedItems).toHaveLength(0);
    expect(h1.damagedIds).toHaveLength(1);
    const h2 = mgr.damageContrabandOnHit(1.0);
    expect(h2.destroyedItems).toHaveLength(0);
    const h3 = mgr.damageContrabandOnHit(1.0);
    expect(h3.destroyedItems).toHaveLength(1);
    expect(h3.totalExplodeDamage).toBe(1);
    expect(mgr.getCargoSummary().hasContraband).toBe(false);
  });

  it('expands Safe Box dimensions when titanium_safebox gear is equipped', () => {
    const mgr = new CargoManager({
      spec: AIRCRAFT_CARGO_SPECS['swallow-kite'],
      equippedGear: ['titanium_safebox', 'titanium_safebox'],
    });
    expect(mgr.safeDims).toEqual({ cols: 3, rows: 2 });
    const res = mgr.addItem(item('qinghe-secret-dossier'));
    expect(res.status === 'placed' && res.container === 'safe' && res.placement.rotated).toBe(true);
    expect(mgr.getCargoSummary().hasBayRedItem).toBe(false);
    expect(mgr.getCargoSummary().hasAnyRedItem).toBe(true);
  });

  it('proposes minimal-eviction quick-swap when bay is full and supports accept/dismiss', () => {
    const mgr = new CargoManager({ spec: AIRCRAFT_CARGO_SPECS['swallow-kite'] });
    for (let i = 0; i < 12; i++) expect(mgr.addItem(item('hutong-pigeon-feather')).status).toBe('placed');
    expect(mgr.addItem(item('hutong-pigeon-feather')).status).toBe('full');

    const swapRes = mgr.addItem(item('peking-opera-crown'));
    expect(swapRes.status).toBe('quick_swap');
    if (swapRes.status === 'quick_swap') {
      expect(swapRes.proposal.evictedInstanceIds).toHaveLength(4);
      expect(swapRes.proposal.netValueGain).toBe(165_000 - 32_000);
    }
    mgr.dismissQuickSwap();
    expect(mgr.getPendingQuickSwap()).toBeNull();

    mgr.addItem(item('peking-opera-crown'));
    const accepted = mgr.acceptQuickSwap();
    expect(accepted?.placed.itemId).toBe('peking-opera-crown');
    expect(accepted?.evicted).toHaveLength(4);
    expect(mgr.getCargoSummary().bayValue).toBe(165_000 + 8 * 8_000);
  });

  it('applies 1.35x hot-demand pricing and stashes salvage/keycards on settlement', () => {
    const mgr = new CargoManager({
      spec: AIRCRAFT_CARGO_SPECS['imperial-crane'],
      hotDemandItemIds: ['cloisonne-vase'],
    });
    mgr.addItem(item('cloisonne-vase')); // ¥180k * 1.35 = ¥243k
    mgr.addItem(item('salvage-titanium-alloy'));
    mgr.addItem(item('key-imperial-vault'));
    const settled = mgr.buildRunSettlement(true, 'hutong_knife', [], 0, 0);
    expect(settled.hotBonusValue).toBeGreaterThan(0);
    expect(settled.stashedSalvage?.['salvage-titanium-alloy']).toBe(1);
    expect(settled.stashedKeycards?.['key-imperial-vault']).toBe(1);
  });

  it('preserves Safe Box 100% and loses Bay on failed run, keeps both on extraction', () => {
    const mgr = new CargoManager({ spec: AIRCRAFT_CARGO_SPECS['imperial-crane'], lootMult: 1.35 });
    mgr.addItem(item('imperial-nine-dragon-seal'));
    mgr.addItem(item('cloisonne-vase'));

    const extracted = mgr.buildRunSettlement(true, 'ring_expedition', ['ecm_chaff'], 120_000, 65_000);
    expect(extracted.keptItems).toHaveLength(2);
    expect(extracted.lostItems).toHaveLength(0);
    expect(extracted.totalExtractedValue).toBe(3_213_000);
    expect(extracted.netProfit).toBe(3_213_000 - 185_000);

    const crashed = mgr.buildRunSettlement(false, 'ring_expedition', ['ecm_chaff'], 120_000, 65_000);
    expect(crashed.keptItems.map((i) => i.itemId)).toEqual(['imperial-nine-dragon-seal']);
    expect(crashed.lostItems.map((i) => i.itemId)).toEqual(['cloisonne-vase']);
  });
});

describe('expeditionStash — economy, museum & sanitization', () => {
  it('enforces hutong_knife ¥0 anti-bankruptcy guarantee and deducts raid costs safely', () => {
    const broke = { ...createDefaultExpeditionStash(), jingchao: 0 };
    expect(computeRaidCost('hutong_knife', []).totalCost).toBe(0);
    expect(canAffordRaid(broke, 'hutong_knife', [])).toBe(true);
    expect(canAffordRaid(broke, 'hutong_knife', ['red_radar'])).toBe(false);
    expect(canAffordRaid(broke, 'ring_expedition', [])).toBe(false);

    const knifeRes = deductRaidCost(broke, 'hutong_knife', []);
    expect(knifeRes.ok && knifeRes.stash.jingchao === 0).toBe(true);

    const initial = createDefaultExpeditionStash();
    const ringRes = deductRaidCost(initial, 'ring_expedition', ['ecm_chaff']);
    expect(ringRes.ok).toBe(true);
    expect(ringRes.stash.jingchao).toBe(INITIAL_EXPEDITION_JINGCHAO - 185_000);
    expect(initial.jingchao).toBe(INITIAL_EXPEDITION_JINGCHAO);
  });

  it('credits extracted value to jingchao and tracks 52-item museum unlocks & stashed parts', () => {
    const mgr = new CargoManager({ spec: AIRCRAFT_CARGO_SPECS['imperial-crane'] });
    mgr.addItem(item('imperial-nine-dragon-seal'));
    mgr.addItem(item('salvage-titanium-alloy'));
    const r1 = applyRaidSettlement(
      createDefaultExpeditionStash(),
      mgr.buildRunSettlement(true, 'hutong_knife', [], 0, 0),
      '2026-01-01T00:00:00Z'
    );
    expect(r1.stash.salvage['salvage-titanium-alloy']).toBe(1);
    const progress = getMuseumProgress(r1.stash);
    expect([progress.unlockedCount, progress.totalCount]).toEqual([2, LOOT_TABLE.length]);
  });

  it('sanitizes corrupt payloads and deep-clones stash without aliasing', () => {
    expect(sanitizeExpeditionStash(null).jingchao).toBe(INITIAL_EXPEDITION_JINGCHAO);
    const cleaned = sanitizeExpeditionStash({
      jingchao: Number.NaN,
      totalRaids: -5,
      lastDifficultyId: 'hacked',
      lastGearIds: ['red_radar', 'bad_gear', 'red_radar'],
      hideoutLevels: { safe_vault: 99, armory_bench: -2 },
      museum: {
        'unknown-id': { itemId: 'unknown-id', extractedCount: 3, highestValue: 100, firstExtractedAt: 'x' },
        'sugar-hulu-charm': { itemId: 'sugar-hulu-charm', extractedCount: 2, highestValue: -99, firstExtractedAt: '2026-01-01' },
      },
    });
    expect(cleaned.jingchao).toBe(INITIAL_EXPEDITION_JINGCHAO);
    expect(cleaned.lastDifficultyId).toBe('hutong_knife');
    expect(cleaned.hideoutLevels.safe_vault).toBe(4);
    expect(cleaned.hideoutLevels.armory_bench).toBe(0);

    const copy = cloneExpeditionStash(cleaned);
    copy.museum['sugar-hulu-charm'].extractedCount = 99;
    expect(cleaned.museum['sugar-hulu-charm'].extractedCount).toBe(2);
  });
});
