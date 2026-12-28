/**
 * Mode 2 Expedition Radar Layer renderer.
 * Visualizes airspace districts, core-zone searchlight sweeps, asymmetric extraction
 * archetypes (H / F / K / L), world events (convoy track & drop beacons), interactables
 * (R / V / +), loot crates, dropped bags, and AI rivals / hunters.
 */

import { EXPEDITION_DISTRICTS } from '../data/expeditionDistricts';
import { hexToRgba } from '../art/palette';
import type { ExpeditionHudState, RadarBlip } from '../game/types';
import type { WorldCoord } from '../types';

export interface RadarBoundsBox {
  minX: number;
  minY: number;
  spanX: number;
  spanY: number;
}

export type RadarProjectFn = (coord: WorldCoord, box: RadarBoundsBox, size: number) => [number, number];

export function drawExpeditionRadarLayer(
  ctx: CanvasRenderingContext2D,
  radarBlips: readonly RadarBlip[],
  expedition: ExpeditionHudState | null | undefined,
  box: RadarBoundsBox,
  size: number,
  scope: 'full' | 'core',
  now: number,
  project: RadarProjectFn
): void {
  const hasExpeditionBlips =
    Boolean(expedition) ||
    radarBlips.some(
      (b) =>
        b.kind === 'loot_crate' ||
        b.kind === 'extract_point' ||
        b.kind === 'world_event' ||
        b.kind === 'radar_relay' ||
        b.kind === 'locked_vault' ||
        b.kind === 'repair_buoy'
    );
  if (!hasExpeditionBlips) return;

  // 1. Subtle tinted District boundaries
  const pxPerWorld = size / box.spanX;
  for (const dist of EXPEDITION_DISTRICTS) {
    if (scope === 'core' && dist.zoneTier === 'outer') continue;
    if (scope === 'core' && dist.id === 'qinghe_enclave') continue;
    if (dist.id === 'greatwall_highlands' && scope === 'core') continue;
    const centers = [{ coord: dist.center, radius: dist.radius }, ...(dist.extraCenters ?? [])];
    for (const c of centers) {
      const [cx, cy] = project(c.coord, box, size);
      const rPx = Math.max(3, c.radius * pxPerWorld);
      ctx.save();
      ctx.fillStyle = hexToRgba(dist.accentColor, expedition?.currentDistrictId === dist.id ? 0.14 : 0.06);
      ctx.strokeStyle = hexToRgba(dist.accentColor, expedition?.currentDistrictId === dist.id ? 0.55 : 0.25);
      ctx.lineWidth = expedition?.currentDistrictId === dist.id ? 1.2 : 0.8;
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // 2. Core-zone searchlight sectors in core view
  if (scope === 'core' && expedition?.searchlights) {
    for (const sl of expedition.searchlights) {
      const [sx, sy] = project(sl.origin, box, size);
      const rPx = Math.max(6, sl.rangePx * pxPerWorld);
      ctx.save();
      ctx.fillStyle = hexToRgba(sl.alerted ? '#FF4655' : '#F5B82E', 0.26);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, rPx, sl.angleRad - sl.sweepHalfAngleRad, sl.angleRad + sl.sweepHalfAngleRad);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // 3. Active World Event convoy route track if available
  const ev = expedition?.activeEvent;
  if (ev && ev.routeCoords && ev.routeCoords.length >= 2) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(ev.accentColor, 0.78);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ev.routeCoords.forEach((pt, i) => {
      const [rx, ry] = project(pt, box, size);
      if (i === 0) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  const diamond = (x: number, y: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
  };

  // 4. Loot Crates
  for (const b of radarBlips) {
    if (b.kind !== 'loot_crate') continue;
    const [bx, by] = project(b.coord, box, size);
    const col = b.color ?? '#68E4CD';
    if (col.toUpperCase() === '#FF4655') {
      ctx.strokeStyle = 'rgba(245, 184, 46, 0.88)';
      ctx.lineWidth = 1.15;
      diamond(bx, by, 4.1 + Math.sin(now * 2.2) * 1.0);
      ctx.stroke();
    }
    ctx.fillStyle = col;
    diamond(bx, by, 2.3);
    ctx.fill();
  }

  // 5. Tactical Interactables (Relay R, Vault V, Repair Buoy +)
  for (const b of radarBlips) {
    if (b.kind !== 'radar_relay' && b.kind !== 'locked_vault' && b.kind !== 'repair_buoy') continue;
    const [bx, by] = project(b.coord, box, size);
    const col =
      b.color ?? (b.kind === 'radar_relay' ? '#B86BFF' : b.kind === 'locked_vault' ? '#F5B82E' : '#38E8D8');
    ctx.fillStyle = 'rgba(10, 16, 28, 0.92)';
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(bx, by, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.font = 'bold 6.5px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const glyph = b.kind === 'radar_relay' ? 'R' : b.kind === 'locked_vault' ? 'V' : '+';
    ctx.fillText(glyph, bx, by + 0.4);
  }

  // 6. World Event Beacon
  for (const b of radarBlips) {
    if (b.kind !== 'world_event') continue;
    const [bx, by] = project(b.coord, box, size);
    const col = b.color ?? '#F5B82E';
    const pulse = 5.6 + Math.sin(now * 3.0) * 2.2;
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(bx, by, pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = col;
    diamond(bx, by, 3.6);
    ctx.fill();
  }

  // 7. Extraction Levers, Asymmetric Extraction Pads (H/F/K/L), and Dropped Bags
  for (const b of radarBlips) {
    if (b.kind !== 'extract_lever' && b.kind !== 'extract_point' && b.kind !== 'dropped_loot') continue;
    const [bx, by] = project(b.coord, box, size);
    if (b.kind === 'extract_lever') {
      ctx.strokeStyle = 'rgba(56, 184, 255, 0.9)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(bx, by, 3.6 + Math.sin(now * 2.1) * 1.1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#38B8FF';
      diamond(bx, by, 2.8);
      ctx.fill();
    } else if (b.kind === 'extract_point') {
      const col = b.color ?? '#4CD98A';
      const glyph = b.label && b.label.length === 1 ? b.label : 'H';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(bx, by, 5.4 + Math.sin(now * (glyph === 'F' ? 2.8 : 1.7)) * 1.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(10, 18, 28, 0.92)';
      ctx.beginPath();
      ctx.arc(bx, by, 3.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = col;
      ctx.font = 'bold 7px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(glyph, bx, by + 0.4);
    } else {
      ctx.save();
      ctx.globalAlpha = 0.45 + 0.55 * Math.abs(Math.sin(now * 3.2));
      ctx.fillStyle = b.color ?? '#F5B82E';
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI * i) / 4;
        const r = i % 2 === 0 ? 4.4 : 1.7;
        if (i === 0) ctx.moveTo(bx + Math.cos(a) * r, by + Math.sin(a) * r);
        else ctx.lineTo(bx + Math.cos(a) * r, by + Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // 8. AI Rivals & Hunters
  for (const b of radarBlips) {
    if (b.kind !== 'ai_rival' && b.kind !== 'ai_hunter') continue;
    const [bx, by] = project(b.coord, box, size);
    ctx.strokeStyle = '#091018';
    ctx.lineWidth = 1.1;
    if (b.kind === 'ai_rival') {
      ctx.fillStyle = '#FF5A4E';
      ctx.beginPath();
      ctx.moveTo(bx, by - 3.6);
      ctx.lineTo(bx + 3.2, by + 2.8);
      ctx.lineTo(bx, by + 1.2);
      ctx.lineTo(bx - 3.2, by + 2.8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(255, 70, 85, 0.9)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(bx, by, 5.4 + Math.sin(now * 2.8) * 1.8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#FF4655';
      ctx.strokeStyle = '#091018';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(bx, by - 4.4);
      ctx.lineTo(bx + 3.8, by + 3.2);
      ctx.lineTo(bx - 3.8, by + 3.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
}
