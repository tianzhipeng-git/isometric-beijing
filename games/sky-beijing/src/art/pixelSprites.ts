/**
 * Pixel-art sprite registry & high-level renderers for all 4 Sky Beijing aircraft
 * and all 9 DESIGN.md world entities.
 *
 * Aircraft sprites face UP (-Y) in pixel-grid coordinates; `drawAircraft()` rotates
 * by `heading + Math.PI / 2` so standard math angles (`0 = East`, `-PI/2 = North`)
 * point the nose forward.
 */

import { getEntityDef } from '../data/entities';
import { resolveSkin } from '../data/skins';
import type { AircraftId, EntityType, SkinId } from '../types';
import { BEIJING_PALETTE, getShadowTransform, hexToRgba } from './palette';
import {
  type BakedSprite,
  bakePixelGrid,
  drawBakedSprite,
} from './spriteBakery';
import { AIRCRAFT_COLORS, AIRCRAFT_GRIDS } from './aircraftGrids';
import {
  type WorldSpriteKind,
  getLandmarkBadgeSprite,
  getWorldSprite,
} from './worldSprites';
import { drawDeliveryZone, drawThermalColumn } from './vfx';

export type { BakedSprite, WorldSpriteKind };
export { bakePixelGrid, drawBakedSprite, getLandmarkBadgeSprite, getWorldSprite };

export type BankState = 'left' | 'level' | 'right';

export interface DrawAircraftOptions {
  aircraftId: AircraftId;
  skinId?: SkinId | null;
  x: number;
  y: number;
  /** Standard radians where 0 = East, -PI/2 = North */
  heading: number;
  /** Bank value in [-1, 1] (< -0.22 = left, > 0.22 = right) */
  bank?: number;
  /** Normalized altitude in [0, 1] (0.15 low, 0.5 mid, 0.92 high) */
  altitude01: number;
  /** Elapsed time in seconds for prop spin / exhaust / kite-tail animation */
  time: number;
  boosting?: boolean;
  diveSurging?: boolean;
  shieldActive?: boolean;
  /** Visual scale multiplier (default 1) */
  scale?: number;
  /** Shadow opacity multiplier from current SkyAtmosphereProfile */
  shadowAlphaMul?: number;
}

export function resolveSpriteAircraftId(id: string): AircraftId {
  return id in AIRCRAFT_GRIDS ? id : 'swallow-kite';
}

/** Returns a cached baked sprite for any aircraft, banking state, and propulsion frame (0 | 1). */
export function getAircraftSprite(
  aircraftId: AircraftId,
  bank: BankState = 'level',
  frame = 0,
  pixelSize = 2,
): BakedSprite | null {
  const id = resolveSpriteAircraftId(aircraftId);
  const gridSet = AIRCRAFT_GRIDS[id] ?? AIRCRAFT_GRIDS['swallow-kite'];
  if (!gridSet) return null;
  const f = (Math.floor(frame) & 1) as 0 | 1;
  const grid = gridSet[bank][f];
  return bakePixelGrid(`craft:${id}:${bank}:${f}:${pixelSize}`, grid, AIRCRAFT_COLORS, pixelSize);
}

/**
 * Draws an aircraft complete with its northwest-cast altitude-offset soft ground shadow,
 * banking sprite frame, animated propulsion, and optional dive-surge / boost / shield auras.
 */
export function drawAircraft(
  ctx: CanvasRenderingContext2D,
  opts: DrawAircraftOptions,
): void {
  const bankVal = opts.bank ?? 0;
  const bankState: BankState =
    bankVal < -0.22 ? 'left' : bankVal > 0.22 ? 'right' : 'level';
  const animRate = opts.boosting || opts.diveSurging ? 18 : 10;
  const frame = Math.floor(opts.time * animRate) & 1;
  const sprite = getAircraftSprite(opts.aircraftId, bankState, frame, 2);
  if (!sprite) return;

  const baseScale = (opts.scale ?? 1) * (0.94 + opts.altitude01 * 0.24);
  const rot = opts.heading + Math.PI * 0.5;
  const shadow = getShadowTransform(opts.altitude01, opts.scale ?? 1);
  const shadowAlpha = shadow.alpha * (opts.shadowAlphaMul ?? 1);

  // 1. Cast ground shadow offset along MAP_CONSTANTS.SHADOW_DIR (-0.6, -0.8)
  drawBakedSprite(ctx, sprite, opts.x + shadow.dx, opts.y + shadow.dy, {
    rotation: rot,
    scale: baseScale * shadow.scale,
    alpha: shadowAlpha,
    shadow: true,
  });

  // 2. Boost or Supersonic Dive Surge propulsion (palette-matched from SkinSpec)
  if (opts.boosting || opts.diveSurging) {
    const skin = resolveSkin(opts.aircraftId, opts.skinId);
    ctx.save();
    ctx.translate(opts.x, opts.y);
    ctx.rotate(rot);
    const pulse = 0.8 + 0.2 * Math.sin(opts.time * 28);
    const tailY = sprite.height * 0.42 * baseScale;
    const flameLen = (opts.diveSurging ? 22 : 15) * baseScale * pulse;
    const primary = skin.exhaust.outerColor;
    const grad = ctx.createLinearGradient(0, tailY, 0, tailY + flameLen);
    grad.addColorStop(0, hexToRgba(primary, 0.9));
    grad.addColorStop(1, 'rgba(255,174,52,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-4.5 * baseScale, tailY);
    ctx.lineTo(4.5 * baseScale, tailY);
    ctx.lineTo(0, tailY + flameLen);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 3. Main crisp pixel-art aircraft sprite
  drawBakedSprite(ctx, sprite, opts.x, opts.y, { rotation: rot, scale: baseScale });

  // 4. Rechargeable Wind Shield aura
  if (opts.shieldActive) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(BEIJING_PALETTE.jadeWaterLight, 0.72);
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(opts.x, opts.y, 22 * baseScale, opts.time * 2, opts.time * 2 + Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Convenience renderer for any DESIGN.md EntityType in screen space.
 * Handles animation frames, gentle bobbing, shadows, and VFX rings automatically.
 */
export function drawWorldEntity(
  ctx: CanvasRenderingContext2D,
  entityType: EntityType | 'cloud' | string,
  sx: number,
  sy: number,
  time: number,
  options?: {
    scale?: number;
    heading?: number;
    radiusPx?: number;
    urgent?: boolean;
    color?: string;
    alpha?: number;
    altitude01?: number;
  },
): void {
  const scale = options?.scale ?? 1;
  const alpha = options?.alpha ?? 1;

  if (entityType === 'thermal') {
    drawThermalColumn(ctx, sx, sy, options?.radiusPx ?? 36 * scale, time, false);
    return;
  }

  if (entityType === 'delivery_beacon') {
    drawDeliveryZone(
      ctx,
      sx,
      sy,
      options?.radiusPx ?? 28 * scale,
      time,
      options?.color ?? (options?.urgent ? '#38E8D8' : BEIJING_PALETTE.imperialGoldLight),
      options?.urgent,
    );
    const bob = Math.sin(time * 4.5) * 3;
    const beacon = getWorldSprite('delivery_beacon', Math.floor(time * 4), 2);
    drawBakedSprite(ctx, beacon, sx, sy + bob, { scale, alpha });
    return;
  }

  const def = entityType === 'cloud' ? null : getEntityDef(entityType);
  const kind: WorldSpriteKind =
    entityType === 'sky_cache'
      ? 'golden_lantern'
      : entityType === 'sky_ring' ||
          entityType === 'wind_token' ||
          entityType === 'golden_lantern' ||
          entityType === 'skill_orb' ||
          entityType === 'kite' ||
          entityType === 'balloon' ||
          entityType === 'pigeon_flock' ||
          entityType === 'storm_cell' ||
          entityType === 'cloud'
        ? entityType
        : 'wind_token';

  const fps = def?.visual.fallbackFps ?? 4;
  const sprite = getWorldSprite(kind, Math.floor(time * fps), 2);
  if (!sprite) return;

  const alt = options?.altitude01 ?? (kind === 'storm_cell' ? 0.9 : kind === 'balloon' ? 0.5 : 0.25);
  const shadow = getShadowTransform(alt, scale);
  const bob = def && def.visual.bobAmp > 0 ? Math.sin(time * def.visual.bobFreq + sx * 0.02) * Math.min(3, def.visual.bobAmp) : 0;
  const rot = def?.visual.rotateByHeading && options?.heading !== undefined ? options.heading + Math.PI * 0.5 : 0;

  if (def ? def.visual.castShadow : kind === 'cloud') {
    drawBakedSprite(ctx, sprite, sx + shadow.dx * 0.7, sy + shadow.dy * 0.7, {
      rotation: rot,
      scale: scale * shadow.scale,
      alpha: shadow.alpha * alpha * 0.85,
      shadow: true,
    });
  }

  if (def?.visual.haloColor && def.role === 'pickup') {
    const r = 24 * scale;
    const g = ctx.createRadialGradient(sx, sy + bob, 2, sx, sy + bob, r);
    g.addColorStop(0, hexToRgba(def.visual.haloColor, 0.55 * alpha));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx - r, sy + bob - r, r * 2, r * 2);
  } else if (def?.role === 'hazard' && kind !== 'storm_cell') {
    const sameBandApprox = alpha >= 0.72;
    const warnR = (def.visual.basePx * 0.54) * scale;
    ctx.save();
    if (sameBandApprox) {
      ctx.fillStyle = hexToRgba('#FF4655', 0.1 * alpha);
      ctx.beginPath();
      ctx.arc(sx, sy + bob, warnR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = hexToRgba('#FF4655', (sameBandApprox ? 0.68 : 0.28) * alpha);
    ctx.lineWidth = sameBandApprox ? 1.8 : 1.2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(sx, sy + bob, warnR, time * 0.8, time * 0.8 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  drawBakedSprite(ctx, sprite, sx, sy + bob, { rotation: rot, scale, alpha });
}
