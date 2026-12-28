/**
 * Beijing aerial world entity pixel-art matrices, landmark crest badges,
 * procedural seeded cumulonimbus storm delegation, organic gust telegraphs,
 * and Nano Banana transparent PNG entity renderers.
 * Player aircraft rendering is modularized in `src/game/aircraftRenderer.ts`.
 */

import { getEntityDef } from '../data/entities';
import type { EntityType, HazardTelegraph, LandmarkCategory } from '../types';
import {
  drawEnhancedAircraft,
  type EnhancedAircraftDrawOpts,
  getBankedWingtipOffsets,
  resolveAircraftExhaust,
} from '../game/aircraftRenderer';
import { getTelegraphDef } from '../game/telegraphs';
import {
  getEntityShadowCanvas,
  getEntitySprite as getPngEntitySprite,
} from './imageSprites';
import { BEIJING_PALETTE, getShadowTransform, hexToRgba } from './palette';
import { type BakedSprite, type ColorMap, type PixelGrid, bakePixelGrid } from './spriteBakery';
import { drawProceduralStormCell } from './stormRenderer';

export {
  drawEnhancedAircraft,
  getBankedWingtipOffsets,
  resolveAircraftExhaust,
  type EnhancedAircraftDrawOpts,
};

export const WORLD_COLORS: ColorMap = {
  K: BEIJING_PALETTE.inkOutline,
  R: BEIJING_PALETTE.vermilion, r: BEIJING_PALETTE.vermilionLight, d: BEIJING_PALETTE.vermilionDark,
  G: BEIJING_PALETTE.imperialGold, g: BEIJING_PALETTE.imperialGoldLight, o: BEIJING_PALETTE.imperialGoldDark,
  J: BEIJING_PALETTE.jadeWater, j: BEIJING_PALETTE.jadeWaterLight, t: BEIJING_PALETTE.jadeWaterDark,
  W: BEIJING_PALETTE.cloudWhite, C: BEIJING_PALETTE.cloudCream, S: BEIJING_PALETTE.cloudShadow,
  B: BEIJING_PALETTE.lakeBlue, c: BEIJING_PALETTE.neonCbdCyan,
  P: BEIJING_PALETTE.pigeonWhite, p: BEIJING_PALETTE.pigeonGrey,
  H: BEIJING_PALETTE.hutongSlate, h: BEIJING_PALETTE.hutongDark,
  N: BEIJING_PALETTE.stormIndigo, L: BEIJING_PALETTE.lightningWhite,
  A: BEIJING_PALETTE.lanternAmber, V: BEIJING_PALETTE.willowGreen, v: BEIJING_PALETTE.willowLight,
  M: BEIJING_PALETTE.bambooWarm,
  U: '#8E44FF', u: '#DFB2FF',
};

const KITE_FRAMES: readonly PixelGrid[] = [
  ['......KKKK......', '....KKggggKK....', '..KKrrGKKGrrKK..', '.KrRRrGWWGrRRrK.', 'KrRRrJGGGGJrRRrK', 'KrRRjJrrrrJjRRrK', '.KKjJRRGGGRJjKK.', '...KKrRGGrrKK...', '....KrRggRrK....', '.....KrRRrK.....', '....KrK..KrK....', '...KgK....KgK...', '...KK......KK...', '....K......K....', '.....K......K...', '................'],
  ['......KKKK......', '....KKggggKK....', '..KKrrGKKGrrKK..', '.KrRRrGWWGrRRrK.', 'KrRRrJGGGGJrRRrK', 'KrRRjJrrrrJjRRrK', '.KKjJRRGGGRJjKK.', '...KKrRGGrrKK...', '....KrRggRrK....', '.....KrRRrK.....', '....KrK..KrK....', '....KgK..KgK....', '.....KK..KK.....', '...K......K.....', '..K......K......', '................'],
];
const BALLOON_FRAMES: readonly PixelGrid[] = [
  ['.....KKKKKK.....', '...KKrrggRRKK...', '..KrRRgGGgRRdK..', '.KrRrgGGGGgrRdK.', '.KrRrgGggGgrRdK.', 'KrRRrgGggGgrRRdK', 'KrRRrgGGGGgrRRdK', 'KrRRrGggggGRRRdK', 'KrRRrGGGGGGdRRdK', '.KrRRrGGGGdRRdK.', '.KrRRrGggGdRRdK.', '..KrRRrGGdRRdK..', '...KKrRGGdRKK...', '....KKoGGoKK....', '.....K.AA.K.....', '.....K....K.....', '.....KKKKKK.....', '.....KMMMMK.....', '.....KooooK.....', '......KKKK......'],
  ['.....KKKKKK.....', '...KKrrggRRKK...', '..KrRRgGGgRRdK..', '.KrRrgGGGGgrRdK.', '.KrRrgGggGgrRdK.', 'KrRRrgGggGgrRRdK', 'KrRRrgGGGGgrRRdK', 'KrRRrGggggGRRRdK', 'KrRRrGGGGGGdRRdK', '.KrRRrGGGGdRRdK.', '.KrRRrGggGdRRdK.', '..KrRRrGGdRRdK..', '...KKrRGGdRKK...', '....KKoGGoKK....', '.....K.gg.K.....', '.....K....K.....', '.....KKKKKK.....', '.....KMMMMK.....', '.....KooooK.....', '......KKKK......'],
];
const PIGEON_FRAMES: readonly PixelGrid[] = [
  ['.....KK.....', '....KPPK....', '.KK.KPK.KK..', 'KPPKKPPKKPPK', 'KPPPpPPpPPPK', '.KKKpPPpKKK.', '....KppK....', '....KHHK....', '...KpKKpK...', '...K....K...', '............', '............'],
  ['.....KK.....', '....KPPK....', '....KPPK....', '..KKKPPKKK..', '.KPPpPPpPPK.', 'KPPPpPPpPPPK', '.KK.KppK.KK.', '....KHHK....', '...KpKKpK...', '............', '............', '............'],
  ['.....KK.....', '....KPPK....', '....KPPK....', '....KPPK....', '..KKpPPpKK..', '.KPPpPPpPPK.', '.KKPpHHpPKK.', '..KKpKKpKK..', '...K....K...', '............', '............', '............'],
];
const TOKEN_FRAMES: readonly PixelGrid[] = [
  ['...KKKKKK...', '..KggggggK..', '.KgGWWWWGgK.', 'KgGWGGGGWGgK', 'KgGGgKKgGGgK', 'KgGGK..KGGgK', 'KgGGK..KGGgK', 'KgGGgKKgGGgK', 'KgGGoGGoGGgK', '.KoGGGGGGok.', '..KooooooK..', '...KKKKKK...'],
  ['....KKKK....', '...KggggK...', '..KgGWWGgK..', '..KgGGGGgK..', '..KgGKKGgK..', '..KgGK.KgK..', '..KgGK.KgK..', '..KgGKKGgK..', '..KgGooGgK..', '..KooGGoK...', '...KooooK...', '....KKKK....'],
  ['.....KK.....', '....KggK....', '....KgWK....', '....KgGK....', '....KgGK....', '....KgGK....', '....KgGK....', '....KgGK....', '....KGoK....', '....KooK....', '....KooK....', '.....KK.....'],
];
const PARCEL_FRAMES: readonly PixelGrid[] = [
  ['....KKKKKK....', '...KggggggK...', '..KgJJJJJJgK..', '.KgJjGGGGjjgK.', '.KgJJGggGJJgK.', 'KggJJGggGJJggK', 'KgGJJGGGGGJGgK', 'KgGJJJJJJJJGgK', '.KgJJJJJJJJgK.', '.KoJJtGGtJJoK.', '..KoJtGGtJoK..', '...KttttttK...', '....KKKKKK....', '..............'],
  ['....KKKKKK....', '...KWWWWWWK...', '..KgJJJJJJgK..', '.KgJjGGGGjjgK.', '.KgJJGWWGJJgK.', 'KggJJGWWGJJggK', 'KgGJJGGGGGJGgK', 'KgGJJJJJJJJGgK', '.KgJJJJJJJJgK.', '.KoJJtGGtJJoK.', '..KoJtGGtJoK..', '...KttttttK...', '....KKKKKK....', '..............'],
];
const STORM_FRAMES: readonly PixelGrid[] = [
  ['......KKKKKK........', '....KKHHHHHHKK......', '...KHHppppppHHK.....', '..KHppHHNNHHppHK....', '.KHpHNNNNNNNNHpHK...', 'KHpHNNhNNNNhNNHpHK..', 'KHNNNNhNNNNhNNNNHHK.', 'KHNNNNNNNNNNNNNNNHHK', 'KhhNNNNhNNhNNNNNNhhK', '.KhhNNNNNNNNNNNNhhK.', '..KKhhhhhhhhhhhhKK..', '....KKKKKKKKKKKK....', '.......KggK.........', '......KgGK..........', '.......K............', '....................'],
  ['......KKKKKK........', '....KKHHHHHHKK......', '...KHHppppppHHK.....', '..KHppHHLLHHppHK....', '.KHpHNNLLLLNNHpHK...', 'KHpHNNLLLLLLNNHpHK..', 'KHNNNNccLLccNNNNHHK.', 'KHNNNNNNLLNNNNNNNHHK', 'KhhNNNNLLLLNNNNNNhhK', '.KhhNNNLLLLNNNNNhhK.', '..KKhhccLLcchhhhKK..', '....KKKKLLKKKKKK....', '.......KLLK.........', '......KLLK..........', '.......KggK.........', '........KK..........'],
];
const CLOUD_FRAMES: readonly PixelGrid[] = [
  ['......KKKKKK........', '....KKWWWWWWKK......', '...KWWWWWWWWWWK.....', '.KKWWWWWWWWWWWWKK...', 'KWWWWWWWWWWWWWWWWK..', 'KWWWWWWWWWWWWWWCCCK.', 'KWWWWWWWWWWWWWCCCCCK', 'KWWCCCCCCCCCCCCCSSSK', '.KCCCCCCCCCCSSSSSSK.', '..KKSSSSSSSSSSSSKK..', '....KKKKKKKKKKKK....', '....................'],
  ['........KKKKKK......', '......KKWWWWWWKK....', '....KKWWWWWWWWWWK...', '..KKWWWWWWWWWWWWWKK.', '.KWWWWWWWWWWWWWWWWWK', 'KWWWWWWWWWWWWWWCCCCK', 'KWWWCCCCCCCCCCCCSSSK', '.KCCCCCCCCCCSSSSSSK.', '..KKKSSSSSSSSSSKKK..', '.....KKKKKKKKKK.....', '....................', '....................'],
];
const SKY_RING_FRAMES: readonly PixelGrid[] = [
  ['....KKKKKKKK....', '..KKggggggggKK..', '.KgGccWWWWccGgK.', '.KgcKKggggKKcgK.', 'KgGK........KGgK', 'KgK..........KgK', 'KgcK........KcgK', 'KgWK........KWgK', 'KgWK........KWgK', 'KgcK........KcgK', 'KgK..........KgK', 'KgGK........KGgK', '.KgoKKggggKKogK.', '.KoGccGGGGccGoK.', '..KKooooooooKK..', '....KKKKKKKK....'],
  ['....KKKKKKKK....', '..KKccccccccKK..', '.KcWggWWWWggWcK.', '.KcgKKccccKKgcK.', 'KcWK........KWcK', 'KcK..........KcK', 'KcgK........KgcK', 'KcgK........KgcK', 'KcgK........KgcK', 'KcgK........KgcK', 'KcK..........KcK', 'KcGK........KGcK', '.KcgKKccccKKgcK.', '.KgWggGGGGggWgK.', '..KKggggggggKK..', '....KKKKKKKK....'],
];
const LANTERN_FRAMES: readonly PixelGrid[] = [
  ['.....KKKK.....', '....KggggK....', '...KooooooK...', '..KKrrRRrrKK..', '.KrRRgAAgRRdK.', 'KrRRgAAAAgRRdK', 'KrRRgAWWAgRRdK', 'KrRRgAWWAgRRdK', 'KrRRgAAAAgRRdK', '.KrRRgAAgRRdK.', '..KKrrRRrrKK..', '...KooooooK...', '....KggggK....', '.....KggK.....', '....KrrK......', '.....KK.......'],
  ['.....KKKK.....', '....KggggK....', '...KooooooK...', '..KKrrRRrrKK..', '.KrRRgWWgRRdK.', 'KrRRgAWWAgRRdK', 'KrRRgWWWWgRRdK', 'KrRRgWWWWgRRdK', 'KrRRgAWWAgRRdK', '.KrRRgWWgRRdK.', '..KKrrRRrrKK..', '...KooooooK...', '....KggggK....', '.....KggK.....', '......KrrK....', '.......KK.....'],
];
const SKILL_ORB_FRAMES: readonly PixelGrid[] = [
  ['......KKKK......', '....KKggggKK....', '...KgGuuuuGgK...', '..KgUuWWWWuUgK..', '.KgUuWccccWuUgK.', '.KguWcWWWWcWugK.', 'KgUuWcWggWcWuUgK', 'KgUWcWgWWgWcWUgK', 'KgUWcWgWWgWcWUgK', 'KgUuWcWggWcWuUgK', '.KguWcWWWWcWugK.', '.KgUuWccccWuUgK.', '..KgUuUUUUuUgK..', '...KgGooooGgK...', '....KKggggKK....', '......KKKK......'],
  ['......KKKK......', '....KKccccKK....', '...KcWggggWcK...', '..KcguWWWWugcK..', '.KcgUWuuuuWUgck.', '.KguWugggguWugK.', 'KgUuWugWWguWuUgK', 'KgUWugWWWWguWUgK', 'KgUWugWWWWguWUgK', 'KgUuWugWWguWuUgK', '.KguWugggguWugK.', '.KcgUWuuuuWUgcK.', '..KcguUUUUugcK..', '...KcGggggGcK...', '....KKooooKK....', '......KKKK......'],
];

const BADGE_GRIDS: Record<LandmarkCategory | 'water', PixelGrid> = {
  imperial: ['.....KK.....', '...KKggKK...', '.KKggGGggKK.', 'KggggGGggggK', '.KKoGGGGooK.', '..KRrRRrRK..', '..KRRRRRRK..', '..KRdGGdRK..', '..KRRRRRRK..', '.KKCCCCCCKK.', '.KKKKKKKKKK.', '............'],
  water: ['...KKKKKK...', '..KjjjjjjK..', '.KjJJWWJJjK.', 'KjJWWJJWWJjK', 'KjJJJJJJJJjK', 'KjJttJJttJjK', 'KtJJJJJJJJtK', '.KttJJJJttK.', '..KttttttK..', '...KKKKKK...', '............', '............'],
  skyline: ['....KKKK....', '...KccccK...', '...KcBBcK...', '..KKcBBcKK..', '..KcBBBBcK..', '..KcBccBcK..', '..KcBBBBcK..', '..KcBccBcK..', '..KBBBBBBK..', '.KKHHHHHHKK.', '.KKKKKKKKKK.', '............'],
  park: ['....KKKK....', '...KvvvvK...', '..KvvVVvvK..', '.KvvVVVVvvK.', '.KvVVVVVVvK.', '..KVVVVVVK..', '...KKVVKK...', '....KMMK....', '....KooK....', '...KooooK...', '...KKKKKK...', '............'],
  culture: ['...KKKKKK...', '..KggggggK..', '.KgGWWWWGgK.', 'KgGWrrrrWGgK', 'KgGrRRRRrGgK', 'KgGrRggRrGgK', 'KgGrRRRRrGgK', '.KgGrrrrGgK.', '..KoGGGGok..', '...KKKKKK...', '............', '............'],
  transit: ['.....KK.....', '....KccK....', '....KWWK....', '..KKWWWWKK..', 'KKWWWWWWWWKK', 'KcccWWWWcccK', '..KKWWWWKK..', '....KWWK....', '...KWWWWK...', '..KKK..KKK..', '............', '............'],
  horizon: ['....KKKK....', '..KKggggKK..', '.KgGWWWWGgK.', 'KgGWggGWGgK.', 'KgGvvvvvGGgK', 'KgvvVVVVvvgK', 'KvvVVVVVVvvK', '.KVVVVVVVVK.', '..KooooooK..', '...KKKKKK...', '............', '............'],
};

export type WorldSpriteKind =
  | 'sky_ring' | 'wind_token' | 'golden_lantern' | 'skill_orb' | 'kite'
  | 'balloon' | 'pigeon_flock' | 'storm_cell' | 'delivery_beacon' | 'cloud';

const WORLD_GRID_MAP: Record<WorldSpriteKind, readonly PixelGrid[]> = {
  sky_ring: SKY_RING_FRAMES, wind_token: TOKEN_FRAMES, golden_lantern: LANTERN_FRAMES,
  skill_orb: SKILL_ORB_FRAMES, kite: KITE_FRAMES, balloon: BALLOON_FRAMES,
  pigeon_flock: PIGEON_FRAMES, storm_cell: STORM_FRAMES, delivery_beacon: PARCEL_FRAMES, cloud: CLOUD_FRAMES,
};

export function getWorldSprite(kind: WorldSpriteKind, frame = 0, pixelSize = 2): BakedSprite | null {
  const frames = WORLD_GRID_MAP[kind];
  const idx = ((Math.floor(frame) % frames.length) + frames.length) % frames.length;
  return bakePixelGrid(`world:${kind}:${idx}:${pixelSize}`, frames[idx], WORLD_COLORS, pixelSize);
}

export function getLandmarkBadgeSprite(category: LandmarkCategory | string, pixelSize = 2): BakedSprite | null {
  const alias = category === 'historic' ? 'imperial' : category === 'business' ? 'skyline' : category === 'landmark' ? 'culture' : category;
  const key = (alias in BADGE_GRIDS ? alias : 'culture') as LandmarkCategory | 'water';
  return bakePixelGrid(`badge:${key}:${pixelSize}`, BADGE_GRIDS[key], WORLD_COLORS, pixelSize);
}

export interface EnhancedEntityDrawOpts {
  scale: number;
  heading?: number;
  altitude01: number;
  sameBand: boolean;
  alpha: number;
  /** Stable random seed for procedural multi-lobed storm cells. */
  seed?: number;
  /** Optional world-scaled screen radius (used for storm cells). */
  radiusPx?: number;
  /** Highlights outer-Beijing Golden Sky Caches with a shimmering treasure halo. */
  isSkyCache?: boolean;
  fallbackDraw: () => void;
}

/**
 * Renders world entities:
 * - `storm_cell`: procedurally seeded cumulonimbus storm formations (never identical blobs!)
 * - Other entities: Nano Banana transparent PNGs layered with glow halos & altitude cues.
 */
export function drawEnhancedWorldEntity(
  ctx: CanvasRenderingContext2D,
  entityType: EntityType | string,
  sx: number,
  sy: number,
  time: number,
  opts: EnhancedEntityDrawOpts,
): void {
  const def = getEntityDef(entityType, opts.isSkyCache);
  const vis = def.visual;

  if (vis.customRender === 'storm_cell') {
    drawProceduralStormCell(ctx, {
      sx,
      sy,
      radiusPx: opts.radiusPx ?? 46 * opts.scale,
      time,
      seed: opts.seed ?? 42,
      altitude01: opts.altitude01,
      alpha: opts.alpha,
      sameBand: opts.sameBand,
    });
    return;
  }

  if (vis.customRender === 'skill_orb') {
    drawSkillOrbEntity(ctx, sx, sy, time, opts, vis.basePx);
    return;
  }

  const png = getPngEntitySprite(vis.spriteKey ?? entityType);
  if (!png) { opts.fallbackDraw(); return; }

  const shadowCanvas = vis.castShadow ? getEntityShadowCanvas(vis.spriteKey ?? entityType) : null;
  const pulse = 0.5 + 0.5 * Math.sin(time * 4.5 + sx * 0.02);
  const bob = vis.bobAmp > 0 ? Math.sin(time * vis.bobFreq + sx * 0.02) * vis.bobAmp : 0;
  const drawSize = vis.basePx * opts.scale;
  const y = sy + bob;
  const isCache = def.type === 'sky_cache' || Boolean(opts.isSkyCache);

  ctx.save();
  ctx.globalAlpha = opts.alpha;

  // 1. Cast ground shadow for elevated hazards & lanterns
  if (shadowCanvas) {
    const sh = getShadowTransform(opts.altitude01, opts.scale);
    ctx.save();
    ctx.globalAlpha = sh.alpha * opts.alpha * 0.82;
    ctx.drawImage(
      shadowCanvas,
      sx + sh.dx * 0.72 - drawSize * sh.scale * 0.5,
      y + sh.dy * 0.72 - drawSize * sh.scale * 0.5,
      drawSize * sh.scale,
      drawSize * sh.scale
    );
    ctx.restore();
  }

  // 2. Animated glow halo & entity-specific beacon layer
  if (vis.haloColor) {
    if (def.type === 'sky_ring' || def.type === 'slalom_gate') {
      const isSlalom = def.type === 'slalom_gate';
      const r = drawSize * (0.62 + pulse * 0.08);
      const g = ctx.createRadialGradient(sx, y, r * 0.2, sx, y, r * 1.15);
      g.addColorStop(0, hexToRgba(vis.haloColor, 0.06));
      g.addColorStop(0.65, hexToRgba(vis.haloColor, (isSlalom ? 0.42 : 0.28) * opts.alpha));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(sx, y, r * 1.15, 0, Math.PI * 2); ctx.fill();
      if (isSlalom) {
        ctx.strokeStyle = hexToRgba(vis.haloColor, 0.85); ctx.lineWidth = 2.4;
        ctx.setLineDash([7, 5]); ctx.beginPath(); ctx.arc(sx, y, r * 0.96, -time * 3.2, -time * 3.2 + Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
    } else {
      const r = drawSize * ((isCache ? 1.18 : 0.78) + pulse * 0.16);
      const g = ctx.createRadialGradient(sx, y, 2, sx, y, r);
      g.addColorStop(0, hexToRgba(vis.haloColor, (isCache ? 0.78 : 0.58) * opts.alpha));
      if (isCache) g.addColorStop(0.55, hexToRgba('#C084FC', 0.34 * opts.alpha));
      g.addColorStop(1, 'rgba(255,174,52,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(sx, y, r, 0, Math.PI * 2); ctx.fill();
      if (isCache) {
        ctx.save();
        ctx.translate(sx, y);
        ctx.rotate(time * vis.spinRate);
        const dr = drawSize * 0.64;
        ctx.strokeStyle = hexToRgba('#F5C451', 0.85 * opts.alpha);
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(0, -dr); ctx.lineTo(dr * 0.82, 0); ctx.lineTo(0, dr); ctx.lineTo(-dr * 0.82, 0);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // 2b. Subtle crimson dashed warning ring for ambient hazards (kite / balloon / pigeon_flock)
  if (def.role === 'hazard') {
    const warnR = drawSize * (0.54 + pulse * 0.05);
    ctx.save();
    if (opts.sameBand) {
      ctx.fillStyle = hexToRgba('#FF4655', 0.1 * opts.alpha);
      ctx.beginPath();
      ctx.arc(sx, y, warnR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = hexToRgba('#FF4655', (opts.sameBand ? 0.68 : 0.28) * opts.alpha);
    ctx.lineWidth = opts.sameBand ? 1.8 : 1.2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(sx, y, warnR, time * 0.8, time * 0.8 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 3. Draw crisp Nano Banana transparent PNG
  ctx.save();
  ctx.translate(sx, y);
  if (vis.spinRate > 0 && !isCache) ctx.rotate(time * vis.spinRate);
  else if (def.type === 'kite' && opts.heading !== undefined) ctx.rotate(Math.sin(time * 4 + sx) * 0.18);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(png, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
  ctx.restore();

  // 4. Subtle altitude mismatch cue ring when entity is in a different flight band
  if (!opts.sameBand && def.role === 'pickup' && def.capabilities.altStrict) {
    ctx.strokeStyle = hexToRgba('#FFFFFF', 0.32); ctx.lineWidth = 1.4; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.arc(sx, y, drawSize * 0.54, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.restore();
}

/** Draws telegraphed hazards via `TELEGRAPH_REGISTRY`. */
export function drawHazardTelegraph(
  ctx: CanvasRenderingContext2D,
  telegraph: HazardTelegraph,
  w2s: (wx: number, wy: number) => { x: number; y: number },
  zoom: number,
  time: number,
): void {
  getTelegraphDef(telegraph.kind).render(ctx, telegraph, w2s, zoom, time);
}

/** High-contrast celestial jade-violet skill orb renderer (distinct from rings & crates). */
function drawSkillOrbEntity(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  time: number,
  opts: EnhancedEntityDrawOpts,
  basePx: number
): void {
  const pulse = 0.5 + 0.5 * Math.sin(time * 4.8 + sx * 0.03);
  const bob = Math.sin(time * 3.0 + sx * 0.02) * 5;
  const drawSize = basePx * opts.scale;
  const y = sy + bob;
  const r = drawSize * (0.72 + pulse * 0.12);

  ctx.save();
  ctx.globalAlpha = opts.alpha;

  // Soft ground shadow
  const sh = getShadowTransform(opts.altitude01, opts.scale);
  ctx.fillStyle = hexToRgba('#1A1028', sh.alpha * opts.alpha * 0.55);
  ctx.beginPath();
  ctx.ellipse(sx + sh.dx * 0.7, y + sh.dy * 0.7, drawSize * 0.28 * sh.scale, drawSize * 0.16 * sh.scale, 0, 0, Math.PI * 2);
  ctx.fill();

  // Outer violet-gold radial aura
  const glow = ctx.createRadialGradient(sx, y, r * 0.12, sx, y, r * 1.45);
  glow.addColorStop(0, hexToRgba('#FFF4CC', 0.85 * opts.alpha));
  glow.addColorStop(0.38, hexToRgba('#C084FC', 0.52 * opts.alpha));
  glow.addColorStop(0.75, hexToRgba('#38E8D8', 0.18 * opts.alpha));
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(sx, y, r * 1.45, 0, Math.PI * 2);
  ctx.fill();

  // Rotating Bagua-inspired golden diamond frame + 4 orbiting jade sparks
  ctx.save();
  ctx.translate(sx, y);
  ctx.rotate(time * 1.5);
  const dr = drawSize * (0.58 + pulse * 0.05);
  ctx.strokeStyle = hexToRgba('#F5C451', 0.92 * opts.alpha);
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(0, -dr); ctx.lineTo(dr, 0); ctx.lineTo(0, dr); ctx.lineTo(-dr, 0);
  ctx.closePath();
  ctx.stroke();

  ctx.rotate(-time * 2.8);
  ctx.strokeStyle = hexToRgba('#D89CFF', 0.72 * opts.alpha);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -dr * 0.82); ctx.lineTo(dr * 0.82, 0); ctx.lineTo(0, dr * 0.82); ctx.lineTo(-dr * 0.82, 0);
  ctx.closePath();
  ctx.stroke();

  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    ctx.fillStyle = i % 2 === 0 ? '#68E4CD' : '#FFE08A';
    ctx.beginPath();
    ctx.arc(Math.cos(a) * dr * 0.92, Math.sin(a) * dr * 0.92, 2.4 * opts.scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Central crisp pixel-art celestial orb
  const sprite = getWorldSprite('skill_orb', Math.floor(time * 5), 2);
  if (sprite) {
    ctx.imageSmoothingEnabled = false;
    const spSize = drawSize * 0.72;
    ctx.drawImage(sprite.canvas, sx - spSize * 0.5, y - spSize * 0.5, spSize, spSize);
  }
  ctx.restore();
}
