/**
 * Pre-baked offscreen glow & flare stamp cache for zero-overhead skill VFX.
 * Avoids per-frame `createRadialGradient` / `shadowBlur` / object allocations in hot
 * render loops by baking small 64×64 canvases once per color in a bounded LRU map.
 * Safe no-op/fallback in headless Node/Vitest environments where `document` is absent.
 */

import { hexToRgba } from '../palette';

const GLOW_SIZE = 64;
const FLARE_W = 96;
const FLARE_H = 32;
const MAX_CACHE_ENTRIES = 48;

const glowCache = new Map<string, HTMLCanvasElement>();
const flareCache = new Map<string, HTMLCanvasElement>();

function canBakeOffscreen(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

function normalizeColorKey(hex: string): string {
  return hex.trim().toLowerCase();
}

function putBounded(cache: Map<string, HTMLCanvasElement>, key: string, canvas: HTMLCanvasElement): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, canvas);
}

function getOrBakeGlow(hex: string): HTMLCanvasElement | null {
  if (!canBakeOffscreen()) return null;
  const key = normalizeColorKey(hex);
  const hit = glowCache.get(key);
  if (hit) return hit;

  const canvas = document.createElement('canvas');
  canvas.width = GLOW_SIZE;
  canvas.height = GLOW_SIZE;
  const gctx = canvas.getContext('2d');
  if (!gctx) return null;

  const half = GLOW_SIZE * 0.5;
  const grad = gctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, '#FFFFFF');
  grad.addColorStop(0.22, hexToRgba(hex, 0.92));
  grad.addColorStop(0.55, hexToRgba(hex, 0.36));
  grad.addColorStop(1, hexToRgba(hex, 0));

  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, GLOW_SIZE, GLOW_SIZE);
  putBounded(glowCache, key, canvas);
  return canvas;
}

function getOrBakeFlare(hex: string): HTMLCanvasElement | null {
  if (!canBakeOffscreen()) return null;
  const key = normalizeColorKey(hex);
  const hit = flareCache.get(key);
  if (hit) return hit;

  const canvas = document.createElement('canvas');
  canvas.width = FLARE_W;
  canvas.height = FLARE_H;
  const gctx = canvas.getContext('2d');
  if (!gctx) return null;

  const cx = FLARE_W * 0.5;
  const cy = FLARE_H * 0.5;

  // Bake elliptical luminous streak by scaling an offscreen radial gradient once
  gctx.save();
  gctx.translate(cx, cy);
  gctx.scale(1, FLARE_H / FLARE_W);
  const grad = gctx.createRadialGradient(0, 0, 0, 0, 0, cx);
  grad.addColorStop(0, '#FFFFFF');
  grad.addColorStop(0.25, hexToRgba(hex, 0.95));
  grad.addColorStop(0.6, hexToRgba(hex, 0.34));
  grad.addColorStop(1, hexToRgba(hex, 0));
  gctx.fillStyle = grad;
  gctx.beginPath();
  gctx.arc(0, 0, cx, 0, Math.PI * 2);
  gctx.fill();
  gctx.restore();

  putBounded(flareCache, key, canvas);
  return canvas;
}

/**
 * Stamps a cached soft radial bloom orb centered at `(x, y)` with radius `r`.
 * Uses `globalCompositeOperation = 'lighter'` for crisp additive luminance.
 */
export function drawGlowStamp(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  hex: string,
  alpha: number
): void {
  if (!(r > 0.5) || !(alpha > 0.005)) return;
  const a = alpha > 1 ? 1 : alpha;
  const stamp = getOrBakeGlow(hex);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = a;
  if (stamp) {
    const d = r * 2;
    ctx.drawImage(stamp, x - r, y - r, d, d);
  } else {
    ctx.fillStyle = hexToRgba(hex, 0.55);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.72, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Stamps a cached directional lens-flare / plasma streak centered at `(x, y)`
 * with semi-axes `(rx, ry)` rotated by `rot` radians.
 */
export function drawFlareStamp(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  rot: number,
  hex: string,
  alpha: number
): void {
  if (!(rx > 0.5) || !(ry > 0.5) || !(alpha > 0.005)) return;
  const a = alpha > 1 ? 1 : alpha;
  const stamp = getOrBakeFlare(hex);

  ctx.save();
  ctx.translate(x, y);
  if (rot !== 0) ctx.rotate(rot);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = a;
  if (stamp) {
    ctx.drawImage(stamp, -rx, -ry, rx * 2, ry * 2);
  } else {
    ctx.fillStyle = hexToRgba(hex, 0.65);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.8, ry * 0.65, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
