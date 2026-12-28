/**
 * 2D binary raster thinning, smoothed Sobel + NMS contour extraction,
 * and O(M) spatial-hash-grid skeleton graph tracing for Skywriting Studio.
 */

import type { WorldCoord } from '../types';

export const MAX_THIN_PASSES = 20;
const MAX_RAW_BRANCHES = 1200;

const NEIGHBORS_8: readonly [number, number][] = [
  [1, 0], [0, 1], [-1, 0], [0, -1],
  [1, 1], [-1, 1], [-1, -1], [1, -1],
];

export function zhangSuenThin(binary: Uint8Array, w: number, h: number, maxIter = MAX_THIN_PASSES): Uint8Array {
  const grid = new Uint8Array(binary);
  const remove = new Uint8Array(w * h);

  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;
    for (let pass = 0; pass < 2; pass++) {
      remove.fill(0);
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const idx = row + x;
          if (!grid[idx]) continue;
          const p2 = grid[idx - w];
          const p3 = grid[idx - w + 1];
          const p4 = grid[idx + 1];
          const p5 = grid[idx + w + 1];
          const p6 = grid[idx + w];
          const p7 = grid[idx + w - 1];
          const p8 = grid[idx - 1];
          const p9 = grid[idx - w - 1];
          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;
          const a =
            (!p2 && p3 ? 1 : 0) + (!p3 && p4 ? 1 : 0) + (!p4 && p5 ? 1 : 0) +
            (!p5 && p6 ? 1 : 0) + (!p6 && p7 ? 1 : 0) + (!p7 && p8 ? 1 : 0) +
            (!p8 && p9 ? 1 : 0) + (!p9 && p2 ? 1 : 0);
          if (a !== 1) continue;
          if (pass === 0) {
            if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
          }
          remove[idx] = 1;
          changed = true;
        }
      }
      for (let i = 0; i < grid.length; i++) if (remove[i]) grid[i] = 0;
    }
    if (!changed) break;
  }
  return grid;
}

/** Strips 4-connected solid interior pixels so skeleton tracing never sees degree-4 blob interiors. */
export function stripSolidInterior(grid: Uint8Array, w: number, h: number): number {
  const interior: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (grid[idx] && grid[idx - w] && grid[idx + w] && grid[idx - 1] && grid[idx + 1]) {
        interior.push(idx);
      }
    }
  }
  for (const idx of interior) grid[idx] = 0;
  return interior.length;
}

/** Separable 3x3 Gaussian blur + Sobel + 4-direction NMS contour extractor for photos/UI/noise. */
export function extractSmoothedSobelEdges(luma: Float32Array, w: number, h: number): Uint8Array {
  const n = w * h;
  let minV = 255; let maxV = 0;
  for (let i = 0; i < n; i++) {
    const v = luma[i];
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const span = maxV - minV;
  if (span < 14) return new Uint8Array(n);

  const cur = new Float32Array(n);
  const invSpan = 255 / span;
  for (let i = 0; i < n; i++) cur[i] = (luma[i] - minV) * invSpan;
  const tmp = new Float32Array(n);

  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      tmp[row] = cur[row];
      tmp[row + w - 1] = cur[row + w - 1];
      for (let x = 1; x < w - 1; x++) tmp[row + x] = (cur[row + x - 1] + 2 * cur[row + x] + cur[row + x + 1]) * 0.25;
    }
    for (let x = 0; x < w; x++) {
      cur[x] = tmp[x];
      cur[(h - 1) * w + x] = tmp[(h - 1) * w + x];
    }
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) cur[row + x] = (tmp[row - w + x] + 2 * tmp[row + x] + tmp[row + w + x]) * 0.25;
    }
  }

  const gxArr = new Float32Array(n);
  const gyArr = new Float32Array(n);
  const mag = new Float32Array(n);
  const hist = new Uint32Array(256);
  let maxMag = 0;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      const gx = -cur[i - w - 1] + cur[i - w + 1] - 2 * cur[i - 1] + 2 * cur[i + 1] - cur[i + w - 1] + cur[i + w + 1];
      const gy = -cur[i - w - 1] - 2 * cur[i - w] - cur[i - w + 1] + cur[i + w - 1] + 2 * cur[i + w] + cur[i + w + 1];
      const m = Math.abs(gx) + Math.abs(gy);
      gxArr[i] = gx; gyArr[i] = gy; mag[i] = m;
      if (m > maxMag) maxMag = m;
      hist[Math.min(255, m >> 2)]++;
    }
  }

  const edges = new Uint8Array(n);
  if (maxMag < 32) return edges;

  let acc = 0;
  const maxEdgeTarget = Math.max(16, Math.floor(n * 0.14));
  let p86Bin = 255;
  for (let b = 255; b >= 0; b--) {
    acc += hist[b];
    if (acc >= maxEdgeTarget) { p86Bin = b; break; }
  }
  const thresh = Math.max(44, maxMag * 0.24, p86Bin * 4);

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      const m = mag[i];
      if (m < thresh) continue;
      const ax = Math.abs(gxArr[i]);
      const ay = Math.abs(gyArr[i]);
      let n1: number; let n2: number;
      if (ax > ay * 2.4) {
        n1 = mag[i - 1]; n2 = mag[i + 1];
      } else if (ay > ax * 2.4) {
        n1 = mag[i - w]; n2 = mag[i + w];
      } else if ((gxArr[i] >= 0) === (gyArr[i] >= 0)) {
        n1 = mag[i - w - 1]; n2 = mag[i + w + 1];
      } else {
        n1 = mag[i - w + 1]; n2 = mag[i + w - 1];
      }
      if (m >= n1 && m > n2) edges[i] = 1;
    }
  }
  return zhangSuenThin(edges, w, h, 3);
}

function skeletonNeighbors(skel: Uint8Array, w: number, h: number, idx: number): number[] {
  const x = idx % w;
  const y = (idx - x) / w;
  const has4 = [false, false, false, false];
  const out: number[] = [];
  for (let k = 0; k < 4; k++) {
    const nx = x + NEIGHBORS_8[k][0];
    const ny = y + NEIGHBORS_8[k][1];
    if (nx >= 0 && nx < w && ny >= 0 && ny < h && skel[ny * w + nx]) {
      has4[k] = true;
      out.push(ny * w + nx);
    }
  }
  const diagChecks: readonly [number, number, number][] = [[4, 0, 1], [5, 2, 1], [6, 2, 3], [7, 0, 3]];
  for (const [dk, a, b] of diagChecks) {
    if (has4[a] || has4[b]) continue;
    const nx = x + NEIGHBORS_8[dk][0];
    const ny = y + NEIGHBORS_8[dk][1];
    if (nx >= 0 && nx < w && ny >= 0 && ny < h && skel[ny * w + nx]) out.push(ny * w + nx);
  }
  return out;
}

function pruneSkeletonSpurs(skel: Uint8Array, w: number, h: number, maxSpurLen: number): void {
  const total = w * h;
  for (let pass = 0; pass < 2; pass++) {
    const toRemove: number[] = [];
    for (let idx = 0; idx < total; idx++) {
      if (!skel[idx]) continue;
      const nbrs = skeletonNeighbors(skel, w, h, idx);
      if (nbrs.length !== 1) continue;
      const chain: number[] = [idx];
      let prev = idx;
      let cur = nbrs[0];
      while (chain.length <= maxSpurLen) {
        const cn = skeletonNeighbors(skel, w, h, cur);
        if (cn.length >= 3) {
          for (const p of chain) toRemove.push(p);
          break;
        }
        if (cn.length !== 2) break;
        chain.push(cur);
        const next = cn[0] === prev ? cn[1] : cn[0];
        prev = cur;
        cur = next;
      }
    }
    if (toRemove.length === 0) break;
    for (const p of toRemove) skel[p] = 0;
  }
}

function endTangent(pts: readonly WorldCoord[], atEnd: boolean): WorldCoord {
  const n = pts.length;
  const span = Math.min(n - 1, 5);
  const a = atEnd ? pts[n - 1 - span] : pts[span];
  const b = atEnd ? pts[n - 1] : pts[0];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  return len > 1e-5 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

/** O(M) spatial-hash-grid colinear branch merger across junctions (`+`, `T`, `木`, `田`). */
function mergeColinearBranches(chains: WorldCoord[][], maxGapPx = 2.6, minCos = 0.72): WorldCoord[][] {
  if (chains.length <= 1) return chains;
  const active: (WorldCoord[] | null)[] = chains.map((pts) => pts.map((p) => ({ x: p.x, y: p.y })));
  const cellSize = Math.max(1, maxGapPx);
  const maxGapSq = maxGapPx * maxGapPx;
  const grid = new Map<number, { idx: number; isEnd: boolean }[]>();
  const cellKey = (cx: number, cy: number) => ((cx + 32768) << 16) ^ (cy + 32768);

  const indexEndpoint = (idx: number, isEnd: boolean) => {
    const c = active[idx];
    if (!c || c.length < 2) return;
    const p = isEnd ? c[c.length - 1] : c[0];
    const key = cellKey(Math.floor(p.x / cellSize), Math.floor(p.y / cellSize));
    let bucket = grid.get(key);
    if (!bucket) { bucket = []; grid.set(key, bucket); }
    bucket.push({ idx, isEnd });
  };

  for (let i = 0; i < active.length; i++) {
    indexEndpoint(i, false);
    indexEndpoint(i, true);
  }

  const order = Array.from({ length: active.length }, (_, i) => i).sort(
    (a, b) => (active[b]?.length ?? 0) - (active[a]?.length ?? 0)
  );

  for (const i of order) {
    if (!active[i] || active[i]!.length < 2) continue;
    let merges = 0;
    while (merges < 32) {
      const ci: WorldCoord[] | null = active[i];
      if (!ci || ci.length < 2) break;
      let bestScore = -Infinity;
      let bestJ = -1;
      let bestEndI = false;
      let bestEndJ = false;

      for (const endI of [false, true]) {
        const pi = endI ? ci[ci.length - 1] : ci[0];
        const ti = endTangent(ci, endI);
        const cx = Math.floor(pi.x / cellSize);
        const cy = Math.floor(pi.y / cellSize);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const bucket = grid.get(cellKey(cx + dx, cy + dy));
            if (!bucket) continue;
            for (const cand of bucket) {
              if (cand.idx === i) continue;
              const cj = active[cand.idx];
              if (!cj || cj.length < 2) continue;
              const pj = cand.isEnd ? cj[cj.length - 1] : cj[0];
              const distSq = (pi.x - pj.x) ** 2 + (pi.y - pj.y) ** 2;
              if (distSq > maxGapSq) continue;
              const tj = endTangent(cj, cand.isEnd);
              const cosCont = ti.x * -tj.x + ti.y * -tj.y;
              if (cosCont < minCos) continue;
              const score = cosCont - Math.sqrt(distSq) * 0.08;
              if (score > bestScore) {
                bestScore = score;
                bestJ = cand.idx;
                bestEndI = endI;
                bestEndJ = cand.isEnd;
              }
            }
          }
        }
      }

      if (bestJ < 0) break;
      const a: WorldCoord[] = bestEndI ? ci : [...ci].reverse();
      const b: WorldCoord[] = bestEndJ ? [...active[bestJ]!].reverse() : active[bestJ]!;
      const dropFirst: boolean = Math.hypot(a[a.length - 1].x - b[0].x, a[a.length - 1].y - b[0].y) < 1e-4;
      active[i] = dropFirst ? [...a, ...b.slice(1)] : [...a, ...b];
      active[bestJ] = null;
      indexEndpoint(i, false);
      indexEndpoint(i, true);
      merges++;
    }
  }

  return active.filter((c): c is WorldCoord[] => c !== null && c.length >= 2);
}

export function traceSkeletonToPolylines(
  skelIn: Uint8Array,
  w: number,
  h: number,
  simplifyFn: (points: readonly WorldCoord[], epsilon: number) => WorldCoord[],
  minPoints = 4,
  simplifyEps = 1.6
): { polylines: WorldCoord[][]; truncated: boolean } {
  const skel = new Uint8Array(skelIn);
  stripSolidInterior(skel, w, h);
  pruneSkeletonSpurs(skel, w, h, Math.max(2, Math.min(4, Math.floor(minPoints * 0.7))));

  const adj = new Map<number, number[]>();
  const total = w * h;
  for (let idx = 0; idx < total; idx++) {
    if (!skel[idx]) continue;
    const nbrs = skeletonNeighbors(skel, w, h, idx);
    if (nbrs.length > 0) adj.set(idx, nbrs);
  }

  const visitedEdges = new Set<number>();
  const eKey = (a: number, b: number) => (a < b ? a * total + b : b * total + a);
  const toCoord = (idx: number): WorldCoord => ({ x: idx % w, y: (idx - (idx % w)) / w });
  let rawBranches: WorldCoord[][] = [];
  let truncated = false;

  const traceBranch = (start: number, next: number): WorldCoord[] => {
    const chain: WorldCoord[] = [toCoord(start)];
    let prev = start;
    let cur = next;
    visitedEdges.add(eKey(prev, cur));

    while (chain.length < total) {
      chain.push(toCoord(cur));
      const nbrs = adj.get(cur) ?? [];
      if (nbrs.length !== 2) break;
      const nxt = nbrs[0] === prev ? nbrs[1] : nbrs[0];
      const ek = eKey(cur, nxt);
      if (visitedEdges.has(ek)) {
        if (nxt === start) chain.push(toCoord(nxt));
        break;
      }
      visitedEdges.add(ek);
      prev = cur;
      cur = nxt;
    }
    return chain;
  };

  for (const [node, nbrs] of adj) {
    if (nbrs.length === 2) continue;
    for (const next of nbrs) {
      if (!visitedEdges.has(eKey(node, next))) rawBranches.push(traceBranch(node, next));
    }
  }
  for (const [node, nbrs] of adj) {
    if (nbrs.length !== 2) continue;
    for (const next of nbrs) {
      if (!visitedEdges.has(eKey(node, next))) rawBranches.push(traceBranch(node, next));
    }
  }

  if (rawBranches.length > MAX_RAW_BRANCHES) {
    rawBranches.sort((a, b) => b.length - a.length);
    rawBranches = rawBranches.slice(0, MAX_RAW_BRANCHES);
    truncated = true;
  }

  const merged = mergeColinearBranches(rawBranches, 2.6, 0.72);
  const minArcLen = Math.max(3, minPoints - 1);

  const polylines = merged
    .filter((c) => {
      if (c.length < minPoints) return false;
      let len = 0;
      for (let i = 1; i < c.length; i++) len += Math.hypot(c[i].x - c[i - 1].x, c[i].y - c[i - 1].y);
      return len >= minArcLen;
    })
    .map((c) => simplifyFn(c, simplifyEps))
    .filter((c) => c.length >= 2);

  return { polylines, truncated };
}
