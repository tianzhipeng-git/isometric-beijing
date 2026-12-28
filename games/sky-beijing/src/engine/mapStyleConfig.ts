/**
 * Runtime configuration, slider metadata, and localStorage store for
 * real-time WebGL map stylization presets (Storybook / 16-bit Pixel / Diorama Atlas).
 */

export type MapStylePresetId = 'none' | 'storybook' | 'pixel16' | 'diorama';

export interface StorybookStyleParams {
  radius: number;
  grade: number;
  outline: number;
  paper: number;
}

export interface Pixel16StyleParams {
  pixelSize: number;
  paletteMix: number;
  dither: number;
  outline: number;
}

export interface DioramaStyleParams {
  smooth: number;
  colorPop: number;
  tiltShift: number;
  relief: number;
  atlas: number;
}

export interface MapStyleConfig {
  preset: MapStylePresetId;
  /** Before/After split position in [0..1] (0 = full stylized, 0.5 = half original / half styled). */
  split: number;
  storybook: StorybookStyleParams;
  pixel16: Pixel16StyleParams;
  diorama: DioramaStyleParams;
}

export interface StyleSliderSpec {
  readonly key: string;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly format: (v: number) => string;
}

export interface MapStylePresetMeta {
  readonly id: MapStylePresetId;
  readonly label: string;
  readonly sliders: readonly StyleSliderSpec[];
}

export const MAP_STYLE_STORAGE_KEY = 'sky_beijing_map_style_v1';

const fmtPct = (v: number) => `${Math.round(v * 100)}%`;
const fmtPx = (v: number) => `${v.toFixed(1)}px`;

export const DEFAULT_STORYBOOK_PARAMS: StorybookStyleParams = {
  radius: 2.5,
  grade: 1.0,
  outline: 0.0,
  paper: 0.0,
};

export const DEFAULT_PIXEL16_PARAMS: Pixel16StyleParams = {
  pixelSize: 4.0,
  paletteMix: 0.32,
  dither: 0.0,
  outline: 0.3,
};

export const DEFAULT_DIORAMA_PARAMS: DioramaStyleParams = {
  smooth: 0.65,
  colorPop: 1.2,
  tiltShift: 0.6,
  relief: 0.42,
  atlas: 0.45,
};

export const MAP_STYLE_PRESETS: readonly MapStylePresetMeta[] = [
  { id: 'none', label: '原图', sliders: [] },
  {
    id: 'storybook',
    label: '绘本手绘',
    sliders: [
      { key: 'radius', label: '色块笔触', min: 1.0, max: 4.0, step: 0.25, format: fmtPx },
      { key: 'grade', label: '绘本调色', min: 0.0, max: 1.5, step: 0.05, format: fmtPct },
      { key: 'outline', label: '墨线描边', min: 0.0, max: 1.2, step: 0.05, format: fmtPct },
      { key: 'paper', label: '纸纹质感', min: 0.0, max: 1.0, step: 0.05, format: fmtPct },
    ],
  },
  {
    id: 'pixel16',
    label: '16-bit 像素',
    sliders: [
      { key: 'pixelSize', label: '像素颗粒', min: 2, max: 8, step: 1, format: (v) => `${Math.round(v)}px` },
      { key: 'paletteMix', label: '调色板锁定', min: 0.0, max: 1.0, step: 0.04, format: fmtPct },
      { key: 'dither', label: 'Bayer 抖动', min: 0.0, max: 1.2, step: 0.05, format: fmtPct },
      { key: 'outline', label: '像素描边', min: 0.0, max: 1.0, step: 0.05, format: fmtPct },
    ],
  },
  {
    id: 'diorama',
    label: '沙盘航图',
    sliders: [
      { key: 'smooth', label: '模型光滑', min: 0.0, max: 1.0, step: 0.05, format: fmtPct },
      { key: 'colorPop', label: '沙盘配色', min: 0.0, max: 1.5, step: 0.05, format: fmtPct },
      { key: 'tiltShift', label: '移轴景深', min: 0.0, max: 1.0, step: 0.05, format: fmtPct },
      { key: 'relief', label: '立体浮雕', min: 0.0, max: 1.0, step: 0.05, format: fmtPct },
      { key: 'atlas', label: '航图纸感', min: 0.0, max: 1.0, step: 0.05, format: fmtPct },
    ],
  },
];

export function createDefaultMapStyleConfig(): MapStyleConfig {
  return {
    preset: 'none',
    split: 0,
    storybook: { ...DEFAULT_STORYBOOK_PARAMS },
    pixel16: { ...DEFAULT_PIXEL16_PARAMS },
    diorama: { ...DEFAULT_DIORAMA_PARAMS },
  };
}

const clamp = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;

function isPresetId(v: unknown): v is MapStylePresetId {
  return v === 'none' || v === 'storybook' || v === 'pixel16' || v === 'diorama';
}

function sanitizeConfig(raw: unknown): MapStyleConfig {
  const base = createDefaultMapStyleConfig();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<MapStyleConfig>;
  const sb = (obj.storybook ?? {}) as Partial<StorybookStyleParams>;
  const px = (obj.pixel16 ?? {}) as Partial<Pixel16StyleParams>;
  const di = (obj.diorama ?? {}) as Partial<DioramaStyleParams>;
  return {
    preset: isPresetId(obj.preset) ? obj.preset : base.preset,
    split: clamp(obj.split, 0, 1, 0),
    storybook: {
      radius: clamp(sb.radius, 1.0, 4.0, DEFAULT_STORYBOOK_PARAMS.radius),
      grade: clamp(sb.grade, 0.0, 1.5, DEFAULT_STORYBOOK_PARAMS.grade),
      outline: clamp(sb.outline, 0.0, 1.2, DEFAULT_STORYBOOK_PARAMS.outline),
      paper: clamp(sb.paper, 0.0, 1.0, DEFAULT_STORYBOOK_PARAMS.paper),
    },
    pixel16: {
      pixelSize: clamp(px.pixelSize, 2, 8, DEFAULT_PIXEL16_PARAMS.pixelSize),
      paletteMix: clamp(px.paletteMix, 0.0, 1.0, DEFAULT_PIXEL16_PARAMS.paletteMix),
      dither: clamp(px.dither, 0.0, 1.2, DEFAULT_PIXEL16_PARAMS.dither),
      outline: clamp(px.outline, 0.0, 1.0, DEFAULT_PIXEL16_PARAMS.outline),
    },
    diorama: {
      smooth: clamp(di.smooth, 0.0, 1.0, DEFAULT_DIORAMA_PARAMS.smooth),
      colorPop: clamp(di.colorPop, 0.0, 1.5, DEFAULT_DIORAMA_PARAMS.colorPop),
      tiltShift: clamp(di.tiltShift, 0.0, 1.0, DEFAULT_DIORAMA_PARAMS.tiltShift),
      relief: clamp(di.relief, 0.0, 1.0, DEFAULT_DIORAMA_PARAMS.relief),
      atlas: clamp(di.atlas, 0.0, 1.0, DEFAULT_DIORAMA_PARAMS.atlas),
    },
  };
}

function loadStoredConfig(): MapStyleConfig {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(MAP_STYLE_STORAGE_KEY) : null;
    if (raw) return sanitizeConfig(JSON.parse(raw));
  } catch {
    // Restricted storage environment.
  }
  return createDefaultMapStyleConfig();
}

function persistConfig(cfg: MapStyleConfig): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(MAP_STYLE_STORAGE_KEY, JSON.stringify(cfg));
    }
  } catch {
    // Ignore storage quota errors.
  }
}

let currentConfig: MapStyleConfig = loadStoredConfig();
const listeners = new Set<() => void>();

function commit(next: MapStyleConfig): void {
  currentConfig = sanitizeConfig(next);
  persistConfig(currentConfig);
  for (const fn of listeners) fn();
}

export function getMapStyleConfig(): MapStyleConfig {
  return currentConfig;
}

export function subscribeMapStyleConfig(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setMapStylePreset(preset: MapStylePresetId): void {
  if (currentConfig.preset === preset) return;
  commit({ ...currentConfig, preset });
}

export function setMapStyleSplit(split: number): void {
  commit({ ...currentConfig, split });
}

export function updateMapStyleParam(
  preset: Exclude<MapStylePresetId, 'none'>,
  key: string,
  value: number
): void {
  commit({
    ...currentConfig,
    [preset]: {
      ...currentConfig[preset],
      [key]: value,
    },
  });
}

export function resetMapStylePreset(preset: MapStylePresetId): void {
  if (preset === 'none') {
    commit({ ...currentConfig, split: 0 });
    return;
  }
  if (preset === 'storybook') {
    commit({ ...currentConfig, split: 0, storybook: { ...DEFAULT_STORYBOOK_PARAMS } });
  } else if (preset === 'pixel16') {
    commit({ ...currentConfig, split: 0, pixel16: { ...DEFAULT_PIXEL16_PARAMS } });
  } else {
    commit({ ...currentConfig, split: 0, diorama: { ...DEFAULT_DIORAMA_PARAMS } });
  }
}
