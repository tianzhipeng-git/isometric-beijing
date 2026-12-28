import { useEffect, useMemo, useRef, type MouseEvent } from 'react';
import { MAP_CONSTANTS, type LandmarkDef, type SkywritingBounds, type SkywritingStroke, type WorldCoord } from '../types';

export interface SkywritingPreviewCanvasProps {
  open: boolean;
  strokes: readonly SkywritingStroke[];
  bounds: SkywritingBounds;
  centerCoord: WorldCoord;
  spanKm: number;
  turnRadiusMeters: number;
  featuredLandmarks: readonly LandmarkDef[];
  selectedLandmarkId: string | null;
  onSelectCoord: (coord: WorldCoord) => void;
}

const RING_BOXES = [
  { x0: 7020, y0: 10185, x1: 7555, y1: 10655, label: '内环' },
  { x0: 6810, y0: 9975, x1: 7765, y1: 10855, label: '中环' },
  { x0: 6535, y0: 9705, x1: 8045, y1: 11105, label: '外环' },
  { x0: 6016, y0: 9344, x1: 8448, y1: 11776, label: '远环' },
];

interface ViewBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function computePreviewProjection(w: number, h: number, vb: ViewBounds) {
  const worldW = Math.max(400, vb.maxX - vb.minX);
  const worldH = Math.max(300, vb.maxY - vb.minY);
  const scale = Math.min((w - 28) / worldW, (h - 28) / worldH);
  const ox = (w - worldW * scale) * 0.5;
  const oy = (h - worldH * scale) * 0.5;
  return { scale, ox, oy };
}

export function SkywritingPreviewCanvas({
  open,
  strokes,
  bounds,
  centerCoord,
  spanKm,
  turnRadiusMeters,
  featuredLandmarks,
  selectedLandmarkId,
  onSelectCoord,
}: SkywritingPreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const viewBounds = useMemo<ViewBounds>(() => {
    const spanPx = Math.max(bounds.width, bounds.height, spanKm * 80);
    const pad = Math.max(480, spanPx * 0.85);
    const minX = Math.max(0, Math.min(bounds.minX, centerCoord.x) - pad);
    const maxX = Math.min(MAP_CONSTANTS.COARSE_SIZE, Math.max(bounds.maxX, centerCoord.x) + pad);
    const minY = Math.max(0, Math.min(bounds.minY, centerCoord.y) - pad);
    const maxY = Math.min(MAP_CONSTANTS.COARSE_SIZE, Math.max(bounds.maxY, centerCoord.y) + pad);
    return { minX, maxX, minY, maxY };
  }, [bounds, centerCoord, spanKm]);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const { scale, ox, oy } = computePreviewProjection(w, h, viewBounds);
    const toPx = (wx: number, wy: number) => ({
      x: ox + (wx - viewBounds.minX) * scale,
      y: oy + (wy - viewBounds.minY) * scale,
    });

    ctx.fillStyle = '#0d1422';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(243, 199, 94, 0.06)';
    ctx.lineWidth = 1;
    for (let gx = 40; gx < w; gx += 48) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke(); }
    for (let gy = 40; gy < h; gy += 48) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke(); }

    // Playable airspace border
    const full = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
    const wb0 = toPx(full.minX, full.minY);
    const wb1 = toPx(full.maxX, full.maxY);
    ctx.save();
    ctx.strokeStyle = 'rgba(104, 228, 205, 0.26)';
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(wb0.x, wb0.y, wb1.x - wb0.x, wb1.y - wb0.y);
    ctx.restore();

    ctx.font = '600 10px "PingFang SC", sans-serif';
    for (const r of RING_BOXES) {
      const p0 = toPx(r.x0, r.y0);
      const p1 = toPx(r.x1, r.y1);
      ctx.strokeStyle = 'rgba(243, 199, 94, 0.2)';
      ctx.strokeRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
      ctx.fillStyle = 'rgba(243, 199, 94, 0.42)';
      ctx.fillText(r.label, p1.x - 24, p0.y + 11);
    }

    const ax0 = toPx(7284, 9200);
    const ax1 = toPx(7289, 11400);
    ctx.strokeStyle = 'rgba(232, 96, 72, 0.34)';
    ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(ax0.x, ax0.y); ctx.lineTo(ax1.x, ax1.y); ctx.stroke();
    ctx.setLineDash([]);

    for (const lm of featuredLandmarks) {
      const p = toPx(lm.coord.x, lm.coord.y);
      if (p.x < 4 || p.x > w - 4 || p.y < 4 || p.y > h - 4) continue;
      ctx.fillStyle = lm.id === selectedLandmarkId ? '#F5C445' : 'rgba(214, 204, 186, 0.55)';
      ctx.beginPath(); ctx.arc(p.x, p.y, lm.id === selectedLandmarkId ? 4 : 2.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillText(lm.sealGlyph, p.x + 6, p.y + 3);
    }

    const actualCenter = strokes.length > 0 ? { x: bounds.centerX, y: bounds.centerY } : centerCoord;
    const cp = toPx(actualCenter.x, actualCenter.y);
    ctx.strokeStyle = 'rgba(104, 228, 205, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cp.x - 9, cp.y); ctx.lineTo(cp.x + 9, cp.y);
    ctx.moveTo(cp.x, cp.y - 9); ctx.lineTo(cp.x, cp.y + 9);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.setLineDash([3, 4]);
    for (let i = 1; i < strokes.length; i++) {
      const prev = strokes[i - 1].points;
      const cur = strokes[i].points;
      if (prev.length === 0 || cur.length === 0) continue;
      const a = toPx(prev[prev.length - 1].x, prev[prev.length - 1].y);
      const b = toPx(cur[0].x, cur[0].y);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.setLineDash([]);

    for (const s of strokes) {
      if (s.points.length < 2) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.shadowColor = s.color;
      ctx.shadowBlur = 8;
      const lw = Math.max(2, Math.min(8, s.width * 0.28));
      ctx.lineWidth = lw;
      const first = toPx(s.points[0].x, s.points[0].y);
      const last = toPx(s.points[s.points.length - 1].x, s.points[s.points.length - 1].y);
      if (s.points.length === 2 && Math.hypot(last.x - first.x, last.y - first.y) < 0.6) {
        ctx.beginPath();
        ctx.arc(first.x, first.y, lw * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < s.points.length; i++) {
          const pt = toPx(s.points[i].x, s.points[i].y);
          ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
  }, [open, viewBounds, bounds, strokes, centerCoord, featuredLandmarks, selectedLandmarkId]);

  const handleClick = (e: MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const { scale, ox, oy } = computePreviewProjection(canvas.width, canvas.height, viewBounds);
    const full = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
    const turnRPx = turnRadiusMeters / MAP_CONSTANTS.METERS_PER_COARSE_PX;
    const safeMargin = Math.max(240, Math.ceil(turnRPx * 2.5));
    const halfW = strokes.length > 0 ? bounds.width * 0.5 : 160;
    const halfH = strokes.length > 0 ? bounds.height * 0.5 : 160;
    const minX = Math.min(full.maxX - safeMargin, full.minX + safeMargin + halfW);
    const maxX = Math.max(minX, full.maxX - safeMargin - halfW);
    const minY = Math.min(full.maxY - safeMargin, full.minY + safeMargin + halfH);
    const maxY = Math.max(minY, full.maxY - safeMargin - halfH);
    onSelectCoord({
      x: Math.round(Math.max(minX, Math.min(maxX, viewBounds.minX + (cx - ox) / scale))),
      y: Math.round(Math.max(minY, Math.min(maxY, viewBounds.minY + (cy - oy) / scale))),
    });
  };

  return (
    <div className="sw-preview-frame">
      <canvas
        ref={canvasRef}
        width={560}
        height={420}
        className="sw-preview-canvas"
        onClick={handleClick}
        aria-label="空域航迹预览，点击可调整落点"
      />
      <div className="sw-preview-meta mono-num">
        <span>点击地图调整落点</span>
        <span>
          {strokes.length} 笔 · {spanKm.toFixed(1)} km · 转弯半径 {turnRadiusMeters}m
        </span>
      </div>
    </div>
  );
}
