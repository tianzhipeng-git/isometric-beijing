/**
 * Pure runtime & post-raid Contract Progress Evaluator for Mode 2 Expedition.
 * Reads combat stats, world telemetry, cargo items, and museum sets to compute
 * live HUD contract rows and persistent post-raid progression deltas.
 */

import { LOOT_BY_ID } from '../../data/expeditionLoot';
import { CONTACT_BY_ID, CONTRACT_BY_ID, getUnlockedRelicSetIds } from '../../data/expeditionMeta';
import {
  LOOT_RARITY_META,
  type ActiveContractProgress,
  type ContractDef,
  type ExpeditionCombatStats,
  type ExpeditionStashState,
  type ExpeditionWorldTelemetry,
} from '../../types/expedition';
import type { CargoSummary, ExpeditionRunSettlement } from './cargoGrid';

export interface ContractLiveSnapshotInput {
  cargo: CargoSummary;
  worldTelemetry?: ExpeditionWorldTelemetry;
  combatStats?: ExpeditionCombatStats;
  extracted?: boolean;
  hullHitsTaken?: number;
}

export interface ContractSettlementDelta {
  updatedProgress: Record<string, number>;
  newlyReachedIds: string[];
}

function countZoneLoot(itemIds: readonly string[], districtId: string): number {
  let n = 0;
  for (const id of itemIds) {
    const def = LOOT_BY_ID[id];
    if (def?.districtIds?.includes(districtId as never)) n += 1;
  }
  return n;
}

function countMinRarity(itemIds: readonly string[], minRarity: ContractDef['targetRarity']): number {
  const minOrder = minRarity ? LOOT_RARITY_META[minRarity].sortOrder : 1;
  let n = 0;
  for (const id of itemIds) {
    const def = LOOT_BY_ID[id];
    if (def && LOOT_RARITY_META[def.rarity].sortOrder >= minOrder) n += 1;
  }
  return n;
}

function countContraband(itemIds: readonly string[]): number {
  let n = 0;
  for (const id of itemIds) {
    if (LOOT_BY_ID[id]?.itemKind === 'contraband') n += 1;
  }
  return n;
}

function computeRunDeltaForContract(
  def: ContractDef,
  itemIds: readonly string[],
  extractedValue: number,
  input: {
    world?: ExpeditionWorldTelemetry;
    combat?: ExpeditionCombatStats;
    extracted: boolean;
    unlockedSetCount: number;
    hullHitsTaken: number;
  }
): number {
  if (def.requiresExtract && !input.extracted) return 0;

  switch (def.kind) {
    case 'visit_districts':
      return input.world?.districtsVisited.length ?? 0;
    case 'extract_value':
      return Math.max(0, Math.round(extractedValue));
    case 'extract_zone_loot':
      return def.targetDistrictId ? countZoneLoot(itemIds, def.targetDistrictId) : 0;
    case 'extract_contraband':
      return countContraband(itemIds);
    case 'extract_rarity_count':
      return countMinRarity(itemIds, def.targetRarity);
    case 'extract_via_kind':
      return input.extracted && input.world?.extractedViaKind === def.targetExtractKind ? 1 : 0;
    case 'kill_rivals':
      return input.combat?.totalKills ?? 0;
    case 'kill_archetype': {
      if (!input.combat) return 0;
      if (def.targetArchetype === 'gunship') {
        return (input.combat.killsByArchetype.gunship ?? 0) + (input.combat.killsByArchetype.ace_hunter ?? 0);
      }
      return def.targetArchetype ? input.combat.killsByArchetype[def.targetArchetype] ?? 0 : 0;
    }
    case 'perfect_counter':
      return (input.combat?.perfectCounters ?? 0) + (input.combat?.empStuns ?? 0);
    case 'emp_stun':
      return input.combat?.empStuns ?? 0;
    case 'breach_vault':
      return (input.world?.vaultsBreached ?? 0) + (input.world?.extractedViaKind === 'smuggler_key' ? 2 : 0);
    case 'hack_relay':
      return input.world?.relaysHacked ?? 0;
    case 'complete_event':
      return input.world?.eventsCompleted ?? 0;
    case 'complete_tier_clean':
      return input.extracted && input.hullHitsTaken === 0 ? 1 : 0;
    case 'activate_relic_set':
      return input.unlockedSetCount;
    default:
      return 0;
  }
}

export class ExpeditionContractTracker {
  private readonly activeIds: string[];
  private readonly baseProgress: Record<string, number>;
  private readonly baseSetCount: number;
  private readonly completedSet: Set<string>;

  constructor(stash: Pick<ExpeditionStashState, 'activeContractIds' | 'completedContractIds' | 'contractProgress' | 'museum'>, overrideIds?: readonly string[]) {
    this.completedSet = new Set(stash.completedContractIds);
    const source = overrideIds && overrideIds.length > 0 ? overrideIds : stash.activeContractIds;
    this.activeIds = Array.from(new Set(source))
      .filter((id) => id in CONTRACT_BY_ID && !this.completedSet.has(id))
      .slice(0, 3);
    this.baseProgress = { ...stash.contractProgress };
    this.baseSetCount = getUnlockedRelicSetIds(stash).length;
  }

  getActiveContractIds(): readonly string[] {
    return this.activeIds;
  }

  /** Computes real-time HUD progress rows for active contracts. */
  getHudProgress(input: ContractLiveSnapshotInput): ActiveContractProgress[] {
    const carriedIds = input.cargo.placements.map((p) => p.itemId);
    const out: ActiveContractProgress[] = [];

    for (const id of this.activeIds) {
      const def = CONTRACT_BY_ID[id];
      if (!def) continue;
      const contact = CONTACT_BY_ID[def.contactId];
      const base = this.baseProgress[id] ?? 0;
      const delta = computeRunDeltaForContract(def, carriedIds, input.cargo.totalValue, {
        world: input.worldTelemetry,
        combat: input.combatStats,
        extracted: true, // Preview live potential progress during raid
        unlockedSetCount: this.baseSetCount,
        hullHitsTaken: input.hullHitsTaken ?? 0,
      });
      const current = def.kind === 'extract_value' || def.kind === 'activate_relic_set'
        ? Math.max(base, delta)
        : base + delta;

      out.push({
        contractId: id,
        contactId: def.contactId,
        titleZh: def.titleZh,
        objectiveZh: def.objectiveZh,
        current: Math.min(def.targetCount, current),
        target: def.targetCount,
        completed: current >= def.targetCount,
        accentColor: contact.accentColor,
      });
    }
    return out;
  }

  /** Evaluates persistent post-raid progress updates after extraction/failure. */
  evaluateSettlement(
    settlement: ExpeditionRunSettlement,
    worldTelemetry?: ExpeditionWorldTelemetry,
    combatStats?: ExpeditionCombatStats,
    hullHitsTaken = 0,
    unlockedSetCountAfterRun = this.baseSetCount
  ): ContractSettlementDelta {
    const keptIds = settlement.keptItems.map((i) => i.itemId);
    const updatedProgress: Record<string, number> = {};
    const newlyReachedIds: string[] = [];

    for (const id of this.activeIds) {
      const def = CONTRACT_BY_ID[id];
      if (!def) continue;
      const prev = this.baseProgress[id] ?? 0;
      const delta = computeRunDeltaForContract(def, keptIds, settlement.totalExtractedValue, {
        world: worldTelemetry,
        combat: combatStats,
        extracted: settlement.extracted,
        unlockedSetCount: unlockedSetCountAfterRun,
        hullHitsTaken,
      });
      const next = def.kind === 'extract_value' || def.kind === 'activate_relic_set'
        ? Math.max(prev, delta)
        : prev + delta;
      const clamped = Math.min(def.targetCount, Math.max(0, Math.round(next)));
      updatedProgress[id] = clamped;
      if (clamped >= def.targetCount && prev < def.targetCount) {
        newlyReachedIds.push(id);
      }
    }
    return { updatedProgress, newlyReachedIds };
  }
}
