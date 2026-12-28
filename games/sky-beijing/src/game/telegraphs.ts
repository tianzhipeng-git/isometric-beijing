/**
 * Data-driven Telegraph Registry for Sky Beijing.
 * Centralizes creation, trigger resolution, continuous force sampling, and rendering
 * for timed area hazards (`lightning_strike`, `crosswind_gust`, and future telegraphs).
 */

import { hexToRgba } from '../art/palette';
import { drawOrganicGustFront } from '../art/windStreamRenderer';
import type {
  AltitudeTier,
  HazardTelegraph,
  HazardTelegraphKind,
  SoundEventId,
  StuntId,
  VfxEvent,
  WorldCoord,
} from '../types';
import type { TelegraphScheduleEntry } from '../data/entities';

export interface TelegraphCreateParams {
  nextId: () => number;
  rng: () => number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  clampBounds: (x: number, y: number) => WorldCoord;
}

export interface TelegraphTriggerContext {
  playerX: number;
  playerY: number;
  playerInvuln: boolean;
  playerPhasedOrRam: boolean;
}

export interface TelegraphTriggerResult {
  lightningFlash?: number;
  hitPlayer: boolean;
  nearMissPlayer: boolean;
  damageLabel?: string;
  nearMissStuntId?: StuntId;
  soundEvent?: SoundEventId;
  trauma?: number;
  vfxEvent?: VfxEvent;
}

export interface TelegraphForceParams {
  playerX: number;
  playerY: number;
  playerAltTier: AltitudeTier;
  threatLevel: number;
}

export interface TelegraphDef {
  kind: HazardTelegraphKind;
  labelZh: string;
  warnText?: string;
  warnColor?: string;
  warnSoundEvent?: SoundEventId;
  create: (params: TelegraphCreateParams) => HazardTelegraph;
  onTrigger?: (t: HazardTelegraph, ctx: TelegraphTriggerContext) => TelegraphTriggerResult;
  sampleForce?: (t: HazardTelegraph, params: TelegraphForceParams) => { x: number; y: number };
  render: (
    ctx: CanvasRenderingContext2D,
    t: HazardTelegraph,
    w2s: (wx: number, wy: number) => { x: number; y: number },
    zoom: number,
    time: number
  ) => void;
}

function renderLightningTelegraph(
  ctx: CanvasRenderingContext2D,
  telegraph: HazardTelegraph,
  w2s: (wx: number, wy: number) => { x: number; y: number },
  zoom: number,
  time: number
): void {
  const scr = w2s(telegraph.x, telegraph.y);
  ctx.save();
  ctx.translate(scr.x, scr.y);
  const r = Math.max(20, telegraph.radius * zoom);

  if (!telegraph.triggered) {
    const charge = Math.max(0, Math.min(1, telegraph.charge01));
    const pulse = 0.5 + 0.5 * Math.sin(time * (10 + charge * 18));
    const g = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r);
    g.addColorStop(0, hexToRgba('#FF4D3A', 0.08 + charge * 0.24));
    g.addColorStop(0.75, hexToRgba('#FF4D3A', 0.2 + pulse * 0.14));
    g.addColorStop(1, 'rgba(255,77,58,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = hexToRgba('#38E8D8', 0.18 + charge * 0.28);
    ctx.beginPath();
    ctx.arc(0, 0, r * charge, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = hexToRgba(charge > 0.72 ? '#FFFFFF' : '#FF5A36', 0.9);
    ctx.lineWidth = 2.6 + pulse * 1.4;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, r, time * 2.6, time * 2.6 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#FFE08A';
    ctx.beginPath();
    ctx.moveTo(2, -11);
    ctx.lineTo(-6, 1);
    ctx.lineTo(0, 1);
    ctx.lineTo(-3, 12);
    ctx.lineTo(6, -1);
    ctx.lineTo(0, -1);
    ctx.closePath();
    ctx.fill();
  } else {
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, r);
    glow.addColorStop(0, 'rgba(242,250,255,0.82)');
    glow.addColorStop(0.5, 'rgba(60,232,245,0.38)');
    glow.addColorStop(1, 'rgba(43,53,83,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export const TELEGRAPH_REGISTRY: Record<HazardTelegraphKind, TelegraphDef> = {
  lightning_strike: {
    kind: 'lightning_strike',
    labelZh: '雷击落点',
    warnText: '雷击预警!',
    warnColor: '#FF5A36',
    warnSoundEvent: 'lightning_warn',
    create: ({ nextId, rng, x, y, vx, vy, clampBounds }) => {
      const leadSec = 1.15 + rng() * 0.45;
      const pt = clampBounds(
        x + vx * leadSec + (rng() - 0.5) * 44,
        y + vy * leadSec + (rng() - 0.5) * 44
      );
      return {
        id: nextId(),
        kind: 'lightning_strike',
        x: pt.x,
        y: pt.y,
        radius: 62,
        warnDuration: 2.0,
        warnRemaining: 2.0,
        activeRemaining: 0.45,
        charge01: 0,
        triggered: false,
      };
    },
    onTrigger: (t, ctx) => {
      const dist = Math.hypot(ctx.playerX - t.x, ctx.playerY - t.y);
      const hitPlayer = dist <= t.radius && !ctx.playerPhasedOrRam && !ctx.playerInvuln;
      const nearMissPlayer = dist > t.radius && dist <= t.radius + 54;
      return {
        lightningFlash: 0.85,
        hitPlayer,
        nearMissPlayer,
        damageLabel: '雷霆直击!',
        nearMissStuntId: 'lightning_dodge',
        soundEvent: 'thunder',
        trauma: 0.42,
        vfxEvent: {
          kind: 'lightning_bolt',
          x: t.x,
          y: t.y,
          radius: t.radius,
          color: '#8AEBFF',
          intensity: 1.2,
        },
      };
    },
    render: renderLightningTelegraph,
  },

  crosswind_gust: {
    kind: 'crosswind_gust',
    labelZh: '强侧风带',
    create: ({ nextId, rng, x, y, heading, clampBounds }) => {
      const sideSign = rng() < 0.5 ? 1 : -1;
      const gustAngle = heading + sideSign * (Math.PI * 0.5 + (rng() - 0.5) * 0.35);
      const pt = clampBounds(x + Math.cos(heading) * 165, y + Math.sin(heading) * 165);
      return {
        id: nextId(),
        kind: 'crosswind_gust',
        x: pt.x,
        y: pt.y,
        radius: 105,
        angleRad: gustAngle,
        lengthPx: 440,
        warnDuration: 1.4,
        warnRemaining: 1.4,
        activeRemaining: 4.2,
        charge01: 0,
        triggered: false,
      };
    },
    sampleForce: (t, { playerX, playerY, playerAltTier, threatLevel }) => {
      if (
        playerAltTier === 'stratosphere' ||
        t.angleRad === undefined ||
        t.lengthPx === undefined
      ) {
        return { x: 0, y: 0 };
      }
      const dx = playerX - t.x;
      const dy = playerY - t.y;
      const cos = Math.cos(t.angleRad);
      const sin = Math.sin(t.angleRad);
      const along = dx * cos + dy * sin;
      const across = Math.abs(-dx * sin + dy * cos);
      if (Math.abs(along) <= t.lengthPx * 0.5 && across <= t.radius) {
        const gustMag = 56 * Math.max(1, threatLevel);
        return { x: cos * gustMag, y: sin * gustMag };
      }
      return { x: 0, y: 0 };
    },
    render: (ctx, t, w2s, zoom, time) => {
      const scr = w2s(t.x, t.y);
      drawOrganicGustFront(
        ctx,
        scr.x,
        scr.y,
        t.angleRad ?? 0,
        Math.max(90, (t.lengthPx ?? 240) * zoom),
        Math.max(18, t.radius * zoom),
        t.charge01,
        t.triggered,
        time
      );
    },
  },
};

export function getTelegraphDef(kind: HazardTelegraphKind): TelegraphDef {
  return TELEGRAPH_REGISTRY[kind];
}

export interface TelegraphSpawnEvent {
  kind: 'lightning_warn' | 'vfx';
  x: number;
  y: number;
  soundEvent?: SoundEventId;
  text: string;
  color?: string;
}

/** Advances scheduled telegraph timers and appends newly spawned telegraphs via `TELEGRAPH_REGISTRY`. */
export function stepTelegraphSchedule(
  step: number,
  durationSec: number,
  schedule: readonly TelegraphScheduleEntry[],
  timers: Map<HazardTelegraphKind, number>,
  telegraphs: HazardTelegraph[],
  params: TelegraphCreateParams
): TelegraphSpawnEvent[] {
  const out: TelegraphSpawnEvent[] = [];
  for (const entry of schedule) {
    if (entry.intervalSec <= 0) continue;
    if (entry.minDurationSec !== undefined && durationSec < entry.minDurationSec) continue;
    const cur = timers.get(entry.kind) ?? (entry.kind === 'lightning_strike' ? 6 : 11);
    const next = cur - step;
    if (next > 0) {
      timers.set(entry.kind, next);
      continue;
    }
    timers.set(entry.kind, entry.intervalSec * (0.85 + params.rng() * 0.3));
    const def = getTelegraphDef(entry.kind);
    const t = def.create(params);
    telegraphs.push(t);
    if (def.warnText) {
      out.push({
        kind: entry.kind === 'lightning_strike' ? 'lightning_warn' : 'vfx',
        x: t.x,
        y: t.y,
        soundEvent: def.warnSoundEvent,
        text: def.warnText,
        color: def.warnColor,
      });
    }
  }
  return out;
}
