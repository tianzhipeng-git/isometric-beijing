/**
 * Per-weather adaptive BGM player for Cloud Wings (云端飞翼).
 * Maps each of the 6 WeatherTypes (dawn, noon, sunset, night, storm, snow) to its
 * dedicated seamless-loop AAC (.m4a) track with on-demand decoding, a 2-track LRU
 * RAM budget, ~1.4s equal-power crossfade on weather transitions, and continuous
 * gap-free per-weather procedural fallbacks while tracks decode.
 */

import type { WeatherType } from '../types';
import { PENTATONIC_HZ, SNOW_BELL_HZ, playBellChime, playPluck, playTone } from './sfxBank';

export const WEATHER_BGM_FILES: Record<WeatherType, string> = {
  dawn: 'bgm-dawn.m4a',
  noon: 'bgm-noon.m4a',
  sunset: 'bgm-sunset.m4a',
  night: 'bgm-night.m4a',
  storm: 'bgm-storm.m4a',
  snow: 'bgm-snow.m4a',
};

const MAX_CACHED_TRACKS = 2;
const CROSSFADE_SEC = 1.4;
const PROC_HANDOFF_SEC = 0.45;
const CURVE_STEPS = 32;

const FADE_IN_CURVE = (() => {
  const arr = new Float32Array(CURVE_STEPS);
  for (let i = 0; i < CURVE_STEPS; i++) {
    arr[i] = Math.max(0.0001, Math.sin((i / (CURVE_STEPS - 1)) * Math.PI * 0.5));
  }
  return arr;
})();

const FADE_OUT_CURVE = (() => {
  const arr = new Float32Array(CURVE_STEPS);
  for (let i = 0; i < CURVE_STEPS; i++) {
    arr[i] = Math.max(0.0001, Math.cos((i / (CURVE_STEPS - 1)) * Math.PI * 0.5));
  }
  return arr;
})();

interface ActiveTrack {
  weather: WeatherType;
  src: AudioBufferSourceNode;
  gain: GainNode;
  stopTimer?: ReturnType<typeof setTimeout>;
}

interface ProceduralPad {
  busGain: GainNode;
  filter: BiquadFilterNode;
  osc1: OscillatorNode;
  osc2: OscillatorNode;
  padGain: GainNode;
  stopTimer?: ReturnType<typeof setTimeout>;
}

const WEATHER_PATTERNS: Record<
  WeatherType,
  {
    melody: readonly number[];
    bass: readonly number[];
    padHz: readonly [number, number];
    scaleMul: number;
    bell: boolean;
    drum: boolean;
  }
> = {
  dawn: {
    melody: [0, -1, 2, -1, 4, -1, 3, 2, 1, -1, 2, -1, 0, -1, -1, -1],
    bass: [130.81, -1, -1, -1, 164.81, -1, -1, -1, 146.83, -1, -1, -1, 196.0, -1, -1, -1],
    padHz: [130.81, 196.0],
    scaleMul: 0.75, bell: false, drum: false,
  },
  noon: {
    melody: [0, 2, 3, -1, 4, -1, 5, 4, 3, -1, 2, 3, 4, -1, 3, 2],
    bass: [130.81, -1, 130.81, -1, 164.81, -1, 196.0, -1, 146.83, -1, 146.83, -1, 196.0, -1, 164.81, -1],
    padHz: [146.83, 220.0],
    scaleMul: 0.85, bell: false, drum: true,
  },
  sunset: {
    melody: [4, -1, -1, 3, 2, -1, 1, -1, 2, -1, -1, 0, 1, -1, -1, -1],
    bass: [110.0, -1, -1, -1, 146.83, -1, -1, -1, 130.81, -1, -1, -1, 164.81, -1, -1, -1],
    padHz: [110.0, 164.81],
    scaleMul: 0.65, bell: false, drum: false,
  },
  night: {
    melody: [-1, 5, -1, 4, -1, 7, -1, 4, -1, 3, -1, 5, -1, 2, -1, -1],
    bass: [98.0, -1, 98.0, -1, 116.54, -1, 130.81, -1, 98.0, -1, 116.54, -1, 146.83, -1, 130.81, -1],
    padHz: [98.0, 146.83],
    scaleMul: 0.75, bell: true, drum: true,
  },
  storm: {
    melody: [-1, 4, -1, 3, 2, -1, 0, -1, 1, -1, 2, 4, 3, -1, 4, -1],
    bass: [116.54, -1, 116.54, 116.54, 130.81, -1, 146.83, -1, 116.54, -1, 130.81, -1, 155.56, -1, 146.83, -1],
    padHz: [116.54, 174.61],
    scaleMul: 0.55, bell: false, drum: true,
  },
  snow: {
    melody: [5, -1, -1, 4, -1, 6, -1, -1, 3, -1, 5, -1, 2, -1, -1, -1],
    bass: [130.81, -1, -1, -1, 196.0, -1, -1, -1, 146.83, -1, -1, -1, 196.0, -1, -1, -1],
    padHz: [130.81, 261.63],
    scaleMul: 1.0, bell: true, drum: false,
  },
};

function resolveAssetUrl(filename: string): string {
  const rawBase =
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL) || '/';
  return `${rawBase.endsWith('/') ? rawBase : `${rawBase}/`}assets/audio/${filename}`;
}

export interface BgmDebugInfo {
  active: boolean;
  desiredWeather: WeatherType;
  currentWeather: WeatherType | null;
  fadingCount: number;
  proceduralFallback: boolean;
  loadedCount: number;
}

function scheduleGainCurve(
  param: AudioParam,
  curve: Float32Array,
  now: number,
  durationSec: number,
  fallbackTarget: number
): void {
  const curveStart = now + 0.002;
  if (typeof param.setValueCurveAtTime === 'function') {
    try {
      param.setValueCurveAtTime(curve, curveStart, durationSec);
      return;
    } catch {
      // Fallback if another curve overlaps in strict Web Audio implementations
    }
  }
  param.linearRampToValueAtTime(fallbackTarget, curveStart + durationSec);
}

function disposePad(pad: ProceduralPad): void {
  if (pad.stopTimer) clearTimeout(pad.stopTimer);
  try { pad.osc1.stop(); } catch { /* already stopped */ }
  try { pad.osc2.stop(); } catch { /* already stopped */ }
  try {
    pad.osc1.disconnect();
    pad.osc2.disconnect();
    pad.filter.disconnect();
    pad.padGain.disconnect();
    pad.busGain.disconnect();
  } catch {
    /* noop */
  }
}

export class WeatherBgmPlayer {
  private buffers = new Map<WeatherType, AudioBuffer>();
  private loading = new Map<WeatherType, Promise<AudioBuffer | null>>();
  private active = false;
  private desiredWeather: WeatherType = 'dawn';
  private intensity = 0.25;
  private intensityGain: GainNode | null = null;
  private current: ActiveTrack | null = null;
  private fading = new Set<ActiveTrack>();
  private procTimer: ReturnType<typeof setInterval> | null = null;
  private procPad: ProceduralPad | null = null;
  private fadingPads = new Set<ProceduralPad>();
  private procStep = 0;

  private ensureIntensityNode(ctx: AudioContext, musicGain: GainNode): GainNode {
    if (!this.intensityGain) {
      this.intensityGain = ctx.createGain();
      this.intensityGain.gain.value = 0.8 + this.intensity * 0.22;
      this.intensityGain.connect(musicGain);
    }
    return this.intensityGain;
  }

  private touchCache(weather: WeatherType, buffer: AudioBuffer): void {
    this.buffers.delete(weather);
    this.buffers.set(weather, buffer);
    this.evictCache();
  }

  private evictCache(): void {
    while (this.buffers.size > MAX_CACHED_TRACKS) {
      let victim: WeatherType | null = null;
      for (const key of this.buffers.keys()) {
        if (key !== this.desiredWeather && key !== this.current?.weather) {
          victim = key;
          break;
        }
      }
      if (!victim) {
        for (const key of this.buffers.keys()) {
          if (key !== this.desiredWeather) {
            victim = key;
            break;
          }
        }
      }
      if (!victim) break;
      this.buffers.delete(victim);
    }
  }

  get loadedCount(): number {
    return this.buffers.size;
  }

  getCachedWeathers(): WeatherType[] {
    return Array.from(this.buffers.keys());
  }

  getActiveWeather(): WeatherType {
    return this.desiredWeather;
  }

  isActive(): boolean {
    return this.active;
  }

  getDebugInfo(): BgmDebugInfo {
    return {
      active: this.active,
      desiredWeather: this.desiredWeather,
      currentWeather: this.current?.weather ?? null,
      fadingCount: this.fading.size,
      proceduralFallback: this.procTimer !== null || this.procPad !== null,
      loadedCount: this.buffers.size,
    };
  }

  /** Lazily loads & caches a single weather track within the 2-track LRU RAM budget. */
  ensureTrack(ctx: AudioContext, weather: WeatherType): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(weather);
    if (cached) {
      this.touchCache(weather, cached);
      return Promise.resolve(cached);
    }
    const inflight = this.loading.get(weather);
    if (inflight) return inflight;
    if (typeof window === 'undefined' || typeof fetch !== 'function') return Promise.resolve(null);

    const job = fetch(resolveAssetUrl(WEATHER_BGM_FILES[weather]))
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((arr) => (arr ? ctx.decodeAudioData(arr) : null))
      .then((decoded) => {
        if (decoded) this.touchCache(weather, decoded);
        return decoded;
      })
      .catch(() => null)
      .finally(() => {
        this.loading.delete(weather);
      });
    this.loading.set(weather, job);
    return job;
  }

  /** Preloads only the active weather track (never eagerly downloads the other 5 tracks). */
  preloadWeatherTracks(ctx: AudioContext, priorityWeather: WeatherType, musicGain: GainNode): Promise<void> {
    return this.ensureTrack(ctx, priorityWeather).then((buf) => {
      if (buf && this.active && this.desiredWeather === priorityWeather) {
        this.crossfadeToLoaded(ctx, musicGain, priorityWeather, buf);
      }
    });
  }

  start(ctx: AudioContext | null, musicGain: GainNode | null, weather: WeatherType, isMuted: () => boolean): void {
    if (typeof window === 'undefined') return;
    this.active = true;
    this.desiredWeather = weather;
    if (!ctx || !musicGain) return;

    const cached = this.buffers.get(weather);
    if (cached) {
      this.touchCache(weather, cached);
      this.crossfadeToLoaded(ctx, musicGain, weather, cached);
      return;
    }
    this.ensureProceduralFallback(ctx, musicGain, isMuted);
    void this.ensureTrack(ctx, weather).then((buf) => {
      if (buf && this.active && this.desiredWeather === weather) {
        this.crossfadeToLoaded(ctx, musicGain, weather, buf);
      }
    });
  }

  /** Re-engages playback after AudioContext unlock/resume if BGM was marked active earlier. */
  ensurePlaying(ctx: AudioContext | null, musicGain: GainNode | null, isMuted: () => boolean): void {
    if (!this.active || !ctx || !musicGain) return;
    const weather = this.desiredWeather;
    if (this.current?.weather === weather) return;

    const cached = this.buffers.get(weather);
    if (cached) {
      this.touchCache(weather, cached);
      this.crossfadeToLoaded(ctx, musicGain, weather, cached);
      return;
    }
    if (!this.current) {
      this.ensureProceduralFallback(ctx, musicGain, isMuted);
    }
    void this.ensureTrack(ctx, weather).then((buf) => {
      if (buf && this.active && this.desiredWeather === weather) {
        this.crossfadeToLoaded(ctx, musicGain, weather, buf);
      }
    });
  }

  setWeather(
    ctx: AudioContext | null,
    musicGain: GainNode | null,
    weather: WeatherType,
    isMuted: () => boolean
  ): void {
    if (this.desiredWeather === weather && this.current?.weather === weather) return;
    this.desiredWeather = weather;
    if (!this.active || !ctx || !musicGain) return;

    const cached = this.buffers.get(weather);
    if (cached) {
      this.touchCache(weather, cached);
      this.crossfadeToLoaded(ctx, musicGain, weather, cached);
      return;
    }
    if (!this.current) {
      this.ensureProceduralFallback(ctx, musicGain, isMuted);
      this.retuneProceduralPad(ctx, weather);
    }
    void this.ensureTrack(ctx, weather).then((buf) => {
      if (buf && this.active && this.desiredWeather === weather) {
        this.crossfadeToLoaded(ctx, musicGain, weather, buf);
      }
    });
  }

  setIntensity(ctx: AudioContext | null, intensity01: number): void {
    this.intensity = Math.max(0, Math.min(1, intensity01));
    if (!ctx || !this.intensityGain) return;
    const presence = 0.8 + this.intensity * 0.22;
    this.intensityGain.gain.setTargetAtTime(presence, ctx.currentTime, 0.35);
  }

  stop(): void {
    this.active = false;
    this.stopProceduralImmediate();
    const all = new Set(this.fading);
    if (this.current) all.add(this.current);
    for (const tr of all) {
      if (tr.stopTimer) clearTimeout(tr.stopTimer);
      try { tr.src.stop(); } catch { /* already stopped */ }
      try { tr.src.disconnect(); tr.gain.disconnect(); } catch { /* noop */ }
    }
    this.current = null;
    this.fading.clear();
  }

  private crossfadeToLoaded(
    ctx: AudioContext,
    musicGain: GainNode,
    weather: WeatherType,
    buffer: AudioBuffer
  ): void {
    if (this.current?.weather === weather) return;
    this.fadeOutProcedural(ctx, PROC_HANDOFF_SEC);

    const bus = this.ensureIntensityNode(ctx, musicGain);
    const now = ctx.currentTime;
    const prev = this.current;

    if (prev) {
      this.fading.add(prev);
      const pGain = prev.gain.gain;
      const startVol = Math.max(0.0001, Math.min(1, pGain.value || 1));
      try {
        if (typeof pGain.cancelAndHoldAtTime === 'function') {
          pGain.cancelAndHoldAtTime(now);
        } else {
          pGain.cancelScheduledValues(now);
          pGain.setValueAtTime(startVol, now);
        }
      } catch {
        pGain.cancelScheduledValues(now);
        pGain.setValueAtTime(startVol, now);
      }
      const scaledOut = new Float32Array(CURVE_STEPS);
      for (let i = 0; i < CURVE_STEPS; i++) scaledOut[i] = Math.max(0.0001, FADE_OUT_CURVE[i] * startVol);
      scheduleGainCurve(pGain, scaledOut, now, CROSSFADE_SEC, 0.0001);
      prev.stopTimer = setTimeout(() => {
        try { prev.src.stop(); } catch { /* already stopped */ }
        try { prev.src.disconnect(); prev.gain.disconnect(); } catch { /* noop */ }
        this.fading.delete(prev);
      }, Math.round((CROSSFADE_SEC + 0.14) * 1000));
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const gain = ctx.createGain();
    const fadeSec = prev ? CROSSFADE_SEC : PROC_HANDOFF_SEC;
    gain.gain.setValueAtTime(0.0001, now);
    scheduleGainCurve(gain.gain, FADE_IN_CURVE, now, fadeSec, 1.0);

    src.connect(gain);
    gain.connect(bus);
    src.start(now);
    this.current = { weather, src, gain };
    this.evictCache();
  }

  private ensureProceduralFallback(
    ctx: AudioContext,
    musicGain: GainNode,
    isMuted: () => boolean
  ): void {
    const bus = this.ensureIntensityNode(ctx, musicGain);

    // Start a continuous warm ambient pad immediately so there are zero silent gaps
    // between discrete notes, during rests, or right after AudioContext resumes.
    if (!this.procPad) {
      const now = ctx.currentTime;
      const [rootHz, fifthHz] = WEATHER_PATTERNS[this.desiredWeather].padHz;
      const busGain = ctx.createGain();
      busGain.gain.setValueAtTime(0.12, now);
      busGain.gain.linearRampToValueAtTime(1.0, now + 0.18);
      busGain.connect(bus);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 520;
      const padGain = ctx.createGain();
      padGain.gain.value = 0.055;

      const osc1 = ctx.createOscillator();
      osc1.type = 'triangle';
      osc1.frequency.value = rootHz;
      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.value = fifthHz;

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(padGain);
      padGain.connect(busGain);
      osc1.start(now);
      osc2.start(now);
      this.procPad = { busGain, filter, osc1, osc2, padGain };
    }

    if (this.procTimer !== null) return;

    const triggerStep = () => {
      if (!this.active || this.current || !this.procPad || isMuted() || ctx.state !== 'running') return;
      const dest = this.procPad.busGain;
      const now = ctx.currentTime + 0.02;
      const step = this.procStep++;
      const pat = WEATHER_PATTERNS[this.desiredWeather];
      const idx = pat.melody[step % pat.melody.length];
      if (idx >= 0) {
        if (pat.bell) {
          const hz = this.desiredWeather === 'snow'
            ? SNOW_BELL_HZ[idx % SNOW_BELL_HZ.length]
            : PENTATONIC_HZ[idx % PENTATONIC_HZ.length];
          playBellChime(ctx, dest, hz, 0.58, 0.1 + this.intensity * 0.05, now, 2.0, 0.01);
        } else {
          playPluck(
            ctx,
            dest,
            PENTATONIC_HZ[idx % PENTATONIC_HZ.length] * pat.scaleMul,
            0.38,
            0.13 + this.intensity * 0.07,
            now
          );
        }
      }
      const bassHz = pat.bass[step % pat.bass.length];
      if (bassHz > 0) {
        playTone(ctx, dest, bassHz, bassHz, 0.28, 'triangle', 0.14 + this.intensity * 0.06, now);
      }
      if (pat.drum && step % 4 === 0) {
        playTone(ctx, dest, 128, 44, 0.12, 'sine', 0.12 + this.intensity * 0.08, now);
      }
    };

    triggerStep();
    this.procTimer = setInterval(triggerStep, Math.round((60 / 118 / 2) * 1000));
  }

  private retuneProceduralPad(ctx: AudioContext, weather: WeatherType): void {
    if (!this.procPad) return;
    const [rootHz, fifthHz] = WEATHER_PATTERNS[weather].padHz;
    const now = ctx.currentTime;
    this.procPad.osc1.frequency.setTargetAtTime(rootHz, now, 0.25);
    this.procPad.osc2.frequency.setTargetAtTime(fifthHz, now, 0.25);
  }

  private fadeOutProcedural(ctx: AudioContext, durationSec: number): void {
    if (this.procTimer !== null) {
      clearInterval(this.procTimer);
      this.procTimer = null;
    }
    const pad = this.procPad;
    if (!pad) return;
    this.procPad = null;
    this.fadingPads.add(pad);

    const now = ctx.currentTime;
    const g = pad.busGain.gain;
    const startVol = Math.max(0.0001, Math.min(1, g.value || 1));
    try {
      if (typeof g.cancelAndHoldAtTime === 'function') {
        g.cancelAndHoldAtTime(now);
      } else {
        g.cancelScheduledValues(now);
        g.setValueAtTime(startVol, now);
      }
    } catch {
      g.cancelScheduledValues(now);
      g.setValueAtTime(startVol, now);
    }
    g.linearRampToValueAtTime(0.0001, now + durationSec);
    pad.stopTimer = setTimeout(() => {
      disposePad(pad);
      this.fadingPads.delete(pad);
    }, Math.round((durationSec + 0.08) * 1000));
  }

  private stopProceduralImmediate(): void {
    if (this.procTimer !== null) {
      clearInterval(this.procTimer);
      this.procTimer = null;
    }
    if (this.procPad) {
      disposePad(this.procPad);
      this.procPad = null;
    }
    for (const pad of this.fadingPads) {
      disposePad(pad);
    }
    this.fadingPads.clear();
  }
}
