/**
 * Organic aerodynamic wind-stream corridors, curved crosswind gust fronts,
 * Expedition multi-tier Sky Vault light pillars, and Enclave Mystery Easter-Egg portals.
 * Eliminates blocky rectangular wind corridors and rectangular gust boxes.
 */

import { BEIJING_PALETTE, hexToRgba } from './palette';

export interface ScreenPoint {
  x: number;
  y: number;
}

/** Evaluates a smooth Catmull-Rom point along a polyline for t in [0, 1]. */
function sampleSmoothSpline(pts: readonly ScreenPoint[], t: number): { x: number; y: number; tx: number; ty: number } {
  const n = pts.length;
  if (n < 2) return { x: pts[0]?.x ?? 0, y: pts[0]?.y ?? 0, tx: 1, ty: 0 };

  const scaled = Math.max(0, Math.min(1, t)) * (n - 1);
  const seg = Math.min(n - 2, Math.floor(scaled));
  const u = scaled - seg;

  const p0 = pts[Math.max(0, seg - 1)];
  const p1 = pts[seg];
  const p2 = pts[seg + 1];
  const p3 = pts[Math.min(n - 1, seg + 2)];

  const u2 = u * u;
  const u3 = u2 * u;

  const x =
    0.5 *
    ((2 * p1.x) +
      (-p0.x + p2.x) * u +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u3);
  const y =
    0.5 *
    ((2 * p1.y) +
      (-p0.y + p2.y) * u +
      (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 +
      (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u3);

  const dx =
    0.5 *
    ((-p0.x + p2.x) +
      2 * (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u +
      3 * (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u2);
  const dy =
    0.5 *
    ((-p0.y + p2.y) +
      2 * (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u +
      3 * (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u2);
  const len = Math.hypot(dx, dy) || 1;
  return { x, y, tx: dx / len, ty: dy / len };
}

/** Synthesizes organic gentle S-curve intermediate points if only 2 endpoints are given. */
function buildOrganicControlPoints(raw: readonly ScreenPoint[], halfWidth: number, time: number): ScreenPoint[] {
  if (raw.length >= 3) return [...raw];
  const a = raw[0];
  const b = raw[1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const sway = Math.min(halfWidth * 0.42, len * 0.065);
  const wave = Math.sin(time * 0.65) * sway * 0.25;

  return [
    a,
    { x: a.x + dx * 0.33 + nx * (sway + wave), y: a.y + dy * 0.33 + ny * (sway + wave) },
    { x: a.x + dx * 0.67 - nx * (sway - wave), y: a.y + dy * 0.67 - ny * (sway - wave) },
    b,
  ];
}

/**
 * Renders an organic flowing jet-stream wind corridor with tapered feathered silhouette,
 * layered undulating silk streamlines, and gliding directional chevron particles.
 * Supports arbitrary multi-point splines as well as 2-point corridors.
 */
export function drawOrganicWindCorridor(
  ctx: CanvasRenderingContext2D,
  screenPoints: readonly ScreenPoint[],
  screenHalfWidth: number,
  time: number,
  bidirectional = false,
  accentColor?: string
): void {
  if (screenPoints.length < 2) return;
  const halfW = Math.max(10, screenHalfWidth);
  const ctrl = buildOrganicControlPoints(screenPoints, halfW, time);
  const primaryHex = accentColor ?? BEIJING_PALETTE.neonCbdCyan;

  // Measure total approximate screen length
  const samples = 24;
  let totalLen = 0;
  let prevPt: { x: number; y: number } | null = null;
  for (let i = 0; i <= samples; i++) {
    const s = sampleSmoothSpline(ctrl, i / samples);
    if (prevPt) totalLen += Math.hypot(s.x - prevPt.x, s.y - prevPt.y);
    prevPt = s;
  }
  if (totalLen < 12) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Ultra-subtle feathered airflow mist along centerline
  const mistStops = Math.max(4, Math.min(10, Math.floor(totalLen / Math.max(130, Math.min(280, halfW)))));
  for (let i = 1; i < mistStops; i++) {
    const t = i / mistStops;
    const p = sampleSmoothSpline(ctrl, t);
    const fade = Math.sin(t * Math.PI);
    const mr = Math.min(240, halfW * (0.65 + 0.3 * fade));
    const col = i % 2 === 0 ? primaryHex : BEIJING_PALETTE.jadeWaterLight;
    const g = ctx.createRadialGradient(p.x, p.y, mr * 0.08, p.x, p.y, mr);
    g.addColorStop(0, hexToRgba(col, 0.032 * fade));
    g.addColorStop(0.6, hexToRgba(col, 0.012 * fade));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(p.x - mr, p.y - mr, mr * 2, mr * 2);
  }

  // 2. Airy drifting directional wind-chevron wisps gliding along the jetstream
  const chevronCount = Math.max(3, Math.min(20, Math.floor(totalLen / Math.max(82, halfW * 1.15))));
  const flowSpeed = 0.25;
  const wingH = Math.min(halfW * 0.24, 22);
  const wingBack = Math.min(wingH * 0.65, 14);

  for (let i = 0; i < chevronCount; i++) {
    const dir = bidirectional && i % 2 === 1 ? -1 : 1;
    const t = (((i / chevronCount) + time * flowSpeed * dir) % 1 + 1) % 1;
    const p = sampleSmoothSpline(ctrl, t);
    const fade = Math.sin(t * Math.PI);
    const col = i % 2 === 0 ? primaryHex : BEIJING_PALETTE.imperialGoldLight;

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.atan2(p.ty * dir, p.tx * dir));
    ctx.strokeStyle = hexToRgba(col, fade * 0.46);
    ctx.lineWidth = Math.min(2.2, Math.max(1.2, halfW * 0.026));
    ctx.beginPath();
    ctx.moveTo(-wingBack, -wingH * fade);
    ctx.quadraticCurveTo(wingBack * 0.2, -wingH * 0.14 * fade, wingBack * 0.55, 0);
    ctx.quadraticCurveTo(wingBack * 0.2, wingH * 0.14 * fade, -wingBack, wingH * fade);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Renders a dynamic crosswind gust telegraph as an organic sweeping curved wind-front
 * with feathered tapered ribbons and directional slipstreams — zero boxy rectangles!
 */
export function drawOrganicGustFront(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  angleRad: number,
  lengthPx: number,
  halfWidthPx: number,
  charge01: number,
  triggered: boolean,
  time: number
): void {
  const len = Math.max(90, lengthPx);
  const halfW = Math.max(18, halfWidthPx);
  const halfL = len * 0.5;
  const col = triggered ? '#7BEBFF' : '#F3C75E';

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(angleRad);

  // 1. Ultra-soft feathered gust mist (no harsh spindle silhouette)
  const bow = halfW * 0.22;
  const mistA = triggered ? 0.11 : 0.05 + charge01 * 0.05;
  const mistG = ctx.createRadialGradient(0, -bow * 0.35, halfW * 0.1, 0, -bow * 0.35, halfL * 0.85);
  mistG.addColorStop(0, hexToRgba(col, mistA));
  mistG.addColorStop(0.55, hexToRgba(col, mistA * 0.42));
  mistG.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = mistG;
  ctx.fillRect(-halfL, -halfW * 1.35, len, halfW * 2.7);

  // 2. Curved sweeping slipstream filaments
  const ribbons = triggered ? 7 : 5;
  const spd = triggered ? 310 : 135;
  ctx.lineCap = 'round';
  for (let i = 0; i < ribbons; i++) {
    const frac = (i + 0.5) / ribbons - 0.5; // -0.5..0.5
    const yBase = frac * halfW * 1.5;
    const phase = ((i * 0.27 + (time * spd) / len) % 1 + 1) % 1;
    const xStart = -halfL + phase * len * 0.72;
    const segLen = len * (triggered ? 0.34 : 0.22);
    const xEnd = Math.min(halfL, xStart + segLen);
    const fade = Math.sin(phase * Math.PI);

    const yCurve = (x: number) => {
      const u = x / halfL; // -1..1
      return yBase * (1 - u * u * 0.58) - bow * (1 - u * u) * 0.55 + Math.sin(time * 5 + i * 2 + u * 3) * 4;
    };
    const xm = (xStart + xEnd) * 0.5;
    ctx.strokeStyle = hexToRgba(triggered ? '#E8FCFF' : col, fade * (triggered ? 0.78 : 0.52));
    ctx.lineWidth = triggered ? 2.4 : 1.65;
    ctx.beginPath();
    ctx.moveTo(xStart, yCurve(xStart));
    ctx.quadraticCurveTo(xm, yCurve(xm), xEnd, yCurve(xEnd));
    ctx.stroke();

    // Small arrowhead chevron on active gust filaments
    if (triggered && fade > 0.25) {
      const ye = yCurve(xEnd);
      ctx.beginPath();
      ctx.moveTo(xEnd - 7, ye - 4.5);
      ctx.lineTo(xEnd + 1, ye);
      ctx.lineTo(xEnd - 7, ye + 4.5);
      ctx.stroke();
    }
  }

  ctx.restore();
}

export {
  drawEnclaveMysteryPortal,
  drawExpeditionVaultBeacon,
  type VaultTierColorKey,
} from './zoneMarkers';
