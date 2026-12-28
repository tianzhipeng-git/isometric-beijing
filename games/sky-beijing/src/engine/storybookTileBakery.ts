/**
 * World-locked Storybook / Ghibli Gouache tile bakery.
 * Runs 2-pass WebGL Kuwahara + warm gouache grading (+ optional ink/paper) once per
 * DZI tile with neighbor-border padding so brushstrokes stay 100% anchored to the
 * ground (zero low-altitude boiling/shimmer and near-zero per-frame GPU cost).
 */

import { getTileMetrics, type DziLayerSpec, type TileMetrics } from './dzi';
import type { StorybookStyleParams } from './mapStyleConfig';
import { FS_KUWAHARA, FS_STORYBOOK_TILE, VS_MAP_QUAD } from './mapStyleShaders';
import type { TileCache, TileDrawable } from './tileCache';

const BORDER_PAD = 5;
const MAX_BAKES_PER_FRAME = 4;
const MAX_BAKE_MS_PER_FRAME = 4.5;

interface ProgramBundle {
  readonly program: WebGLProgram;
  readonly aPos: number;
  readonly u: Record<string, WebGLUniformLocation | null>;
}

function paramsSignature(p: StorybookStyleParams): string {
  return `${p.radius.toFixed(2)}|${p.grade.toFixed(2)}|${p.outline.toFixed(2)}|${p.paper.toFixed(2)}`;
}

export class StorybookTileBakery {
  private maxEntries: number;
  private readonly cache = new Map<string, HTMLCanvasElement>();
  private padCanvas: HTMLCanvasElement | null = null;
  private padCtx: CanvasRenderingContext2D | null = null;
  private glCanvas: HTMLCanvasElement | null = null;
  private gl: WebGLRenderingContext | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private rawTex: WebGLTexture | null = null;
  private kuwTex: WebGLTexture | null = null;
  private kuwFbo: WebGLFramebuffer | null = null;
  private kuwW = 0;
  private kuwH = 0;
  private progKuw: ProgramBundle | null = null;
  private progStory: ProgramBundle | null = null;
  private initAttempted = false;
  private available = false;
  private activeSig = '';
  private bakesThisFrame = 0;
  private bakeMsThisFrame = 0;

  constructor(maxEntries = 360) {
    this.maxEntries = maxEntries;
  }

  setMaxEntries(maxEntries: number): void {
    this.maxEntries = Math.max(8, Math.round(maxEntries));
    this.evictIfNeeded();
  }

  /** Resets the per-frame synchronous WebGL bake budget. */
  beginFrame(): void {
    this.bakesThisFrame = 0;
    this.bakeMsThisFrame = 0;
  }

  /** Returns an already-baked tile without triggering a synchronous bake. */
  peekBakedTile(
    layer: DziLayerSpec,
    metrics: TileMetrics,
    params: StorybookStyleParams
  ): HTMLCanvasElement | null {
    if (paramsSignature(params) !== this.activeSig) return null;
    const key = `${layer.id}:${metrics.level}:${metrics.col}:${metrics.row}`;
    const existing = this.cache.get(key);
    if (!existing) return null;
    this.cache.delete(key);
    this.cache.set(key, existing);
    return existing;
  }

  /**
   * Returns a cached world-locked gouache-baked tile cropped to its exact
   * non-overlapping core, or null if WebGL is unavailable or the per-frame
   * bake budget is exhausted.
   */
  getBakedTile(
    layer: DziLayerSpec,
    metrics: TileMetrics,
    rawTile: TileDrawable,
    params: StorybookStyleParams,
    tileCache: TileCache,
    ignoreBudget = false
  ): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    if (!this.ensureWebGL()) return null;

    const sig = paramsSignature(params);
    if (sig !== this.activeSig) {
      this.clearCache();
      this.activeSig = sig;
    }

    const key = `${layer.id}:${metrics.level}:${metrics.col}:${metrics.row}`;
    const existing = this.cache.get(key);
    if (existing) {
      this.cache.delete(key);
      this.cache.set(key, existing);
      return existing;
    }

    if (
      !ignoreBudget &&
      (this.bakesThisFrame >= MAX_BAKES_PER_FRAME ||
        (this.bakesThisFrame > 0 && this.bakeMsThisFrame >= MAX_BAKE_MS_PER_FRAME))
    ) {
      return null;
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const baked = this.bake(layer, metrics, rawTile, params, tileCache);
    this.bakesThisFrame += 1;
    if (typeof performance !== 'undefined') {
      this.bakeMsThisFrame += performance.now() - t0;
    }
    if (!baked) return null;

    this.cache.set(key, baked);
    this.evictIfNeeded();
    return baked;
  }

  dispose(): void {
    this.clearCache();
    const gl = this.gl;
    if (gl) {
      if (this.progKuw) gl.deleteProgram(this.progKuw.program);
      if (this.progStory) gl.deleteProgram(this.progStory.program);
      if (this.quadBuf) gl.deleteBuffer(this.quadBuf);
      if (this.rawTex) gl.deleteTexture(this.rawTex);
      if (this.kuwTex) gl.deleteTexture(this.kuwTex);
      if (this.kuwFbo) gl.deleteFramebuffer(this.kuwFbo);
    }
    this.progKuw = null;
    this.progStory = null;
    this.quadBuf = null;
    this.rawTex = null;
    this.kuwTex = null;
    this.kuwFbo = null;
    this.gl = null;
    this.glCanvas = null;
    this.padCanvas = null;
    this.padCtx = null;
    this.available = false;
    this.activeSig = '';
  }

  private clearCache(): void {
    for (const canvas of this.cache.values()) {
      canvas.width = 0;
      canvas.height = 0;
    }
    this.cache.clear();
  }

  private evictIfNeeded(): void {
    if (this.cache.size <= this.maxEntries) return;
    for (const [key, canvas] of this.cache.entries()) {
      if (this.cache.size <= this.maxEntries) break;
      canvas.width = 0;
      canvas.height = 0;
      this.cache.delete(key);
    }
  }

  private ensureWebGL(): boolean {
    if (this.initAttempted) return this.available;
    this.initAttempted = true;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const gl = canvas.getContext('webgl', {
        alpha: true,
        premultipliedAlpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
      });
      if (!gl) return false;

      const quadBuf = gl.createBuffer();
      if (!quadBuf) return false;
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

      const rawTex = this.createTexture(gl);
      const kuwTex = this.createTexture(gl);
      const kuwFbo = gl.createFramebuffer();
      if (!rawTex || !kuwTex || !kuwFbo) return false;

      this.glCanvas = canvas;
      this.gl = gl;
      this.quadBuf = quadBuf;
      this.rawTex = rawTex;
      this.kuwTex = kuwTex;
      this.kuwFbo = kuwFbo;

      this.progKuw = this.buildProgram(gl, FS_KUWAHARA, ['uTex', 'uTexel', 'uRadius']);
      this.progStory = this.buildProgram(gl, FS_STORYBOOK_TILE, [
        'uRawTex', 'uKuwTex', 'uTexel', 'uCropOrigin', 'uCropScale', 'uTileOffset', 'uGrade', 'uOutline', 'uPaper',
      ]);
      this.available = Boolean(this.progKuw && this.progStory);
      return this.available;
    } catch {
      this.available = false;
      return false;
    }
  }

  private createTexture(gl: WebGLRenderingContext): WebGLTexture | null {
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  private buildProgram(
    gl: WebGLRenderingContext,
    fsSrc: string,
    uniformNames: readonly string[]
  ): ProgramBundle | null {
    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VS_MAP_QUAD);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    const u: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uniformNames) u[name] = gl.getUniformLocation(program, name);
    return { program, aPos: gl.getAttribLocation(program, 'aPos'), u };
  }

  private bindQuad(gl: WebGLRenderingContext, bundle: ProgramBundle): void {
    gl.useProgram(bundle.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(bundle.aPos);
    gl.vertexAttribPointer(bundle.aPos, 2, gl.FLOAT, false, 0, 0);
  }

  /**
   * Assembles a `coreW + 2*BORDER_PAD` by `coreH + 2*BORDER_PAD` input canvas,
   * filling the border from adjacent cached tiles (falling back to edge-clamp)
   * so Kuwahara & Sobel have zero tile-edge seams.
   */
  private buildPaddedInput(
    layer: DziLayerSpec,
    metrics: TileMetrics,
    rawTile: TileDrawable,
    tileCache: TileCache
  ): HTMLCanvasElement | null {
    const pw = metrics.coreW + BORDER_PAD * 2;
    const ph = metrics.coreH + BORDER_PAD * 2;
    if (!this.padCanvas) {
      this.padCanvas = document.createElement('canvas');
      this.padCtx = this.padCanvas.getContext('2d');
    }
    const canvas = this.padCanvas;
    const ctx = this.padCtx;
    if (!canvas || !ctx) return null;
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }

    ctx.clearRect(0, 0, pw, ph);
    ctx.imageSmoothingEnabled = false;
    const src = rawTile as CanvasImageSource;
    const { padLeft, padTop, coreW, coreH } = metrics;

    try {
      // Edge-clamp fallback first (fills entire padded frame with nearest border texels).
      ctx.drawImage(src, padLeft, padTop, coreW, 1, BORDER_PAD, 0, coreW, BORDER_PAD);
      ctx.drawImage(src, padLeft, padTop + coreH - 1, coreW, 1, BORDER_PAD, BORDER_PAD + coreH, coreW, BORDER_PAD);
      ctx.drawImage(src, padLeft, padTop, 1, coreH, 0, BORDER_PAD, BORDER_PAD, coreH);
      ctx.drawImage(src, padLeft + coreW - 1, padTop, 1, coreH, BORDER_PAD + coreW, BORDER_PAD, BORDER_PAD, coreH);
      ctx.drawImage(src, padLeft, padTop, 1, 1, 0, 0, BORDER_PAD, BORDER_PAD);
      ctx.drawImage(src, padLeft + coreW - 1, padTop, 1, 1, BORDER_PAD + coreW, 0, BORDER_PAD, BORDER_PAD);
      ctx.drawImage(src, padLeft, padTop + coreH - 1, 1, 1, 0, BORDER_PAD + coreH, BORDER_PAD, BORDER_PAD);
      ctx.drawImage(src, padLeft + coreW - 1, padTop + coreH - 1, 1, 1, BORDER_PAD + coreW, BORDER_PAD + coreH, BORDER_PAD, BORDER_PAD);

      // Core tile itself.
      ctx.drawImage(src, padLeft, padTop, coreW, coreH, BORDER_PAD, BORDER_PAD, coreW, coreH);

      // Overwrite 4 cardinal borders with true neighbor strips whenever already cached.
      const leftImg = metrics.col > 0 ? tileCache.peek(layer, metrics.level, metrics.col - 1, metrics.row) : null;
      if (leftImg) {
        const lm = getTileMetrics(layer, metrics.level, metrics.col - 1, metrics.row);
        const strip = Math.min(BORDER_PAD, lm.coreW);
        ctx.drawImage(leftImg as CanvasImageSource, lm.padLeft + lm.coreW - strip, lm.padTop, strip, lm.coreH, BORDER_PAD - strip, BORDER_PAD, strip, coreH);
      }
      const rightImg = tileCache.peek(layer, metrics.level, metrics.col + 1, metrics.row);
      if (rightImg) {
        const rm = getTileMetrics(layer, metrics.level, metrics.col + 1, metrics.row);
        const strip = Math.min(BORDER_PAD, rm.coreW);
        ctx.drawImage(rightImg as CanvasImageSource, rm.padLeft, rm.padTop, strip, rm.coreH, BORDER_PAD + coreW, BORDER_PAD, strip, coreH);
      }
      const topImg = metrics.row > 0 ? tileCache.peek(layer, metrics.level, metrics.col, metrics.row - 1) : null;
      if (topImg) {
        const tm = getTileMetrics(layer, metrics.level, metrics.col, metrics.row - 1);
        const strip = Math.min(BORDER_PAD, tm.coreH);
        ctx.drawImage(topImg as CanvasImageSource, tm.padLeft, tm.padTop + tm.coreH - strip, tm.coreW, strip, BORDER_PAD, BORDER_PAD - strip, coreW, strip);
      }
      const botImg = tileCache.peek(layer, metrics.level, metrics.col, metrics.row + 1);
      if (botImg) {
        const bm = getTileMetrics(layer, metrics.level, metrics.col, metrics.row + 1);
        const strip = Math.min(BORDER_PAD, bm.coreH);
        ctx.drawImage(botImg as CanvasImageSource, bm.padLeft, bm.padTop, bm.coreW, strip, BORDER_PAD, BORDER_PAD + coreH, coreW, strip);
      }
    } catch {
      return null;
    }
    return canvas;
  }

  private bake(
    layer: DziLayerSpec,
    metrics: TileMetrics,
    rawTile: TileDrawable,
    params: StorybookStyleParams,
    tileCache: TileCache
  ): HTMLCanvasElement | null {
    const gl = this.gl;
    const glCanvas = this.glCanvas;
    if (!gl || !glCanvas || !this.progKuw || !this.progStory || !this.rawTex || !this.kuwTex || !this.kuwFbo) {
      return null;
    }
    if (gl.isContextLost()) return null;

    const padded = this.buildPaddedInput(layer, metrics, rawTile, tileCache);
    if (!padded) return null;

    const pw = padded.width;
    const ph = padded.height;
    const cw = metrics.coreW;
    const ch = metrics.coreH;

    // Upload padded input tile
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.rawTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, padded);

    // Resize Kuwahara FBO to padded dimensions
    if (this.kuwW !== pw || this.kuwH !== ph) {
      this.kuwW = pw;
      this.kuwH = ph;
      gl.bindTexture(gl.TEXTURE_2D, this.kuwTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pw, ph, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.kuwFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.kuwTex, 0);
    }

    // Pass 1: 4-sector Kuwahara across padded tile
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.kuwFbo);
    gl.viewport(0, 0, pw, ph);
    this.bindQuad(gl, this.progKuw);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.rawTex);
    gl.uniform1i(this.progKuw.u.uTex, 0);
    gl.uniform2f(this.progKuw.u.uTexel, 1 / pw, 1 / ph);
    gl.uniform1f(this.progKuw.u.uRadius, Math.max(1.0, Math.min(5.0, params.radius * 1.1)));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 2: Semantic gouache + optional Sobel ink & world-locked paper, cropped to coreW × coreH
    if (glCanvas.width < cw || glCanvas.height < ch) {
      glCanvas.width = Math.max(glCanvas.width, cw);
      glCanvas.height = Math.max(glCanvas.height, ch);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.bindQuad(gl, this.progStory);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.rawTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.kuwTex);
    gl.uniform1i(this.progStory.u.uRawTex, 0);
    gl.uniform1i(this.progStory.u.uKuwTex, 1);
    gl.uniform2f(this.progStory.u.uTexel, 1 / pw, 1 / ph);
    gl.uniform2f(this.progStory.u.uCropOrigin, BORDER_PAD / pw, BORDER_PAD / ph);
    gl.uniform2f(this.progStory.u.uCropScale, cw / pw, ch / ph);
    gl.uniform2f(this.progStory.u.uTileOffset, metrics.col * 256, metrics.row * 256);
    gl.uniform1f(this.progStory.u.uGrade, params.grade);
    gl.uniform1f(this.progStory.u.uOutline, params.outline);
    gl.uniform1f(this.progStory.u.uPaper, params.paper);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = cw;
    outCanvas.height = ch;
    const outCtx = outCanvas.getContext('2d', { alpha: layer.hasAlphaFeather });
    if (!outCtx) return null;
    outCtx.drawImage(glCanvas, 0, glCanvas.height - ch, cw, ch, 0, 0, cw, ch);
    return outCanvas;
  }
}
