/**
 * Lightweight zero-dependency WebGL1 screen-space post-processor for the Beijing
 * map layer (`diorama` tilt-shift & vintage aviation atlas).
 * (`pixel16` and `storybook` run world-locked at tile bake time for zero shimmer.)
 */

import type { MapStyleConfig } from './mapStyleConfig';
import { FS_DIORAMA, VS_MAP_QUAD } from './mapStyleShaders';

interface ProgramBundle {
  readonly program: WebGLProgram;
  readonly aPos: number;
  readonly u: Record<string, WebGLUniformLocation | null>;
}

export class MapPostProcessor {
  private stageCanvas: HTMLCanvasElement | null = null;
  private stageCtx: CanvasRenderingContext2D | null = null;
  private glCanvas: HTMLCanvasElement | null = null;
  private gl: WebGLRenderingContext | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private rawTex: WebGLTexture | null = null;
  private progDiorama: ProgramBundle | null = null;

  private initAttempted = false;
  private available = false;
  private disposed = false;

  /**
   * Returns a sized 2D offscreen canvas for `MapRenderer` to draw raw tiles into,
   * or null when no screen-space WebGL post-pass is needed.
   */
  acquireStageContext(
    cssWidth: number,
    cssHeight: number,
    dpr: number,
    config: MapStyleConfig
  ): { ctx: CanvasRenderingContext2D; stageDpr: number; widthPx: number; heightPx: number } | null {
    if (this.disposed || config.preset !== 'diorama') return null;
    if (!this.ensureWebGL()) return null;

    const stageDpr = Math.max(1, Math.min(dpr, 1.2));
    const widthPx = Math.max(64, Math.round(cssWidth * stageDpr));
    const heightPx = Math.max(64, Math.round(cssHeight * stageDpr));

    if (!this.stageCanvas) {
      this.stageCanvas = document.createElement('canvas');
      this.stageCtx = this.stageCanvas.getContext('2d', { alpha: false });
    }
    if (!this.stageCanvas || !this.stageCtx) return null;

    if (this.stageCanvas.width !== widthPx || this.stageCanvas.height !== heightPx) {
      this.stageCanvas.width = widthPx;
      this.stageCanvas.height = heightPx;
    }
    return { ctx: this.stageCtx, stageDpr, widthPx, heightPx };
  }

  /** Runs the active screen-space WebGL shader over the staged tile canvas. */
  process(config: MapStyleConfig): HTMLCanvasElement | null {
    if (
      config.preset !== 'diorama' ||
      !this.available ||
      !this.gl ||
      !this.glCanvas ||
      !this.stageCanvas ||
      !this.rawTex ||
      !this.progDiorama
    ) {
      return null;
    }
    const gl = this.gl;
    if (gl.isContextLost()) return null;

    const srcW = this.stageCanvas.width;
    const srcH = this.stageCanvas.height;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.rawTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.stageCanvas);

    if (this.glCanvas.width !== srcW || this.glCanvas.height !== srcH) {
      this.glCanvas.width = srcW;
      this.glCanvas.height = srcH;
    }

    const prog = this.progDiorama;
    const p = config.diorama;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, srcW, srcH);
    gl.useProgram(prog.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(prog.aPos);
    gl.vertexAttribPointer(prog.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(prog.u.uTex, 0);
    gl.uniform2f(prog.u.uTexel, 1 / srcW, 1 / srcH);
    gl.uniform2f(prog.u.uResolution, srcW, srcH);
    gl.uniform1f(prog.u.uSmooth, p.smooth);
    gl.uniform1f(prog.u.uColorPop, p.colorPop);
    gl.uniform1f(prog.u.uTiltShift, p.tiltShift);
    gl.uniform1f(prog.u.uRelief, p.relief);
    gl.uniform1f(prog.u.uAtlas, p.atlas);
    gl.uniform1f(prog.u.uSplit, config.split);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    return this.glCanvas;
  }

  getStageCanvas(): HTMLCanvasElement | null {
    return this.stageCanvas;
  }

  dispose(): void {
    this.disposed = true;
    const gl = this.gl;
    if (gl) {
      if (this.progDiorama) gl.deleteProgram(this.progDiorama.program);
      if (this.quadBuf) gl.deleteBuffer(this.quadBuf);
      if (this.rawTex) gl.deleteTexture(this.rawTex);
    }
    this.progDiorama = null;
    this.quadBuf = null;
    this.rawTex = null;
    this.gl = null;
    this.glCanvas = null;
    this.stageCanvas = null;
    this.stageCtx = null;
    this.available = false;
  }

  private ensureWebGL(): boolean {
    if (this.initAttempted) return this.available;
    this.initAttempted = true;
    if (typeof document === 'undefined') return false;

    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl', {
        alpha: false,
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

      const rawTex = gl.createTexture();
      if (!rawTex) return false;
      gl.bindTexture(gl.TEXTURE_2D, rawTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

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
      const fs = compile(gl.FRAGMENT_SHADER, FS_DIORAMA);
      if (!vs || !fs) return false;

      const program = gl.createProgram();
      if (!program) return false;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return false;
      }

      const names = ['uTex', 'uTexel', 'uResolution', 'uSmooth', 'uColorPop', 'uTiltShift', 'uRelief', 'uAtlas', 'uSplit'];
      const u: Record<string, WebGLUniformLocation | null> = {};
      for (const n of names) u[n] = gl.getUniformLocation(program, n);

      this.glCanvas = canvas;
      this.gl = gl;
      this.quadBuf = quadBuf;
      this.rawTex = rawTex;
      this.progDiorama = { program, aPos: gl.getAttribLocation(program, 'aPos'), u };
      this.available = true;
      return true;
    } catch {
      this.available = false;
      return false;
    }
  }
}
