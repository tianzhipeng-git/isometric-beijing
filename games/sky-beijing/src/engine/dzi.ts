export type Rect = [x: number, y: number, width: number, height: number];

export interface TilePresenceLevel {
  readonly cols: number;
  readonly rows: number;
  readonly bits: Uint8Array;
}

/** Per-level bitset index for O(1) tile existence checks (pruned empty/void tiles return false). */
export interface TilePresenceIndex {
  readonly levels: ReadonlyMap<number, TilePresenceLevel>;
}

export interface TileBudgetProfile {
  readonly maxEntries: number;
  readonly maxConcurrency: number;
  readonly dprCap: number;
  readonly detailMaxLevelOffset: number;
}

export const DESKTOP_TILE_BUDGET: TileBudgetProfile = {
  maxEntries: 420,
  maxConcurrency: 8,
  dprCap: 2,
  detailMaxLevelOffset: 0,
};

export const MOBILE_TILE_BUDGET: TileBudgetProfile = {
  maxEntries: 160,
  maxConcurrency: 6,
  dprCap: 1.5,
  detailMaxLevelOffset: -1,
};

export interface DziLayerSpec {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly tileSize: number;
  readonly overlap: number;
  readonly format: 'webp';
  readonly minLevel?: number;
  readonly maxLevel: number;
  readonly tilesBaseUrl: string;
  /** Layer footprint in coarse world pixel coordinates [x, y, width, height]. */
  readonly bounds: Rect;
  /** Real-world meters per native source pixel. */
  readonly metersPerSourcePixel: number;
  /** True when the outer perimeter carries feathered alpha transparency. */
  readonly hasAlphaFeather: boolean;
  /** Optional presence bitset per level from map-manifest.json. */
  readonly presence?: TilePresenceIndex;
}

export interface TileMetrics {
  readonly level: number;
  readonly col: number;
  readonly row: number;
  /** Non-overlapping core rect in level pixels. */
  readonly coreX: number;
  readonly coreY: number;
  readonly coreW: number;
  readonly coreH: number;
  /** Overlap padding included in the stored tile image. */
  readonly padLeft: number;
  readonly padTop: number;
  readonly padRight: number;
  readonly padBottom: number;
  /** Expected image dimensions including overlap. */
  readonly imgW: number;
  readonly imgH: number;
  /** Non-overlapping core footprint in coarse world coordinates. */
  readonly worldX: number;
  readonly worldY: number;
  readonly worldW: number;
  readonly worldH: number;
  /** Padded tile footprint in coarse world coordinates. */
  readonly paddedWorldX: number;
  readonly paddedWorldY: number;
  readonly paddedWorldW: number;
  readonly paddedWorldH: number;
}

export interface TileRange {
  readonly minCol: number;
  readonly maxCol: number;
  readonly minRow: number;
  readonly maxRow: number;
}

export interface AncestorSlice {
  readonly level: number;
  readonly col: number;
  readonly row: number;
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

export const WORLD_SIZE = 17408;
export const METERS_PER_WORLD_PX = 12.5;
export const FINE_BOUNDS: Rect = [6016, 9344, 2432, 2432];

export const FINE_PRELOAD_ZOOM = 0.75;
export const FINE_FADE_START = 1.0;
export const FINE_FADE_END = 2.0;

/** Overview level small enough to stay pinned permanently (1 tile at L8, 4 at L9). */
export const OVERVIEW_BASE_LEVEL = 8;
export const OVERVIEW_PIN_MAX_LEVEL = 9;

export function getDefaultTilesBaseUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' &&
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_TILES_BASE_URL;
  const trimmed = typeof envUrl === 'string' ? envUrl.trim().replace(/\/+$/, '') : '';
  return trimmed || '/scenes/beijing-coarse-v2';
}

export function getMaxLevel(width: number, height: number): number {
  return Math.ceil(Math.log2(Math.max(width, height)));
}

const DEFAULT_TILES_BASE_URL = getDefaultTilesBaseUrl();

export const COARSE_LAYER: DziLayerSpec = {
  id: 'coarse',
  width: WORLD_SIZE,
  height: WORLD_SIZE,
  tileSize: 256,
  overlap: 1,
  format: 'webp',
  minLevel: OVERVIEW_BASE_LEVEL,
  maxLevel: getMaxLevel(WORLD_SIZE, WORLD_SIZE),
  tilesBaseUrl: `${DEFAULT_TILES_BASE_URL}/art_files`,
  bounds: [0, 0, WORLD_SIZE, WORLD_SIZE],
  metersPerSourcePixel: METERS_PER_WORLD_PX,
  hasAlphaFeather: false,
};

export const FINE_5TH_RING_LAYER: DziLayerSpec = {
  id: 'fine-5th-ring',
  width: 19456,
  height: 19456,
  tileSize: 256,
  overlap: 1,
  format: 'webp',
  minLevel: OVERVIEW_BASE_LEVEL,
  maxLevel: getMaxLevel(19456, 19456),
  tilesBaseUrl: `${DEFAULT_TILES_BASE_URL}/details/fine-5th-ring/art_files`,
  bounds: FINE_BOUNDS,
  metersPerSourcePixel: 1.5625,
  hasAlphaFeather: true,
};

export function getLevelSize(
  layer: DziLayerSpec,
  level: number
): { width: number; height: number } {
  const clamped = Math.max(0, Math.min(layer.maxLevel, Math.round(level)));
  const divisor = 2 ** (layer.maxLevel - clamped);
  return {
    width: Math.ceil(layer.width / divisor),
    height: Math.ceil(layer.height / divisor),
  };
}

export function getTileGrid(
  layer: DziLayerSpec,
  level: number
): { cols: number; rows: number } {
  const { width, height } = getLevelSize(layer, level);
  return {
    cols: Math.ceil(width / layer.tileSize),
    rows: Math.ceil(height / layer.tileSize),
  };
}

export function tileKey(
  layerId: DziLayerSpec['id'],
  level: number,
  col: number,
  row: number
): string {
  return `${layerId}:${level}:${col}:${row}`;
}

export function tileUrl(
  layer: DziLayerSpec,
  level: number,
  col: number,
  row: number
): string {
  return `${layer.tilesBaseUrl}/${level}/${col}_${row}.${layer.format}`;
}

/**
 * Selects the optimal DZI pyramid level for a given viewport zoom.
 * @param cssPxPerWorldPx Current camera zoom (CSS px per coarse world px).
 * @param dpr Device pixel ratio (clamped to [1, 2] to avoid excessive tile load).
 * @param maxLevelOffset Optional offset applied to layer.maxLevel (e.g. -1 on mobile).
 */
export function chooseDziLevel(
  layer: DziLayerSpec,
  cssPxPerWorldPx: number,
  dpr = 1,
  maxLevelOffset = 0
): number {
  const minLevel = layer.minLevel ?? OVERVIEW_BASE_LEVEL;
  const effectiveMax = Math.max(minLevel, Math.min(layer.maxLevel, layer.maxLevel + maxLevelOffset));
  const effectiveDpr = Math.max(1, Math.min(2, dpr));
  const sourcePxPerWorldPx = layer.width / layer.bounds[2];
  const devicePxPerSourcePx = (cssPxPerWorldPx * effectiveDpr) / sourcePxPerWorldPx;
  if (devicePxPerSourcePx <= 0 || !Number.isFinite(devicePxPerSourcePx)) {
    return minLevel;
  }
  const rawLevel = layer.maxLevel + Math.ceil(Math.log2(devicePxPerSourcePx) - 0.15);
  return Math.max(minLevel, Math.min(effectiveMax, rawLevel));
}

export function getTileMetrics(
  layer: DziLayerSpec,
  level: number,
  col: number,
  row: number
): TileMetrics {
  const { width: levelW, height: levelH } = getLevelSize(layer, level);
  const coreX = col * layer.tileSize;
  const coreY = row * layer.tileSize;
  const coreW = Math.min(layer.tileSize, Math.max(0, levelW - coreX));
  const coreH = Math.min(layer.tileSize, Math.max(0, levelH - coreY));

  const padLeft = col > 0 ? layer.overlap : 0;
  const padTop = row > 0 ? layer.overlap : 0;
  const padRight = coreX + coreW < levelW ? layer.overlap : 0;
  const padBottom = coreY + coreH < levelH ? layer.overlap : 0;

  const [bx, by, bw, bh] = layer.bounds;
  const worldPerLevelX = bw / levelW;
  const worldPerLevelY = bh / levelH;

  const imgW = coreW + padLeft + padRight;
  const imgH = coreH + padTop + padBottom;

  return {
    level,
    col,
    row,
    coreX,
    coreY,
    coreW,
    coreH,
    padLeft,
    padTop,
    padRight,
    padBottom,
    imgW,
    imgH,
    worldX: bx + coreX * worldPerLevelX,
    worldY: by + coreY * worldPerLevelY,
    worldW: coreW * worldPerLevelX,
    worldH: coreH * worldPerLevelY,
    paddedWorldX: bx + (coreX - padLeft) * worldPerLevelX,
    paddedWorldY: by + (coreY - padTop) * worldPerLevelY,
    paddedWorldW: imgW * worldPerLevelX,
    paddedWorldH: imgH * worldPerLevelY,
  };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a[0] < b[0] + b[2] &&
    b[0] < a[0] + a[2] &&
    a[1] < b[1] + b[3] &&
    b[1] < a[1] + a[3]
  );
}

export function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner[0] >= outer[0] &&
    inner[1] >= outer[1] &&
    inner[0] + inner[2] <= outer[0] + outer[2] &&
    inner[1] + inner[3] <= outer[1] + outer[3]
  );
}

export function pointInRect(x: number, y: number, rect: Rect): boolean {
  return (
    x >= rect[0] &&
    x < rect[0] + rect[2] &&
    y >= rect[1] &&
    y < rect[1] + rect[3]
  );
}

export function worldToLayerPixel(
  layer: DziLayerSpec,
  worldX: number,
  worldY: number
): { x: number; y: number } {
  const [bx, by, bw, bh] = layer.bounds;
  return {
    x: ((worldX - bx) / bw) * layer.width,
    y: ((worldY - by) / bh) * layer.height,
  };
}

export function layerPixelToWorld(
  layer: DziLayerSpec,
  layerX: number,
  layerY: number
): { x: number; y: number } {
  const [bx, by, bw, bh] = layer.bounds;
  return {
    x: bx + (layerX / layer.width) * bw,
    y: by + (layerY / layer.height) * bh,
  };
}

export function getVisibleTileRange(
  layer: DziLayerSpec,
  level: number,
  worldView: Rect,
  padTiles = 0
): TileRange | null {
  if (!rectsIntersect(layer.bounds, worldView)) return null;
  const [bx, by, bw, bh] = layer.bounds;
  const { width: levelW, height: levelH } = getLevelSize(layer, level);
  const { cols, rows } = getTileGrid(layer, level);

  const interLeft = Math.max(bx, worldView[0]);
  const interTop = Math.max(by, worldView[1]);
  const interRight = Math.min(bx + bw, worldView[0] + worldView[2]);
  const interBottom = Math.min(by + bh, worldView[1] + worldView[3]);

  const lx0 = ((interLeft - bx) / bw) * levelW;
  const ly0 = ((interTop - by) / bh) * levelH;
  const lx1 = ((interRight - bx) / bw) * levelW;
  const ly1 = ((interBottom - by) / bh) * levelH;

  const minCol = Math.max(0, Math.floor(lx0 / layer.tileSize) - padTiles);
  const minRow = Math.max(0, Math.floor(ly0 / layer.tileSize) - padTiles);
  const maxCol = Math.min(cols - 1, Math.floor(Math.max(0, lx1 - 1e-6) / layer.tileSize) + padTiles);
  const maxRow = Math.min(rows - 1, Math.floor(Math.max(0, ly1 - 1e-6) / layer.tileSize) + padTiles);

  if (minCol > maxCol || minRow > maxRow) return null;
  return { minCol, maxCol, minRow, maxRow };
}

/**
 * Computes the ancestor tile at `targetLevel < child.level` covering a child tile's
 * core footprint and the exact source crop rectangle inside that ancestor image.
 */
export function getAncestorSlice(
  layer: DziLayerSpec,
  child: TileMetrics,
  targetLevel: number
): AncestorSlice | null {
  if (targetLevel < 0 || targetLevel >= child.level) return null;
  const [bx, by, bw, bh] = layer.bounds;
  const { width: ancW, height: ancH } = getLevelSize(layer, targetLevel);

  const alX0 = ((child.worldX - bx) / bw) * ancW;
  const alY0 = ((child.worldY - by) / bh) * ancH;
  const alX1 = ((child.worldX + child.worldW - bx) / bw) * ancW;
  const alY1 = ((child.worldY + child.worldH - by) / bh) * ancH;

  const aCol = Math.floor(alX0 / layer.tileSize);
  const aRow = Math.floor(alY0 / layer.tileSize);
  const ancMetrics = getTileMetrics(layer, targetLevel, aCol, aRow);

  const sx = Math.max(0, ancMetrics.padLeft + (alX0 - ancMetrics.coreX));
  const sy = Math.max(0, ancMetrics.padTop + (alY0 - ancMetrics.coreY));
  const sw = Math.min(ancMetrics.imgW - sx, Math.max(0.001, alX1 - alX0));
  const sh = Math.min(ancMetrics.imgH - sy, Math.max(0.001, alY1 - alY0));

  return { level: targetLevel, col: aCol, row: aRow, sx, sy, sw, sh };
}

/** Smoothstep opacity for compositing the 8x fine 5th-ring layer over the coarse map. */
export function detailCrossfadeOpacity(cssPxPerWorldPx: number): number {
  if (cssPxPerWorldPx <= FINE_FADE_START) return 0;
  if (cssPxPerWorldPx >= FINE_FADE_END) return 1;
  const t = (cssPxPerWorldPx - FINE_FADE_START) / (FINE_FADE_END - FINE_FADE_START);
  return t * t * (3 - 2 * t);
}
