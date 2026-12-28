/**
 * Harmonized Beijing Sky color palette & atmospheric time-of-day profiles.
 * Sampled directly from the real fine-5th-ring Beijing pixel-art map tiles
 * (Forbidden City golden roofs & turquoise moat, Summer Palace Kunming Lake,
 * lush willow parks, warm sandstone roads, and hutong slate courtyards).
 */

export const BEIJING_PALETTE = {
  // Imperial & Architectural
  vermilion: '#C2422B',
  vermilionLight: '#E05B3E',
  vermilionDark: '#85291A',

  imperialGold: '#D99B38',
  imperialGoldLight: '#F3C75E',
  imperialGoldDark: '#9A6620',

  // Waters (Forbidden City moat & Kunming Lake)
  jadeWater: '#18C4A8',
  jadeWaterLight: '#68E4CD',
  jadeWaterDark: '#10897A',
  lakeBlue: '#5B89C7',

  // Foliage & Parks
  willowGreen: '#3B9318',
  willowLight: '#64B82E',
  willowDark: '#216011',

  // Urban & Hutong Neutral Tones
  warmStone: '#CFC5A8',
  warmStoneLight: '#E8E0C8',
  roadTaupe: '#8D7C66',
  terracotta: '#C15435',
  hutongSlate: '#5B5F64',
  hutongLight: '#858A90',
  hutongDark: '#36393E',
  inkOutline: '#232522',

  // Sky, Clouds & Accents
  cloudWhite: '#FBF7EC',
  cloudCream: '#EDE4CC',
  cloudShadow: '#8B95A5',
  dawnPeach: '#FFB88C',
  duskCoral: '#F26B5B',
  lanternAmber: '#FFAE34',
  neonCbdCyan: '#3CE8F5',
  stormIndigo: '#2B3553',
  lightningWhite: '#F2FAFF',
  pigeonWhite: '#F4F1E8',
  pigeonGrey: '#7B8594',
  bambooWarm: '#D6B06C',
} as const;

/**
 * Matches the verified Beijing isometric pixel-art map lighting:
 * sunlight comes from the southeast; tall landmarks cast shadows toward the northwest.
 */
export const LIGHTING = {
  sunDir: { x: 0.6, y: 0.8 },
  shadowDir: { x: -0.6, y: -0.8 },
} as const;

export interface GroundShadowTransform {
  dx: number;
  dy: number;
  scale: number;
  alpha: number;
  blurPx: number;
}

/**
 * Computes southeast ground-shadow offset, scale, and opacity for a given
 * normalized altitude `altitude01` in [0, 1] (0 = low skim, 0.5 = mid cruise, 1 = high jetstream).
 */
export function getShadowTransform(
  altitude01: number,
  pixelScale = 1,
): GroundShadowTransform {
  const a = Math.max(0, Math.min(1, altitude01));
  const dist = (10 + a * 44) * pixelScale;
  return {
    dx: LIGHTING.shadowDir.x * dist,
    dy: LIGHTING.shadowDir.y * dist,
    scale: Math.max(0.58, 0.96 - a * 0.34),
    alpha: Math.max(0.16, 0.44 - a * 0.24),
    blurPx: 1 + a * 3,
  };
}

import type { WeatherPhase } from '../types';

export type SkyConditionId = WeatherPhase;

export interface SkyAtmosphereProfile {
  id: SkyConditionId;
  label: string;
  labelZh: string;
  /** RGB tint drawn over the map with tintAlpha */
  tintHex: string;
  tintAlpha: number;
  tintComposite: GlobalCompositeOperation;
  /** Depth haze color between ground and high-altitude aircraft */
  hazeHex: string;
  hazeAlphaLow: number;
  hazeAlphaHigh: number;
  /** Cast ground shadow tint */
  shadowHex: string;
  shadowAlphaMul: number;
  /** Floating clouds */
  cloudTintHex: string;
  cloudShadowHex: string;
  /** Warm lantern & CBD window glow intensity (0..1) */
  cityGlowAlpha: number;
  lanternColors: readonly string[];
  /** Wind speedlines & atmospheric particles */
  windLineHex: string;
  speedLineAlpha: number;
  vignetteHex: string;
  vignetteAlpha: number;
  /** Rain density (0 = dry, 1 = heavy storm) */
  rainIntensity: number;
  /** Snow density (0 = clear, 1 = Beijing snowfall) */
  snowIntensity: number;
}

export const SKY_PROFILES: Record<SkyConditionId, SkyAtmosphereProfile> = {
  dawn: {
    id: 'dawn',
    label: 'Golden Dawn',
    labelZh: '琥珀晨曦',
    tintHex: '#FFBA86',
    tintAlpha: 0.14,
    tintComposite: 'soft-light',
    hazeHex: '#FFE1C4',
    hazeAlphaLow: 0.04,
    hazeAlphaHigh: 0.18,
    shadowHex: '#2E2B3D',
    shadowAlphaMul: 0.95,
    cloudTintHex: '#FFF0DF',
    cloudShadowHex: '#B695A2',
    cityGlowAlpha: 0.15,
    lanternColors: ['#FFAE34', '#FF7F50', '#FFE08A'],
    windLineHex: '#FFF4E0',
    speedLineAlpha: 0.42,
    vignetteHex: '#3A2334',
    vignetteAlpha: 0.16,
    rainIntensity: 0,
    snowIntensity: 0,
  },
  noon: {
    id: 'noon',
    label: 'Crisp Noon',
    labelZh: '万里晴空',
    tintHex: '#FFF9E8',
    tintAlpha: 0.04,
    tintComposite: 'soft-light',
    hazeHex: '#CBE8F6',
    hazeAlphaLow: 0.02,
    hazeAlphaHigh: 0.15,
    shadowHex: '#1C2629',
    shadowAlphaMul: 1.0,
    cloudTintHex: '#FBF7EC',
    cloudShadowHex: '#8E9EAD',
    cityGlowAlpha: 0,
    lanternColors: ['#F3C75E'],
    windLineHex: '#FFFFFF',
    speedLineAlpha: 0.38,
    vignetteHex: '#162832',
    vignetteAlpha: 0.1,
    rainIntensity: 0,
    snowIntensity: 0,
  },
  sunset: {
    id: 'sunset',
    label: 'Sunset Rush',
    labelZh: '落日熔金',
    tintHex: '#F26B44',
    tintAlpha: 0.22,
    tintComposite: 'multiply',
    hazeHex: '#FFB06E',
    hazeAlphaLow: 0.06,
    hazeAlphaHigh: 0.24,
    shadowHex: '#351D2B',
    shadowAlphaMul: 1.1,
    cloudTintHex: '#FFD19A',
    cloudShadowHex: '#8D5462',
    cityGlowAlpha: 0.45,
    lanternColors: ['#FFAE34', '#F26B5B', '#FFD86B'],
    windLineHex: '#FFE6B8',
    speedLineAlpha: 0.48,
    vignetteHex: '#431C1E',
    vignetteAlpha: 0.24,
    rainIntensity: 0,
    snowIntensity: 0,
  },
  night: {
    id: 'night',
    label: 'Lantern Night',
    labelZh: '华灯初上',
    tintHex: '#1B2848',
    tintAlpha: 0.56,
    tintComposite: 'multiply',
    hazeHex: '#24355C',
    hazeAlphaLow: 0.08,
    hazeAlphaHigh: 0.26,
    shadowHex: '#0A0F1D',
    shadowAlphaMul: 0.65,
    cloudTintHex: '#50648C',
    cloudShadowHex: '#1D2842',
    cityGlowAlpha: 0.92,
    lanternColors: ['#FFAE34', '#FF5E3A', '#3CE8F5', '#FFE07D'],
    windLineHex: '#7BEBFF',
    speedLineAlpha: 0.52,
    vignetteHex: '#090F21',
    vignetteAlpha: 0.36,
    rainIntensity: 0,
    snowIntensity: 0,
  },
  storm: {
    id: 'storm',
    label: 'Thunder Front',
    labelZh: '骤雨惊雷',
    tintHex: '#28364A',
    tintAlpha: 0.44,
    tintComposite: 'multiply',
    hazeHex: '#4E6075',
    hazeAlphaLow: 0.1,
    hazeAlphaHigh: 0.32,
    shadowHex: '#121A24',
    shadowAlphaMul: 0.72,
    cloudTintHex: '#7D8B9B',
    cloudShadowHex: '#2B3544',
    cityGlowAlpha: 0.55,
    lanternColors: ['#FFAE34', '#3CE8F5', '#F2FAFF'],
    windLineHex: '#CFE8F5',
    speedLineAlpha: 0.6,
    vignetteHex: '#101824',
    vignetteAlpha: 0.34,
    rainIntensity: 0.9,
    snowIntensity: 0,
  },
  snow: {
    id: 'snow',
    label: 'Winter Snow',
    labelZh: '瑞雪纷飞',
    tintHex: '#CFE6FA',
    tintAlpha: 0.24,
    tintComposite: 'soft-light',
    hazeHex: '#E5F2FC',
    hazeAlphaLow: 0.07,
    hazeAlphaHigh: 0.24,
    shadowHex: '#25354B',
    shadowAlphaMul: 0.78,
    cloudTintHex: '#F2F8FF',
    cloudShadowHex: '#92A8C2',
    cityGlowAlpha: 0.32,
    lanternColors: ['#FFAE34', '#FF7248', '#FFE599'],
    windLineHex: '#F0F8FF',
    speedLineAlpha: 0.46,
    vignetteHex: '#1B2D44',
    vignetteAlpha: 0.22,
    rainIntensity: 0,
    snowIntensity: 0.94,
  },
};

/**
 * Resolves any weather/time-of-day string (including variants like `golden_hour`,
 * `lantern_night`, `sunset`, `clear`, `thunder`, `snow`, `blizzard`) to a SkyAtmosphereProfile.
 */
export function getSkyProfile(condition: string): SkyAtmosphereProfile {
  const key = condition.toLowerCase();
  if (key.includes('snow') || key.includes('blizzard') || key.includes('winter')) {
    return SKY_PROFILES.snow;
  }
  if (key.includes('dawn') || key.includes('morning')) return SKY_PROFILES.dawn;
  if (key.includes('golden') || key.includes('sunset') || key.includes('dusk')) {
    return SKY_PROFILES.sunset;
  }
  if (key.includes('night') || key.includes('lantern') || key.includes('neon')) {
    return SKY_PROFILES.night;
  }
  if (key.includes('storm') || key.includes('thunder') || key.includes('rain')) {
    return SKY_PROFILES.storm;
  }
  return SKY_PROFILES.noon;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
      : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    ((1 << 24) + (clamp(r) << 16) + (clamp(g) << 8) + clamp(b))
      .toString(16)
      .slice(1)
  );
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

export function lerpColor(hexA: string, hexB: string, t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(r1 + (r2 - r1) * k, g1 + (g2 - g1) * k, b1 + (b2 - b1) * k);
}

export function lerpSkyProfile(
  a: SkyAtmosphereProfile,
  b: SkyAtmosphereProfile,
  t: number,
): SkyAtmosphereProfile {
  const k = Math.max(0, Math.min(1, t));
  if (k <= 0.001) return a;
  if (k >= 0.999) return b;
  const mix = (x: number, y: number) => x + (y - x) * k;
  return {
    id: k < 0.5 ? a.id : b.id,
    label: k < 0.5 ? a.label : b.label,
    labelZh: k < 0.5 ? a.labelZh : b.labelZh,
    tintHex: lerpColor(a.tintHex, b.tintHex, k),
    tintAlpha: mix(a.tintAlpha, b.tintAlpha),
    tintComposite: k < 0.5 ? a.tintComposite : b.tintComposite,
    hazeHex: lerpColor(a.hazeHex, b.hazeHex, k),
    hazeAlphaLow: mix(a.hazeAlphaLow, b.hazeAlphaLow),
    hazeAlphaHigh: mix(a.hazeAlphaHigh, b.hazeAlphaHigh),
    shadowHex: lerpColor(a.shadowHex, b.shadowHex, k),
    shadowAlphaMul: mix(a.shadowAlphaMul, b.shadowAlphaMul),
    cloudTintHex: lerpColor(a.cloudTintHex, b.cloudTintHex, k),
    cloudShadowHex: lerpColor(a.cloudShadowHex, b.cloudShadowHex, k),
    cityGlowAlpha: mix(a.cityGlowAlpha, b.cityGlowAlpha),
    lanternColors: k < 0.5 ? a.lanternColors : b.lanternColors,
    windLineHex: lerpColor(a.windLineHex, b.windLineHex, k),
    speedLineAlpha: mix(a.speedLineAlpha, b.speedLineAlpha),
    vignetteHex: lerpColor(a.vignetteHex, b.vignetteHex, k),
    vignetteAlpha: mix(a.vignetteAlpha, b.vignetteAlpha),
    rainIntensity: mix(a.rainIntensity, b.rainIntensity),
    snowIntensity: mix(a.snowIntensity, b.snowIntensity),
  };
}
