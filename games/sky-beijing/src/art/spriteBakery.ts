/**
 * Core procedural pixel-art sprite bakery: bakes character matrices onto cached
 * offscreen canvases (color + monochrome silhouette shadow) with crisp nearest-neighbor
 * rendering and zero external binary files.
 */

export type PixelGrid = readonly string[];
export type ColorMap = Record<string, string>;

export interface BakedSprite {
  canvas: HTMLCanvasElement;
  shadowCanvas: HTMLCanvasElement;
  width: number;
  height: number;
  pixelSize: number;
}

const bakedCache = new Map<string, BakedSprite>();

export function mirrorGridX(grid: PixelGrid): PixelGrid {
  return grid.map((row) => row.split('').reverse().join(''));
}

export function bakePixelGrid(
  cacheKey: string,
  grid: PixelGrid,
  colors: ColorMap,
  pixelSize = 2,
): BakedSprite | null {
  const existing = bakedCache.get(cacheKey);
  if (existing) return existing;
  if (typeof document === 'undefined') return null;

  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  const width = cols * pixelSize;
  const height = rows * pixelSize;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = width;
  shadowCanvas.height = height;
  const sctx = shadowCanvas.getContext('2d');

  if (!ctx || !sctx) return null;
  ctx.imageSmoothingEnabled = false;
  sctx.imageSmoothingEnabled = false;
  sctx.fillStyle = '#141B22';

  for (let y = 0; y < rows; y++) {
    const row = grid[y];
    for (let x = 0; x < cols; x++) {
      const ch = row[x];
      if (ch === '.' || ch === ' ') continue;
      const fill = colors[ch];
      if (!fill) continue;
      ctx.fillStyle = fill;
      ctx.fillRect(x * pixelSize, y * pixelSize, pixelSize, pixelSize);
      sctx.fillRect(x * pixelSize, y * pixelSize, pixelSize, pixelSize);
    }
  }

  const baked: BakedSprite = { canvas, shadowCanvas, width, height, pixelSize };
  bakedCache.set(cacheKey, baked);
  return baked;
}

export function drawBakedSprite(
  ctx: CanvasRenderingContext2D,
  sprite: BakedSprite | null,
  x: number,
  y: number,
  options?: {
    rotation?: number;
    scale?: number;
    scaleX?: number;
    scaleY?: number;
    alpha?: number;
    shadow?: boolean;
  },
): void {
  if (!sprite) return;
  const rot = options?.rotation ?? 0;
  const sx = options?.scaleX ?? options?.scale ?? 1;
  const sy = options?.scaleY ?? options?.scale ?? 1;
  const alpha = options?.alpha ?? 1;
  const src = options?.shadow ? sprite.shadowCanvas : sprite.canvas;

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  if (rot !== 0) ctx.rotate(rot);
  if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
  ctx.drawImage(src, -sprite.width * 0.5, -sprite.height * 0.5);
  ctx.restore();
}
