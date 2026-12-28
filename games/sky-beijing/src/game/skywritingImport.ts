/**
 * Vectorization & raster/CJK/SVG import utilities for Skywriting Studio:
 * - Stack-safe iterative Douglas-Peucker polyline simplification & uniform resampling
 * - Salience-ranked stroke & point budgeting (strictly bounded output for flyability)
 * - Fast area-averaged early downscale + adaptive Line-Art Thinning / Smoothed-Sobel NMS Contour extraction
 * - Unified file size / format guardrails for SVG & raster uploads
 */

import type { NormalizedStroke, WorldCoord } from '../types';
import { isCjkChar } from './skywritingFont';
import {
  extractSmoothedSobelEdges,
  MAX_THIN_PASSES,
  stripSolidInterior,
  traceSkeletonToPolylines,
  zhangSuenThin,
} from './skywritingSkeleton';
import { MAX_SVG_TEXT_CHARS, parseSvgToNormalizedStrokes as parseSvgWithSimplifier } from './skywritingSvg';

export const MAX_SVG_FILE_BYTES = MAX_SVG_TEXT_CHARS; // 2 MB
export const MAX_RASTER_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_RASTER_WORK_DIM = 224;
export const MAX_IMPORT_STROKES = 80;
export const MAX_IMPORT_POINTS = 2400;

export interface ImportStrokesResult {
  strokes: NormalizedStroke[];
  simplified: boolean;
  rawStrokeCount: number;
}

export interface ImportedFileOutcome {
  ok: true;
  kind: 'svg' | 'image';
  label: string;
  strokes: NormalizedStroke[];
  preferSourceColors: boolean;
  notice?: string;
}

export interface ImportedFileError {
  ok: false;
  error: string;
}

function pointToSegDistSq(p: WorldCoord, a: WorldCoord, b: WorldCoord): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const px = a.x + t * dx;
  const py = a.y + t * dy;
  return (p.x - px) ** 2 + (p.y - py) ** 2;
}

/** Stack-safe iterative Douglas-Peucker polyline simplification. */
export function simplifyPolyline(points: readonly WorldCoord[], epsilon: number): WorldCoord[] {
  const clean: WorldCoord[] = [];
  for (const p of points) {
    if (Number.isFinite(p.x) && Number.isFinite(p.y)) clean.push({ x: p.x, y: p.y });
  }
  const n = clean.length;
  if (n <= 2) return clean;

  const epsSq = Math.max(0, epsilon) * Math.max(0, epsilon);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: number[] = [0, n - 1];

  while (stack.length > 0) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    let maxDistSq = -1;
    let splitIdx = -1;
    const first = clean[start];
    const last = clean[end];
    for (let i = start + 1; i < end; i++) {
      const dSq = pointToSegDistSq(clean[i], first, last);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        splitIdx = i;
      }
    }
    if (splitIdx > start && maxDistSq > epsSq) {
      keep[splitIdx] = 1;
      stack.push(start, splitIdx, splitIdx, end);
    }
  }

  const out: WorldCoord[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(clean[i]);
  return out;
}

export function resamplePolyline(points: readonly WorldCoord[], maxStep: number): WorldCoord[] {
  if (points.length < 2) return points.map((p) => ({ x: p.x, y: p.y }));
  const safeStep = Math.max(1e-3, maxStep);
  const out: WorldCoord[] = [{ x: points[0].x, y: points[0].y }];
  for (let i = 1; i < points.length; i++) {
    const prev = out[out.length - 1];
    const curr = points[i];
    if (!Number.isFinite(curr.x) || !Number.isFinite(curr.y)) continue;
    const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    if (dist <= 1e-3) continue;
    const steps = Math.max(1, Math.min(200, Math.ceil(dist / safeStep)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push({ x: prev.x + (curr.x - prev.x) * t, y: prev.y + (curr.y - prev.y) * t });
    }
  }
  return out;
}

function strokeMetrics(pts: readonly WorldCoord[]): { arcLen: number; diag: number } {
  let arcLen = 0;
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    if (i > 0) arcLen += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
  }
  return { arcLen, diag: Number.isFinite(minX) ? Math.hypot(maxX - minX, maxY - minY) : 0 };
}

function subsamplePolyline(pts: readonly WorldCoord[], targetCount: number): WorldCoord[] {
  const n = pts.length;
  if (n <= targetCount || targetCount < 2) return pts.map((p) => ({ x: p.x, y: p.y }));
  const out: WorldCoord[] = [];
  const last = n - 1;
  for (let i = 0; i < targetCount; i++) {
    const p = pts[Math.round((i * last) / (targetCount - 1))];
    out.push({ x: p.x, y: p.y });
  }
  return out;
}

/** Ranks strokes by visual salience (arc length + span) and enforces strict stroke & point budgets. */
export function capStrokesToBudget(
  raw: readonly NormalizedStroke[],
  maxStrokes = MAX_IMPORT_STROKES,
  maxPoints = MAX_IMPORT_POINTS,
  alreadyTruncated = false
): ImportStrokesResult {
  const scored: { stroke: NormalizedStroke; salience: number; diag: number }[] = [];
  for (const s of raw) {
    const pts: WorldCoord[] = [];
    for (const p of s.points) {
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) pts.push({ x: p.x, y: p.y });
    }
    if (pts.length < 2) continue;
    const { arcLen, diag } = strokeMetrics(pts);
    if (arcLen <= 1e-5) continue;
    scored.push({ stroke: { ...s, points: pts }, salience: arcLen + diag * 0.35, diag });
  }

  const rawStrokeCount = scored.length;
  let simplified = alreadyTruncated;

  if (scored.length > maxStrokes) {
    scored.sort((a, b) => b.salience - a.salience);
    scored.length = maxStrokes;
    simplified = true;
  }

  let totalPts = scored.reduce((acc, item) => acc + item.stroke.points.length, 0);
  if (totalPts > maxPoints && scored.length > 0) {
    simplified = true;
    for (const mult of [0.006, 0.012, 0.025, 0.05]) {
      totalPts = 0;
      for (const item of scored) {
        if (item.stroke.points.length > 6) {
          const eps = Math.max(1e-3, item.diag * mult);
          const simp = simplifyPolyline(item.stroke.points, eps);
          if (simp.length >= 2) item.stroke = { ...item.stroke, points: simp };
        }
        totalPts += item.stroke.points.length;
      }
      if (totalPts <= maxPoints) break;
    }

    if (totalPts > maxPoints) {
      const ratio = maxPoints / totalPts;
      let running = 0;
      for (let i = 0; i < scored.length; i++) {
        const remainStrokes = scored.length - i - 1;
        const maxForThis = Math.max(2, maxPoints - running - remainStrokes * 2);
        const target = Math.min(maxForThis, Math.max(2, Math.floor(scored[i].stroke.points.length * ratio)));
        const sub = subsamplePolyline(scored[i].stroke.points, target);
        scored[i].stroke = { ...scored[i].stroke, points: sub };
        running += sub.length;
      }
    }
  }

  return { strokes: scored.map((x) => x.stroke), simplified, rawStrokeCount };
}

export function parseSvgToStrokesDetailed(svgText: string): ImportStrokesResult {
  const parsed = parseSvgWithSimplifier(svgText, simplifyPolyline);
  return capStrokesToBudget(parsed.strokes, MAX_IMPORT_STROKES, MAX_IMPORT_POINTS, parsed.truncated);
}

export function parseSvgToNormalizedStrokes(svgText: string): NormalizedStroke[] {
  return parseSvgToStrokesDetailed(svgText).strokes;
}

/** Offscreen canvas skeleton fallback for any Unicode/CJK glyph not in the hand-crafted table. */
export function rasterizeGlyphToNormalizedStrokes(
  ch: string
): { width: number; strokes: WorldCoord[][] } | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 46px "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ch, size * 0.5, size * 0.52);

  const img = ctx.getImageData(0, 0, size, size).data;
  const bin = new Uint8Array(size * size);
  let fg = 0;
  for (let i = 0; i < size * size; i++) {
    if (img[i * 4 + 3] > 96) { bin[i] = 1; fg++; }
  }
  if (fg < 8) return null;

  const skel = zhangSuenThin(bin, size, size, 18);
  const { polylines } = traceSkeletonToPolylines(skel, size, size, simplifyPolyline, 4, 1.8);
  if (polylines.length === 0) return null;

  const pad = 8;
  const span = size - pad * 2;
  const strokes = polylines.map((pts) =>
    pts.map((p) => ({
      x: Math.max(0, Math.min(1, (p.x - pad) / span)),
      y: Math.max(0, Math.min(1, (p.y - pad) / span)),
    }))
  );
  return { width: isCjkChar(ch) ? 0.96 : 0.72, strokes };
}

/** Fast bounded box-averaged downscale (samples up to 4x4 taps per destination pixel). */
function downscaleRgba(
  src: Uint8ClampedArray,
  sw: number,
  sh: number,
  maxDim: number
): { data: Uint8ClampedArray; w: number; h: number } {
  const maxSide = Math.max(sw, sh);
  if (maxSide <= maxDim) return { data: src, w: sw, h: sh };
  const scale = maxDim / maxSide;
  const dw = Math.max(2, Math.round(sw * scale));
  const dh = Math.max(2, Math.round(sh * scale));
  const out = new Uint8ClampedArray(dw * dh * 4);
  const cellW = sw / dw;
  const cellH = sh / dh;
  const tapsX = Math.max(1, Math.min(4, Math.ceil(cellW)));
  const tapsY = Math.max(1, Math.min(4, Math.ceil(cellH)));
  const invTaps = 1 / (tapsX * tapsY);

  for (let y = 0; y < dh; y++) {
    const sy0 = y * cellH;
    for (let x = 0; x < dw; x++) {
      const sx0 = x * cellW;
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let ty = 0; ty < tapsY; ty++) {
        const sy = Math.min(sh - 1, Math.floor(sy0 + ((ty + 0.5) * cellH) / tapsY));
        const rowOff = sy * sw;
        for (let tx = 0; tx < tapsX; tx++) {
          const sx = Math.min(sw - 1, Math.floor(sx0 + ((tx + 0.5) * cellW) / tapsX));
          const so = (rowOff + sx) * 4;
          r += src[so]; g += src[so + 1]; b += src[so + 2]; a += src[so + 3];
        }
      }
      const doff = (y * dw + x) * 4;
      out[doff] = r * invTaps;
      out[doff + 1] = g * invTaps;
      out[doff + 2] = b * invTaps;
      out[doff + 3] = a * invTaps;
    }
  }
  return { data: out, w: dw, h: dh };
}

export function rasterImageDataToStrokesDetailed(
  rawData: Uint8ClampedArray,
  origW: number,
  origH: number
): ImportStrokesResult {
  if (origW < 4 || origH < 4 || rawData.length < origW * origH * 4) {
    return { strokes: [], simplified: false, rawStrokeCount: 0 };
  }

  const { data, w, h } = downscaleRgba(rawData, origW, origH, MAX_RASTER_WORK_DIM);
  if (w < 4 || h < 4) return { strokes: [], simplified: false, rawStrokeCount: 0 };

  const n = w * h;
  const luma = new Float32Array(n);
  let borderLumaSum = 0; let borderCount = 0; let opaqueCount = 0;
  let minL = 255; let maxL = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const off = idx * 4;
      const a = data[off + 3] / 255;
      if (a > 0.15) opaqueCount++;
      const r = data[off] * a + 255 * (1 - a);
      const g = data[off + 1] * a + 255 * (1 - a);
      const b = data[off + 2] * a + 255 * (1 - a);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      luma[idx] = lum;
      if (lum < minL) minL = lum;
      if (lum > maxL) maxL = lum;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { borderLumaSum += lum; borderCount++; }
    }
  }
  if (opaqueCount < 8 || maxL - minL < 14) {
    return { strokes: [], simplified: false, rawStrokeCount: 0 };
  }

  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[Math.max(0, Math.min(255, Math.round(luma[i])))]++;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * hist[t];
  let sumB = 0; let wB = 0;
  let bestVar = -1; let bestStart = 127; let bestEnd = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar + 1e-6) { bestVar = between; bestStart = t; bestEnd = t; }
    else if (Math.abs(between - bestVar) <= 1e-6) bestEnd = t;
  }
  if (bestVar <= 0) return { strokes: [], simplified: false, rawStrokeCount: 0 };
  const threshold = (bestStart + bestEnd) * 0.5;

  const darkForeground = (borderCount > 0 ? borderLumaSum / borderCount : 255) > threshold;
  const bin = new Uint8Array(n);
  let fgCount = 0;
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] < 40) continue;
    if (darkForeground ? luma[i] <= threshold : luma[i] > threshold) { bin[i] = 1; fgCount++; }
  }

  const fgRatio = fgCount / n;
  let alternations = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const c = bin[row + x];
      if (c !== bin[row + x - 1] && c !== bin[row + x + 1]) alternations++;
    }
  }
  const altRatio = alternations / Math.max(1, n);

  // Clean line art uses centerline Zhang-Suen thinning; dense photos/UI/noise use smoothed Sobel NMS contours
  let edgeMode = fgRatio > 0.36 || maxL - minL < 36 || altRatio > 0.25;
  let skel: Uint8Array | null = null;
  if (!edgeMode) {
    skel = zhangSuenThin(bin, w, h, MAX_THIN_PASSES);
    if (stripSolidInterior(skel, w, h) > 12) {
      edgeMode = true;
      skel = null;
    }
  }
  if (!skel) skel = extractSmoothedSobelEdges(luma, w, h);

  const { polylines, truncated } = traceSkeletonToPolylines(skel, w, h, simplifyPolyline, edgeMode ? 6 : 5, 2.0);
  const colored: NormalizedStroke[] = polylines.map((pts) => {
    let rSum = 0; let gSum = 0; let bSum = 0; let cnt = 0;
    for (const p of pts) {
      const ix = Math.max(0, Math.min(w - 1, Math.round(p.x)));
      const iy = Math.max(0, Math.min(h - 1, Math.round(p.y)));
      const off = (iy * w + ix) * 4;
      if (data[off + 3] > 60) {
        rSum += data[off]; gSum += data[off + 1]; bSum += data[off + 2]; cnt++;
      }
    }
    let color: string | undefined;
    if (cnt > 0) {
      const r = Math.round(rSum / cnt); const g = Math.round(gSum / cnt); const b = Math.round(bSum / cnt);
      if (Math.max(r, g, b) - Math.min(r, g, b) > 38) {
        color = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
      }
    }
    return { points: pts, color };
  });

  return capStrokesToBudget(colored, MAX_IMPORT_STROKES, MAX_IMPORT_POINTS, truncated || (edgeMode && colored.length >= 24));
}

export function rasterImageDataToNormalizedStrokes(
  data: Uint8ClampedArray,
  w: number,
  h: number
): NormalizedStroke[] {
  return rasterImageDataToStrokesDetailed(data, w, h).strokes;
}

export async function parseRasterImageFileDetailed(file: File): Promise<ImportStrokesResult> {
  if (typeof document === 'undefined') return { strokes: [], simplified: false, rawStrokeCount: 0 };
  if (file.size === 0) throw new Error('文件为空，请重新选择');
  if (file.size > MAX_RASTER_FILE_BYTES) throw new Error('图片不能超过 15 MB');

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片加载失败'));
      el.src = url;
    });
    const maxDim = Math.max(1, img.naturalWidth, img.naturalHeight);
    const scale = Math.min(1, MAX_RASTER_WORK_DIM / maxDim);
    const w = Math.max(4, Math.round(img.naturalWidth * scale));
    const h = Math.max(4, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { strokes: [], simplified: false, rawStrokeCount: 0 };
    ctx.drawImage(img, 0, 0, w, h);
    return rasterImageDataToStrokesDetailed(ctx.getImageData(0, 0, w, h).data, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function parseRasterImageFileToStrokes(file: File): Promise<NormalizedStroke[]> {
  return (await parseRasterImageFileDetailed(file)).strokes;
}

/** Unified file-upload entry point with size/format validation and concise Chinese user feedback. */
export async function importSkywritingFile(file: File): Promise<ImportedFileOutcome | ImportedFileError> {
  if (file.size === 0) return { ok: false, error: '文件为空，请重新选择' };
  const name = file.name.toLowerCase();
  const isSvg = name.endsWith('.svg') || file.type === 'image/svg+xml';
  const isRaster = !isSvg && (file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(name));

  if (!isSvg && !isRaster) return { ok: false, error: '仅支持 .svg / .png / .jpg / .webp 文件' };

  try {
    if (isSvg) {
      if (file.size > MAX_SVG_FILE_BYTES) return { ok: false, error: 'SVG 文件不能超过 2 MB' };
      const svgText = await file.text();
      const res = parseSvgToStrokesDetailed(svgText);
      if (res.strokes.length === 0) return { ok: false, error: '未在 SVG 中检测到可绘制路径' };
      return {
        ok: true,
        kind: 'svg',
        label: file.name.replace(/\.svg$/i, ''),
        strokes: res.strokes,
        preferSourceColors: res.strokes.some((s) => Boolean(s.color)),
        notice: res.simplified ? `图形较复杂，已自动精简为 ${res.strokes.length} 笔` : undefined,
      };
    }

    if (file.size > MAX_RASTER_FILE_BYTES) return { ok: false, error: '图片不能超过 15 MB' };
    const res = await parseRasterImageFileDetailed(file);
    if (res.strokes.length === 0) {
      return { ok: false, error: '未提取到清晰线条，建议换用高对比图形' };
    }
    return {
      ok: true,
      kind: 'image',
      label: file.name.replace(/\.(png|jpe?g|webp)$/i, ''),
      strokes: res.strokes,
      preferSourceColors: false,
      notice: res.simplified ? `图像较复杂，已自动精简为 ${res.strokes.length} 笔` : undefined,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error && err.message ? err.message : '文件解析失败，请更换图形重试' };
  }
}
