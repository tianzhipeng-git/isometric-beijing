/**
 * Bounded O(L) W3C SVG path `d` command parser, arc tessellator, and subpath splitter.
 * Used by `skywritingSvg.ts` across both browser DOM and headless Node environments.
 */

import type { WorldCoord } from '../types';

export const MAX_SVG_RAW_STROKES = 1200;
export const MAX_SUBPATH_RAW_POINTS = 4000;
export const MAX_COORD_ABS = 1e9;
const MAX_PATH_COMMANDS = 16000;

const NUM_STICKY_RE = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;

export function isSafeCoord(x: number, y: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= MAX_COORD_ABS && Math.abs(y) <= MAX_COORD_ABS;
}

/** O(L) sticky-regex scanner for SVG `d` strings (handles `.5.5`, `10-20`, and packed arc flags `01`). */
class SvgPathReader {
  private pos = 0;
  private readonly src: string;
  private readonly len: number;

  constructor(src: string) {
    this.src = src;
    this.len = src.length;
  }

  private skipSep(): void {
    while (this.pos < this.len) {
      const c = this.src.charCodeAt(this.pos);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 44) this.pos++;
      else break;
    }
  }

  eof(): boolean {
    this.skipSep();
    return this.pos >= this.len;
  }

  readCommand(): string | null {
    this.skipSep();
    if (this.pos >= this.len) return null;
    const c = this.src.charCodeAt(this.pos);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      this.pos++;
      return this.src[this.pos - 1];
    }
    return null;
  }

  readNumber(): number {
    this.skipSep();
    if (this.pos >= this.len) return NaN;
    NUM_STICKY_RE.lastIndex = this.pos;
    const m = NUM_STICKY_RE.exec(this.src);
    if (!m) return NaN;
    this.pos = NUM_STICKY_RE.lastIndex;
    return Number(m[0]);
  }

  readFlag(): number {
    this.skipSep();
    if (this.pos >= this.len) return NaN;
    const ch = this.src[this.pos];
    if (ch === '0' || ch === '1') {
      this.pos++;
      return ch === '1' ? 1 : 0;
    }
    return NaN;
  }
}

interface SvgPathCallbacks {
  onMove(x: number, y: number): void;
  onLine(x: number, y: number): void;
  onCubic(x0: number, y0: number, c1x: number, c1y: number, c2x: number, c2y: number, ex: number, ey: number): void;
  onQuad(x0: number, y0: number, cx: number, cy: number, ex: number, ey: number): void;
  onArc(x0: number, y0: number, rx: number, ry: number, rot: number, largeArc: number, sweep: number, ex: number, ey: number): void;
  onClose(startX: number, startY: number): void;
}

function walkSvgPathCommands(d: string, cb: SvgPathCallbacks, maxCommands = MAX_PATH_COMMANDS): boolean {
  const reader = new SvgPathReader(d);
  let x = 0; let y = 0; let startX = 0; let startY = 0;
  let lastCmd = ''; let cmd = '';
  let lastCubicX = 0; let lastCubicY = 0;
  let lastQuadX = 0; let lastQuadY = 0;
  let hasSubpath = false;
  let cmdCount = 0;

  while (!reader.eof()) {
    if (cmdCount++ >= maxCommands) return true;
    const nextCmd = reader.readCommand();
    if (nextCmd) cmd = nextCmd;
    else if (!cmd) break;

    if (cmd === 'Z' || cmd === 'z') {
      cb.onClose(startX, startY);
      x = startX; y = startY;
      lastCmd = cmd; cmd = '';
      continue;
    }
    if (cmd === 'M' || cmd === 'm') {
      const nx = reader.readNumber(); const ny = reader.readNumber();
      if (!isSafeCoord(nx, ny)) break;
      const rel = cmd === 'm' && hasSubpath;
      const tx = rel ? x + nx : nx; const ty = rel ? y + ny : ny;
      if (!isSafeCoord(tx, ty)) break;
      x = tx; y = ty; startX = x; startY = y; hasSubpath = true;
      cb.onMove(x, y);
      lastCmd = cmd; cmd = cmd === 'm' ? 'l' : 'L';
    } else if (cmd === 'L' || cmd === 'l') {
      const nx = reader.readNumber(); const ny = reader.readNumber();
      if (!isSafeCoord(nx, ny)) break;
      const tx = cmd === 'l' ? x + nx : nx; const ty = cmd === 'l' ? y + ny : ny;
      if (!isSafeCoord(tx, ty)) break;
      x = tx; y = ty;
      cb.onLine(x, y);
      lastCmd = cmd;
    } else if (cmd === 'H' || cmd === 'h') {
      const nx = reader.readNumber();
      const tx = cmd === 'h' ? x + nx : nx;
      if (!isSafeCoord(tx, y)) break;
      x = tx;
      cb.onLine(x, y);
      lastCmd = cmd;
    } else if (cmd === 'V' || cmd === 'v') {
      const ny = reader.readNumber();
      const ty = cmd === 'v' ? y + ny : ny;
      if (!isSafeCoord(x, ty)) break;
      y = ty;
      cb.onLine(x, y);
      lastCmd = cmd;
    } else if (cmd === 'C' || cmd === 'c' || cmd === 'S' || cmd === 's') {
      const smooth = cmd === 'S' || cmd === 's';
      const rel = cmd === 'c' || cmd === 's';
      let c1x: number; let c1y: number;
      if (smooth) {
        const had = lastCmd === 'C' || lastCmd === 'c' || lastCmd === 'S' || lastCmd === 's';
        c1x = had ? 2 * x - lastCubicX : x; c1y = had ? 2 * y - lastCubicY : y;
      } else {
        const n1 = reader.readNumber(); const n2 = reader.readNumber();
        if (!isSafeCoord(n1, n2)) break;
        c1x = rel ? x + n1 : n1; c1y = rel ? y + n2 : n2;
      }
      const n3 = reader.readNumber(); const n4 = reader.readNumber();
      const n5 = reader.readNumber(); const n6 = reader.readNumber();
      if (!isSafeCoord(n3, n4) || !isSafeCoord(n5, n6)) break;
      const c2x = rel ? x + n3 : n3; const c2y = rel ? y + n4 : n4;
      const ex = rel ? x + n5 : n5; const ey = rel ? y + n6 : n6;
      if (!isSafeCoord(c1x, c1y) || !isSafeCoord(c2x, c2y) || !isSafeCoord(ex, ey)) break;
      cb.onCubic(x, y, c1x, c1y, c2x, c2y, ex, ey);
      lastCubicX = c2x; lastCubicY = c2y; x = ex; y = ey;
      lastCmd = cmd;
    } else if (cmd === 'Q' || cmd === 'q' || cmd === 'T' || cmd === 't') {
      const smooth = cmd === 'T' || cmd === 't';
      const rel = cmd === 'q' || cmd === 't';
      let cx: number; let cy: number;
      if (smooth) {
        const had = lastCmd === 'Q' || lastCmd === 'q' || lastCmd === 'T' || lastCmd === 't';
        cx = had ? 2 * x - lastQuadX : x; cy = had ? 2 * y - lastQuadY : y;
      } else {
        const n1 = reader.readNumber(); const n2 = reader.readNumber();
        if (!isSafeCoord(n1, n2)) break;
        cx = rel ? x + n1 : n1; cy = rel ? y + n2 : n2;
      }
      const n3 = reader.readNumber(); const n4 = reader.readNumber();
      if (!isSafeCoord(n3, n4)) break;
      const ex = rel ? x + n3 : n3; const ey = rel ? y + n4 : n4;
      if (!isSafeCoord(cx, cy) || !isSafeCoord(ex, ey)) break;
      cb.onQuad(x, y, cx, cy, ex, ey);
      lastQuadX = cx; lastQuadY = cy; x = ex; y = ey;
      lastCmd = cmd;
    } else if (cmd === 'A' || cmd === 'a') {
      const rx = reader.readNumber(); const ry = reader.readNumber();
      const rot = reader.readNumber();
      const largeArc = reader.readFlag(); const sweep = reader.readFlag();
      const nx = reader.readNumber(); const ny = reader.readNumber();
      if (!isSafeCoord(rx, ry) || !Number.isFinite(rot) || !Number.isFinite(largeArc) || !Number.isFinite(sweep) || !isSafeCoord(nx, ny)) break;
      const ex = cmd === 'a' ? x + nx : nx; const ey = cmd === 'a' ? y + ny : ny;
      if (!isSafeCoord(ex, ey)) break;
      cb.onArc(x, y, rx, ry, rot, largeArc, sweep, ex, ey);
      x = ex; y = ey;
      lastCmd = cmd;
    } else {
      break;
    }
  }
  return false;
}

function sampleSvgArc(
  x1: number, y1: number, rxIn: number, ryIn: number,
  phiDeg: number, largeArc: number, sweep: number, x2: number, y2: number
): WorldCoord[] {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-6) return [];
  let rx = Math.abs(rxIn); let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6) return [{ x: x2, y: y2 }];

  const phi = (phiDeg * Math.PI) / 180;
  const cosP = Math.cos(phi); const sinP = Math.sin(phi);
  const dx2 = (x1 - x2) * 0.5; const dy2 = (y1 - y2) * 0.5;
  const x1p = cosP * dx2 + sinP * dy2;
  const y1p = -sinP * dx2 + cosP * dy2;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; }

  const rx2 = rx * rx; const ry2 = ry * ry;
  const x1p2 = x1p * x1p; const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(den > 1e-12 ? num / den : 0);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) * 0.5;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) * 0.5;

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) =>
    Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const ux = (x1p - cxp) / rx; const uy = (y1p - cyp) / ry;
  const theta1 = vecAngle(1, 0, ux, uy);
  let dTheta = vecAngle(ux, uy, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dTheta > 0) dTheta -= Math.PI * 2;
  else if (sweep && dTheta < 0) dTheta += Math.PI * 2;

  const steps = Math.max(4, Math.min(28, Math.ceil(Math.abs(dTheta) / (Math.PI / 10))));
  const pts: WorldCoord[] = [];
  for (let s = 1; s <= steps; s++) {
    const a = theta1 + (dTheta * s) / steps;
    const px = cosP * rx * Math.cos(a) - sinP * ry * Math.sin(a) + cx;
    const py = sinP * rx * Math.cos(a) + cosP * ry * Math.sin(a) + cy;
    if (isSafeCoord(px, py)) pts.push({ x: px, y: py });
  }
  return pts;
}

/** Splits an SVG `d` string into independent absolute-`M` subpath `d` strings (bounded). */
export function splitSvgPathSubpaths(d: string, maxSubpaths = MAX_SVG_RAW_STROKES): string[] {
  const subpaths: string[] = [];
  let parts: string[] = [];
  const flush = () => {
    if (parts.length > 0 && subpaths.length < maxSubpaths) subpaths.push(parts.join(' '));
    parts = [];
  };

  walkSvgPathCommands(d, {
    onMove(x, y) { flush(); if (subpaths.length < maxSubpaths) parts.push(`M ${x} ${y}`); },
    onLine(x, y) { if (parts.length > 0) parts.push(`L ${x} ${y}`); },
    onCubic(_x0, _y0, c1x, c1y, c2x, c2y, ex, ey) { if (parts.length > 0) parts.push(`C ${c1x} ${c1y} ${c2x} ${c2y} ${ex} ${ey}`); },
    onQuad(_x0, _y0, cx, cy, ex, ey) { if (parts.length > 0) parts.push(`Q ${cx} ${cy} ${ex} ${ey}`); },
    onArc(_x0, _y0, rx, ry, rot, la, sw, ex, ey) { if (parts.length > 0) parts.push(`A ${rx} ${ry} ${rot} ${la} ${sw} ${ex} ${ey}`); },
    onClose() { if (parts.length > 0) parts.push('Z'); },
  });
  flush();
  return subpaths;
}

function downsampleIfDense(pts: WorldCoord[], maxPts: number): WorldCoord[] {
  if (pts.length <= maxPts) return pts;
  const out: WorldCoord[] = [];
  const last = pts.length - 1;
  for (let i = 0; i < maxPts; i++) out.push(pts[Math.round((i * last) / (maxPts - 1))]);
  return out;
}

/** Pure-JS SVG path tessellator supporting every W3C path command with strict point/subpath budgets. */
export function parseSvgPathToSubpaths(
  d: string,
  maxSubpaths = MAX_SVG_RAW_STROKES
): { subpaths: WorldCoord[][]; truncated: boolean } {
  const subpaths: WorldCoord[][] = [];
  let cur: WorldCoord[] = [];
  let truncated = false;

  const pushPt = (px: number, py: number) => {
    if (!isSafeCoord(px, py)) return;
    if (cur.length >= MAX_SUBPATH_RAW_POINTS) {
      truncated = true;
      cur = downsampleIfDense(cur, Math.floor(MAX_SUBPATH_RAW_POINTS * 0.5));
    }
    const prev = cur[cur.length - 1];
    if (!prev || Math.hypot(px - prev.x, py - prev.y) > 1e-5) cur.push({ x: px, y: py });
  };
  const flush = () => {
    if (cur.length >= 2) {
      if (subpaths.length < maxSubpaths) subpaths.push(cur);
      else truncated = true;
    }
    cur = [];
  };

  const hitCmdLimit = walkSvgPathCommands(d, {
    onMove(x, y) { flush(); cur = [{ x, y }]; },
    onLine(x, y) { pushPt(x, y); },
    onCubic(x0, y0, c1x, c1y, c2x, c2y, ex, ey) {
      for (let s = 1; s <= 10; s++) {
        const t = s / 10; const mt = 1 - t;
        pushPt(
          mt * mt * mt * x0 + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * ex,
          mt * mt * mt * y0 + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * ey
        );
      }
    },
    onQuad(x0, y0, cx, cy, ex, ey) {
      for (let s = 1; s <= 8; s++) {
        const t = s / 8; const mt = 1 - t;
        pushPt(mt * mt * x0 + 2 * mt * t * cx + t * t * ex, mt * mt * y0 + 2 * mt * t * cy + t * t * ey);
      }
    },
    onArc(x0, y0, rx, ry, rot, la, sw, ex, ey) {
      for (const p of sampleSvgArc(x0, y0, rx, ry, rot, la, sw, ex, ey)) pushPt(p.x, p.y);
    },
    onClose(sx, sy) { if (cur.length >= 2) pushPt(sx, sy); },
  });
  flush();
  return { subpaths, truncated: truncated || hitCmdLimit };
}
