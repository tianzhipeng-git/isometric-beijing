/**
 * Mode 4 "云端专送" 2D compartmentalized delivery pack (`standard` | `insulated` | `padded`).
 * Supports 90° rotation, trait-aware auto-packing, manual slot movement, and specialized coverage calculation.
 */

import {
  CARGO_TRAIT_META,
  type AircraftCourierSpec,
  type CargoPackCell,
  type CargoPackSummary,
  type CargoSlotKind,
  type CargoTrait,
  type CourierOrder,
  type PlacedParcel,
} from '../../types';
import type { ResolvedRigBonuses } from '../courierCareer';
import type { CargoLoadPenalties } from './cargoPhysics';

export const HARD_OVERLOAD_MULT = 1.25;

export interface InternalPlacement {
  orderId: string;
  col: number;
  row: number;
  width: number;
  height: number;
  rotated: boolean;
}

export interface PlacementCandidate {
  col: number;
  row: number;
  width: number;
  height: number;
  rotated: boolean;
  score: number;
}

export interface FitCheckResult {
  fitsSpace: boolean;
  fitsWeight: boolean;
  ok: boolean;
  reason: string | null;
}

export class CourierCargoPack {
  readonly cols: number;
  readonly rows: number;
  readonly maxWeightKg: number;
  readonly hardMaxWeightKg: number;

  private readonly slotKinds: CargoSlotKind[];
  private readonly gridOccupancy: (string | null)[];
  private readonly placements = new Map<string, InternalPlacement>();

  constructor(spec: AircraftCourierSpec, bonuses: ResolvedRigBonuses) {
    this.cols = Math.max(3, spec.cols + bonuses.colsAdd);
    this.rows = Math.max(3, spec.rows + bonuses.rowsAdd);
    this.maxWeightKg = Math.max(15, spec.maxWeightKg + bonuses.maxWeightAdd);
    this.hardMaxWeightKg = Math.round(this.maxWeightKg * HARD_OVERLOAD_MULT * 10) / 10;

    const total = this.cols * this.rows;
    this.slotKinds = new Array<CargoSlotKind>(total).fill('standard');
    this.gridOccupancy = new Array<string | null>(total).fill(null);

    const insulatedTarget = Math.min(total, spec.insulatedSlots + bonuses.insulatedConvert);
    const paddedTarget = Math.min(total - insulatedTarget, spec.paddedSlots + bonuses.paddedConvert);
    this.assignSpecializedSlots(insulatedTarget, paddedTarget);
  }

  private idx(col: number, row: number): number {
    return row * this.cols + col;
  }

  /**
   * Lays out rectangular compartments (2-row-tall blocks when possible) so 2×1 and 2×2
   * specialty parcels achieve 100% coverage while keeping the standard bay contiguous.
   */
  private assignSpecializedSlots(insulatedCount: number, paddedCount: number): void {
    const fillBlock = (
      kind: CargoSlotKind,
      count: number,
      rowStart: number,
      rowDir: 1 | -1,
      bandHeight: number
    ) => {
      let rem = count;
      // Fill column-by-column inside the preferred rectangular band first
      for (let col = 0; col < this.cols && rem > 0; col++) {
        for (let offset = 0; offset < bandHeight && rem > 0; offset++) {
          const row = rowStart + offset * rowDir;
          if (row < 0 || row >= this.rows) continue;
          const i = this.idx(col, row);
          if (this.slotKinds[i] === 'standard') {
            this.slotKinds[i] = kind;
            rem--;
          }
        }
      }
      // Spill any remaining rig-upgraded slots cleanly into adjacent standard cells
      for (let col = 0; col < this.cols && rem > 0; col++) {
        for (let step = 0; step < this.rows && rem > 0; step++) {
          const row = rowStart + step * rowDir;
          if (row < 0 || row >= this.rows) continue;
          const i = this.idx(col, row);
          if (this.slotKinds[i] === 'standard') {
            this.slotKinds[i] = kind;
            rem--;
          }
        }
      }
    };

    const insBandH = insulatedCount >= 4 && this.rows >= 4 ? 2 : insulatedCount >= 2 && this.rows >= 3 ? Math.min(2, this.rows - 1) : 1;
    const padBandH = paddedCount >= 4 && this.rows >= 4 ? 2 : 1;
    fillBlock('insulated', insulatedCount, 0, 1, insBandH);
    fillBlock('padded', paddedCount, this.rows - 1, -1, padBandH);
  }

  getSlotKind(col: number, row: number): CargoSlotKind {
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return 'standard';
    return this.slotKinds[this.idx(col, row)];
  }

  getPlacement(orderId: string): InternalPlacement | null {
    return this.placements.get(orderId) ?? null;
  }

  getCarriedWeightKg(ordersById: ReadonlyMap<string, CourierOrder>): number {
    let total = 0;
    for (const orderId of this.placements.keys()) {
      const ord = ordersById.get(orderId);
      if (ord) total += ord.weightKg;
    }
    return Math.round(total * 10) / 10;
  }

  canFitOrder(
    order: Pick<CourierOrder, 'trait' | 'gridW' | 'gridH' | 'weightKg'>,
    ordersById: ReadonlyMap<string, CourierOrder>
  ): FitCheckResult {
    const carried = this.getCarriedWeightKg(ordersById);
    const fitsWeight = carried + order.weightKg <= this.hardMaxWeightKg + 1e-6;
    const fitsSpace = this.findBestPlacement(order.trait, order.gridW, order.gridH) !== null;
    if (!fitsWeight) {
      return { fitsSpace, fitsWeight: false, ok: false, reason: '货箱超重上限，按 Tab 理货或先送件' };
    }
    if (!fitsSpace) {
      return { fitsSpace: false, fitsWeight, ok: false, reason: '货箱空间不足，按 Tab 调整格位' };
    }
    return { fitsSpace: true, fitsWeight: true, ok: true, reason: null };
  }

  findBestPlacement(
    trait: CargoTrait,
    gridW: number,
    gridH: number,
    ignoreOrderId?: string
  ): PlacementCandidate | null {
    const orientations: Array<{ w: number; h: number; rotated: boolean }> =
      gridW === gridH
        ? [{ w: gridW, h: gridH, rotated: false }]
        : [
            { w: gridW, h: gridH, rotated: false },
            { w: gridH, h: gridW, rotated: true },
          ];

    let best: PlacementCandidate | null = null;
    for (const { w, h, rotated } of orientations) {
      if (w > this.cols || h > this.rows) continue;
      for (let row = 0; row <= this.rows - h; row++) {
        for (let col = 0; col <= this.cols - w; col++) {
          if (!this.isAreaFree(col, row, w, h, ignoreOrderId)) continue;
          const score = this.scorePlacement(trait, col, row, w, h, rotated);
          if (!best || score > best.score) {
            best = { col, row, width: w, height: h, rotated, score };
          }
        }
      }
    }
    return best;
  }

  placeOrder(order: CourierOrder): boolean {
    if (this.placements.has(order.id)) return true;
    const best = this.findBestPlacement(order.trait, order.gridW, order.gridH);
    if (!best) return false;
    this.writePlacement({
      orderId: order.id,
      col: best.col,
      row: best.row,
      width: best.width,
      height: best.height,
      rotated: best.rotated,
    });
    return true;
  }

  removeOrder(orderId: string): boolean {
    const existing = this.placements.get(orderId);
    if (!existing) return false;
    this.clearPlacement(existing);
    this.placements.delete(orderId);
    return true;
  }

  moveParcel(orderId: string, col: number, row: number, rotated?: boolean): boolean {
    const existing = this.placements.get(orderId);
    if (!existing) return false;
    const nextRotated = rotated !== undefined ? rotated : existing.rotated;
    const width = nextRotated === existing.rotated ? existing.width : existing.height;
    const height = nextRotated === existing.rotated ? existing.height : existing.width;

    if (col < 0 || row < 0 || col + width > this.cols || row + height > this.rows) return false;
    if (!this.isAreaFree(col, row, width, height, orderId)) return false;

    this.clearPlacement(existing);
    this.writePlacement({ orderId, col, row, width, height, rotated: nextRotated });
    return true;
  }

  rotateParcel(orderId: string): boolean {
    const existing = this.placements.get(orderId);
    if (!existing) return false;
    if (existing.width === existing.height) return false;
    const nextRotated = !existing.rotated;
    const newW = existing.height;
    const newH = existing.width;

    // Try exact spot first, then clamped nearby spot, then closest free cell
    const clampedCol = Math.min(existing.col, this.cols - newW);
    const clampedRow = Math.min(existing.row, this.rows - newH);
    if (clampedCol >= 0 && clampedRow >= 0 && this.isAreaFree(clampedCol, clampedRow, newW, newH, orderId)) {
      return this.moveParcel(orderId, clampedCol, clampedRow, nextRotated);
    }

    let bestCol = -1;
    let bestRow = -1;
    let bestDist = Infinity;
    for (let r = 0; r <= this.rows - newH; r++) {
      for (let c = 0; c <= this.cols - newW; c++) {
        if (!this.isAreaFree(c, r, newW, newH, orderId)) continue;
        const d = Math.abs(c - existing.col) + Math.abs(r - existing.row);
        if (d < bestDist) {
          bestDist = d;
          bestCol = c;
          bestRow = r;
        }
      }
    }
    if (bestCol < 0) return false;
    return this.moveParcel(orderId, bestCol, bestRow, nextRotated);
  }

  /** Re-packs all currently loaded parcels maximizing specialized slot coverage and packing density. */
  autoPack(ordersById: ReadonlyMap<string, CourierOrder>): boolean {
    const loadedOrders: CourierOrder[] = [];
    for (const orderId of this.placements.keys()) {
      const ord = ordersById.get(orderId);
      if (ord) loadedOrders.push(ord);
    }
    if (loadedOrders.length <= 1 && loadedOrders.length === 0) return true;

    const snapshot = new Map<string, InternalPlacement>();
    for (const [id, pl] of this.placements) snapshot.set(id, { ...pl });

    // Priority: specialized traits (hot/cold/fragile) largest first, then heavy, then urgent
    const traitPrio = (t: CargoTrait): number =>
      t === 'hot' || t === 'cold' ? 3 : t === 'fragile' ? 2 : t === 'heavy' ? 1 : 0;
    loadedOrders.sort((a, b) => {
      const pDiff = traitPrio(b.trait) - traitPrio(a.trait);
      if (pDiff !== 0) return pDiff;
      return b.gridW * b.gridH - a.gridW * a.gridH;
    });

    this.gridOccupancy.fill(null);
    this.placements.clear();

    for (const ord of loadedOrders) {
      if (!this.placeOrder(ord)) {
        // Restore previous valid layout if a tight edge-case didn't repack cleanly
        this.gridOccupancy.fill(null);
        this.placements.clear();
        for (const pl of snapshot.values()) this.writePlacement(pl);
        return false;
      }
    }
    return true;
  }

  /** Returns 0..1 specialized slot coverage for an order's matching slot kind. */
  getSlotCoverage01(orderId: string, trait: CargoTrait): number {
    const pl = this.placements.get(orderId);
    if (!pl) return 0;
    const preferred = CARGO_TRAIT_META[trait].preferredSlot;
    if (preferred === 'standard') return 0;
    const total = pl.width * pl.height;
    if (total <= 0) return 0;
    let matched = 0;
    for (let r = pl.row; r < pl.row + pl.height; r++) {
      for (let c = pl.col; c < pl.col + pl.width; c++) {
        if (this.slotKinds[this.idx(c, r)] === preferred) matched++;
      }
    }
    return matched / total;
  }

  /** Verifies no overlapping cells and every occupied cell matches its placement (invariant check). */
  checkGridIntegrity(): { valid: boolean; reason?: string } {
    const seen = new Set<number>();
    for (const [orderId, pl] of this.placements) {
      if (pl.col < 0 || pl.row < 0 || pl.col + pl.width > this.cols || pl.row + pl.height > this.rows) {
        return { valid: false, reason: `Out-of-bounds parcel ${orderId}` };
      }
      for (let r = pl.row; r < pl.row + pl.height; r++) {
        for (let c = pl.col; c < pl.col + pl.width; c++) {
          const i = this.idx(c, r);
          if (seen.has(i)) return { valid: false, reason: `Overlapping cell (${c},${r})` };
          if (this.gridOccupancy[i] !== orderId) {
            return { valid: false, reason: `Occupancy mismatch at (${c},${r})` };
          }
          seen.add(i);
        }
      }
    }
    for (let i = 0; i < this.gridOccupancy.length; i++) {
      if (this.gridOccupancy[i] !== null && !seen.has(i)) {
        return { valid: false, reason: `Orphaned cell ${i}` };
      }
    }
    return { valid: true };
  }

  getSummary(
    ordersById: ReadonlyMap<string, CourierOrder>,
    penalties: CargoLoadPenalties
  ): CargoPackSummary {
    const cells: CargoPackCell[] = [];
    let usedCells = 0;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const orderId = this.gridOccupancy[this.idx(c, r)];
        if (orderId !== null) usedCells++;
        cells.push({ col: c, row: r, kind: this.slotKinds[this.idx(c, r)], orderId });
      }
    }

    const parcels: PlacedParcel[] = [];
    for (const pl of this.placements.values()) {
      const ord = ordersById.get(pl.orderId);
      if (!ord) continue;
      const cov = this.getSlotCoverage01(ord.id, ord.trait);
      const alertNeeded = ord.condition01 < 0.3 || ord.slaRemainingSec < 12;
      parcels.push({
        orderId: ord.id,
        cargoId: ord.cargoId,
        cargoNameZh: ord.cargoNameZh,
        trait: ord.trait,
        iconId: ord.iconId,
        col: pl.col,
        row: pl.row,
        width: pl.width,
        height: pl.height,
        rotated: pl.rotated,
        weightKg: ord.weightKg,
        condition01: Math.round(ord.condition01 * 1000) / 1000,
        slaRemainingSec: Math.round(ord.slaRemainingSec * 10) / 10,
        slaTotalSec: ord.slaTotalSec,
        slotCoverage01: Math.round(cov * 100) / 100,
        slotProtectionActive: cov >= 0.5,
        alertHintZh: alertNeeded ? CARGO_TRAIT_META[ord.trait].alertHintZh : null,
      });
    }

    return {
      cols: this.cols,
      rows: this.rows,
      totalCells: this.cols * this.rows,
      usedCells,
      cells,
      parcels,
      carriedWeightKg: this.getCarriedWeightKg(ordersById),
      maxWeightKg: this.maxWeightKg,
      hardMaxWeightKg: this.hardMaxWeightKg,
      loadRatio: Math.round(penalties.loadRatio * 100) / 100,
      isHeavy: penalties.loadRatio > 0.4,
      isOverloaded: penalties.loadRatio > 1.0,
      speedPenaltyPct: Math.round(Math.abs(penalties.speedDelta) * 100),
      climbPenaltyPct: Math.round(Math.abs(penalties.climbDelta) * 100),
    };
  }

  private isAreaFree(
    col: number,
    row: number,
    w: number,
    h: number,
    ignoreOrderId?: string
  ): boolean {
    if (col < 0 || row < 0 || col + w > this.cols || row + h > this.rows) return false;
    for (let r = row; r < row + h; r++) {
      for (let c = col; c < col + w; c++) {
        const occ = this.gridOccupancy[this.idx(c, r)];
        if (occ !== null && occ !== ignoreOrderId) return false;
      }
    }
    return true;
  }

  private scorePlacement(
    trait: CargoTrait,
    col: number,
    row: number,
    w: number,
    h: number,
    rotated: boolean
  ): number {
    const preferred = CARGO_TRAIT_META[trait].preferredSlot;
    let score = 0;
    for (let r = row; r < row + h; r++) {
      for (let c = col; c < col + w; c++) {
        const kind = this.slotKinds[this.idx(c, r)];
        if (preferred !== 'standard') {
          if (kind === preferred) score += 120;
          else if (kind === 'standard') score += 10;
          else score -= 18;
        } else {
          // Heavy & urgent prefer standard slots to leave insulated/padded free for specialty cargo
          if (kind === 'standard') score += 60;
          else score -= 30;
        }
      }
    }
    // Slight compactness bias toward top-left & unrotated tie-break
    score -= row * 1.5 + col * 0.5 + (rotated ? 0.2 : 0);
    return score;
  }

  private writePlacement(pl: InternalPlacement): void {
    this.placements.set(pl.orderId, pl);
    for (let r = pl.row; r < pl.row + pl.height; r++) {
      for (let c = pl.col; c < pl.col + pl.width; c++) {
        this.gridOccupancy[this.idx(c, r)] = pl.orderId;
      }
    }
  }

  private clearPlacement(pl: InternalPlacement): void {
    for (let r = pl.row; r < pl.row + pl.height; r++) {
      for (let c = pl.col; c < pl.col + pl.width; c++) {
        const i = this.idx(c, r);
        if (this.gridOccupancy[i] === pl.orderId) this.gridOccupancy[i] = null;
      }
    }
  }
}
