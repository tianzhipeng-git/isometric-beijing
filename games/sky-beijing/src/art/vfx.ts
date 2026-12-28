/**
 * High-juice Canvas2D Visual Effects (VFX) system for Sky Beijing.
 * Renders aircraft-colored wingtip contrails, bursts, lightning bolts, chain-zap arcs,
 * magnet tether beams, sonic afterimages, thermal spirals, wind tunnels, and radial speedlines.
 */

import { getActiveQualityProfile } from '../engine/mobileProfile';
import { getSkillSpec } from '../game/skills/registry';
import type { ActiveSkillId, AircraftId, BurstPreset, VfxEvent } from '../types';
import { BEIJING_PALETTE, type SkyAtmosphereProfile, hexToRgba } from './palette';
import { BURST_COLORS, drawJaggedArc, drawRadialRim } from './vfxHelpers';
import { drawAltitudeBreakthroughOverlay, drawSnowWeatherOverlay } from './weatherVfx';
import { drawOrganicWindCorridor } from './windStreamRenderer';

export type { BurstPreset };

interface Particle {
  x: number; y: number; vx: number; vy: number;
  size: number; color: string; alpha: number; age: number; ttl: number;
  drag: number; shape: 'pixel' | 'feather' | 'spark' | 'streak'; rot: number; vrot: number;
}
interface TrailNode { x: number; y: number; width: number; color: string; age: number; ttl: number; }
interface Shockwave {
  x: number; y: number; radius: number; maxRadius: number; minScreenRadius?: number;
  color: string; lineWidth: number; age: number; ttl: number; style: 'ring' | 'seal' | 'mach';
}
interface EnergyArc {
  x1: number; y1: number; x2: number; y2: number;
  color: string; coreColor: string; width: number;
  kind: 'bolt' | 'chain' | 'tether'; seed: number; age: number; ttl: number;
}
interface AfterimageGhost {
  x: number; y: number; heading: number; color: string;
  aircraftId?: AircraftId; scale: number; age: number; ttl: number;
}
interface FloatingPopup {
  x: number; y: number; vy: number; text: string; subtext?: string;
  color: string; scale: number; age: number; ttl: number; screenOffsetY: number;
}

export interface ScreenFxState {
  speed01: number; altitude01: number; boosting: boolean; skimmingWater: boolean;
  damageFlash: number; lightningFlash: number; combo: number; time: number;
  profile: SkyAtmosphereProfile; inWindCorridor?: boolean; machFactor?: number;
  feverActive?: boolean; activeSkill?: ActiveSkillId | null; activeSkillRimColor?: string;
  suppressSpeedlines?: boolean;
  windX?: number; windY?: number; camX?: number; camY?: number; powerDiveIntensity?: number;
}

export interface WorldToScreenFn {
  (wx: number, wy: number): { x: number; y: number };
}

const MAX_TRAIL_NODES = 48;
const MAX_ARCS = 36;
const MAX_GHOSTS = 18;

export class VfxSystem {
  private particles: Particle[] = [];
  private trails = new Map<string, TrailNode[]>();
  private shockwaves: Shockwave[] = [];
  private arcs: EnergyArc[] = [];
  private ghosts: AfterimageGhost[] = [];
  private popups: FloatingPopup[] = [];
  private viewportW = 1280;
  private viewportH = 720;

  setViewport(w: number, h: number): void {
    this.viewportW = Math.max(1, w);
    this.viewportH = Math.max(1, h);
  }

  private get maxParticles(): number {
    return getActiveQualityProfile().maxParticles;
  }

  clear(): void {
    this.particles.length = 0; this.trails.clear(); this.shockwaves.length = 0;
    this.arcs.length = 0; this.ghosts.length = 0; this.popups.length = 0;
  }

  addTrailPoint(trailId: string, wx: number, wy: number, width: number, color: string, ttl = 0.62): void {
    let list = this.trails.get(trailId);
    if (!list) { list = []; this.trails.set(trailId, list); }
    const last = list[list.length - 1];
    if (last && (wx - last.x) ** 2 + (wy - last.y) ** 2 < 0.04) return;
    list.push({ x: wx, y: wy, width, color, age: 0, ttl });
    if (list.length > MAX_TRAIL_NODES) list.shift();
  }

  breakTrail(trailId: string): void { this.trails.delete(trailId); }

  spawnWaterSkim(wx: number, wy: number, vx: number, vy: number, supercharged = false): void {
    const speed = Math.hypot(vx, vy) || 1;
    const nx = -vy / speed; const ny = vx / speed;
    if (Math.random() < (supercharged ? 0.72 : 0.52)) {
      this.spawnShockwave(wx, wy, (supercharged ? 15 : 11) + Math.random() * 6, BEIJING_PALETTE.jadeWaterLight, supercharged ? 2.4 : 2, 0.55);
    }
    const countPerSide = supercharged ? 2 : 1;
    for (let side = -1; side <= 1; side += 2) {
      for (let k = 0; k < countPerSide; k++) {
        if (this.particles.length >= this.maxParticles) break;
        const spread = (supercharged ? 14 : 10) + Math.random() * 18;
        this.particles.push({
          x: wx + nx * side * 1.4, y: wy + ny * side * 1.4,
          vx: -vx * 0.26 + nx * side * spread, vy: -vy * 0.26 + ny * side * spread,
          size: (supercharged ? 2.8 : 2.4) + Math.random() * 2.4,
          color: Math.random() < 0.55 ? '#EEFFFD' : BEIJING_PALETTE.jadeWaterLight,
          alpha: 0.94, age: 0, ttl: 0.36 + Math.random() * 0.24,
          drag: 0.92, shape: k === 1 ? 'streak' : 'pixel', rot: Math.atan2(-vy, -vx), vrot: 0,
        });
      }
    }
  }

  /** Emits golden-amber rooftop-graze sparks when skimming at ultra_low altitude. */
  spawnRooftopGrazeSparks(wx: number, wy: number, vx: number, vy: number): void {
    if (Math.random() > 0.45 || this.particles.length >= this.maxParticles) return;
    const speed = Math.hypot(vx, vy) || 1;
    const nx = -vy / speed; const ny = vx / speed;
    const side = Math.random() < 0.5 ? -1 : 1;
    this.particles.push({
      x: wx + nx * side * 2.2, y: wy + ny * side * 2.2,
      vx: -vx * 0.35 + nx * side * (8 + Math.random() * 14),
      vy: -vy * 0.35 + ny * side * (8 + Math.random() * 14),
      size: 2.8 + Math.random() * 2,
      color: Math.random() < 0.5 ? '#FFE48A' : '#FF8A42',
      alpha: 0.9, age: 0, ttl: 0.26 + Math.random() * 0.18,
      drag: 0.91, shape: 'spark', rot: Math.random() * Math.PI, vrot: 6,
    });
  }

  spawnBurst(wx: number, wy: number, preset: BurstPreset, count = 16, speedScale = 26): void {
    const colors = BURST_COLORS[preset];
    const shape: Particle['shape'] =
      preset === 'feathers' ? 'feather'
        : preset === 'spark' || preset === 'flame' ? 'spark'
          : preset === 'cyan' || preset === 'storm' ? 'streak' : 'pixel';
    const limit = this.maxParticles;
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= limit) this.particles.shift();
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const spd = speedScale * (0.35 + Math.random() * 0.95);
      this.particles.push({
        x: wx, y: wy, vx: Math.cos(angle) * spd, vy: Math.sin(angle) * spd,
        size: shape === 'feather' ? 4.5 : shape === 'streak' ? 5.5 : 2.6 + Math.random() * 3.2,
        color: colors[i % colors.length], alpha: 1, age: 0,
        ttl: 0.42 + Math.random() * 0.4, drag: shape === 'feather' ? 0.9 : 0.94,
        shape, rot: angle, vrot: shape === 'streak' ? 0 : (Math.random() - 0.5) * 9,
      });
    }
  }

  spawnShockwave(
    wx: number, wy: number, maxRadius = 24,
    color: string = BEIJING_PALETTE.imperialGoldLight, lineWidth = 3, ttl = 0.45,
    style: 'ring' | 'seal' | 'mach' = 'ring', minScreenRadius?: number,
  ): void {
    this.shockwaves.push({
      x: wx, y: wy, radius: 2, maxRadius, minScreenRadius, color, lineWidth, age: 0, ttl, style,
    });
  }

  spawnLightningBolt(wx: number, wy: number, radius = 34): void {
    this.pushArc({
      x1: wx + (Math.random() - 0.5) * 28, y1: wy - 220, x2: wx, y2: wy,
      color: '#5CEBFF', coreColor: '#FFFFFF', width: 4.5, kind: 'bolt',
      seed: Math.random() * 100, age: 0, ttl: 0.34,
    });
    this.spawnShockwave(wx, wy, radius, '#A8F8FF', 3.5, 0.42);
    this.spawnBurst(wx, wy, 'storm', 20, 44);
  }

  spawnChainZap(x1: number, y1: number, x2: number, y2: number, color = '#F3C75E'): void {
    this.pushArc({ x1, y1, x2, y2, color, coreColor: '#FFFFFF', width: 2.8, kind: 'chain', seed: Math.random() * 100, age: 0, ttl: 0.24 });
    this.spawnBurst(x2, y2, 'spark', 8, 22);
  }

  spawnMagnetTether(x1: number, y1: number, x2: number, y2: number, color = '#F3C75E'): void {
    this.pushArc({ x1, y1, x2, y2, color, coreColor: '#FFF7D6', width: 2, kind: 'tether', seed: Math.random() * 100, age: 0, ttl: 0.14 });
  }

  spawnAfterimage(wx: number, wy: number, heading: number, color: string, aircraftId?: AircraftId, scale = 1.15, ttl = 0.32): void {
    if (this.ghosts.length >= MAX_GHOSTS) this.ghosts.shift();
    this.ghosts.push({ x: wx, y: wy, heading, color, aircraftId, scale, age: 0, ttl });
  }

  spawnPopup(wx: number, wy: number, text: string, color: string = BEIJING_PALETTE.imperialGoldLight, scale = 1, subtext?: string): void {
    let stackSlot = 0;
    for (const p of this.popups) {
      if (p.age < 0.95 && Math.hypot(p.x - wx, p.y - wy) < 160) stackSlot++;
    }
    this.popups.push({ x: wx, y: wy, vy: -36, text, subtext, color, scale, age: 0, ttl: 1.15, screenOffsetY: -stackSlot * 40 });
    if (this.popups.length > 24) this.popups.shift();
  }

  /** Dispatches a typed VfxEvent directly into particles, arcs, ghosts, and shockwaves. */
  triggerVfxEvent(ev: VfxEvent): void {
    const r = ev.radius ?? 42;
    switch (ev.kind) {
      case 'skill_activate': this.triggerSkillActivation(ev.x, ev.y, ev.skillId ?? 'gale_snap', r); break;
      case 'hazard_smash':
        this.spawnShockwave(ev.x, ev.y, r, ev.color ?? '#FF5A36', 3.5, 0.38);
        this.spawnBurst(ev.x, ev.y, 'flame', 18, 42);
        this.spawnBurst(ev.x, ev.y, 'spark', 10, 50);
        break;
      case 'lightning_bolt': this.spawnLightningBolt(ev.x, ev.y, r); break;
      case 'chain_zap':
        if (ev.targetX !== undefined && ev.targetY !== undefined) {
          this.spawnChainZap(ev.x, ev.y, ev.targetX, ev.targetY, ev.color ?? '#F3C75E');
        }
        break;
      case 'magnet_tether':
        if (ev.targetX !== undefined && ev.targetY !== undefined) {
          this.spawnMagnetTether(ev.x, ev.y, ev.targetX, ev.targetY, ev.color ?? '#F3C75E');
        }
        break;
      case 'dive_shockwave':
        this.spawnShockwave(ev.x, ev.y, r, BEIJING_PALETTE.neonCbdCyan, 4, 0.48, 'mach');
        this.spawnShockwave(ev.x, ev.y, r * 0.65, '#FFFFFF', 2.4, 0.32);
        this.spawnBurst(ev.x, ev.y, 'cyan', 22, 46);
        break;
      case 'power_dive_impact':
        this.spawnShockwave(ev.x, ev.y, Math.max(78, r), '#5CEBFF', 5, 0.58, 'mach');
        this.spawnShockwave(ev.x, ev.y, Math.max(52, r * 0.68), '#FFE47A', 3.4, 0.44, 'seal');
        this.spawnBurst(ev.x, ev.y, 'cyan', 28, 60);
        this.spawnBurst(ev.x, ev.y, 'imperial', 16, 48);
        break;
      case 'altitude_breakthrough':
        this.spawnShockwave(ev.x, ev.y, Math.max(46, r), ev.color ?? '#B86BFF', 3.5, 0.46, 'mach');
        this.spawnBurst(ev.x, ev.y, 'spark', 16, 36);
        break;
      case 'delivery_burst':
        this.spawnShockwave(ev.x, ev.y, Math.max(56, r), BEIJING_PALETTE.imperialGoldLight, 4, 0.58, 'seal');
        this.spawnShockwave(ev.x, ev.y, Math.max(36, r * 0.65), BEIJING_PALETTE.vermilionLight, 2.5, 0.42);
        this.spawnBurst(ev.x, ev.y, 'confetti', 26, 46);
        break;
      case 'vault_claim_burst':
        this.spawnShockwave(ev.x, ev.y, Math.max(64, r), ev.color ?? '#B86BFF', 4.2, 0.6, 'seal');
        this.spawnShockwave(ev.x, ev.y, Math.max(40, r * 0.62), '#FFFFFF', 2.4, 0.4);
        this.spawnBurst(ev.x, ev.y, 'imperial', 28, 52);
        break;
      case 'enclave_burst':
        this.spawnShockwave(ev.x, ev.y, Math.max(96, r), '#F5B82E', 5, 0.85, 'seal');
        this.spawnShockwave(ev.x, ev.y, Math.max(64, r * 0.68), '#2EE8C6', 3.5, 0.65, 'seal');
        this.spawnBurst(ev.x, ev.y, 'imperial', 38, 62);
        this.spawnBurst(ev.x, ev.y, 'jade', 20, 48);
        break;
      case 'craft_swap_flash':
        this.spawnShockwave(ev.x, ev.y, 44, ev.color ?? '#68E4CD', 3.2, 0.4, 'mach');
        this.spawnBurst(ev.x, ev.y, 'spark', 18, 38);
        break;
      case 'stage_clear_burst':
        this.spawnShockwave(ev.x, ev.y, 92, BEIJING_PALETTE.imperialGoldLight, 5, 0.78, 'seal');
        this.spawnShockwave(ev.x, ev.y, 64, BEIJING_PALETTE.neonCbdCyan, 3, 0.58, 'mach');
        this.spawnBurst(ev.x, ev.y, 'imperial', 36, 58);
        break;
      case 'shield_shatter':
        this.spawnShockwave(ev.x, ev.y, 38, BEIJING_PALETTE.jadeWaterLight, 3.5, 0.42);
        this.spawnBurst(ev.x, ev.y, 'jade', 18, 38);
        break;
      case 'hull_hit':
        this.spawnShockwave(ev.x, ev.y, 32, BEIJING_PALETTE.vermilionLight, 4, 0.36);
        this.spawnBurst(ev.x, ev.y, 'vermilion', 22, 42);
        this.spawnBurst(ev.x, ev.y, 'spark', 10, 48);
        break;
      case 'slalom_flash':
        this.spawnShockwave(ev.x, ev.y, 30, '#38E8D8', 3, 0.34, 'mach');
        this.spawnBurst(ev.x, ev.y, 'cyan', 14, 34);
        break;
      case 'sonic_afterimage':
        this.spawnAfterimage(ev.x, ev.y, ev.intensity ?? 0, ev.color ?? '#38E8D8');
        break;
      case 'extract_beam_burst':
        this.spawnShockwave(ev.x, ev.y, Math.max(120, r * 1.25), '#F5B82E', 5.5, 0.95, 'seal');
        this.spawnShockwave(ev.x, ev.y, Math.max(88, r * 0.9), ev.color ?? '#4CD98A', 4.2, 0.78, 'mach');
        this.spawnShockwave(ev.x, ev.y, Math.max(54, r * 0.55), '#FFF4C4', 3.0, 0.54, 'ring');
        this.spawnBurst(ev.x, ev.y, 'imperial', 36, 68);
        this.spawnBurst(ev.x, ev.y, 'jade', 28, 56);
        this.spawnBurst(ev.x, ev.y, 'confetti', 24, 52);
        break;
    }
  }

  private triggerSkillActivation(wx: number, wy: number, skillId: ActiveSkillId, radius: number): void {
    const spec = getSkillSpec(skillId);
    if (spec.onTriggerVfx) {
      spec.onTriggerVfx(this, wx, wy, radius);
      return;
    }
    this.spawnShockwave(wx, wy, Math.max(54, radius), spec.color, 4, 0.48, 'ring', 108);
    this.spawnBurst(wx, wy, 'spark', 22, 46);
  }

  private pushArc(arc: EnergyArc): void {
    if (this.arcs.length >= MAX_ARCS) this.arcs.shift();
    this.arcs.push(arc);
  }

  update(dt: number): void {
    const step = Math.min(dt, 0.05);
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if ((p.age += step) >= p.ttl) { this.particles.splice(i, 1); continue; }
      const damp = Math.pow(p.drag, step * 60);
      p.vx *= damp; p.vy *= damp; p.x += p.vx * step; p.y += p.vy * step; p.rot += p.vrot * step;
    }
    for (const [id, list] of this.trails) {
      for (let i = list.length - 1; i >= 0; i--) {
        if ((list[i].age += step) >= list[i].ttl) list.splice(i, 1);
      }
      if (list.length === 0) this.trails.delete(id);
    }
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      if ((s.age += step) >= s.ttl) { this.shockwaves.splice(i, 1); continue; }
      s.radius = s.maxRadius * (1 - Math.pow(1 - s.age / s.ttl, 3));
    }
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      if ((this.arcs[i].age += step) >= this.arcs[i].ttl) this.arcs.splice(i, 1);
    }
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      if ((this.ghosts[i].age += step) >= this.ghosts[i].ttl) this.ghosts.splice(i, 1);
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      if ((pop.age += step) >= pop.ttl) { this.popups.splice(i, 1); continue; }
      pop.vy *= Math.pow(0.92, step * 60);
    }
  }

  renderWorldEffects(ctx: CanvasRenderingContext2D, worldToScreen: WorldToScreenFn, zoomScale: number): void {
    const vw = this.viewportW; const vh = this.viewportH;
    const inView = (x: number, y: number, pad: number) => x >= -pad && x <= vw + pad && y >= -pad && y <= vh + pad;
    ctx.save();
    for (const s of this.shockwaves) {
      const p = worldToScreen(s.x, s.y); const t = s.age / s.ttl;
      const ease = 1 - Math.pow(1 - Math.min(1, t), 3);
      const r = Math.max(1, s.radius * zoomScale, (s.minScreenRadius ?? 0) * ease);
      if (!inView(p.x, p.y, r + 16)) continue;
      const alpha = Math.max(0, 1 - t);
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(s.color, alpha * 0.92);
      ctx.lineWidth = Math.max(1, s.lineWidth * (1 - t * 0.45)); ctx.stroke();
      if (s.style === 'mach') {
        ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.78, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba('#FFFFFF', alpha * 0.65); ctx.lineWidth = Math.max(1, s.lineWidth * 0.5); ctx.stroke();
      } else if (s.style === 'seal') {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(t * 1.4);
        ctx.strokeStyle = hexToRgba(s.color, alpha * 0.72); ctx.lineWidth = 2;
        const oct = r * 0.86; ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const a = (Math.PI * 2 * k) / 8;
          if (k === 0) ctx.moveTo(Math.cos(a) * oct, Math.sin(a) * oct);
          else ctx.lineTo(Math.cos(a) * oct, Math.sin(a) * oct);
        }
        ctx.closePath(); ctx.stroke(); ctx.restore();
      }
    }

    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const zoomFactor = Math.min(2.4, Math.max(0.75, zoomScale * 0.28));
    for (const list of this.trails.values()) {
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1]; const b = list[i]; const life = 1 - b.age / b.ttl;
        if (life <= 0) continue;
        const pa = worldToScreen(a.x, a.y); const pb = worldToScreen(b.x, b.y);
        if (!inView(pa.x, pa.y, 48) && !inView(pb.x, pb.y, 48)) continue;
        const w = Math.max(1.2, b.width * life * zoomFactor);
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y);
        ctx.strokeStyle = hexToRgba(b.color, life * 0.34); ctx.lineWidth = w * 2.1; ctx.stroke();
        ctx.strokeStyle = hexToRgba(b.color, life * 0.85); ctx.lineWidth = w; ctx.stroke();
      }
    }

    for (const g of this.ghosts) {
      const p = worldToScreen(g.x, g.y);
      if (!inView(p.x, p.y, 64)) continue;
      const life = 1 - g.age / g.ttl; const sz = 26 * g.scale;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(g.heading + Math.PI * 0.5);
      ctx.globalAlpha = life * 0.52; ctx.fillStyle = g.color;
      ctx.beginPath(); ctx.moveTo(0, -sz); ctx.lineTo(sz * 0.9, sz * 0.55);
      ctx.lineTo(0, sz * 0.25); ctx.lineTo(-sz * 0.9, sz * 0.55); ctx.closePath(); ctx.fill(); ctx.restore();
    }

    for (const arc of this.arcs) {
      const p1 = worldToScreen(arc.x1, arc.y1); const p2 = worldToScreen(arc.x2, arc.y2);
      if (!inView(p1.x, p1.y, 80) && !inView(p2.x, p2.y, 80)) continue;
      const life = 1 - arc.age / arc.ttl;
      if (arc.kind === 'tether') {
        const mx = (p1.x + p2.x) * 0.5 + Math.sin(arc.seed + arc.age * 24) * 10;
        const my = (p1.y + p2.y) * 0.5 + Math.cos(arc.seed + arc.age * 24) * 10;
        ctx.strokeStyle = hexToRgba(arc.color, life * 0.72); ctx.lineWidth = arc.width * 2;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.quadraticCurveTo(mx, my, p2.x, p2.y); ctx.stroke();
        ctx.strokeStyle = hexToRgba(arc.coreColor, life * 0.95); ctx.lineWidth = 1.2; ctx.stroke();
      } else {
        drawJaggedArc(ctx, p1.x, p1.y, p2.x, p2.y, arc.seed, arc.color, arc.coreColor, arc.width, life);
      }
    }

    for (const pt of this.particles) {
      const p = worldToScreen(pt.x, pt.y);
      if (!inView(p.x, p.y, 32)) continue;
      const life = 1 - pt.age / pt.ttl;
      const sz = Math.max(1.5, pt.size * (0.4 + 0.6 * life));
      ctx.globalAlpha = pt.alpha * life; ctx.fillStyle = pt.color;
      if (pt.shape === 'pixel') {
        ctx.fillRect(Math.round(p.x - sz * 0.5), Math.round(p.y - sz * 0.5), Math.ceil(sz), Math.ceil(sz));
      } else {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(pt.rot);
        if (pt.shape === 'feather') ctx.fillRect(-sz, -sz * 0.35, sz * 2, sz * 0.7);
        else if (pt.shape === 'streak') ctx.fillRect(-sz * 1.6, -1.1, sz * 3.2, 2.2);
        else { ctx.fillRect(-sz * 1.15, -1, sz * 2.3, 2); ctx.fillRect(-1, -sz * 1.15, 2, sz * 2.3); }
        ctx.restore();
      }
    }
    ctx.restore();
  }

  renderPopups(ctx: CanvasRenderingContext2D, worldToScreen: WorldToScreenFn): void {
    if (this.popups.length === 0) return;
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const placed: Array<{ x: number; y: number; h: number }> = [];
    for (const pop of this.popups) {
      const base = worldToScreen(pop.x, pop.y); const t = pop.age / pop.ttl;
      const bounce = t < 0.16 ? 0.6 + (t / 0.16) * 0.58 : 1.18 - Math.min(0.18, (t - 0.16) * 0.5);
      const fontSize = Math.round(15 * pop.scale * bounce);
      const boxH = pop.subtext ? fontSize * 2.15 : fontSize * 1.35;
      let drawY = base.y - t * 54 + pop.screenOffsetY;
      for (const prev of placed) {
        if (Math.abs(base.x - prev.x) < 165 && Math.abs(drawY - prev.y) < (boxH + prev.h) * 0.55) {
          drawY = prev.y - (boxH + prev.h) * 0.58;
        }
      }
      placed.push({ x: base.x, y: drawY, h: boxH });
      ctx.globalAlpha = t > 0.7 ? Math.max(0, (1 - t) / 0.3) : 1;
      ctx.font = `800 ${fontSize}px "JetBrains Mono", "PingFang SC", ui-monospace, sans-serif`;
      ctx.lineWidth = 4; ctx.strokeStyle = BEIJING_PALETTE.inkOutline;
      ctx.strokeText(pop.text, base.x, drawY);
      ctx.fillStyle = pop.color; ctx.fillText(pop.text, base.x, drawY);
      if (pop.subtext) {
        const subSize = Math.max(10, Math.round(fontSize * 0.68));
        ctx.font = `700 ${subSize}px "PingFang SC", sans-serif`;
        ctx.lineWidth = 3; ctx.strokeText(pop.subtext, base.x, drawY + fontSize * 0.95);
        ctx.fillStyle = '#FFFFFF'; ctx.fillText(pop.subtext, base.x, drawY + fontSize * 0.95);
      }
    }
    ctx.restore();
  }

  renderScreenEffects(ctx: CanvasRenderingContext2D, width: number, height: number, state: ScreenFxState): void {
    const {
      profile, time, speed01, altitude01, boosting, skimmingWater, damageFlash, lightningFlash,
      inWindCorridor = false, machFactor = 0, feverActive = false, activeSkill = null,
      activeSkillRimColor, suppressSpeedlines = false, windX = 0, windY = 0, camX = 0, camY = 0, powerDiveIntensity = 0,
    } = state;
    ctx.save();
    drawRadialRim(ctx, width, height, 0.34, hexToRgba(profile.vignetteHex, profile.vignetteAlpha));
    drawAltitudeBreakthroughOverlay(ctx, width, height, altitude01, powerDiveIntensity, time);

    if (feverActive || state.combo >= 6) {
      const pulse = 0.55 + 0.45 * Math.sin(time * 5.2);
      drawRadialRim(ctx, width, height, 0.42, hexToRgba('#F2C14E', 0.14 + pulse * 0.12));
    }
    const activeSkillSpec = activeSkill ? getSkillSpec(activeSkill) : null;
    if (activeSkillSpec) {
      drawRadialRim(ctx, width, height, 0.36, hexToRgba(activeSkillRimColor ?? activeSkillSpec.rimColor, 0.24));
    }

    const weatherDensity = getActiveQualityProfile().weatherDensity;
    if (profile.cityGlowAlpha > 0.1 && weatherDensity > 0.3) {
      const moteCount = Math.round(14 * profile.cityGlowAlpha * weatherDensity);
      for (let i = 0; i < moteCount; i++) {
        const seed = i * 97.31;
        const mx = ((seed * 13.7 + time * (12 + (i % 4) * 6)) % (width + 80)) - 40;
        const my = ((seed * 29.1 - time * (8 + (i % 3) * 5)) % (height + 80) + height + 80) % (height + 80) - 40;
        const pulse = 0.55 + 0.45 * Math.sin(time * 2.2 + seed); const r = 10 + (i % 3) * 8;
        const col = profile.lanternColors[i % profile.lanternColors.length];
        const g = ctx.createRadialGradient(mx, my, 1, mx, my, r);
        g.addColorStop(0, hexToRgba(col, 0.32 * profile.cityGlowAlpha * pulse)); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.fillRect(mx - r, my - r, r * 2, r * 2);
      }
    }

    if (profile.rainIntensity > 0.05) {
      const drops = Math.round(56 * profile.rainIntensity * weatherDensity);
      ctx.strokeStyle = hexToRgba('#CFE8FA', 0.3 * profile.rainIntensity); ctx.lineWidth = 1.4; ctx.beginPath();
      for (let i = 0; i < drops; i++) {
        const rx = ((i * 173.3 + time * 460) % (width + 120)) - 60;
        const ry = ((i * 251.7 + time * 1050) % (height + 120)) - 60;
        ctx.moveTo(rx, ry); ctx.lineTo(rx - 11, ry + 28);
      }
      ctx.stroke();
    }

    if (profile.snowIntensity > 0.03) {
      drawSnowWeatherOverlay(ctx, {
        width, height, time, intensity: profile.snowIntensity, windX, windY, camX, camY,
      });
    }

    const isMach = (machFactor > 1.1 && boosting) || Boolean(activeSkillSpec?.isMachVisual);
    const rawIntensity = suppressSpeedlines
      ? 0
      : isMach ? 1.0
        : boosting || inWindCorridor ? Math.max(0.68, Math.min(1, speed01))
          : Math.max(0, (speed01 - 0.72) / 0.28);
    if (rawIntensity > 0.02) {
      const cx = width * 0.5; const cy = height * 0.5;
      const count = isMach ? 34 : boosting || inWindCorridor ? 30 : 14;
      const lineHex = isMach ? '#A8F8FF' : inWindCorridor ? '#68E4CD' : boosting ? BEIJING_PALETTE.imperialGoldLight : profile.windLineHex;
      const alpha = Math.min(0.56, (0.22 + rawIntensity * 0.32) * (isMach || boosting ? 1.1 : 0.92));
      ctx.strokeStyle = hexToRgba(lineHex, alpha);
      ctx.lineWidth = isMach ? 2.0 : boosting || inWindCorridor ? 1.85 : 1.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + Math.sin(time * 8 + i * 2.7) * 0.02;
        const cos = Math.cos(angle); const sin = Math.sin(angle);
        const phase = (time * (isMach ? 8.6 : boosting ? 6.8 : 5.2) + i * 0.37) % 1;
        const innerFrac = (isMach ? 0.72 : boosting ? 0.75 : 0.82) + phase * 0.14;
        const outerFrac = innerFrac + (isMach ? 0.24 : boosting ? 0.2 : 0.15) * (0.78 + rawIntensity * 0.42);
        ctx.moveTo(cx + cos * cx * innerFrac, cy + sin * cy * innerFrac);
        ctx.lineTo(cx + cos * cx * outerFrac, cy + sin * cy * outerFrac);
      }
      ctx.stroke();
    }

    if (skimmingWater) {
      const rim = ctx.createLinearGradient(0, height * 0.78, 0, height);
      rim.addColorStop(0, 'rgba(24,196,168,0)'); rim.addColorStop(1, 'rgba(104,228,205,0.26)');
      ctx.fillStyle = rim; ctx.fillRect(0, height * 0.78, width, height * 0.22);
    }
    if (lightningFlash > 0.01) {
      ctx.fillStyle = hexToRgba(BEIJING_PALETTE.lightningWhite, Math.min(0.65, lightningFlash));
      ctx.fillRect(0, 0, width, height);
    }
    if (damageFlash > 0.01) {
      drawRadialRim(ctx, width, height, 0.26, hexToRgba(BEIJING_PALETTE.vermilionLight, Math.min(0.68, damageFlash * 0.68)));
    }
    ctx.restore();
  }
}

export { drawDeliveryZone, drawThermalColumn } from './zoneMarkers';

/** Draws an organic curved wind-tunnel corridor (legacy 2-point wrapper delegating to organic renderer). */
export function drawWindTunnel(
  ctx: CanvasRenderingContext2D, sx: number, sy: number, angleRad: number,
  screenLength: number, screenWidth: number, time: number,
): void {
  if (screenLength < 8) return;
  const halfL = screenLength * 0.5;
  const dx = Math.cos(angleRad) * halfL;
  const dy = Math.sin(angleRad) * halfL;
  drawOrganicWindCorridor(ctx, [{ x: sx - dx, y: sy - dy }, { x: sx + dx, y: sy + dy }], Math.max(10, screenWidth * 0.5), time);
}
