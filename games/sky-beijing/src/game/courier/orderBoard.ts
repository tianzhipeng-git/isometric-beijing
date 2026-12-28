/**
 * Mode 4 "云端专送" dynamic order board, corridor alignment scorer,
 * strict pickup-before-dropoff waypoint queue, and smart route planner.
 */

import {
  COURIER_CARGO_ITEMS,
  COURIER_SHIFT_BY_ID,
} from '../../data/courierCatalog';
import { LANDMARK_BY_ID, LANDMARKS, WIND_CORRIDORS } from '../../data/landmarks';
import type {
  CourierOrder,
  CourierShiftId,
  CourierWaypoint,
  LandmarkDef,
  WorldCoord,
} from '../../types';
import { normalizeAngle, pointToSegmentDistSq } from '../flightZones';
import { coarsePxToKm } from '../worldSpawner';

const TARGET_POOL_SIZE = 5;
const OFFER_REFRESH_SEC = 16;
const OFFER_LIFETIME_SEC = 48;
const ALIGN_COS_35 = Math.cos((35 * Math.PI) / 180);

export interface CorridorAlignmentResult {
  score: number;
  corridorNameZh: string | null;
}

export function scoreCorridorAlignment(
  pickupCoord: WorldCoord,
  dropoffCoord: WorldCoord,
  playerCoord: WorldCoord,
  playerHeading: number,
  existingRouteCoords: readonly WorldCoord[] = []
): CorridorAlignmentResult {
  const dx = dropoffCoord.x - pickupCoord.x;
  const dy = dropoffCoord.y - pickupCoord.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-3) return { score: 0, corridorNameZh: null };
  const ux = dx / dist;
  const uy = dy / dist;

  let bestCorridorScore = 0;
  let bestCorridorName: string | null = null;

  for (const corridor of WIND_CORRIDORS) {
    const pts = corridor.points;
    if (pts.length < 2) continue;
    const hw = Math.max(140, corridor.halfWidth * 2.2);
    const hwSq = hw * hw;
    let nearPickup = false;
    let nearDropoff = false;
    let segAlign = 0;

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const sx = b.x - a.x;
      const sy = b.y - a.y;
      const segLen = Math.hypot(sx, sy);
      if (segLen < 1e-3) continue;
      if (pointToSegmentDistSq(pickupCoord.x, pickupCoord.y, a.x, a.y, b.x, b.y) <= hwSq) {
        nearPickup = true;
      }
      if (pointToSegmentDistSq(dropoffCoord.x, dropoffCoord.y, a.x, a.y, b.x, b.y) <= hwSq) {
        nearDropoff = true;
      }
      const dot = (ux * sx + uy * sy) / segLen;
      const align = corridor.bidirectional ? Math.abs(dot) : Math.max(0, dot);
      if (align > segAlign) segAlign = align;
    }

    if ((nearPickup || nearDropoff) && segAlign >= ALIGN_COS_35) {
      const bothBonus = nearPickup && nearDropoff ? 0.25 : 0;
      const sc = Math.min(1, segAlign * 0.72 + bothBonus);
      if (sc > bestCorridorScore) {
        bestCorridorScore = sc;
        bestCorridorName = corridor.nameZh;
      }
    }
  }

  // Heading & existing route alignment bonus
  const toPickupAngle = Math.atan2(pickupCoord.y - playerCoord.y, pickupCoord.x - playerCoord.x);
  const headingDiff = Math.abs(normalizeAngle(toPickupAngle - playerHeading));
  const headingBonus = headingDiff <= (35 * Math.PI) / 180 ? 0.28 : 0;

  let routeBonus = 0;
  for (const pt of existingRouteCoords) {
    if (Math.hypot(pt.x - pickupCoord.x, pt.y - pickupCoord.y) < 380) {
      routeBonus = Math.max(routeBonus, 0.24);
    }
    if (Math.hypot(pt.x - dropoffCoord.x, pt.y - dropoffCoord.y) < 380) {
      routeBonus = Math.max(routeBonus, 0.18);
    }
  }

  // Proximity preference so nearby orders are cleanly prioritized
  const distToPickup = Math.hypot(pickupCoord.x - playerCoord.x, pickupCoord.y - playerCoord.y);
  const proxBonus = Math.max(0, 0.22 * (1 - distToPickup / 1800));

  const total = Math.min(1, bestCorridorScore * 0.65 + headingBonus + routeBonus + proxBonus);
  return {
    score: Math.round(total * 100) / 100,
    corridorNameZh: bestCorridorName,
  };
}

/** Verifies every order's `pickup` waypoint strictly precedes its `dropoff` waypoint. */
export function validateWaypointPrecedence(waypoints: readonly CourierWaypoint[]): boolean {
  const pickupIndex = new Map<string, number>();
  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    if (wp.kind === 'pickup') {
      pickupIndex.set(wp.orderId, i);
    } else if (wp.kind === 'dropoff') {
      const pIdx = pickupIndex.get(wp.orderId);
      if (pIdx !== undefined && pIdx > i) return false;
    }
  }
  return true;
}

export class CourierOrderBoard {
  readonly shiftId: CourierShiftId;
  private readonly rng: () => number;
  private readonly allowedLandmarks: LandmarkDef[];
  private readonly allowedIdSet: Set<string>;
  private orderSeq = 1;
  private refreshAccum = 0;

  availableOrders: CourierOrder[] = [];
  activeOrders: CourierOrder[] = [];
  waypoints: CourierWaypoint[] = [];
  readonly ordersById = new Map<string, CourierOrder>();

  constructor(shiftId: CourierShiftId, rng: () => number) {
    this.shiftId = shiftId;
    this.rng = rng;
    const shift = COURIER_SHIFT_BY_ID[shiftId];
    const allowedTiers = new Set(shift.allowedTiers);
    const extras = new Set(shift.extraLandmarkIds ?? []);
    this.allowedLandmarks = LANDMARKS.filter(
      (lm) => allowedTiers.has(lm.regionTier) || extras.has(lm.id)
    );
    this.allowedIdSet = new Set(this.allowedLandmarks.map((l) => l.id));
  }

  initPool(startCoord: WorldCoord, heading: number, surgeMult: number): void {
    this.availableOrders = [];
    this.activeOrders = [];
    this.waypoints = [];
    this.ordersById.clear();
    this.refreshAccum = 0;

    // 4 initial corridor/nearby orders around takeoff + 1 general order
    for (let i = 0; i < 4; i++) {
      this.availableOrders.push(this.generateOrder(startCoord, surgeMult, true));
    }
    this.availableOrders.push(this.generateOrder(startCoord, surgeMult, false));
    this.recomputeRecommendations(startCoord, heading, surgeMult);
  }

  tickPool(dt: number, playerCoord: WorldCoord, heading: number, surgeMult: number): void {
    this.refreshAccum += dt;
    for (let i = this.availableOrders.length - 1; i >= 0; i--) {
      const ord = this.availableOrders[i];
      ord.offerExpiresSec -= dt;
      if (ord.offerExpiresSec <= 0) {
        this.availableOrders.splice(i, 1);
      }
    }

    if (this.refreshAccum >= OFFER_REFRESH_SEC) {
      this.refreshAccum = 0;
      if (this.availableOrders.length >= TARGET_POOL_SIZE) {
        // Rotate oldest non-recommended offer to keep board lively
        const dropIdx = this.availableOrders.findIndex((o) => !o.isRecommended);
        if (dropIdx >= 0) this.availableOrders.splice(dropIdx, 1);
      }
    }

    while (this.availableOrders.length < TARGET_POOL_SIZE) {
      this.availableOrders.push(this.generateOrder(playerCoord, surgeMult, false));
    }

    this.recomputeRecommendations(playerCoord, heading, surgeMult);
    this.syncWaypointDistances(playerCoord);
  }

  /** Spawns high-value nearby corridor orders when resupplying at a depot. */
  spawnDepotOffers(depotCoord: WorldCoord, heading: number, surgeMult: number, count = 2): void {
    for (let i = 0; i < count; i++) {
      const ord = this.generateOrder(depotCoord, surgeMult * 1.15, true);
      ord.offerExpiresSec = OFFER_LIFETIME_SEC + 15;
      if (this.availableOrders.length >= TARGET_POOL_SIZE) {
        this.availableOrders.pop();
      }
      this.availableOrders.unshift(ord);
    }
    this.recomputeRecommendations(depotCoord, heading, surgeMult);
  }

  acceptOrder(
    orderId: string | undefined,
    maxConcurrentOrders: number,
    playerCoord: WorldCoord,
    heading: number,
    surgeMult: number
  ): { ok: boolean; order: CourierOrder | null; reason?: string } {
    if (this.activeOrders.length >= maxConcurrentOrders) {
      return { ok: false, order: null, reason: `已达并发上限 (${maxConcurrentOrders}单)` };
    }
    let idx = -1;
    if (orderId) {
      idx = this.availableOrders.findIndex((o) => o.id === orderId);
    } else {
      idx = this.availableOrders.findIndex((o) => o.isRecommended);
      if (idx < 0 && this.availableOrders.length > 0) idx = 0;
    }
    if (idx < 0) return { ok: false, order: null, reason: '暂无可接订单' };

    const [ord] = this.availableOrders.splice(idx, 1);
    ord.status = 'accepted';
    ord.isRecommended = false;
    this.activeOrders.push(ord);
    this.ordersById.set(ord.id, ord);

    this.waypoints.push(
      this.makeWaypoint(ord, 'pickup', playerCoord),
      this.makeWaypoint(ord, 'dropoff', playerCoord)
    );

    // Top up pool right away so drawer always shows 5 choices
    while (this.availableOrders.length < TARGET_POOL_SIZE) {
      this.availableOrders.push(this.generateOrder(playerCoord, surgeMult, false));
    }
    this.recomputeRecommendations(playerCoord, heading, surgeMult);
    return { ok: true, order: ord };
  }

  markPickedUp(orderId: string): void {
    const ord = this.ordersById.get(orderId);
    if (!ord) return;
    ord.status = 'picked_up';
    this.waypoints = this.waypoints.filter((w) => !(w.orderId === orderId && w.kind === 'pickup'));
  }

  completeOrRemoveOrder(orderId: string, finalStatus: 'delivered' | 'expired' | 'abandoned'): CourierOrder | null {
    const idx = this.activeOrders.findIndex((o) => o.id === orderId);
    if (idx < 0) return null;
    const [ord] = this.activeOrders.splice(idx, 1);
    ord.status = finalStatus;
    this.waypoints = this.waypoints.filter((w) => w.orderId !== orderId);
    return ord;
  }

  reorderWaypoint(waypointId: string, direction: 'up' | 'down' | 'top'): boolean {
    const idx = this.waypoints.findIndex((w) => w.id === waypointId);
    if (idx < 0) return false;
    const wp = this.waypoints[idx];

    if (direction === 'up') {
      if (idx === 0) return false;
      const targetIdx = idx - 1;
      // Cannot move dropoff ahead of its own pickup
      if (wp.kind === 'dropoff' && this.waypoints[targetIdx].orderId === wp.orderId && this.waypoints[targetIdx].kind === 'pickup') {
        return false;
      }
      const copy = [...this.waypoints];
      [copy[targetIdx], copy[idx]] = [copy[idx], copy[targetIdx]];
      if (!validateWaypointPrecedence(copy)) return false;
      this.waypoints = copy;
      return true;
    }

    if (direction === 'down') {
      if (idx >= this.waypoints.length - 1) return false;
      const targetIdx = idx + 1;
      // Cannot move pickup after its own dropoff
      if (wp.kind === 'pickup' && this.waypoints[targetIdx].orderId === wp.orderId && this.waypoints[targetIdx].kind === 'dropoff') {
        return false;
      }
      const copy = [...this.waypoints];
      [copy[idx], copy[targetIdx]] = [copy[targetIdx], copy[idx]];
      if (!validateWaypointPrecedence(copy)) return false;
      this.waypoints = copy;
      return true;
    }

    // 'top': move to earliest legal index (0 for pickup or already-picked-up dropoff; right after pickup otherwise)
    let targetIdx = 0;
    if (wp.kind === 'dropoff') {
      const pIdx = this.waypoints.findIndex((w) => w.orderId === wp.orderId && w.kind === 'pickup');
      if (pIdx >= 0) targetIdx = pIdx + 1;
    }
    if (targetIdx >= idx) return false;
    const copy = [...this.waypoints];
    const [item] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, item);
    if (!validateWaypointPrecedence(copy)) return false;
    this.waypoints = copy;
    return true;
  }

  /** Greedy precedence-preserving route optimizer (nearest + SLA urgency + wind corridor alignment). */
  smartSortWaypoints(playerCoord: WorldCoord, heading: number): boolean {
    if (this.waypoints.length <= 1) return false;
    const remaining = [...this.waypoints];
    const pickedUpOrderIds = new Set<string>(
      this.activeOrders.filter((o) => o.status === 'picked_up').map((o) => o.id)
    );
    const ordered: CourierWaypoint[] = [];
    let curCoord = { ...playerCoord };
    let curHeading = heading;

    while (remaining.length > 0) {
      let bestIdx = -1;
      let bestCost = Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const wp = remaining[i];
        if (wp.kind === 'dropoff' && !pickedUpOrderIds.has(wp.orderId)) continue;
        const dist = Math.hypot(wp.coord.x - curCoord.x, wp.coord.y - curCoord.y);
        const ord = this.ordersById.get(wp.orderId);
        const slaWeight = ord ? Math.max(0.45, Math.min(1.4, ord.slaRemainingSec / 55)) : 1;
        const align = scoreCorridorAlignment(curCoord, wp.coord, curCoord, curHeading).score;
        const cost = dist * slaWeight * (1 - align * 0.28) * (wp.kind === 'dropoff' ? 0.92 : 1.0);
        if (cost < bestCost) {
          bestCost = cost;
          bestIdx = i;
        }
      }

      if (bestIdx < 0) break;
      const [chosen] = remaining.splice(bestIdx, 1);
      ordered.push(chosen);
      if (chosen.kind === 'pickup') pickedUpOrderIds.add(chosen.orderId);
      curHeading = Math.atan2(chosen.coord.y - curCoord.y, chosen.coord.x - curCoord.x);
      curCoord = chosen.coord;
    }

    if (ordered.length === this.waypoints.length && validateWaypointPrecedence(ordered)) {
      this.waypoints = ordered;
      this.syncWaypointDistances(playerCoord);
      return true;
    }
    return false;
  }

  getRecommendedOrder(): CourierOrder | null {
    return this.availableOrders.find((o) => o.isRecommended) ?? this.availableOrders[0] ?? null;
  }

  getRoutePreviewCoords(playerCoord: WorldCoord): WorldCoord[] {
    if (this.waypoints.length === 0) return [];
    return [playerCoord, ...this.waypoints.map((w) => w.coord)];
  }

  private syncWaypointDistances(playerCoord: WorldCoord): void {
    for (const wp of this.waypoints) {
      const ord = this.ordersById.get(wp.orderId);
      wp.distanceKm = Math.round(coarsePxToKm(Math.hypot(wp.coord.x - playerCoord.x, wp.coord.y - playerCoord.y)) * 10) / 10;
      if (ord) {
        wp.slaRemainingSec = Math.round(ord.slaRemainingSec * 10) / 10;
        wp.urgent = ord.slaRemainingSec < 15 || ord.trait === 'urgent';
      }
    }
  }

  private recomputeRecommendations(playerCoord: WorldCoord, heading: number, surgeMult: number): void {
    const routeCoords = this.waypoints.map((w) => w.coord);
    let bestScore = -1;
    let bestIdx = -1;
    for (let i = 0; i < this.availableOrders.length; i++) {
      const ord = this.availableOrders[i];
      ord.surgeMult = surgeMult;
      ord.estimatedPayout = Math.round(ord.baseFee * surgeMult);
      const res = scoreCorridorAlignment(ord.pickupCoord, ord.dropoffCoord, playerCoord, heading, routeCoords);
      ord.corridorScore = res.score;
      ord.corridorNameZh = res.corridorNameZh;
      ord.isRecommended = false;
      if (res.score > bestScore) {
        bestScore = res.score;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      this.availableOrders[bestIdx].isRecommended = true;
    }
  }

  private makeWaypoint(ord: CourierOrder, kind: 'pickup' | 'dropoff', playerCoord: WorldCoord): CourierWaypoint {
    const coord = kind === 'pickup' ? ord.pickupCoord : ord.dropoffCoord;
    const landmarkId = kind === 'pickup' ? ord.pickupLandmarkId : ord.dropoffLandmarkId;
    const nameZh = kind === 'pickup' ? ord.pickupNameZh : ord.dropoffNameZh;
    return {
      id: `${ord.id}:${kind}`,
      orderId: ord.id,
      kind,
      landmarkId,
      nameZh,
      coord,
      trait: ord.trait,
      cargoNameZh: ord.cargoNameZh,
      iconId: ord.iconId,
      distanceKm: Math.round(coarsePxToKm(Math.hypot(coord.x - playerCoord.x, coord.y - playerCoord.y)) * 10) / 10,
      slaRemainingSec: Math.round(ord.slaRemainingSec * 10) / 10,
      urgent: ord.trait === 'urgent',
    };
  }

  private generateOrder(anchorCoord: WorldCoord, surgeMult: number, preferNearAnchor: boolean): CourierOrder {
    const cargo = COURIER_CARGO_ITEMS[Math.floor(this.rng() * COURIER_CARGO_ITEMS.length)];

    // Pick pickup landmark from cargo's preferred landmarks allowed in this shift, or nearby allowed landmark
    const preferredPickups = cargo.pickupLandmarks
      .filter((id) => this.allowedIdSet.has(id))
      .map((id) => LANDMARK_BY_ID[id])
      .filter((lm): lm is LandmarkDef => Boolean(lm));

    const nearAllowed = [...this.allowedLandmarks].sort(
      (a, b) =>
        Math.hypot(a.coord.x - anchorCoord.x, a.coord.y - anchorCoord.y) -
        Math.hypot(b.coord.x - anchorCoord.x, b.coord.y - anchorCoord.y)
    );

    let pickup: LandmarkDef;
    if (preferNearAnchor) {
      const topN = nearAllowed.slice(0, Math.min(6, nearAllowed.length));
      pickup = topN[Math.floor(this.rng() * topN.length)] ?? nearAllowed[0];
    } else if (preferredPickups.length > 0 && this.rng() < 0.72) {
      pickup = preferredPickups[Math.floor(this.rng() * preferredPickups.length)];
    } else {
      pickup = this.allowedLandmarks[Math.floor(this.rng() * this.allowedLandmarks.length)];
    }

    // Pick dropoff landmark with meaningful flight distance (avoid trivial < 180px hops)
    const minDist = this.shiftId === 'morning_core' ? 220 : this.shiftId === 'noon_ring' ? 320 : 480;
    const maxDist = this.shiftId === 'morning_core' ? 1150 : this.shiftId === 'noon_ring' ? 2200 : 5200;
    const candidates = this.allowedLandmarks.filter((lm) => {
      if (lm.id === pickup.id) return false;
      const d = Math.hypot(lm.coord.x - pickup.coord.x, lm.coord.y - pickup.coord.y);
      return d >= minDist && d <= maxDist;
    });
    const fallback = this.allowedLandmarks.filter((lm) => lm.id !== pickup.id);
    const dropPool = candidates.length > 0 ? candidates : fallback;
    const dropoff = dropPool[Math.floor(this.rng() * dropPool.length)] ?? LANDMARKS[1];

    const distPx = Math.hypot(dropoff.coord.x - pickup.coord.x, dropoff.coord.y - pickup.coord.y);
    const distKm = Math.round(coarsePxToKm(distPx) * 10) / 10;
    // Scale SLA slightly with distance so outer-Beijing orders remain fair & completable
    const distExtraSec = Math.round(Math.max(0, distKm - 8) * 2.2);
    const slaTotalSec = cargo.slaSec + distExtraSec;
    const distFeeBonus = Math.round(Math.max(0, distKm - 6) * 14);
    const baseFee = cargo.baseFee + distFeeBonus;

    return {
      id: `ord_${this.orderSeq++}`,
      cargoId: cargo.id,
      cargoNameZh: cargo.nameZh,
      trait: cargo.trait,
      iconId: cargo.iconId,
      gridW: cargo.gridW,
      gridH: cargo.gridH,
      weightKg: cargo.weightKg,
      pickupLandmarkId: pickup.id,
      pickupNameZh: pickup.nameZh,
      pickupCoord: { ...pickup.coord },
      dropoffLandmarkId: dropoff.id,
      dropoffNameZh: dropoff.nameZh,
      dropoffCoord: { ...dropoff.coord },
      distanceKm: distKm,
      baseFee,
      surgeMult,
      estimatedPayout: Math.round(baseFee * surgeMult),
      slaTotalSec,
      slaRemainingSec: slaTotalSec,
      offerExpiresSec: OFFER_LIFETIME_SEC,
      status: 'available',
      condition01: 1.0,
      corridorScore: 0,
      corridorNameZh: null,
      isRecommended: false,
      warned: false,
    };
  }
}
