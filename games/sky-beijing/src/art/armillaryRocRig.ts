/**
 * 2.5D Multi-Layer Articulated Rig & Celestial VFX Renderer for the Legendary
 * skin "浑天星鹏" (`mech-ornithopter-galaxy`).
 *
 * Replaces raw procedural ellipses/polygons with bespoke painted transparent
 * WebP layers:
 * - Articulated left/right mechanical wings with shoulder-pivot flapping & 2.5D foreshortening
 * - Swaying nebula tail fan
 * - Rigid obsidian-and-gold torso + rotating swirling galaxy chest vortex
 * - Painted gilded-brass Chinese Armillary Sphere astrolabe halo (2.5D tilted precession)
 * - Painted luminous astral phantom wings for Legendary Overdrive
 * - True 3D depth-sorted orbital star-pearls (far half under craft, near half over craft)
 */

import { hexToRgba } from './palette';
import { clamp01, drawRadialGlow, drawStar4, safePos } from './skinOverdriveRenderer';

type RigLayerKey =
  | 'body'
  | 'wingLeft'
  | 'tail'
  | 'vortex'
  | 'armillaryRing'
  | 'overdriveWingLeft';

const RIG_LAYER_FILES: Record<RigLayerKey, string> = {
  body: 'skins/armillary-roc/body-core.webp',
  wingLeft: 'skins/armillary-roc/wing-left.webp',
  tail: 'skins/armillary-roc/tail-fan.webp',
  vortex: 'skins/armillary-roc/core-vortex.webp',
  armillaryRing: 'skins/armillary-roc/armillary-ring.webp',
  overdriveWingLeft: 'skins/armillary-roc/overdrive-wing-left.webp',
};

const loadedLayers = new Map<RigLayerKey, HTMLImageElement>();
const inflightLayers = new Map<RigLayerKey, Promise<void>>();
const failedLayers = new Set<RigLayerKey>();
let onLayerReadyCallback: (() => void) | null = null;

function resolveRigSpriteUrl(file: string): string {
  const env = (import.meta as { env?: { BASE_URL?: string } }).env;
  const base = env?.BASE_URL ?? '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}assets/sprites/${file}`;
}

function canLoadDomImages(): boolean {
  return typeof window !== 'undefined' && typeof Image !== 'undefined';
}

/** Registers a listener invoked whenever a 2.5D rig layer finishes decoding. */
export function setArmillaryRocReadyListener(cb: () => void): void {
  onLayerReadyCallback = cb;
}

function loadRigLayer(key: RigLayerKey): Promise<void> {
  if (!canLoadDomImages() || loadedLayers.has(key) || failedLayers.has(key)) {
    return Promise.resolve();
  }
  const existing = inflightLayers.get(key);
  if (existing) return existing;

  const job = new Promise<void>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    const done = (ok: boolean) => {
      img.onload = null;
      img.onerror = null;
      inflightLayers.delete(key);
      if (ok && img.naturalWidth > 0 && img.naturalHeight > 0) {
        loadedLayers.set(key, img);
        onLayerReadyCallback?.();
      } else {
        failedLayers.add(key);
      }
      resolve();
    };
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = resolveRigSpriteUrl(RIG_LAYER_FILES[key]);
    if (img.complete && img.naturalWidth > 0) done(true);
  });
  inflightLayers.set(key, job);
  return job;
}

/** Lazily preloads all 6 transparent WebP layers for 浑天星鹏. Never rejects. */
export function preloadArmillaryRocLayers(): Promise<void> {
  const keys = Object.keys(RIG_LAYER_FILES) as RigLayerKey[];
  return Promise.all(keys.map(loadRigLayer)).then(() => undefined);
}

function getLayer(key: RigLayerKey): HTMLImageElement | null {
  const img = loadedLayers.get(key);
  if (img && img.complete && img.naturalWidth > 0) return img;
  if (!failedLayers.has(key) && canLoadDomImages()) {
    void loadRigLayer(key);
  }
  return null;
}

export interface ArmillaryRocRigOptions {
  time: number;
  overdrive?: number;
  bank?: number;
  /** Optional in-flight ornithopter single-stroke progress in [0, 1] (0 = gliding). */
  strokeProgress?: number;
}

/**
 * Draws the 2.5D articulated multi-layer Star-Roc in aircraft-local space (nose = -Y).
 * Returns `true` when the layered rig is ready and rendered; `false` to fall back to the
 * single static sprite while WebPs are still decoding.
 */
export function drawArmillaryRocRig(
  ctx: CanvasRenderingContext2D,
  drawSize: number,
  opts: ArmillaryRocRigOptions
): boolean {
  const body = getLayer('body');
  const wing = getLayer('wingLeft');
  const tail = getLayer('tail');
  if (!body || !wing || !tail) return false;

  const sz = safePos(drawSize, 64);
  const t = Number.isFinite(opts.time) ? opts.time : 0;
  const od = clamp01(opts.overdrive ?? 0);
  const bank = Number.isFinite(opts.bank) ? Math.max(-1, Math.min(1, opts.bank!)) : 0;
  const stroke = Number.isFinite(opts.strokeProgress) ? Math.max(0, Math.min(1, opts.strokeProgress!)) : 0;
  const idlePhase = t * (4.2 + od * 2.4);
  const flap = stroke > 0.001
    ? Math.sin(stroke * Math.PI * 2) * 1.45
    : Math.sin(idlePhase);
  const flapSecondary = stroke > 0.001
    ? Math.cos(stroke * Math.PI * 2) * 1.2
    : Math.cos(idlePhase);

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // 1. Articulated tail fan (gentle aerodynamic sway + bank lag)
  const tailW = sz * 0.355;
  const tailH = tailW * (tail.naturalHeight / tail.naturalWidth);
  const tailSway = Math.sin(t * 2.2) * 0.055 - bank * 0.14;
  const tailPulse = 1 + Math.sin(t * 2.8) * 0.025 + od * 0.06;
  ctx.save();
  ctx.translate(0, sz * 0.145);
  ctx.rotate(tailSway);
  ctx.scale(tailPulse, 1 + od * 0.05);
  ctx.drawImage(tail, -tailW * 0.5, -tailH * 0.08, tailW, tailH);
  ctx.restore();

  // 2. Articulated left & right mechanical wings with 2.5D foreshortening
  const wingW = sz * 0.51;
  const wingH = wingW * (wing.naturalHeight / wing.naturalWidth);
  for (const side of [-1, 1] as const) {
    const sideBank = bank * side;
    const flapSigned = flap + sideBank * 0.18;
    const scaleX = 1 - Math.abs(flapSigned) * 0.11 + flapSigned * 0.045 + od * 0.04;
    const scaleY = 1 + flapSecondary * 0.035;
    const wingRot = -flapSigned * 0.12 - od * 0.045;
    const wingSkewY = flapSigned * 0.085;

    ctx.save();
    ctx.translate(side * sz * 0.09, -sz * 0.045);
    if (side === 1) ctx.scale(-1, 1);
    ctx.rotate(wingRot);
    ctx.transform(scaleX, wingSkewY, 0, scaleY, 0, 0);
    ctx.drawImage(wing, -wingW * 0.90, -wingH * 0.55, wingW, wingH);
    ctx.restore();
  }

  // 3. Rigid crowned obsidian-and-gold torso & armillary chest frame
  const bodyH = sz * 0.65;
  const bodyW = bodyH * (body.naturalWidth / body.naturalHeight);
  ctx.drawImage(body, -bodyW * 0.5, -sz * 0.44, bodyW, bodyH);

  // 4. Swirling galactic core vortex inside the chest armillary aperture
  const vortex = getLayer('vortex');
  if (vortex) {
    const coreY = -sz * 0.015;
    const coreR = sz * 0.102;
    ctx.save();
    ctx.translate(0, coreY);
    ctx.beginPath();
    ctx.arc(0, 0, coreR, 0, Math.PI * 2);
    ctx.clip();

    const vortexSize = coreR * 2.28;
    ctx.save();
    ctx.rotate(t * (1.25 + od * 2.2));
    ctx.globalAlpha = 0.88;
    ctx.drawImage(vortex, -vortexSize * 0.5, -vortexSize * 0.5, vortexSize, vortexSize);
    ctx.restore();

    // Additive inner nebula pulse
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.rotate(-t * (0.7 + od * 1.4));
    ctx.globalAlpha = 0.62 + 0.18 * Math.sin(t * 4.2) + od * 0.32;
    const innerSize = vortexSize * (0.88 + od * 0.14);
    ctx.drawImage(vortex, -innerSize * 0.5, -innerSize * 0.5, innerSize, innerSize);
    ctx.restore();
    ctx.restore();

    // Soft radiant spill from the chest star-engine onto the surrounding brass bezel
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const spill = ctx.createRadialGradient(0, coreY, coreR * 0.2, 0, coreY, coreR * 2.1);
    spill.addColorStop(0, hexToRgba('#F5E8FF', 0.48 + od * 0.28));
    spill.addColorStop(0.45, hexToRgba('#A855F7', 0.24 + od * 0.2));
    spill.addColorStop(1, 'rgba(168,85,247,0)');
    ctx.fillStyle = spill;
    ctx.beginPath();
    ctx.arc(0, coreY, coreR * 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
  return true;
}

/**
 * Draws a 3D-projected orbital star-pearl pass (either far half `isFront=false` or near half `isFront=true`).
 */
function drawOrbitalStarPearls(
  ctx: CanvasRenderingContext2D,
  t: number,
  r: number,
  od: number,
  c1: string,
  c2: string,
  isFront: boolean
): void {
  const count = 4;
  const orbitRx = r * (1.16 + od * 0.1);
  const orbitRy = r * 0.42;
  const tilt = -0.24 + Math.sin(t * 0.7) * 0.06;

  ctx.save();
  ctx.rotate(tilt);
  for (let i = 0; i < count; i++) {
    const a = t * (1.15 + od * 0.7) + (i * Math.PI * 2) / count;
    const depth = Math.sin(a); // -1 = far behind, +1 = near front
    if (isFront ? depth < 0 : depth >= 0) continue;

    const px = Math.cos(a) * orbitRx;
    const py = depth * orbitRy;
    const depthScale = 0.72 + (depth + 1) * 0.24;
    const orbR = r * (0.062 + od * 0.018) * depthScale;
    const alpha = (isFront ? 0.92 : 0.42) * (0.8 + 0.2 * Math.sin(t * 5 + i));
    const color = i % 2 === 0 ? c2 : '#E9D5FF';

    const g = ctx.createRadialGradient(px, py, 0.5, px, py, orbR * 2.6);
    g.addColorStop(0, hexToRgba('#FFFFFF', alpha));
    g.addColorStop(0.38, hexToRgba(color, alpha * 0.8));
    g.addColorStop(1, hexToRgba(c1, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, orbR * 2.6, 0, Math.PI * 2);
    ctx.fill();

    if (isFront) {
      ctx.fillStyle = hexToRgba('#FFF8DC', alpha);
      drawStar4(ctx, px, py, orbR * 1.45, t * 2.4 + i);
    }
  }
  ctx.restore();
}

/**
 * Layer 1 (Under-craft): Deep-space nebula bloom + painted 2.5D tilted gilded-brass
 * Armillary Astrolabe halo + far-side orbital star-pearls.
 */
export function drawArmillaryRocAuraUnder(
  ctx: CanvasRenderingContext2D,
  t: number,
  r: number,
  od: number,
  c1: string,
  c2: string
): void {
  // 1. Rich luminous cosmic nebula backlight so the obsidian-gold roc pops cleanly
  drawRadialGlow(ctx, r * (1.58 + od * 0.24), '#C084FC', c2, 0.46 + od * 0.2, 0.24 + od * 0.14);
  drawRadialGlow(ctx, r * (0.95 + od * 0.18), '#FFF4D6', c1, 0.34 + od * 0.2, 0.18 + od * 0.12);

  const ring = getLayer('armillaryRing');
  if (ring) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // 2. Primary 2.5D tilted gilded-brass astrolabe halo
    const ringSize = r * (2.14 + od * 0.12);
    const tiltY = 0.84 + Math.sin(t * 0.85) * 0.06;
    const precess = Math.sin(t * 0.55) * 0.14;
    const spin = t * (0.26 + od * 0.38);
    ctx.save();
    ctx.rotate(precess);
    ctx.scale(1, tiltY);
    ctx.rotate(spin);
    ctx.globalAlpha = 0.9 + od * 0.1;
    ctx.drawImage(ring, -ringSize * 0.5, -ringSize * 0.5, ringSize, ringSize);
    // Subtle additive metallic sheen & glowing constellation runes in idle
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.28 + 0.1 * Math.sin(t * 2.4) + od * 0.26;
    ctx.drawImage(ring, -ringSize * 0.5, -ringSize * 0.5, ringSize, ringSize);
    ctx.restore();

    // 3. Awakening outer counter-rotating astrolabe ring during Overdrive
    if (od > 0.03) {
      const ease = od * (2 - od);
      const outerSize = r * (2.62 + ease * 0.34);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.rotate(-0.18);
      ctx.scale(1, 0.9);
      ctx.rotate(-t * 0.52);
      ctx.globalAlpha = ease * 0.56;
      ctx.drawImage(ring, -outerSize * 0.5, -outerSize * 0.5, outerSize, outerSize);
      ctx.restore();
    }
    ctx.restore();
  } else {
    // Procedural gilded-brass Armillary Sphere fallback when layered WebPs are absent/decoding
    ctx.save();
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.rotate(t * (0.55 + i * 0.24) * (i % 2 === 0 ? 1 : -1) + i * 1.05);
      ctx.strokeStyle = hexToRgba(i === 1 ? c1 : c2, 0.76 + od * 0.22);
      ctx.lineWidth = Math.max(1.5, r * (0.048 - i * 0.006));
      ctx.beginPath();
      ctx.ellipse(0, 0, r * (1.22 + od * 0.08), r * (0.48 + i * 0.18), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // Outer meridian ring with degree ticks
    ctx.rotate(t * (0.3 + od * 0.35));
    ctx.strokeStyle = hexToRgba(c2, 0.65 + od * 0.25);
    ctx.lineWidth = Math.max(1.2, r * 0.036);
    ctx.beginPath();
    ctx.arc(0, 0, r * (1.08 + od * 0.08), 0, Math.PI * 2);
    ctx.stroke();
    if (od > 0.03) {
      const ease = od * (2 - od);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = hexToRgba('#FFF4D6', ease * 0.55);
      ctx.lineWidth = Math.max(1.4, r * 0.04);
      ctx.setLineDash([r * 0.18, r * 0.12]);
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.34 + ease * 0.14), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // 4. Resting subtle astral feather veil behind mechanical wings (expands dramatically in Overdrive)
  const phantomWing = getLayer('overdriveWingLeft');
  if (phantomWing && od < 0.98) {
    const idleFade = 1 - od;
    const breath = 0.5 + 0.5 * Math.sin(t * 2.8);
    const flapLag = Math.sin(t * 4.2 - 0.38);
    const wingW = r * (1.34 + breath * 0.06);
    const wingH = wingW * (phantomWing.naturalHeight / phantomWing.naturalWidth);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalCompositeOperation = 'lighter';
    for (const side of [-1, 1] as const) {
      ctx.save();
      ctx.translate(side * r * 0.12, -r * 0.05);
      if (side === 1) ctx.scale(-1, 1);
      ctx.rotate(-flapLag * 0.1 - 0.06);
      ctx.scale(1 - Math.abs(flapLag) * 0.08, 1);
      ctx.globalAlpha = (0.36 + breath * 0.12) * idleFade;
      ctx.drawImage(phantomWing, -wingW * 0.91, -wingH * 0.56, wingW, wingH);
      ctx.restore();
    }
    ctx.restore();
  }

  // 5. Far-side orbital star-pearls passing behind the roc
  drawOrbitalStarPearls(ctx, t, r, od, c1, c2, false);
}

/**
 * Layer 2 (Overdrive transformation): Painted ethereal astral phantom wings unfurling
 * symmetrically behind the mechanical wings with additive nebula glow.
 */
export function drawArmillaryRocOverdrive(
  ctx: CanvasRenderingContext2D,
  t: number,
  r: number,
  od: number,
  c1: string,
  c2: string
): void {
  const ease = od * (2 - od);
  if (ease <= 0.02) return;

  const phantomWing = getLayer('overdriveWingLeft');
  if (!phantomWing) {
    // Procedural cosmic astral roc wings fallback when layered WebPs are absent/decoding
    drawRadialGlow(ctx, r * 1.9 * ease, c2, c1, 0.36 * ease, 0.16 * ease);
    for (const side of [-1, 1] as const) {
      ctx.save();
      ctx.scale(side, 1);
      const g = ctx.createLinearGradient(r * 0.3, 0, r * 2.08 * ease, 0);
      g.addColorStop(0, hexToRgba(c1, 0.68 * ease));
      g.addColorStop(0.58, hexToRgba(c2, 0.42 * ease));
      g.addColorStop(1, hexToRgba(c1, 0.1 * ease));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(r * 0.3, -r * 0.22);
      ctx.lineTo(r * 1.05 * ease, -r * 0.52 * ease);
      ctx.lineTo(r * 2.08 * ease, -r * 0.1 * ease);
      ctx.lineTo(r * 1.65 * ease, r * 0.42 * ease);
      ctx.lineTo(r * 0.95 * ease, r * 0.58 * ease);
      ctx.lineTo(r * 0.32, r * 0.25);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = hexToRgba(c2, 0.88 * ease);
      ctx.lineWidth = Math.max(1.3, r * 0.042);
      ctx.stroke();
      ctx.fillStyle = hexToRgba('#FFF8D6', 0.95 * ease);
      drawStar4(ctx, r * 1.05 * ease, -r * 0.52 * ease, r * 0.13 * ease, t * 2 + 1);
      drawStar4(ctx, r * 2.08 * ease, -r * 0.1 * ease, r * 0.18 * ease, t * 2 + 2);
      drawStar4(ctx, r * 1.65 * ease, r * 0.42 * ease, r * 0.13 * ease, t * 2 + 3);
      drawStar4(ctx, r * 0.95 * ease, r * 0.58 * ease, r * 0.12 * ease, t * 2 + 4);
      ctx.restore();
    }
    return;
  }

  const flapLag = Math.sin(t * (4.4 + od * 2.2) - 0.38);
  const wingW = r * (2.12 * (0.55 + ease * 0.52));
  const wingH = wingW * (phantomWing.naturalHeight / phantomWing.naturalWidth);

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalCompositeOperation = 'lighter';

  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.translate(side * r * 0.14, -r * 0.04);
    if (side === 1) ctx.scale(-1, 1);
    ctx.rotate(-flapLag * 0.1 - (1 - ease) * 0.25);
    ctx.scale(1 - Math.abs(flapLag) * 0.08, 1);
    ctx.globalAlpha = 0.86 * ease;
    ctx.drawImage(phantomWing, -wingW * 0.92, -wingH * 0.56, wingW, wingH);
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Layer 3 (Over-craft): Near-side 3D-projected orbital star-pearls passing in front
 * of the roc + delicate chest core starlight glint.
 */
export function drawArmillaryRocAuraOver(
  ctx: CanvasRenderingContext2D,
  t: number,
  r: number,
  od: number,
  c1: string,
  c2: string
): void {
  // 1. Near-side orbital star-pearls (true front depth pass)
  drawOrbitalStarPearls(ctx, t, r, od, c1, c2, true);

  // 2. Subtle chest starlight glint
  const glintAlpha = 0.52 + 0.32 * Math.sin(t * 4.2) + od * 0.16;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = hexToRgba('#FFF8DC', Math.min(0.95, glintAlpha));
  drawStar4(ctx, 0, -r * 0.028, r * (0.11 + od * 0.06), t * 0.9);
  ctx.restore();
}
