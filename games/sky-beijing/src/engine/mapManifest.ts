import {
  type DziLayerSpec,
  type Rect,
  type TilePresenceIndex,
  type TilePresenceLevel,
  getDefaultTilesBaseUrl,
  getMaxLevel,
  getTileGrid,
  getVisibleTileRange,
  rectContains,
} from './dzi';

export interface MapManifestLayerJson {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly tileSize: number;
  readonly overlap: number;
  readonly format: 'webp';
  readonly minLevel: number;
  readonly maxLevel: number;
  readonly tilesBaseUrl: string;
  readonly bounds: Rect;
  readonly metersPerSourcePixel: number;
  readonly hasAlphaFeather: boolean;
  readonly presence?: Readonly<Record<string, string>>;
}

export interface MapManifestJson {
  readonly schemaVersion: number;
  readonly sceneId: string;
  readonly version: string;
  readonly metersPerWorldPx: number;
  readonly worldSize: number;
  readonly backdropColor: string;
  readonly baseLayer: MapManifestLayerJson;
  readonly detailLayers: readonly MapManifestLayerJson[];
}

export interface ParsedMapManifest {
  readonly schemaVersion: number;
  readonly sceneId: string;
  readonly version: string;
  readonly metersPerWorldPx: number;
  readonly worldSize: number;
  readonly backdropColor: string;
  readonly baseLayer: DziLayerSpec;
  readonly detailLayers: DziLayerSpec[];
}

export function encodePresenceBitset(bits: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bits.buffer, bits.byteOffset, bits.byteLength).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bits.length; i += 1) {
    binary += String.fromCharCode(bits[i]);
  }
  return btoa(binary);
}

export function decodePresenceBitset(base64: string, cols: number, rows: number): TilePresenceLevel {
  const expectedBytes = Math.ceil((cols * rows) / 8);
  let raw: Uint8Array;
  if (typeof atob === 'function') {
    const binary = atob(base64);
    raw = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      raw[i] = binary.charCodeAt(i);
    }
  } else {
    const buf = Buffer.from(base64, 'base64');
    raw = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (raw.length < expectedBytes) {
    throw new Error(
      `Invalid presence bitset length: got ${raw.length} bytes, expected >= ${expectedBytes} for ${cols}x${rows}`
    );
  }
  return { cols, rows, bits: raw };
}

export function isTilePresent(
  presence: TilePresenceIndex | undefined,
  level: number,
  col: number,
  row: number
): boolean {
  if (!presence) return true;
  const entry = presence.levels.get(level);
  if (!entry) return true;
  if (col < 0 || row < 0 || col >= entry.cols || row >= entry.rows) return false;
  const bitIdx = row * entry.cols + col;
  return (entry.bits[bitIdx >> 3] & (1 << (bitIdx & 7))) !== 0;
}

/**
 * True when `layer` at `level` completely and opaquely covers `rect` with no
 * missing presence tiles (and, for feathered layers, stays inside the opaque
 * interior away from perimeter/absent-tile feather transitions).
 */
export function isLayerOpaqueOverRect(
  layer: DziLayerSpec,
  level: number,
  rect: Rect
): boolean {
  if (!rectContains(layer.bounds, rect)) return false;
  const range = getVisibleTileRange(layer, level, rect, 0);
  if (!range) return false;

  const margin = layer.hasAlphaFeather ? 2 : 0;
  const { cols, rows } = getTileGrid(layer, level);
  if (
    margin > 0 &&
    (range.minCol < margin ||
      range.minRow < margin ||
      range.maxCol + margin >= cols ||
      range.maxRow + margin >= rows)
  ) {
    return false;
  }

  if (!layer.presence) return true;
  const minCol = Math.max(0, range.minCol - margin);
  const maxCol = Math.min(cols - 1, range.maxCol + margin);
  const minRow = Math.max(0, range.minRow - margin);
  const maxRow = Math.min(rows - 1, range.maxRow + margin);
  for (let row = minRow; row <= maxRow; row += 1) {
    for (let col = minCol; col <= maxCol; col += 1) {
      if (!isTilePresent(layer.presence, level, col, row)) return false;
    }
  }
  return true;
}

function resolveTilesBaseUrl(manifestBaseUrl: string, layerTilesBaseUrl: string): string {
  const cleanLayer = layerTilesBaseUrl.trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(cleanLayer) || cleanLayer.startsWith('/')) {
    return cleanLayer;
  }
  const cleanBase = manifestBaseUrl.trim().replace(/\/+$/, '');
  const rel = cleanLayer.replace(/^\/+/, '');
  return cleanBase ? `${cleanBase}/${rel}` : `/${rel}`;
}

function parseLayerSpec(raw: MapManifestLayerJson, manifestBaseUrl: string): DziLayerSpec {
  if (!raw || typeof raw.id !== 'string' || !Array.isArray(raw.bounds) || raw.bounds.length !== 4) {
    throw new Error('Invalid manifest layer entry');
  }
  const width = Number(raw.width);
  const height = Number(raw.height);
  const tileSize = Number(raw.tileSize);
  const overlap = Number(raw.overlap);
  const maxLevel = Number.isFinite(raw.maxLevel) ? Number(raw.maxLevel) : getMaxLevel(width, height);
  const minLevel = Number.isFinite(raw.minLevel) ? Number(raw.minLevel) : undefined;
  const bounds: Rect = [
    Number(raw.bounds[0]),
    Number(raw.bounds[1]),
    Number(raw.bounds[2]),
    Number(raw.bounds[3]),
  ];

  const baseSpec: DziLayerSpec = {
    id: raw.id,
    width,
    height,
    tileSize,
    overlap,
    format: raw.format === 'webp' ? 'webp' : 'webp',
    minLevel,
    maxLevel,
    tilesBaseUrl: resolveTilesBaseUrl(manifestBaseUrl, raw.tilesBaseUrl),
    bounds,
    metersPerSourcePixel: Number(raw.metersPerSourcePixel),
    hasAlphaFeather: Boolean(raw.hasAlphaFeather),
  };

  if (!raw.presence || typeof raw.presence !== 'object') {
    return baseSpec;
  }

  const levels = new Map<number, TilePresenceLevel>();
  for (const [lvlKey, b64] of Object.entries(raw.presence)) {
    const level = Number(lvlKey);
    if (!Number.isInteger(level) || typeof b64 !== 'string') continue;
    const { cols, rows } = getTileGrid(baseSpec, level);
    levels.set(level, decodePresenceBitset(b64, cols, rows));
  }
  return { ...baseSpec, presence: { levels } };
}

export function parseMapManifest(json: unknown, manifestBaseUrl: string): ParsedMapManifest {
  if (!json || typeof json !== 'object') {
    throw new Error('Map manifest must be an object');
  }
  const data = json as Partial<MapManifestJson>;
  if (data.schemaVersion !== 1) {
    throw new Error(`Unsupported map manifest schemaVersion: ${String(data.schemaVersion)}`);
  }
  if (!data.baseLayer || !Array.isArray(data.detailLayers)) {
    throw new Error('Map manifest missing baseLayer or detailLayers');
  }

  return {
    schemaVersion: 1,
    sceneId: String(data.sceneId ?? ''),
    version: String(data.version ?? ''),
    metersPerWorldPx: Number(data.metersPerWorldPx),
    worldSize: Number(data.worldSize),
    backdropColor: typeof data.backdropColor === 'string' ? data.backdropColor : '#14181B',
    baseLayer: parseLayerSpec(data.baseLayer, manifestBaseUrl),
    detailLayers: data.detailLayers.map((layer) => parseLayerSpec(layer, manifestBaseUrl)),
  };
}

export async function fetchMapManifest(
  baseUrl?: string,
  signal?: AbortSignal
): Promise<ParsedMapManifest | null> {
  if (typeof fetch !== 'function') return null;
  const resolvedBase = (baseUrl ?? getDefaultTilesBaseUrl()).trim().replace(/\/+$/, '');
  const manifestUrl = `${resolvedBase}/map-manifest.json`;

  try {
    const response = await fetch(manifestUrl, { mode: 'cors', signal });
    if (!response.ok) return null;
    const json: unknown = await response.json();
    return parseMapManifest(json, resolvedBase);
  } catch {
    return null;
  }
}
