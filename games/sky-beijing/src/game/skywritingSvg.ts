/**
 * SVG document & primitive vector extraction for Skywriting Studio.
 * Supports inherited `<g>`/inline-style colors, exclusion of non-rendered containers
 * (`<defs>`, `<clipPath>`, `<mask>`, `<symbol>`, `<pattern>`), full primitive parity across
 * browser DOM and headless Node environments, and strict element/text-size budgets.
 * Low-level W3C path `d` parsing lives in `skywritingSvgPath.ts`.
 */

import type { NormalizedStroke, WorldCoord } from '../types';
import {
  isSafeCoord,
  MAX_COORD_ABS,
  MAX_SUBPATH_RAW_POINTS,
  MAX_SVG_RAW_STROKES,
  parseSvgPathToSubpaths,
  splitSvgPathSubpaths,
} from './skywritingSvgPath';

export { parseSvgPathToSubpaths, splitSvgPathSubpaths };

export const MAX_SVG_TEXT_CHARS = 2 * 1024 * 1024;
const MAX_SVG_ELEMENTS = 1200;
const MAX_DOM_SPLIT_SUBPATHS = 16;

const SKIP_CONTAINER_TAGS = new Set([
  'defs', 'clippath', 'mask', 'symbol', 'pattern', 'marker', 'metadata', 'title', 'desc',
]);

export interface SvgParseResult {
  strokes: NormalizedStroke[];
  truncated: boolean;
  rawStrokeCount: number;
}

function normalizeCssColor(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const t = raw.trim();
  if (!t || t === 'none' || t === 'transparent' || t.startsWith('url(')) return undefined;
  return t;
}

function parseInlineStyleProp(styleText: string | null | undefined, prop: string): string | undefined {
  if (!styleText) return undefined;
  return new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i').exec(styleText)?.[1]?.trim();
}

function isHidden(displayAttr?: string | null, visAttr?: string | null, styleAttr?: string | null): boolean {
  const d = (parseInlineStyleProp(styleAttr, 'display') ?? displayAttr ?? '').trim().toLowerCase();
  const v = (parseInlineStyleProp(styleAttr, 'visibility') ?? visAttr ?? '').trim().toLowerCase();
  return d === 'none' || v === 'hidden' || v === 'collapse';
}

function resolveBrowserElementColor(el: Element): string | undefined {
  let strokeRaw: string | undefined;
  let fillRaw: string | undefined;
  let cur: Element | null = el;
  let depth = 0;
  while (cur && depth < 128) {
    const style = cur.getAttribute('style');
    if (strokeRaw === undefined) strokeRaw = parseInlineStyleProp(style, 'stroke') ?? cur.getAttribute('stroke') ?? undefined;
    if (fillRaw === undefined) fillRaw = parseInlineStyleProp(style, 'fill') ?? cur.getAttribute('fill') ?? undefined;
    if (strokeRaw !== undefined && fillRaw !== undefined) break;
    if (cur.tagName.toLowerCase() === 'svg') break;
    cur = cur.parentElement;
    depth++;
  }
  return normalizeCssColor(strokeRaw) ?? normalizeCssColor(fillRaw);
}

function isInsideSkippedContainer(el: Element): boolean {
  let cur: Element | null = el.parentElement;
  let depth = 0;
  while (cur && depth < 256) {
    if (SKIP_CONTAINER_TAGS.has(cur.tagName.toLowerCase())) return true;
    if (isHidden(cur.getAttribute('display'), cur.getAttribute('visibility'), cur.getAttribute('style'))) return true;
    if (cur.tagName.toLowerCase() === 'svg') break;
    cur = cur.parentElement;
    depth++;
  }
  return false;
}

function getAttr(attrs: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2]) : undefined;
}

function getNumAttr(attrs: string, name: string, fallback = 0): number {
  const raw = getAttr(attrs, name);
  if (raw == null) return fallback;
  const v = Number.parseFloat(raw);
  return Number.isFinite(v) && Math.abs(v) <= MAX_COORD_ABS ? v : fallback;
}

function parsePointsAttr(raw: string | undefined, closeLoop: boolean): WorldCoord[] {
  if (!raw) return [];
  const nums = raw.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g);
  if (!nums || nums.length < 4) return [];
  const pts: WorldCoord[] = [];
  const limit = Math.min(nums.length, MAX_SUBPATH_RAW_POINTS * 2);
  for (let i = 0; i + 1 < limit; i += 2) {
    const px = Number(nums[i]); const py = Number(nums[i + 1]);
    if (!isSafeCoord(px, py)) continue;
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(px - prev.x, py - prev.y) > 1e-5) pts.push({ x: px, y: py });
  }
  if (closeLoop && pts.length >= 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) > 1e-5) {
    pts.push({ x: pts[0].x, y: pts[0].y });
  }
  return pts;
}

function sampleEllipse(cx: number, cy: number, rx: number, ry: number, steps = 24): WorldCoord[] {
  if (rx <= 1e-4 || ry <= 1e-4 || !isSafeCoord(cx, cy)) return [];
  const pts: WorldCoord[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  }
  return pts;
}

function sampleRect(x: number, y: number, w: number, h: number, rxIn: number, ryIn: number): WorldCoord[] {
  if (w <= 1e-4 || h <= 1e-4 || !isSafeCoord(x, y)) return [];
  const rx = Math.min(w * 0.5, Math.max(0, rxIn));
  const ry = Math.min(h * 0.5, Math.max(0, ryIn));
  if (rx < 1e-3 || ry < 1e-3) {
    return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y }];
  }
  const d =
    `M ${x + rx} ${y} H ${x + w - rx} A ${rx} ${ry} 0 0 1 ${x + w} ${y + ry} ` +
    `V ${y + h - ry} A ${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h} ` +
    `H ${x + rx} A ${rx} ${ry} 0 0 1 ${x} ${y + h - ry} ` +
    `V ${y + ry} A ${rx} ${ry} 0 0 1 ${x + rx} ${y} Z`;
  return parseSvgPathToSubpaths(d, 2).subpaths[0] ?? [];
}

function adaptiveSimplifyStroke(
  pts: readonly WorldCoord[],
  simplifyFn: (points: readonly WorldCoord[], epsilon: number) => WorldCoord[]
): WorldCoord[] {
  if (pts.length <= 2) return pts.map((p) => ({ x: p.x, y: p.y }));
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY);
  if (diag <= 1e-5) return [];
  return simplifyFn(pts, Math.max(1e-4, diag * 0.0025));
}

function parseSvgNodeFallback(
  svgText: string,
  simplifyFn: (points: readonly WorldCoord[], epsilon: number) => WorldCoord[]
): SvgParseResult {
  const results: NormalizedStroke[] = [];
  const stripped = svgText.replace(/<!--[\s\S]*?-->/g, '');
  const tagRe = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  const stack: { tag: string; skip: boolean; strokeRaw?: string; fillRaw?: string }[] = [];
  let skipDepth = 0;
  let elemCount = 0;
  let truncated = false;

  const pushStroke = (pts: WorldCoord[], color?: string) => {
    const simplified = adaptiveSimplifyStroke(pts, simplifyFn);
    if (simplified.length < 2) return;
    if (results.length < MAX_SVG_RAW_STROKES) results.push({ points: simplified, color });
    else truncated = true;
  };

  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(stripped)) !== null) {
    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrs = m[3] ?? '';
    const selfClose = m[4] === '/';

    if (isClose) {
      for (let i = stack.length - 1; i >= 0; i--) {
        const popped = stack.pop()!;
        if (popped.skip) skipDepth = Math.max(0, skipDepth - 1);
        if (popped.tag === tag) break;
      }
      continue;
    }

    const parent = stack.length > 0 ? stack[stack.length - 1] : undefined;
    const style = getAttr(attrs, 'style');
    const effStroke = parseInlineStyleProp(style, 'stroke') ?? getAttr(attrs, 'stroke') ?? parent?.strokeRaw;
    const effFill = parseInlineStyleProp(style, 'fill') ?? getAttr(attrs, 'fill') ?? parent?.fillRaw;
    const shouldSkip = SKIP_CONTAINER_TAGS.has(tag) || isHidden(getAttr(attrs, 'display'), getAttr(attrs, 'visibility'), style);

    if (!selfClose) {
      stack.push({ tag, skip: shouldSkip, strokeRaw: effStroke, fillRaw: effFill });
      if (shouldSkip) skipDepth++;
    }
    if (skipDepth > 0 || shouldSkip) continue;

    const isGeom = tag === 'path' || tag === 'line' || tag === 'polyline' || tag === 'polygon' || tag === 'circle' || tag === 'ellipse' || tag === 'rect';
    if (!isGeom) continue;

    if (elemCount++ >= MAX_SVG_ELEMENTS || results.length >= MAX_SVG_RAW_STROKES) {
      truncated = true;
      break;
    }

    const color = normalizeCssColor(effStroke) ?? normalizeCssColor(effFill);
    if (tag === 'path') {
      const d = getAttr(attrs, 'd');
      if (d) {
        const parsed = parseSvgPathToSubpaths(d, MAX_SVG_RAW_STROKES - results.length);
        if (parsed.truncated) truncated = true;
        for (const pts of parsed.subpaths) pushStroke(pts, color);
      }
    } else if (tag === 'line') {
      const x1 = getNumAttr(attrs, 'x1', NaN); const y1 = getNumAttr(attrs, 'y1', NaN);
      const x2 = getNumAttr(attrs, 'x2', NaN); const y2 = getNumAttr(attrs, 'y2', NaN);
      if (isSafeCoord(x1, y1) && isSafeCoord(x2, y2) && Math.hypot(x2 - x1, y2 - y1) > 1e-4) {
        pushStroke([{ x: x1, y: y1 }, { x: x2, y: y2 }], color);
      }
    } else if (tag === 'polyline' || tag === 'polygon') {
      const pts = parsePointsAttr(getAttr(attrs, 'points'), tag === 'polygon');
      if (pts.length >= 2) pushStroke(pts, color);
    } else if (tag === 'circle') {
      const r = getNumAttr(attrs, 'r');
      const pts = sampleEllipse(getNumAttr(attrs, 'cx'), getNumAttr(attrs, 'cy'), r, r);
      if (pts.length >= 2) pushStroke(pts, color);
    } else if (tag === 'ellipse') {
      const pts = sampleEllipse(getNumAttr(attrs, 'cx'), getNumAttr(attrs, 'cy'), getNumAttr(attrs, 'rx'), getNumAttr(attrs, 'ry'));
      if (pts.length >= 2) pushStroke(pts, color);
    } else if (tag === 'rect') {
      const rxAttr = getAttr(attrs, 'rx'); const ryAttr = getAttr(attrs, 'ry');
      const rx = rxAttr != null ? Number.parseFloat(rxAttr) : (ryAttr != null ? Number.parseFloat(ryAttr) : 0);
      const ry = ryAttr != null ? Number.parseFloat(ryAttr) : rx;
      const pts = sampleRect(
        getNumAttr(attrs, 'x'), getNumAttr(attrs, 'y'),
        getNumAttr(attrs, 'width'), getNumAttr(attrs, 'height'),
        Number.isFinite(rx) ? rx : 0, Number.isFinite(ry) ? ry : 0
      );
      if (pts.length >= 2) pushStroke(pts, color);
    }
  }
  return { strokes: results, truncated, rawStrokeCount: results.length };
}

export function parseSvgToNormalizedStrokes(
  svgText: string,
  simplifyFn: (points: readonly WorldCoord[], epsilon: number) => WorldCoord[]
): SvgParseResult {
  if (!svgText || !svgText.trim()) return { strokes: [], truncated: false, rawStrokeCount: 0 };
  if (svgText.length > MAX_SVG_TEXT_CHARS) return { strokes: [], truncated: true, rawStrokeCount: 0 };

  if (typeof DOMParser !== 'undefined' && typeof document !== 'undefined') {
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    const svgEl = doc.querySelector('svg');
    if (!svgEl) return { strokes: [], truncated: false, rawStrokeCount: 0 };

    const results: NormalizedStroke[] = [];
    let truncated = false;
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-99999px;top:-99999px;width:512px;height:512px;visibility:hidden;pointer-events:none;';
    const importedSvg = document.importNode(svgEl, true);
    host.appendChild(importedSvg);
    document.body.appendChild(host);

    try {
      const geomEls = importedSvg.querySelectorAll('path, polyline, polygon, circle, ellipse, rect, line');
      const rootCtm = typeof importedSvg.getCTM === 'function' ? importedSvg.getCTM() : null;
      const invRootCtm = rootCtm ? rootCtm.inverse() : null;
      const limit = Math.min(geomEls.length, MAX_SVG_ELEMENTS);
      if (geomEls.length > MAX_SVG_ELEMENTS) truncated = true;

      for (let ei = 0; ei < limit && results.length < MAX_SVG_RAW_STROKES; ei++) {
        const el = geomEls[ei];
        if (isInsideSkippedContainer(el) || isHidden(el.getAttribute('display'), el.getAttribute('visibility'), el.getAttribute('style'))) {
          continue;
        }
        const strokeCol = resolveBrowserElementColor(el);
        const tag = el.tagName.toLowerCase();
        const geom = el as unknown as SVGGeometryElement;
        const ctm = typeof geom.getCTM === 'function' ? geom.getCTM() : null;
        const relMatrix = ctm && invRootCtm ? invRootCtm.multiply(ctm) : null;
        const xform = (p: WorldCoord): WorldCoord =>
          relMatrix
            ? { x: p.x * relMatrix.a + p.y * relMatrix.c + relMatrix.e, y: p.x * relMatrix.b + p.y * relMatrix.d + relMatrix.f }
            : p;

        const sampleGeom = (target: SVGGeometryElement) => {
          const totalLen = typeof target.getTotalLength === 'function' ? target.getTotalLength() : 0;
          if (!Number.isFinite(totalLen) || totalLen <= 0.5) return;
          const step = Math.max(2, Math.min(12, totalLen / 40));
          const count = Math.max(2, Math.min(120, Math.ceil(totalLen / step)));
          const pts: WorldCoord[] = [];
          for (let i = 0; i <= count; i++) {
            const p = target.getPointAtLength((totalLen * i) / count);
            const tp = xform({ x: p.x, y: p.y });
            if (isSafeCoord(tp.x, tp.y)) pts.push(tp);
          }
          const simplified = adaptiveSimplifyStroke(pts, simplifyFn);
          if (simplified.length >= 2) results.push({ points: simplified, color: strokeCol });
        };

        if (tag === 'path') {
          const d = el.getAttribute('d') ?? '';
          const subpaths = splitSvgPathSubpaths(d, MAX_SVG_RAW_STROKES - results.length);
          if (subpaths.length > MAX_DOM_SPLIT_SUBPATHS || geomEls.length > 200) {
            const parsed = parseSvgPathToSubpaths(d, MAX_SVG_RAW_STROKES - results.length);
            if (parsed.truncated) truncated = true;
            for (const sp of parsed.subpaths) {
              const simplified = adaptiveSimplifyStroke(sp.map(xform), simplifyFn);
              if (simplified.length >= 2 && results.length < MAX_SVG_RAW_STROKES) {
                results.push({ points: simplified, color: strokeCol });
              }
            }
          } else if (subpaths.length > 1) {
            for (const sub of subpaths) {
              if (results.length >= MAX_SVG_RAW_STROKES) { truncated = true; break; }
              const clone = document.createElementNS('http://www.w3.org/2000/svg', 'path');
              clone.setAttribute('d', sub);
              if (el.getAttribute('transform')) clone.setAttribute('transform', el.getAttribute('transform')!);
              el.parentNode?.insertBefore(clone, el);
              sampleGeom(clone);
              clone.remove();
            }
          } else if (subpaths.length === 1) {
            sampleGeom(geom);
          }
        } else {
          sampleGeom(geom);
        }
      }
    } finally {
      host.remove();
    }
    return { strokes: results, truncated, rawStrokeCount: results.length };
  }

  return parseSvgNodeFallback(svgText, simplifyFn);
}
