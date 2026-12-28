/**
 * World-space persistent Sky-Canvas Contrail Painting renderer (Free Flight).
 * Renders multi-color calligraphic/luminous ink strokes directly over Beijing's
 * map tiles with smooth midpoint spline interpolation, tapered tips, outer glow,
 * viewport culling, and crisp zoom-adaptive fidelity from ultra_low to stratosphere.
 */

import { hexToRgba } from './palette';
import type { WorldToScreenFn } from './vfx';

export interface RenderablePaintPoint {
  x: number;
  y: number;
}

export interface RenderablePaintStroke {
  id?: string | number;
  color: string;
  width: number;
  opacity?: number;
  points: readonly RenderablePaintPoint[];
}

export interface SkyCanvasRenderOptions {
  worldToScreen: WorldToScreenFn;
  zoom: number;
  viewportW: number;
  viewportH: number;
  time: number;
}

/** Pure screen-space stroke width formula (shared with framing fuzz verification). */
export function computeSkyCanvasStrokeWidthPx(brushWidth: number, zoom: number): number {
  const zoomScale = Math.max(0.56, Math.min(2.6, Math.pow(Math.max(0.2, zoom), 0.52) * 0.94));
  return Math.max(3.4, (brushWidth || 4) * zoomScale);
}

/**
 * Renders all Free-Flight sky-painting strokes smoothly in world space.
 * Strokes remain legible across the full 0.42..6.0 zoom span.
 */
export function renderSkyCanvasStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: readonly RenderablePaintStroke[],
  opts: SkyCanvasRenderOptions
): void {
  if (!strokes || strokes.length === 0) return;

  const { worldToScreen, zoom, viewportW, viewportH, time } = opts;
  const margin = 96;
  const shimmer = 0.94 + 0.06 * Math.sin(time * 2.4);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let sIdx = 0; sIdx < strokes.length; sIdx++) {
    const stroke = strokes[sIdx];
    const pts = stroke.points;
    if (!pts || pts.length === 0) continue;

    // Project points & compute screen bounding box for fast viewport culling
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let screenSpan = 0;
    const scrPts: Array<{ x: number; y: number }> = new Array(pts.length);

    for (let i = 0; i < pts.length; i++) {
      const p = worldToScreen(pts[i].x, pts[i].y);
      scrPts[i] = p;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (i > 0) {
        screenSpan += Math.hypot(p.x - scrPts[i - 1].x, p.y - scrPts[i - 1].y);
      }
    }

    if (maxX < -margin || minX > viewportW + margin || maxY < -margin || minY > viewportH + margin) {
      continue;
    }

    const baseWidth = computeSkyCanvasStrokeWidthPx(stroke.width || 4, zoom);
    const alpha = Math.max(0.15, Math.min(1, stroke.opacity ?? 0.92)) * shimmer;

    // Single-point or sub-pixel dot ('.', '!', CJK dots at panoramic zoom)
    if (scrPts.length === 1 || screenSpan < 0.5) {
      const p = scrPts[0];
      const glowR = baseWidth * 1.15;
      ctx.fillStyle = hexToRgba(stroke.color, alpha * 0.24);
      ctx.beginPath();
      ctx.arc(p.x, p.y, glowR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = hexToRgba(stroke.color, alpha * 0.92);
      ctx.beginPath();
      ctx.arc(p.x, p.y, baseWidth * 0.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = hexToRgba('#FFFFFF', alpha * 0.36);
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.8, baseWidth * 0.16), 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    // Build smooth quadratic midpoint path once and stroke in 3 clean luminous passes
    const lastIdx = scrPts.length - 1;
    const traceSmoothPath = () => {
      ctx.beginPath();
      ctx.moveTo(scrPts[0].x, scrPts[0].y);
      if (lastIdx === 1) {
        ctx.lineTo(scrPts[1].x, scrPts[1].y);
        return;
      }
      for (let i = 1; i < lastIdx; i++) {
        const mx = (scrPts[i].x + scrPts[i + 1].x) * 0.5;
        const my = (scrPts[i].y + scrPts[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(scrPts[i].x, scrPts[i].y, mx, my);
      }
      ctx.lineTo(scrPts[lastIdx].x, scrPts[lastIdx].y);
    };

    // 1. Soft luminous outer ink halo
    traceSmoothPath();
    ctx.strokeStyle = hexToRgba(stroke.color, alpha * 0.24);
    ctx.lineWidth = baseWidth * 2.25;
    ctx.stroke();

    // 2. Crisp uniform stroke body with round caps (zero faded endpoint gaps on short/junction strokes)
    traceSmoothPath();
    ctx.strokeStyle = hexToRgba(stroke.color, alpha * 0.92);
    ctx.lineWidth = baseWidth;
    ctx.stroke();

    // 3. Inner luminous highlight filament
    traceSmoothPath();
    ctx.strokeStyle = hexToRgba('#FFFFFF', alpha * 0.34);
    ctx.lineWidth = Math.max(1, baseWidth * 0.28);
    ctx.stroke();
  }

  ctx.restore();
}
