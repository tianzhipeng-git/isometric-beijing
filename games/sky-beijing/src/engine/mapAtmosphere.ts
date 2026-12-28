import type { Rect } from './dzi';
import { getActiveQualityProfile } from './mobileProfile';

export type AtmospherePreset = 'dawn' | 'noon' | 'sunset' | 'night' | 'storm' | 'snow';

export interface AtmosphereStyle {
  backdropColor: string;
  tintColor: string;
  tintAlpha: number;
  tintComposite: GlobalCompositeOperation;
  hazeColor: string;
  hazeMaxAlpha: number;
  cloudShadowAlpha: number;
  cloudSpeedX: number;
  cloudSpeedY: number;
  vignetteColor: string;
  vignetteAlpha: number;
}

export const ATMOSPHERE_PRESETS: Record<AtmospherePreset, AtmosphereStyle> = {
  dawn: {
    backdropColor: '#26283b',
    tintColor: '#ff9d6c',
    tintAlpha: 0.14,
    tintComposite: 'source-over',
    hazeColor: '#f6cbb0',
    hazeMaxAlpha: 0.22,
    cloudShadowAlpha: 0.1,
    cloudSpeedX: 9,
    cloudSpeedY: 5,
    vignetteColor: '#2c2238',
    vignetteAlpha: 0.24,
  },
  noon: {
    backdropColor: '#1f2d38',
    tintColor: '#fff6e0',
    tintAlpha: 0.04,
    tintComposite: 'source-over',
    hazeColor: '#c9e6f5',
    hazeMaxAlpha: 0.2,
    cloudShadowAlpha: 0.13,
    cloudSpeedX: 12,
    cloudSpeedY: 7,
    vignetteColor: '#10202e',
    vignetteAlpha: 0.14,
  },
  sunset: {
    backdropColor: '#2b1e29',
    tintColor: '#ff6f42',
    tintAlpha: 0.2,
    tintComposite: 'source-over',
    hazeColor: '#ffb580',
    hazeMaxAlpha: 0.26,
    cloudShadowAlpha: 0.14,
    cloudSpeedX: 14,
    cloudSpeedY: 6,
    vignetteColor: '#361620',
    vignetteAlpha: 0.3,
  },
  night: {
    backdropColor: '#0c1220',
    tintColor: '#122246',
    tintAlpha: 0.44,
    tintComposite: 'multiply',
    hazeColor: '#1c2f57',
    hazeMaxAlpha: 0.24,
    cloudShadowAlpha: 0.08,
    cloudSpeedX: 8,
    cloudSpeedY: 4,
    vignetteColor: '#060a14',
    vignetteAlpha: 0.46,
  },
  storm: {
    backdropColor: '#161c24',
    tintColor: '#2c3d4f',
    tintAlpha: 0.32,
    tintComposite: 'source-over',
    hazeColor: '#5c7285',
    hazeMaxAlpha: 0.3,
    cloudShadowAlpha: 0.24,
    cloudSpeedX: 28,
    cloudSpeedY: 16,
    vignetteColor: '#0c1218',
    vignetteAlpha: 0.42,
  },
  snow: {
    backdropColor: '#1d2734',
    tintColor: '#d9ecff',
    tintAlpha: 0.2,
    tintComposite: 'source-over',
    hazeColor: '#e6f3ff',
    hazeMaxAlpha: 0.24,
    cloudShadowAlpha: 0.08,
    cloudSpeedX: -14,
    cloudSpeedY: 10,
    vignetteColor: '#1c2f47',
    vignetteAlpha: 0.24,
  },
};

const CLOUD_CELL_SIZE = 320;

export function drawCloudShadows(
  ctx: CanvasRenderingContext2D,
  viewBounds: Rect,
  style: AtmosphereStyle,
  elapsedTime: number
): void {
  const profile = getActiveQualityProfile();
  if (profile.cloudShadows === 'off') return;
  const reduced = profile.cloudShadows === 'reduced';
  const minFrac = reduced ? 0.74 : 0.58;

  const driftX = elapsedTime * style.cloudSpeedX;
  const driftY = elapsedTime * style.cloudSpeedY;

  const minCellX = Math.floor((viewBounds[0] - driftX) / CLOUD_CELL_SIZE) - 1;
  const maxCellX = Math.floor((viewBounds[0] + viewBounds[2] - driftX) / CLOUD_CELL_SIZE) + 1;
  const minCellY = Math.floor((viewBounds[1] - driftY) / CLOUD_CELL_SIZE) - 1;
  const maxCellY = Math.floor((viewBounds[1] + viewBounds[3] - driftY) / CLOUD_CELL_SIZE) + 1;

  ctx.save();
  const alpha = style.cloudShadowAlpha * 0.72;

  for (let cy = minCellY; cy <= maxCellY; cy += 1) {
    for (let cx = minCellX; cx <= maxCellX; cx += 1) {
      const h = Math.sin(cx * 127.1 + cy * 311.7) * 43758.5453;
      const frac = h - Math.floor(h);
      if (frac < minFrac) continue;

      const h2 = Math.sin(cx * 269.5 + cy * 183.3) * 43758.5453;
      const frac2 = h2 - Math.floor(h2);

      const wx = (cx + 0.2 + frac * 0.6) * CLOUD_CELL_SIZE + driftX;
      const wy = (cy + 0.2 + frac2 * 0.6) * CLOUD_CELL_SIZE + driftY;
      const r = 72 + frac * 78;

      const g = ctx.createRadialGradient(wx, wy, r * 0.1, wx, wy, r);
      g.addColorStop(0, `rgba(12, 18, 30, ${alpha.toFixed(3)})`);
      g.addColorStop(0.58, `rgba(12, 18, 30, ${(alpha * 0.45).toFixed(3)})`);
      g.addColorStop(1, 'rgba(12, 18, 30, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(wx - r, wy - r, r * 2, r * 2);
    }
  }

  ctx.restore();
}

export function drawAtmospherePass(
  ctx: CanvasRenderingContext2D,
  widthPx: number,
  heightPx: number,
  style: AtmosphereStyle,
  altitude: number
): void {
  if (style.tintAlpha > 0.004) {
    const simplify = getActiveQualityProfile().simplifyAtmosphere && style.tintComposite === 'multiply';
    ctx.save();
    ctx.globalCompositeOperation = simplify ? 'source-over' : style.tintComposite;
    ctx.globalAlpha = simplify ? Math.min(0.55, style.tintAlpha * 1.08) : style.tintAlpha;
    ctx.fillStyle = style.tintColor;
    ctx.fillRect(0, 0, widthPx, heightPx);
    ctx.restore();
  }

  const clampedAlt = Math.max(0, Math.min(1.35, altitude)) / 1.35;
  const hazeAlpha = style.hazeMaxAlpha * Math.pow(clampedAlt, 1.35);
  if (hazeAlpha > 0.005) {
    ctx.save();
    ctx.globalAlpha = hazeAlpha;
    ctx.fillStyle = style.hazeColor;
    ctx.fillRect(0, 0, widthPx, heightPx);
    ctx.restore();
  }

  if (style.vignetteAlpha > 0.005) {
    const cx = widthPx * 0.5;
    const cy = heightPx * 0.5;
    const innerR = Math.min(widthPx, heightPx) * 0.38;
    const outerR = Math.hypot(cx, cy);
    const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, style.vignetteColor);

    ctx.save();
    ctx.globalAlpha = style.vignetteAlpha;
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, widthPx, heightPx);
    ctx.restore();
  }
}
