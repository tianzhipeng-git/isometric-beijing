/**
 * Pure, deterministic 2D Cargo Bay + Safe Box inventory engine for Mode 2.
 * Supports auto-rotation, Safe Box priority, Contraband volatility/safe-lock,
 * daily 1.35x hot-demand pricing, salvage/keycard stashing, and settlement accounting.
 */

import { LOOT_BY_ID } from '../../data/expeditionLoot';
import { TACTICAL_GEAR_BY_ID } from '../../data/expeditionLoadout';
import { HOT_DEMAND_VALUE_MULT } from '../../data/expeditionMeta';
import type { ExpeditionRunRating } from './rating';
import type {
  AircraftCargoSpec,
  CargoContainerKind,
  CargoPlacement,
  ExpeditionWeaponId,
  LootItemDef,
  LootItemKind,
  LootRarity,
  RaidDifficultyId,
  TacticalGearId,
} from '../../types/expedition';

export interface ContainerGridDims { cols: number; rows: number; }
export interface GridSlotMatch { col: number; row: number; width: number; height: number; rotated: boolean; }
export interface QuickSwapAcceptResult { placed: CargoPlacement; evicted: CargoPlacement[]; }

export interface CargoManagerOptions {
  spec: AircraftCargoSpec;
  equippedGear?: readonly TacticalGearId[];
  lootMult?: number;
  metaValueMult?: number;
  autoSafePurple?: boolean;
  hotDemandItemIds?: readonly string[];
}

export interface QuickSwapProposal {
  incomingItem: LootItemDef;
  incomingValue: number;
  evictedInstanceIds: string[];
  evictedItems: CargoPlacement[];
  evictedTotalValue: number;
  netValueGain: number;
  targetSlot: GridSlotMatch;
}

export type AddItemResult =
  | { status: 'placed'; container: CargoContainerKind; placement: CargoPlacement; displacedToBay: CargoPlacement[] }
  | { status: 'quick_swap'; proposal: QuickSwapProposal }
  | { status: 'full'; proposal: null };

export interface ContrabandHitOutcome {
  damagedIds: string[];
  destroyedItems: { placement: CargoPlacement; item: LootItemDef; explodeDamage: number }[];
  totalExplodeDamage: number;
}

export interface CargoSummary {
  cargoDims: ContainerGridDims;
  safeDims: ContainerGridDims;
  bayValue: number;
  safeValue: number;
  totalValue: number;
  totalWeight: number;
  maxWeight: number;
  weightRatio01: number;
  overload01: number;
  isOverloaded: boolean;
  bayUsedCells: number;
  bayTotalCells: number;
  safeUsedCells: number;
  safeTotalCells: number;
  hasBayRedItem: boolean;
  hasAnyRedItem: boolean;
  hasContraband: boolean;
  contrabandHeatPerSec: number;
  bayPlacements: CargoPlacement[];
  safePlacements: CargoPlacement[];
  placements: CargoPlacement[];
  pendingQuickSwap: QuickSwapProposal | null;
}

export interface SettledLootItem {
  instanceId: string;
  itemId: string;
  nameZh: string;
  rarity: LootRarity;
  itemKind: LootItemKind;
  container: CargoContainerKind;
  value: number;
  weight: number;
  isHotDemand?: boolean;
}

export interface ExpeditionRunSettlement {
  extracted: boolean;
  difficultyId: RaidDifficultyId;
  equippedGear: TacticalGearId[];
  weaponId?: ExpeditionWeaponId;
  entryCost: number;
  gearCost: number;
  weaponCost?: number;
  consumableCost?: number;
  totalCost: number;
  keptItems: SettledLootItem[];
  lostItems: SettledLootItem[];
  safeKeptValue: number;
  bayKeptValue: number;
  lostValue: number;
  hotBonusValue?: number;
  totalExtractedValue: number;
  netProfit: number;
  redExtractedCount: number;
  contrabandExtractedCount?: number;
  stashedSalvage?: Record<string, number>;
  stashedKeycards?: Record<string, number>;
  completedContractIds?: string[];
  contractJingchaoBonus?: number;
  contractProgressUpdates?: Record<string, number>;
  consumedKeycards?: string[];
  rating?: ExpeditionRunRating;
}

type GridItemDims = Pick<LootItemDef, 'gridW' | 'gridH'>;
interface SafeSwapCandidate {
  slot: GridSlotMatch;
  evictedSafe: CargoPlacement[];
  movedToBay: CargoPlacement[];
  evictedValue: number;
}

const vpc = (value: number, w: number, h: number) => value / Math.max(1, w * h);
const sumValue = (items: readonly { value: number }[]) => items.reduce((s, p) => s + p.value, 0);
const overlaps = (p: CargoPlacement, s: GridSlotMatch) =>
  p.col < s.col + s.width && p.col + p.width > s.col && p.row < s.row + s.height && p.row + p.height > s.row;

const isSafeBoxAllowed = (def: LootItemDef | undefined): boolean => def?.safeBoxAllowed !== false;

function itemDims(p: CargoPlacement): GridItemDims {
  const def = LOOT_BY_ID[p.itemId];
  return def ? { gridW: def.gridW, gridH: def.gridH } : { gridW: p.width as 1 | 2 | 3, gridH: p.height as 1 | 2 | 3 };
}

function* candidateSlots(dims: ContainerGridDims, item: GridItemDims): Generator<GridSlotMatch> {
  const orients = item.gridW === item.gridH
    ? [{ w: item.gridW, h: item.gridH, rotated: false }]
    : [{ w: item.gridW, h: item.gridH, rotated: false }, { w: item.gridH, h: item.gridW, rotated: true }];
  for (const { w, h, rotated } of orients) {
    if (w > dims.cols || h > dims.rows) continue;
    for (let row = 0; row <= dims.rows - h; row++)
      for (let col = 0; col <= dims.cols - w; col++) yield { col, row, width: w, height: h, rotated };
  }
}

export function tryPlaceInContainer(
  dims: ContainerGridDims,
  placements: readonly CargoPlacement[],
  item: GridItemDims
): GridSlotMatch | null {
  for (const slot of candidateSlots(dims, item)) if (placements.every((p) => !overlaps(p, slot))) return slot;
  return null;
}

function packIntoBay(
  dims: ContainerGridDims,
  baseBay: readonly CargoPlacement[],
  items: readonly CargoPlacement[]
): CargoPlacement[] | null {
  const working = baseBay.map((p) => ({ ...p }));
  const moved: CargoPlacement[] = [];
  for (const src of items) {
    const slot = tryPlaceInContainer(dims, working, itemDims(src));
    if (!slot) return null;
    const placed: CargoPlacement = { ...src, container: 'cargo', ...slot };
    working.push(placed);
    moved.push(placed);
  }
  return moved;
}

function tallyContainer(items: readonly CargoPlacement[]) {
  let value = 0, weight = 0, cells = 0, hasRed = false, hasContraband = false, contrabandHeat = 0;
  for (const p of items) {
    const def = LOOT_BY_ID[p.itemId];
    value += p.value;
    cells += p.width * p.height;
    if (def) {
      weight += def.weight;
      if (def.rarity === 'red') hasRed = true;
      if (def.itemKind === 'contraband') {
        hasContraband = true;
        contrabandHeat += def.volatility?.heatPerSec ?? 0;
      }
    }
  }
  return { value, weight, cells, hasRed, hasContraband, contrabandHeat };
}

export class CargoManager {
  readonly cargoDims: ContainerGridDims;
  readonly safeDims: ContainerGridDims;
  readonly maxWeight: number;
  readonly lootMult: number;
  readonly metaValueMult: number;
  readonly autoSafePurple: boolean;
  private readonly hotDemandSet: Set<string>;
  private cargoItems: CargoPlacement[] = [];
  private safeItems: CargoPlacement[] = [];
  private nextInstanceSeq = 1;
  private pendingQuickSwap: QuickSwapProposal | null = null;

  constructor({
    spec,
    equippedGear = [],
    lootMult = 1,
    metaValueMult = 1,
    autoSafePurple = false,
    hotDemandItemIds = [],
  }: CargoManagerOptions) {
    let extraCols = 0, extraRows = 0;
    for (const id of new Set(equippedGear)) {
      const eff = TACTICAL_GEAR_BY_ID[id]?.effects;
      if (eff) { extraCols += eff.extraSafeCols ?? 0; extraRows += eff.extraSafeRows ?? 0; }
    }
    this.cargoDims = { cols: spec.cargoCols, rows: spec.cargoRows };
    this.safeDims = { cols: spec.safeCols + extraCols, rows: spec.safeRows + extraRows };
    this.maxWeight = spec.maxWeight;
    this.lootMult = Number.isFinite(lootMult) && lootMult > 0 ? lootMult : 1;
    this.metaValueMult = Number.isFinite(metaValueMult) && metaValueMult > 0 ? metaValueMult : 1;
    this.autoSafePurple = autoSafePurple;
    this.hotDemandSet = new Set(hotDemandItemIds);
  }

  private resolveValue(itemDef: LootItemDef, valueOverride?: number): number {
    if (valueOverride !== undefined && Number.isFinite(valueOverride)) {
      return Math.max(0, Math.round(valueOverride));
    }
    const hotMult = this.hotDemandSet.has(itemDef.id) ? HOT_DEMAND_VALUE_MULT : 1.0;
    const raw = itemDef.baseValue * this.lootMult * this.metaValueMult * hotMult;
    return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : itemDef.baseValue;
  }

  private place(
    itemId: string,
    container: CargoContainerKind,
    slot: GridSlotMatch,
    value: number,
    id = `loot_${this.nextInstanceSeq++}`,
    stability01?: number
  ): CargoPlacement {
    const def = LOOT_BY_ID[itemId];
    const hasVol = Boolean(def?.volatility);
    return {
      instanceId: id, itemId, container, ...slot, value,
      ...(hasVol ? { stability01: stability01 ?? 1 } : {}),
    };
  }

  private clearSwapIf(id: string): void {
    if (this.pendingQuickSwap?.evictedInstanceIds.includes(id)) this.pendingQuickSwap = null;
  }

  private findSafeSwap(dims: GridItemDims, baseBay: readonly CargoPlacement[], maxVpc?: number): SafeSwapCandidate | null {
    let best: SafeSwapCandidate | null = null;
    for (const slot of candidateSlots(this.safeDims, dims)) {
      const overlapped = this.safeItems.filter((p) => overlaps(p, slot));
      if (overlapped.length === 0) continue;
      if (maxVpc !== undefined && overlapped.some((p) => vpc(p.value, p.width, p.height) >= maxVpc)) continue;
      const movedToBay = packIntoBay(this.cargoDims, baseBay, overlapped);
      if (!movedToBay) continue;
      const evictedValue = sumValue(overlapped);
      if (!best || evictedValue < best.evictedValue || (evictedValue === best.evictedValue && overlapped.length < best.evictedSafe.length)) {
        best = { slot, evictedSafe: overlapped, movedToBay, evictedValue };
      }
    }
    return best;
  }

  private commitSafeSwap(swap: SafeSwapCandidate, baseBay: CargoPlacement[], itemId: string, value: number, id?: string): CargoPlacement {
    const evictedIds = new Set(swap.evictedSafe.map((p) => p.instanceId));
    this.safeItems = this.safeItems.filter((p) => !evictedIds.has(p.instanceId));
    this.cargoItems = [...baseBay, ...swap.movedToBay];
    const placement = this.place(itemId, 'safe', swap.slot, value, id);
    this.safeItems.push(placement);
    return placement;
  }

  addItem(itemDef: LootItemDef, valueOverride?: number): AddItemResult {
    const value = this.resolveValue(itemDef, valueOverride);
    const tryAutoSafe =
      isSafeBoxAllowed(itemDef) &&
      (itemDef.rarity === 'red' ||
        itemDef.rarity === 'gold' ||
        itemDef.itemKind === 'keycard' ||
        (this.autoSafePurple && itemDef.rarity === 'purple'));

    if (tryAutoSafe) {
      const safeSlot = tryPlaceInContainer(this.safeDims, this.safeItems, itemDef);
      if (safeSlot) {
        const placement = this.place(itemDef.id, 'safe', safeSlot, value);
        this.safeItems.push(placement);
        return { status: 'placed', container: 'safe', placement, displacedToBay: [] };
      }
      const swap = this.findSafeSwap(itemDef, this.cargoItems, vpc(value, itemDef.gridW, itemDef.gridH));
      if (swap) {
        return {
          status: 'placed',
          container: 'safe',
          placement: this.commitSafeSwap(swap, this.cargoItems, itemDef.id, value),
          displacedToBay: swap.movedToBay,
        };
      }
    }
    const baySlot = tryPlaceInContainer(this.cargoDims, this.cargoItems, itemDef);
    if (baySlot) {
      const placement = this.place(itemDef.id, 'cargo', baySlot, value);
      this.cargoItems.push(placement);
      return { status: 'placed', container: 'cargo', placement, displacedToBay: [] };
    }
    const proposal = this.computeQuickSwapProposal(itemDef, value);
    if (proposal) { this.pendingQuickSwap = proposal; return { status: 'quick_swap', proposal }; }
    return { status: 'full', proposal: null };
  }

  computeQuickSwapProposal(itemDef: LootItemDef, valueOverride?: number): QuickSwapProposal | null {
    const incomingValue = this.resolveValue(itemDef, valueOverride);
    let best: QuickSwapProposal | null = null;
    for (const slot of candidateSlots(this.cargoDims, itemDef)) {
      const evicted = this.cargoItems.filter((p) => overlaps(p, slot));
      if (evicted.length === 0) continue;
      const evictedTotalValue = sumValue(evicted);
      if (evictedTotalValue >= incomingValue) continue;
      const netValueGain = incomingValue - evictedTotalValue;
      if (!best || netValueGain > best.netValueGain || (netValueGain === best.netValueGain && evicted.length < best.evictedInstanceIds.length)) {
        best = {
          incomingItem: itemDef, incomingValue, evictedInstanceIds: evicted.map((p) => p.instanceId),
          evictedItems: evicted.map((p) => ({ ...p })), evictedTotalValue, netValueGain, targetSlot: slot,
        };
      }
    }
    return best;
  }

  getPendingQuickSwap(): QuickSwapProposal | null { return this.pendingQuickSwap; }
  dismissQuickSwap(): void { this.pendingQuickSwap = null; }

  acceptQuickSwap(): QuickSwapAcceptResult | null {
    const proposal = this.pendingQuickSwap;
    if (!proposal) return null;
    this.pendingQuickSwap = null;
    const directSlot = tryPlaceInContainer(this.cargoDims, this.cargoItems, proposal.incomingItem);
    if (directSlot) {
      const placed = this.place(proposal.incomingItem.id, 'cargo', directSlot, proposal.incomingValue);
      this.cargoItems.push(placed);
      return { placed, evicted: [] };
    }
    const evictedSet = new Set(proposal.evictedInstanceIds);
    const evicted = this.cargoItems.filter((p) => evictedSet.has(p.instanceId));
    const remaining = this.cargoItems.filter((p) => !evictedSet.has(p.instanceId));
    if (evicted.length !== proposal.evictedInstanceIds.length || remaining.some((p) => overlaps(p, proposal.targetSlot))) {
      const fresh = this.computeQuickSwapProposal(proposal.incomingItem, proposal.incomingValue);
      if (!fresh) return null;
      this.pendingQuickSwap = fresh;
      return this.acceptQuickSwap();
    }
    this.cargoItems = remaining;
    const placed = this.place(proposal.incomingItem.id, 'cargo', proposal.targetSlot, proposal.incomingValue);
    this.cargoItems.push(placed);
    return { placed, evicted };
  }

  moveToSafe(instanceId: string): boolean {
    const idx = this.cargoItems.findIndex((p) => p.instanceId === instanceId);
    if (idx < 0) return false;
    const target = this.cargoItems[idx];
    const def = LOOT_BY_ID[target.itemId];
    if (!isSafeBoxAllowed(def)) return false;
    const dims = itemDims(target);
    const directSlot = tryPlaceInContainer(this.safeDims, this.safeItems, dims);
    if (directSlot) {
      this.cargoItems.splice(idx, 1);
      this.safeItems.push(this.place(target.itemId, 'safe', directSlot, target.value, target.instanceId, target.stability01));
    } else {
      const remainingBay = this.cargoItems.filter((p) => p.instanceId !== instanceId);
      const swap = this.findSafeSwap(dims, remainingBay);
      if (!swap) return false;
      this.commitSafeSwap(swap, remainingBay, target.itemId, target.value, target.instanceId);
    }
    this.clearSwapIf(instanceId);
    return true;
  }

  moveToBay(instanceId: string): boolean {
    const idx = this.safeItems.findIndex((p) => p.instanceId === instanceId);
    if (idx < 0) return false;
    const target = this.safeItems[idx];
    const baySlot = tryPlaceInContainer(this.cargoDims, this.cargoItems, itemDims(target));
    if (!baySlot) return false;
    this.safeItems.splice(idx, 1);
    this.cargoItems.push(this.place(target.itemId, 'cargo', baySlot, target.value, target.instanceId, target.stability01));
    return true;
  }

  dropItem(instanceId: string): LootItemDef | null {
    const bayIdx = this.cargoItems.findIndex((p) => p.instanceId === instanceId);
    const safeIdx = bayIdx < 0 ? this.safeItems.findIndex((p) => p.instanceId === instanceId) : -1;
    const removed = bayIdx >= 0 ? this.cargoItems.splice(bayIdx, 1)[0] : safeIdx >= 0 ? this.safeItems.splice(safeIdx, 1)[0] : undefined;
    if (!removed) return null;
    this.clearSwapIf(instanceId);
    return LOOT_BY_ID[removed.itemId] ?? null;
  }

  dropRandomBayItem(rng: () => number = Math.random): { placement: CargoPlacement; item: LootItemDef } | null {
    if (this.cargoItems.length === 0) return null;
    const [removed] = this.cargoItems.splice(Math.min(this.cargoItems.length - 1, Math.floor(rng() * this.cargoItems.length)), 1);
    this.clearSwapIf(removed.instanceId);
    const item = LOOT_BY_ID[removed.itemId];
    return item ? { placement: removed, item } : null;
  }

  /** Applies stability shock to volatile contraband when player takes hull damage. */
  damageContrabandOnHit(stabilityLossMult = 1.0): ContrabandHitOutcome {
    const mult = Number.isFinite(stabilityLossMult) ? Math.max(0.2, Math.min(2, stabilityLossMult)) : 1.0;
    const damagedIds: string[] = [];
    const destroyedItems: ContrabandHitOutcome['destroyedItems'] = [];
    let totalExplodeDamage = 0;

    for (let i = this.cargoItems.length - 1; i >= 0; i--) {
      const p = this.cargoItems[i];
      const def = LOOT_BY_ID[p.itemId];
      if (!def?.volatility) continue;
      const lossRatio = (def.volatility.hitStabilityLoss * mult) / Math.max(1, def.volatility.stabilityMax);
      const nextStab = Math.max(0, (p.stability01 ?? 1) - lossRatio);
      if (import.meta.env?.DEV && !Number.isFinite(nextStab)) {
        throw new Error(`Non-finite contraband stability for ${p.itemId}`);
      }
      if (nextStab <= 0.001) {
        this.cargoItems.splice(i, 1);
        this.clearSwapIf(p.instanceId);
        destroyedItems.push({ placement: p, item: def, explodeDamage: def.volatility.explodeDamage });
        totalExplodeDamage += def.volatility.explodeDamage;
      } else {
        p.stability01 = Number(nextStab.toFixed(3));
        damagedIds.push(p.instanceId);
      }
    }
    return { damagedIds, destroyedItems, totalExplodeDamage };
  }

  getCargoSummary(): CargoSummary {
    const bay = tallyContainer(this.cargoItems);
    const safe = tallyContainer(this.safeItems);
    const totalWeight = Math.round(Math.max(0, bay.weight + safe.weight) * 100) / 100;
    const rawRatio = this.maxWeight > 0 ? totalWeight / this.maxWeight : 0;
    const bayPlacements = this.cargoItems.map((p) => ({ ...p }));
    const safePlacements = this.safeItems.map((p) => ({ ...p }));
    return {
      cargoDims: { ...this.cargoDims },
      safeDims: { ...this.safeDims },
      bayValue: bay.value,
      safeValue: safe.value,
      totalValue: bay.value + safe.value,
      totalWeight,
      maxWeight: this.maxWeight,
      weightRatio01: Math.max(0, Math.min(1, rawRatio)),
      overload01: Math.max(0, Math.min(1, (rawRatio - 0.8) / 0.2)),
      isOverloaded: totalWeight > this.maxWeight * 0.8,
      bayUsedCells: bay.cells,
      bayTotalCells: this.cargoDims.cols * this.cargoDims.rows,
      safeUsedCells: safe.cells,
      safeTotalCells: this.safeDims.cols * this.safeDims.rows,
      hasBayRedItem: bay.hasRed,
      hasAnyRedItem: bay.hasRed || safe.hasRed,
      hasContraband: bay.hasContraband,
      contrabandHeatPerSec: Number(bay.contrabandHeat.toFixed(2)),
      bayPlacements,
      safePlacements,
      placements: [...safePlacements, ...bayPlacements],
      pendingQuickSwap: this.pendingQuickSwap,
    };
  }

  private toSettledItem(p: CargoPlacement): SettledLootItem {
    const def = LOOT_BY_ID[p.itemId];
    return {
      instanceId: p.instanceId,
      itemId: p.itemId,
      nameZh: def?.nameZh ?? p.itemId,
      rarity: def?.rarity ?? 'green',
      itemKind: def?.itemKind ?? 'collectible',
      container: p.container,
      value: p.value,
      weight: def?.weight ?? 0,
      isHotDemand: this.hotDemandSet.has(p.itemId),
    };
  }

  buildRunSettlement(
    extracted: boolean,
    difficultyId: RaidDifficultyId,
    equippedGear: readonly TacticalGearId[],
    entryCost: number,
    gearCost: number,
    extra?: { weaponId?: ExpeditionWeaponId; weaponCost?: number; consumableCost?: number }
  ): ExpeditionRunSettlement {
    const safeSettled = this.safeItems.map((p) => this.toSettledItem(p));
    const baySettled = this.cargoItems.map((p) => this.toSettledItem(p));
    const keptItems = extracted ? [...safeSettled, ...baySettled] : [...safeSettled];
    const lostItems = extracted ? [] : [...baySettled];

    const stashedSalvage: Record<string, number> = {};
    const stashedKeycards: Record<string, number> = {};
    let hotBonusValue = 0;
    let contrabandExtractedCount = 0;

    for (const item of keptItems) {
      if (item.itemKind === 'salvage') stashedSalvage[item.itemId] = (stashedSalvage[item.itemId] ?? 0) + 1;
      else if (item.itemKind === 'keycard') stashedKeycards[item.itemId] = (stashedKeycards[item.itemId] ?? 0) + 1;
      if (item.itemKind === 'contraband') contrabandExtractedCount += 1;
      if (item.isHotDemand) {
        hotBonusValue += Math.round(item.value - item.value / HOT_DEMAND_VALUE_MULT);
      }
    }

    const safeKeptValue = sumValue(safeSettled);
    const bayKeptValue = extracted ? sumValue(baySettled) : 0;
    const lostValue = extracted ? 0 : sumValue(baySettled);
    const totalExtractedValue = safeKeptValue + bayKeptValue;
    const cleanEntry = Math.max(0, Math.round(entryCost));
    const cleanGear = Math.max(0, Math.round(gearCost));
    const cleanWeapon = Math.max(0, Math.round(extra?.weaponCost ?? 0));
    const cleanCons = Math.max(0, Math.round(extra?.consumableCost ?? 0));
    const totalCost = cleanEntry + cleanGear + cleanWeapon + cleanCons;

    return {
      extracted,
      difficultyId,
      equippedGear: [...new Set(equippedGear)],
      ...(extra?.weaponId ? { weaponId: extra.weaponId } : {}),
      entryCost: cleanEntry,
      gearCost: cleanGear,
      weaponCost: cleanWeapon,
      consumableCost: cleanCons,
      totalCost,
      keptItems,
      lostItems,
      safeKeptValue,
      bayKeptValue,
      lostValue,
      hotBonusValue,
      totalExtractedValue,
      netProfit: totalExtractedValue - totalCost,
      redExtractedCount: keptItems.filter((i) => i.rarity === 'red').length,
      contrabandExtractedCount,
      stashedSalvage,
      stashedKeycards,
    };
  }
}
