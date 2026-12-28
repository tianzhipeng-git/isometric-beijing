import { useEffect, useRef, useState } from 'react';
import { BEIJING_ENCLAVES } from '../data/landmarks';
import {
  EXPEDITION_TIER_META,
  MAP_CONSTANTS,
  type EnclaveDiscovery,
  type PaintStroke,
  type WorldCoord,
} from '../types';
import type { ExpeditionHudState, RadarBlip } from '../game/types';
import { soundEngine } from '../audio/soundEngine';
import { drawExpeditionRadarLayer, type RadarBoundsBox } from './expeditionRadarLayer';
import { useMobileViewport } from './useMobileViewport';
import '../styles/freeflight.css';

export interface BeijingRadarProps {
  playerCoord: WorldCoord;
  heading: number;
  radarBlips: RadarBlip[];
  enclavesFound?: readonly EnclaveDiscovery[];
  paintStrokes?: readonly PaintStroke[];
  courierRoute?: readonly WorldCoord[];
  expedition?: ExpeditionHudState | null;
  size?: number;
  onMobileExpandedChange?: (expanded: boolean) => void;
}

const [FX, FY, FW, FH] = MAP_CONSTANTS.FINE_BOUNDS;
const FULL = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
const FULL_PAD = 500;
const RING_PAD = 420;

const FULL_BOX: RadarBoundsBox = {
  minX: FULL.minX - FULL_PAD,
  minY: FULL.minY - FULL_PAD,
  spanX: FULL.maxX - FULL.minX + FULL_PAD * 2,
  spanY: FULL.maxY - FULL.minY + FULL_PAD * 2,
};

const FIFTH_RING_BOX: RadarBoundsBox = {
  minX: FX - RING_PAD,
  minY: FY - RING_PAD,
  spanX: FW + RING_PAD * 2,
  spanY: FH + RING_PAD * 2,
};

function project(coord: WorldCoord, box: RadarBoundsBox, size: number): [number, number] {
  const nx = Math.max(0.03, Math.min(0.97, (coord.x - box.minX) / box.spanX));
  const ny = Math.max(0.03, Math.min(0.97, (coord.y - box.minY) / box.spanY));
  return [nx * size, ny * size];
}

const RADAR_SIZE_STORAGE_KEY = 'sky_beijing_radar_size';
type RadarSizeId = 'sm' | 'md' | 'lg';
const RADAR_SIZE_ORDER: readonly RadarSizeId[] = ['sm', 'md', 'lg'];
const RADAR_SIZE_META: Record<RadarSizeId, { px: number; labelZh: string }> = {
  sm: { px: 158, labelZh: '小' },
  md: { px: 236, labelZh: '中' },
  lg: { px: 324, labelZh: '大' },
};

function loadInitialRadarSize(): RadarSizeId {
  try {
    const saved = window.localStorage.getItem(RADAR_SIZE_STORAGE_KEY);
    if (saved === 'sm' || saved === 'md' || saved === 'lg') return saved;
  } catch { /* ignore storage errors */ }
  return 'sm';
}

export function BeijingRadar(props: BeijingRadarProps) {
  const { size, radarBlips, onMobileExpandedChange } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [scope, setScope] = useState<'full' | 'core'>('full');
  const [sizeId, setSizeId] = useState<RadarSizeId>(loadInitialRadarSize);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const pingStartRef = useRef<number>(0);
  const { width: vw, height: vh, isMobileLandscape } = useMobileViewport();

  const presetPx = RADAR_SIZE_META[sizeId].px;
  const maxFitPx = Math.max(140, Math.floor(Math.min(vw, vh) * 0.44));
  const mobileCompactPx = 76;
  const mobileExpandedPx = Math.max(144, Math.min(196, Math.floor(vh * 0.5)));
  const activeSize =
    size ?? (isMobileLandscape ? (mobileExpanded ? mobileExpandedPx : mobileCompactPx) : Math.min(presetPx, maxFitPx));

  useEffect(() => {
    onMobileExpandedChange?.(isMobileLandscape && mobileExpanded);
  }, [isMobileLandscape, mobileExpanded, onMobileExpandedChange]);

  const renderStateRef = useRef({ props, activeSize, scope, isMobileLandscape });
  renderStateRef.current = { props, activeSize, scope, isMobileLandscape };

  const handleCycleSize = () => {
    const next = RADAR_SIZE_ORDER[(RADAR_SIZE_ORDER.indexOf(sizeId) + 1) % RADAR_SIZE_ORDER.length];
    setSizeId(next);
    try {
      window.localStorage.setItem(RADAR_SIZE_STORAGE_KEY, next);
    } catch { /* ignore */ }
    soundEngine.playSfx('ui_click');
  };

  const handleToggleScope = () => {
    const next = scope === 'full' ? 'core' : 'full';
    setScope(next);
    pingStartRef.current = performance.now();
    soundEngine.playRadarToggle(next === 'full');
  };

  const handleRadarPing = () => {
    pingStartRef.current = performance.now();
    const hasHighValueLock = radarBlips.some(
      (b) =>
        b.kind === 'contract_primary' ||
        b.kind === 'expedition_vault' ||
        b.kind === 'extract_point' ||
        b.kind === 'world_event' ||
        b.kind === 'locked_vault' ||
        b.kind === 'ai_hunter' ||
        b.kind === 'dropped_loot' ||
        b.kind === 'courier_pickup' ||
        b.kind === 'courier_dropoff'
    );
    soundEngine.playRadarPing(scope === 'full' ? 1.0 : 1.15);
    if (hasHighValueLock) {
      soundEngine.playRadarLock(1.0);
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastDrawTs = 0;

    const renderFrame = (ts: number) => {
      const { props: curProps, activeSize: curSize, scope: curScope, isMobileLandscape: curMobile } = renderStateRef.current;
      // Throttle radar redraw to ~20fps on mobile landscape to save CPU/GPU budget
      if (curMobile && lastDrawTs > 0 && ts - lastDrawTs < 50) {
        rafId = window.requestAnimationFrame(renderFrame);
        return;
      }
      lastDrawTs = ts;
      const {
        playerCoord: curPlayerCoord,
        heading: curHeading,
        radarBlips: curBlips,
        enclavesFound: curEnclaves = [],
        paintStrokes: curStrokes = [],
        courierRoute: curRoute,
        expedition: curExpedition = null,
      } = curProps;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(curSize * dpr);
      if (canvas.width !== targetW || canvas.height !== targetW) {
        canvas.width = targetW;
        canvas.height = targetW;
      }

      const box = curScope === 'full' ? FULL_BOX : FIFTH_RING_BOX;
      const foundEnclaveSet = new Set(curEnclaves.map((e) => e.enclaveId));

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, curSize, curSize);

      // 1. Midnight lacquer grid backdrop
      ctx.fillStyle = '#0c1220';
      ctx.fillRect(0, 0, curSize, curSize);

      ctx.strokeStyle = 'rgba(243, 199, 94, 0.08)';
      ctx.lineWidth = 1;
      const step = curSize / 4;
      for (let i = 1; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(step * i, 0);
        ctx.lineTo(step * i, curSize);
        ctx.moveTo(0, step * i);
        ctx.lineTo(curSize, step * i);
        ctx.stroke();
      }

      if (curScope === 'full') {
        const [bx0, by0] = project({ x: 615, y: 287 }, box, curSize);
        const [bx1, by1] = project({ x: 14885, y: 14644 }, box, curSize);
        ctx.strokeStyle = 'rgba(120, 170, 210, 0.2)';
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(bx0, by0, bx1 - bx0, by1 - by0);
        ctx.setLineDash([]);
      }

      // 2. Outer-Ring outline + Central Axis
      const [fx0, fy0] = project({ x: FX, y: FY }, box, curSize);
      const [fx1, fy1] = project({ x: FX + FW, y: FY + FH }, box, curSize);
      ctx.strokeStyle = curScope === 'full' ? 'rgba(212, 150, 56, 0.45)' : 'rgba(243, 199, 94, 0.52)';
      ctx.lineWidth = curScope === 'full' ? 1.1 : 1.3;
      ctx.strokeRect(fx0, fy0, fx1 - fx0, fy1 - fy0);

      const [axX, axTop] = project({ x: 7284, y: 9560 }, box, curSize);
      const [, axBot] = project({ x: 7284, y: 10860 }, box, curSize);
      ctx.strokeStyle = 'rgba(201, 59, 43, 0.48)';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(axX, axTop);
      ctx.lineTo(axX, axBot);
      ctx.stroke();
      ctx.setLineDash([]);

      // 3. Free-Flight Sky-Canvas Paint Strokes preview
      if (curStrokes.length > 0) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const stroke of curStrokes) {
          if (stroke.points.length < 2) continue;
          ctx.strokeStyle = stroke.color;
          ctx.lineWidth = Math.max(1.2, Math.min(3, stroke.width * 0.14));
          ctx.beginPath();
          const stride = Math.max(1, Math.floor(stroke.points.length / 80));
          for (let i = 0; i < stroke.points.length; i += stride) {
            const [sx, sy] = project(stroke.points[i], box, curSize);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          const lastPt = stroke.points[stroke.points.length - 1];
          const [lx, ly] = project(lastPt, box, curSize);
          ctx.lineTo(lx, ly);
          ctx.stroke();
        }
      }

      // 4. Environment & landmark blips
      const now = ts * 0.005;

      for (const blip of curBlips) {
        const [bx, by] = project(blip.coord, box, curSize);
        if (blip.kind === 'water') {
          ctx.fillStyle = 'rgba(24, 196, 176, 0.36)';
          ctx.beginPath();
          ctx.arc(bx, by, curScope === 'full' ? 2.1 : 3.2, 0, Math.PI * 2);
          ctx.fill();
        } else if (blip.kind === 'thermal') {
          ctx.strokeStyle = 'rgba(243, 199, 94, 0.48)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(bx, by, 2.8, 0, Math.PI * 2);
          ctx.stroke();
        } else if (blip.kind === 'storm') {
          ctx.fillStyle = 'rgba(136, 152, 222, 0.5)';
          ctx.beginPath();
          ctx.arc(bx, by, 4.2, 0, Math.PI * 2);
          ctx.fill();
        } else if (blip.kind === 'lightning') {
          const warnR = 4 + Math.sin(now * 2.4) * 1.4;
          ctx.strokeStyle = 'rgba(255, 92, 74, 0.92)';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(bx, by, warnR, 0, Math.PI * 2);
          ctx.stroke();
        } else if (blip.kind === 'slalom') {
          ctx.fillStyle = 'rgba(56, 232, 216, 0.85)';
          ctx.fillRect(bx - 1.5, by - 1.5, 3, 3);
        }
      }

      for (const blip of curBlips) {
        if (blip.kind !== 'landmark') continue;
        const [bx, by] = project(blip.coord, box, curSize);
        ctx.fillStyle = blip.discovered ? '#f3c75e' : 'rgba(207, 196, 172, 0.34)';
        ctx.fillRect(bx - 1.3, by - 1.3, 2.6, 2.6);
      }

      // 5. Enclave markers
      const renderedEnclaveCoords: WorldCoord[] = [];
      for (const blip of curBlips) {
        if (blip.kind !== 'enclave_hint' && blip.kind !== 'enclave_found') continue;
        renderedEnclaveCoords.push(blip.coord);
        drawEnclaveMarker(ctx, blip.coord, box, curSize, now, blip.kind === 'enclave_found');
      }
      if (renderedEnclaveCoords.length === 0) {
        for (const enc of BEIJING_ENCLAVES) {
          drawEnclaveMarker(ctx, enc.coord, box, curSize, now, foundEnclaveSet.has(enc.id));
        }
      }

      // 6. Sky Vaults & Express contracts
      for (const blip of curBlips) {
        if (blip.kind === 'expedition_vault') {
          const [bx, by] = project(blip.coord, box, curSize);
          const tierColor =
            blip.color ??
            (blip.vaultTier ? EXPEDITION_TIER_META[blip.vaultTier].color : '#B86BFF');
          const pulse = 4.6 + Math.sin(now * 1.6) * 1.8;
          ctx.strokeStyle = tierColor;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(bx, by, pulse, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = tierColor;
          ctx.beginPath();
          ctx.moveTo(bx, by - 3.3);
          ctx.lineTo(bx + 3.3, by);
          ctx.lineTo(bx, by + 3.3);
          ctx.lineTo(bx - 3.3, by);
          ctx.closePath();
          ctx.fill();
        } else if (blip.kind === 'contract_secondary' || blip.kind === 'contract_primary') {
          const [bx, by] = project(blip.coord, box, curSize);
          const isPrimary = blip.kind === 'contract_primary';
          const pulse = isPrimary ? 5.6 + Math.sin(now * 1.4) * 2.2 : 4.0;
          const isImperial = blip.tier === 'imperial';

          ctx.strokeStyle = isImperial
            ? '#fff0a6'
            : isPrimary
              ? '#38e8d8'
              : 'rgba(243, 199, 94, 0.85)';
          ctx.lineWidth = isPrimary ? 1.8 : 1.2;
          ctx.beginPath();
          ctx.arc(bx, by, pulse, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = isImperial ? '#fff0a6' : isPrimary ? '#38e8d8' : '#f3c75e';
          ctx.beginPath();
          ctx.arc(bx, by, isPrimary ? 3.2 : 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 6b. Mode 2 Expedition Districts, Events, Interactables, Asymmetric Extractions & Rivals
      drawExpeditionRadarLayer(ctx, curBlips, curExpedition, box, curSize, curScope, now, project);

      // 6c. Mode 4 Courier Planned Route Polyline & Hub Blips
      drawCourierRadarLayer(ctx, curBlips, curRoute, box, curSize, now);

      // 7. Sonar ping ring feedback
      const pingElapsed = (ts - pingStartRef.current) / 1000;
      const [px, py] = project(curPlayerCoord, box, curSize);
      if (pingStartRef.current > 0 && pingElapsed >= 0 && pingElapsed < 0.85) {
        const t = pingElapsed / 0.85;
        ctx.strokeStyle = `rgba(93, 232, 214, ${(1 - t) * 0.85})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(px, py, 6 + t * curSize * 0.55, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 8. Player beacon & directional chevron (always on top)
      drawPlayerBeacon(ctx, px, py, curHeading, curSize, ts);

      ctx.restore();
      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const handleCanvasClick = () => {
    handleRadarPing();
    if (isMobileLandscape && size === undefined) setMobileExpanded((prev) => !prev);
  };

  return (
    <div className={`hud-radar-wrap lacquer-panel ${isMobileLandscape && mobileExpanded ? 'hud-radar-wrap--expanded' : ''}`} aria-label="全境空域雷达">
      <div className="hud-radar-head">
        <span>{isMobileLandscape ? '雷达' : '空域雷达'}</span>
        <div className="hud-radar-controls">
          {size === undefined && !isMobileLandscape ? (
            <button type="button" className="hud-radar-size-btn" title="切换雷达尺寸（小 / 中 / 大）" onClick={handleCycleSize}>
              {RADAR_SIZE_META[sizeId].labelZh}
            </button>
          ) : null}
          <button type="button" className="hud-radar-toggle-btn" title="切换全境 / 远环核心雷达视角" onClick={handleToggleScope}>
            {scope === 'full' ? '全境' : '远环'}
          </button>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        className="hud-radar-canvas hud-radar-canvas--clickable"
        style={{ width: activeSize, height: activeSize }}
        title={isMobileLandscape ? '点击展开/收起雷达' : '点击发射雷达声呐脉冲'}
        onClick={handleCanvasClick}
      />
    </div>
  );
}

function drawPlayerBeacon(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  heading: number,
  size: number,
  ts: number
): void {
  const scale = size <= 170 ? 0.92 : size >= 300 ? 1.16 : 1.0;

  // 1. Subtle full-radar crosshair guides pointing straight to player position
  const gap = 13 * scale;
  ctx.save();
  ctx.strokeStyle = 'rgba(118, 255, 240, 0.16)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  ctx.beginPath();
  ctx.moveTo(0, py);
  ctx.lineTo(Math.max(0, px - gap), py);
  ctx.moveTo(Math.min(size, px + gap), py);
  ctx.lineTo(size, py);
  ctx.moveTo(px, 0);
  ctx.lineTo(px, Math.max(0, py - gap));
  ctx.moveTo(px, Math.min(size, py + gap));
  ctx.lineTo(px, size);
  ctx.stroke();
  ctx.setLineDash([]);

  // 2. Dual-phase expanding radar beacon rings
  const cycleMs = 1750;
  for (let i = 0; i < 2; i++) {
    const phase = ((ts + i * (cycleMs * 0.5)) % cycleMs) / cycleMs;
    const eased = 1 - (1 - phase) * (1 - phase);
    const radius = (6.5 + eased * 21) * scale;
    const alpha = (1 - phase) * 0.78;
    ctx.strokeStyle = `rgba(110, 255, 240, ${alpha.toFixed(3)})`;
    ctx.lineWidth = (1.8 - phase * 0.8) * scale;
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 3. Soft luminous halo behind player marker
  const haloR = 16 * scale;
  const halo = ctx.createRadialGradient(px, py, 1, px, py, haloR);
  halo.addColorStop(0, 'rgba(128, 255, 244, 0.48)');
  halo.addColorStop(0.55, 'rgba(72, 236, 220, 0.16)');
  halo.addColorStop(1, 'rgba(72, 236, 220, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(px, py, haloR, 0, Math.PI * 2);
  ctx.fill();

  // 4. Forward heading beam & high-contrast player chevron
  ctx.translate(px, py);
  ctx.rotate(heading + Math.PI * 0.5);

  const beamLen = 28 * scale;
  const beamGrad = ctx.createRadialGradient(0, 0, 2 * scale, 0, 0, beamLen);
  beamGrad.addColorStop(0, 'rgba(130, 255, 244, 0.42)');
  beamGrad.addColorStop(1, 'rgba(130, 255, 244, 0)');
  ctx.fillStyle = beamGrad;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, beamLen, -Math.PI * 0.5 - 0.36, -Math.PI * 0.5 + 0.36);
  ctx.closePath();
  ctx.fill();

  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -8.4 * scale);
  ctx.lineTo(6.0 * scale, 6.0 * scale);
  ctx.lineTo(0, 2.8 * scale);
  ctx.lineTo(-6.0 * scale, 6.0 * scale);
  ctx.closePath();

  // Outer dark casing for contrast on bright paint/landmarks, luminous cyan rim, crisp white core
  ctx.strokeStyle = '#040912';
  ctx.lineWidth = 3.4 * scale;
  ctx.stroke();

  const fillGrad = ctx.createLinearGradient(0, -8.4 * scale, 0, 6.0 * scale);
  fillGrad.addColorStop(0, '#ffffff');
  fillGrad.addColorStop(0.55, '#8cfff4');
  fillGrad.addColorStop(1, '#3be2d0');
  ctx.fillStyle = fillGrad;
  ctx.fill();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.0 * scale;
  ctx.stroke();

  ctx.restore();
}

function drawEnclaveMarker(
  ctx: CanvasRenderingContext2D,
  coord: WorldCoord,
  box: RadarBoundsBox,
  size: number,
  now: number,
  found: boolean
) {
  const [ex, ey] = project(coord, box, size);
  const pulse = 5.4 + Math.sin(now * 1.9) * 1.9;
  ctx.strokeStyle = found ? 'rgba(245, 184, 46, 0.92)' : 'rgba(245, 184, 46, 0.78)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(ex, ey, pulse, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = found ? '#F5B82E' : '#FFE48F';
  ctx.font = 'bold 10px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(found ? '★' : '?', ex, ey + 0.5);
}

function drawCourierRadarLayer(
  ctx: CanvasRenderingContext2D,
  radarBlips: readonly RadarBlip[],
  courierRoute: readonly WorldCoord[] | undefined,
  box: RadarBoundsBox,
  size: number,
  now: number
): void {
  if (courierRoute && courierRoute.length >= 2) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < courierRoute.length - 1; i++) {
      const [x0, y0] = project(courierRoute[i], box, size);
      const [x1, y1] = project(courierRoute[i + 1], box, size);
      const isFirst = i === 0;
      ctx.strokeStyle = isFirst ? 'rgba(245, 184, 46, 0.92)' : 'rgba(60, 230, 154, 0.56)';
      ctx.lineWidth = isFirst ? 2.0 : 1.3;
      ctx.setLineDash(isFirst ? [] : [3, 3]);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  for (const b of radarBlips) {
    if (b.kind !== 'courier_depot') continue;
    const [bx, by] = project(b.coord, box, size);
    const col = b.color ?? '#38D8FF';
    ctx.fillStyle = 'rgba(9, 16, 24, 0.9)';
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(bx, by, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx - 2, by);
    ctx.lineTo(bx + 2, by);
    ctx.moveTo(bx, by - 2);
    ctx.lineTo(bx, by + 2);
    ctx.stroke();
  }

  for (const b of radarBlips) {
    if (b.kind !== 'courier_pickup' && b.kind !== 'courier_dropoff') continue;
    const [bx, by] = project(b.coord, box, size);
    if (b.kind === 'courier_pickup') {
      const col = b.color ?? '#F5B82E';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(bx, by, 4.6 + Math.sin(now * 2.0) * 1.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.strokeStyle = '#091018';
      ctx.lineWidth = 1;
      ctx.fillRect(bx - 2.6, by - 2.6, 5.2, 5.2);
      ctx.strokeRect(bx - 2.6, by - 2.6, 5.2, 5.2);
    } else {
      const col = b.color ?? '#3CE69A';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      ctx.arc(bx, by, 5.2 + Math.sin(now * 2.2) * 1.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.strokeStyle = '#091018';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bx, by - 3.6);
      ctx.lineTo(bx + 3.6, by);
      ctx.lineTo(bx, by + 3.6);
      ctx.lineTo(bx - 3.6, by);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
}
