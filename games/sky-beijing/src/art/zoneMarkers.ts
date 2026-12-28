/**
 * World-space beacon & zone marker renderers for Cloud Wings:
 * - Rising thermal updraft spirals (`drawThermalColumn`)
 * - Pulsing delivery drop-zone rings (`drawDeliveryZone`)
 * - Expedition multi-tier Sky Vault beacons (`drawExpeditionVaultBeacon`)
 * - Enclave Mystery Easter-Egg portals (`drawEnclaveMysteryPortal`)
 */

import { BEIJING_PALETTE, hexToRgba } from './palette';

export type VaultTierColorKey =
  | 'core' | 'mid' | 'mid_ring' | 'outer' | 'enclave' | 'enclave_mythic'
  | 'common' | 'rare' | 'epic' | 'legendary';

const VAULT_COLORS: Record<VaultTierColorKey, { primary: string; glow: string; core: string }> = {
  core: { primary: '#68E4CD', glow: '#38E8D8', core: '#E8FCFF' },
  common: { primary: '#9BD5E0', glow: '#66C8D6', core: '#FFFFFF' },
  mid: { primary: '#2EC4F1', glow: '#18C4B0', core: '#E8FFF9' },
  mid_ring: { primary: '#2EC4F1', glow: '#38E8D8', core: '#E8FCFF' },
  rare: { primary: '#2EC4F1', glow: '#38E8D8', core: '#E8FCFF' },
  outer: { primary: '#B86BFF', glow: '#9333EA', core: '#F5E8FF' },
  epic: { primary: '#B86BFF', glow: '#A855F7', core: '#FAF5FF' },
  enclave: { primary: '#F5B82E', glow: '#FF8A36', core: '#FFF9DC' },
  enclave_mythic: { primary: '#F5B82E', glow: '#F59E0B', core: '#FFFBEB' },
  legendary: { primary: '#F5B82E', glow: '#F59E0B', core: '#FFFBEB' },
};

/** Draws an animated rising thermal updraft spiral in screen space. */
export function drawThermalColumn(
  ctx: CanvasRenderingContext2D, sx: number, sy: number, screenRadius: number, time: number, highlighted = false,
): void {
  if (screenRadius < 4) return;
  ctx.save(); ctx.translate(sx, sy);
  const g = ctx.createRadialGradient(0, 0, screenRadius * 0.1, 0, 0, screenRadius);
  g.addColorStop(0, hexToRgba(BEIJING_PALETTE.imperialGoldLight, highlighted ? 0.36 : 0.2));
  g.addColorStop(0.65, hexToRgba(BEIJING_PALETTE.cloudWhite, highlighted ? 0.16 : 0.09));
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, screenRadius, 0, Math.PI * 2); ctx.fill();
  for (let ring = 0; ring < 3; ring++) {
    const phase = (time * 0.8 + ring * 0.33) % 1;
    const r = screenRadius * (0.28 + phase * 0.72);
    ctx.strokeStyle = hexToRgba(
      ring === 0 ? BEIJING_PALETTE.imperialGoldLight : BEIJING_PALETTE.cloudWhite,
      Math.sin(phase * Math.PI) * (highlighted ? 0.88 : 0.62)
    );
    ctx.lineWidth = Math.min(4, Math.max(1.5, screenRadius * 0.04));
    ctx.setLineDash([Math.max(4, r * 0.45), Math.max(4, r * 0.35)]);
    ctx.beginPath(); ctx.arc(0, 0, r, time * (2.4 + ring * 0.5), time * (2.4 + ring * 0.5) + Math.PI * 1.65); ctx.stroke();
  }
  ctx.setLineDash([]); ctx.restore();
}

/** Draws a pulsing beacon drop-zone ring over a target Beijing landmark. */
export function drawDeliveryZone(
  ctx: CanvasRenderingContext2D, sx: number, sy: number, screenRadius: number,
  time: number, color: string = BEIJING_PALETTE.imperialGoldLight, urgent = false,
): void {
  const pulse = 0.5 + 0.5 * Math.sin(time * (urgent ? 9.5 : 4.5));
  ctx.save(); ctx.translate(sx, sy);
  ctx.strokeStyle = hexToRgba(color, 0.62 + pulse * 0.34);
  ctx.lineWidth = Math.max(2, 2.6 + pulse * 1.2); ctx.setLineDash([8, 6]);
  ctx.beginPath(); ctx.arc(0, 0, screenRadius * (1 + pulse * 0.08), time * 0.95, time * 0.95 + Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  ctx.strokeStyle = hexToRgba('#FFFFFF', 0.84); ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, screenRadius * 0.62, 0, Math.PI * 2); ctx.stroke();
  const r = screenRadius * 1.18; const tick = Math.max(5, screenRadius * 0.25);
  ctx.strokeStyle = color; ctx.lineWidth = 2.6;
  for (let i = 0; i < 4; i++) {
    const a = Math.PI * 0.5 * i + Math.PI * 0.25;
    ctx.beginPath(); ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    ctx.lineTo(Math.cos(a) * (r - tick), Math.sin(a) * (r - tick)); ctx.stroke();
  }
  ctx.restore();
}

/**
 * Renders an Expedition multi-tier Sky Vault beacon with a pulsing vertical light pillar,
 * rotating geometric halo, and floating crystalline vault emblem.
 */
export function drawExpeditionVaultBeacon(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radiusPx: number,
  tier: string,
  time: number,
  multiplierLabel?: string
): void {
  const palette = VAULT_COLORS[(tier as VaultTierColorKey) in VAULT_COLORS ? (tier as VaultTierColorKey) : 'mid_ring'];
  const r = Math.max(22, radiusPx);
  const pulse = 0.5 + 0.5 * Math.sin(time * 4.4 + sx * 0.01);

  ctx.save();
  ctx.translate(sx, sy);

  const pillarH = Math.min(220, Math.max(90, r * 3.4));
  const pillarW = Math.max(10, r * (0.36 + pulse * 0.1));
  const pillarGrad = ctx.createLinearGradient(0, 0, 0, -pillarH);
  pillarGrad.addColorStop(0, hexToRgba(palette.primary, 0.55));
  pillarGrad.addColorStop(0.45, hexToRgba(palette.glow, 0.24));
  pillarGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = pillarGrad;
  ctx.beginPath();
  ctx.moveTo(-pillarW, 0);
  ctx.lineTo(-pillarW * 0.45, -pillarH);
  ctx.lineTo(pillarW * 0.45, -pillarH);
  ctx.lineTo(pillarW, 0);
  ctx.closePath();
  ctx.fill();

  const spineGrad = ctx.createLinearGradient(0, 0, 0, -pillarH * 0.85);
  spineGrad.addColorStop(0, hexToRgba(palette.core, 0.85));
  spineGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.strokeStyle = spineGrad;
  ctx.lineWidth = Math.max(2, pillarW * 0.22);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -pillarH * 0.85);
  ctx.stroke();

  const baseGlow = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 1.15);
  baseGlow.addColorStop(0, hexToRgba(palette.core, 0.35));
  baseGlow.addColorStop(0.6, hexToRgba(palette.primary, 0.22));
  baseGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = baseGlow;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.15, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = hexToRgba(palette.primary, 0.85);
  ctx.lineWidth = 2.6;
  ctx.setLineDash([10, 6]);
  ctx.beginPath();
  ctx.arc(0, 0, r * (0.94 + pulse * 0.08), time * 1.4, time * 1.4 + Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  const bob = Math.sin(time * 3.8) * 4;
  ctx.save();
  ctx.translate(0, bob - 4);
  ctx.rotate(Math.sin(time * 2.2) * 0.14);
  const sz = Math.min(18, Math.max(10, r * 0.32));
  ctx.fillStyle = palette.primary;
  ctx.strokeStyle = palette.core;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -sz);
  ctx.lineTo(sz * 0.78, 0);
  ctx.lineTo(0, sz);
  ctx.lineTo(-sz * 0.78, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  if (multiplierLabel) {
    ctx.font = '800 11px "JetBrains Mono", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = BEIJING_PALETTE.inkOutline;
    ctx.strokeText(multiplierLabel, 0, r * 0.65);
    ctx.fillStyle = palette.core;
    ctx.fillText(multiplierLabel, 0, r * 0.65);
  }

  ctx.restore();
}

/**
 * Renders an Enclave Mystery Easter-Egg portal (全境隐藏飞地):
 * shimmering imperial golden-jade octagonal seal with orbiting spirit runes.
 */
export function drawEnclaveMysteryPortal(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radiusPx: number,
  time: number,
  discovered: boolean,
  labelZh?: string
): void {
  const r = Math.max(26, radiusPx);
  const pulse = 0.5 + 0.5 * Math.sin(time * 3.6);
  const gold = '#F5B82E';
  const jade = '#2EE8C6';

  ctx.save();
  ctx.translate(sx, sy);

  const aura = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, r * 1.35);
  aura.addColorStop(0, hexToRgba('#FFF8D6', discovered ? 0.22 : 0.42));
  aura.addColorStop(0.45, hexToRgba(jade, discovered ? 0.16 : 0.34));
  aura.addColorStop(0.78, hexToRgba(gold, discovered ? 0.1 : 0.22));
  aura.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.35, 0, Math.PI * 2);
  ctx.fill();

  for (let layer = 0; layer < 2; layer++) {
    ctx.save();
    ctx.rotate(time * (layer === 0 ? 0.65 : -0.95));
    const sr = r * (layer === 0 ? 0.92 + pulse * 0.05 : 0.68);
    ctx.strokeStyle = hexToRgba(layer === 0 ? gold : jade, discovered ? 0.52 : 0.88);
    ctx.lineWidth = layer === 0 ? 2.6 : 2.0;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (Math.PI * 2 * k) / 8;
      if (k === 0) ctx.moveTo(Math.cos(a) * sr, Math.sin(a) * sr);
      else ctx.lineTo(Math.cos(a) * sr, Math.sin(a) * sr);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  for (let i = 0; i < 4; i++) {
    const a = time * 1.8 + Math.PI * 0.5 * i;
    ctx.fillStyle = i % 2 === 0 ? gold : jade;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82, 3.2 + pulse * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }

  if (!discovered) {
    const beamH = Math.min(200, r * 3.2);
    const bg = ctx.createLinearGradient(0, 0, 0, -beamH);
    bg.addColorStop(0, hexToRgba(gold, 0.5));
    bg.addColorStop(0.5, hexToRgba(jade, 0.24));
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-r * 0.26, 0);
    ctx.lineTo(-r * 0.08, -beamH);
    ctx.lineTo(r * 0.08, -beamH);
    ctx.lineTo(r * 0.26, 0);
    ctx.closePath();
    ctx.fill();
  }

  ctx.font = '800 13px "PingFang SC", "Noto Serif SC", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = BEIJING_PALETTE.inkOutline;
  const glyph = discovered ? (labelZh ?? '飞地') : '秘境飞地';
  ctx.strokeText(glyph, 0, 0);
  ctx.fillStyle = discovered ? jade : '#FFF6CC';
  ctx.fillText(glyph, 0, 0);

  ctx.restore();
}
