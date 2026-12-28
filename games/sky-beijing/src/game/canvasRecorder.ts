/**
 * Pure frontend Canvas timelapse recorder using `HTMLCanvasElement.captureStream(30)`
 * and `MediaRecorder`. Composites the pure gameplay canvas (zero React HUD) with a
 * subtle Cloud Wings corner watermark onto an offscreen recording surface.
 */

import type { SkywritingVideoArtifact } from '../types';

export interface RecorderWatermark {
  title: string;
  dateLabel?: string;
}

const MIME_CANDIDATES: readonly { mimeType: string; extension: 'mp4' | 'webm' }[] = [
  { mimeType: 'video/mp4;codecs=avc1', extension: 'mp4' },
  { mimeType: 'video/mp4', extension: 'mp4' },
  { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
  { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
  { mimeType: 'video/webm', extension: 'webm' },
];

export function detectSupportedVideoFormat(): { mimeType: string; extension: 'mp4' | 'webm' } | null {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') return null;
  if (typeof HTMLCanvasElement === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    return null;
  }
  for (const cand of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(cand.mimeType)) return cand;
    } catch {
      // Ignore probe error and test next codec
    }
  }
  return { mimeType: '', extension: 'webm' };
}

/** Pure recorded output dimensions helper (shared with framing fuzz verification). */
export function computeRecordedCanvasSize(
  srcW: number,
  srcH: number,
  maxW = 1280,
  maxH = 720
): { outW: number; outH: number; scale: number } {
  const safeW = Math.max(320, srcW || 1280);
  const safeH = Math.max(240, srcH || 720);
  const scale = Math.min(1, maxW / safeW, maxH / safeH);
  const outW = Math.max(320, Math.round((safeW * scale) / 2) * 2);
  const outH = Math.max(240, Math.round((safeH * scale) / 2) * 2);
  return { outW, outH, scale };
}

export class CanvasVideoRecorder {
  private compositeCanvas: HTMLCanvasElement | null = null;
  private compositeCtx: CanvasRenderingContext2D | null = null;
  private sourceCanvas: HTMLCanvasElement | null = null;
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private watermark: RecorderWatermark = { title: '' };
  private format: { mimeType: string; extension: 'mp4' | 'webm' } | null = null;
  private recording = false;
  private paused = false;
  private elapsedSec = 0;
  private lastTickMs = 0;
  private stopPromise: Promise<SkywritingVideoArtifact | null> | null = null;

  static isSupported(): boolean {
    return detectSupportedVideoFormat() !== null;
  }

  isRecording(): boolean {
    return this.recording;
  }

  getElapsedSec(): number {
    return this.elapsedSec;
  }

  start(sourceCanvas: HTMLCanvasElement, watermark: RecorderWatermark): boolean {
    this.dispose();
    const fmt = detectSupportedVideoFormat();
    if (!fmt || typeof document === 'undefined') return false;

    const { outW, outH } = computeRecordedCanvasSize(
      sourceCanvas.width || 1280,
      sourceCanvas.height || 720
    );

    const comp = document.createElement('canvas');
    comp.width = outW;
    comp.height = outH;
    const ctx = comp.getContext('2d');
    if (!ctx) return false;

    this.sourceCanvas = sourceCanvas;
    this.compositeCanvas = comp;
    this.compositeCtx = ctx;
    this.watermark = {
      title: watermark.title.trim().slice(0, 28),
      dateLabel: watermark.dateLabel ?? new Date().toISOString().slice(0, 10),
    };
    this.format = fmt;
    this.chunks = [];
    this.elapsedSec = 0;
    this.paused = false;

    try {
      this.stream = comp.captureStream(30);
      const opts: MediaRecorderOptions = { videoBitsPerSecond: 3_600_000 };
      if (fmt.mimeType) opts.mimeType = fmt.mimeType;
      const rec = new MediaRecorder(this.stream, opts);
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
      };
      this.recorder = rec;
      rec.start(250);
      this.recording = true;
      this.lastTickMs = performance.now();
      return true;
    } catch {
      this.dispose();
      return false;
    }
  }

  pushFrame(): void {
    if (!this.compositeCtx || !this.compositeCanvas || !this.sourceCanvas) return;
    if (this.paused) return;

    const now = performance.now();
    if (this.recording && this.lastTickMs > 0) {
      this.elapsedSec += Math.min(0.25, Math.max(0, (now - this.lastTickMs) / 1000));
    }
    this.lastTickMs = now;

    const ctx = this.compositeCtx;
    const w = this.compositeCanvas.width;
    const h = this.compositeCanvas.height;
    ctx.drawImage(this.sourceCanvas, 0, 0, w, h);

    // Subtle archival corner watermark (zero gameplay HUD buttons)
    ctx.save();
    const padX = 22;
    const padY = 18;
    const boxW = Math.min(w - 44, 300);
    const boxH = this.watermark.title ? 46 : 30;
    ctx.fillStyle = 'rgba(11, 15, 24, 0.56)';
    ctx.fillRect(padX, h - padY - boxH, boxW, boxH);
    ctx.fillStyle = '#F5C445';
    ctx.fillRect(padX, h - padY - boxH, 3, boxH);

    ctx.font = '800 13px "JetBrains Mono", "PingFang SC", sans-serif';
    ctx.fillStyle = '#FFF3D1';
    ctx.fillText('CLOUD WINGS · 云端飞翼', padX + 12, h - padY - boxH + 19);

    if (this.watermark.title) {
      ctx.font = '600 11px "PingFang SC", "JetBrains Mono", sans-serif';
      ctx.fillStyle = '#B8C4D8';
      const sub = `${this.watermark.title}  ·  ${this.watermark.dateLabel ?? ''}`;
      ctx.fillText(sub.slice(0, 38), padX + 12, h - padY - 9);
    }
    ctx.restore();
  }

  pause(): void {
    if (!this.recording || this.paused) return;
    this.paused = true;
    try {
      if (this.recorder && this.recorder.state === 'recording') this.recorder.pause();
    } catch {
      // Ignore if browser doesn't support pause
    }
  }

  resume(): void {
    if (!this.recording || !this.paused) return;
    this.paused = false;
    this.lastTickMs = performance.now();
    try {
      if (this.recorder && this.recorder.state === 'paused') this.recorder.resume();
    } catch {
      // Ignore if browser doesn't support resume
    }
  }

  stop(): Promise<SkywritingVideoArtifact | null> {
    if (this.stopPromise) return this.stopPromise;
    const rec = this.recorder;
    const fmt = this.format;
    if (!rec || !fmt || !this.recording) {
      this.dispose();
      return Promise.resolve(null);
    }
    this.recording = false;
    const durationSec = Math.round(this.elapsedSec * 10) / 10;

    this.stopPromise = new Promise<SkywritingVideoArtifact | null>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        const mimeType = fmt.mimeType || rec.mimeType || 'video/webm';
        const blob = new Blob(this.chunks, { type: mimeType });
        this.cleanupTracks();
        if (blob.size <= 0) {
          resolve(null);
          return;
        }
        const blobUrl = URL.createObjectURL(blob);
        resolve({
          blobUrl,
          blob,
          mimeType,
          extension: mimeType.includes('mp4') ? 'mp4' : fmt.extension,
          durationSec,
        });
      };

      rec.onstop = finish;
      rec.onerror = finish;
      try {
        if (rec.state !== 'inactive') rec.stop();
        else finish();
      } catch {
        finish();
      }
      setTimeout(finish, 1800);
    });

    return this.stopPromise;
  }

  dispose(): void {
    this.recording = false;
    this.paused = false;
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        // Ignore teardown errors
      }
    }
    this.cleanupTracks();
    this.chunks = [];
    this.stopPromise = null;
  }

  private cleanupTracks(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
    }
    this.stream = null;
    this.recorder = null;
    this.compositeCanvas = null;
    this.compositeCtx = null;
    this.sourceCanvas = null;
  }
}

export function triggerVideoDownload(
  artifact: SkywritingVideoArtifact,
  baseName = `cloud-wings-skywriting-${new Date().toISOString().slice(0, 10)}`
): void {
  if (typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = artifact.blobUrl;
  link.download = `${baseName}.${artifact.extension}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
