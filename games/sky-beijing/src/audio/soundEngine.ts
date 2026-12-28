/**
 * Hybrid Web Audio API sound & adaptive per-weather music engine for Cloud Wings (云端飞翼).
 * Lazily decodes tiered AAC (.m4a) SFX buffers (core on unlock, mode-specific on demand)
 * + active per-weather BGM track within a 2-track LRU RAM budget (bgmPlayer.ts),
 * with procedural synthesis fallbacks (sfxBank.ts), equal-power crossfading, ducking,
 * background suspend/resume lifecycle, and reactive flight ambience (flightBed.ts).
 */

import { getSkillSpec } from '../game/skills/registry';
import type { ActiveSkillId, AircraftId, GameMode, SkinAudioSignature, SoundEventId, WeatherType } from '../types';
import { WeatherBgmPlayer, type BgmDebugInfo } from './bgmPlayer';
import {
  FlightAmbienceBed,
  resolveAircraftSoundProfile,
  type AircraftSoundProfile,
  type FlightBedDebugInfo,
  type FlightBedParams,
} from './flightBed';
import {
  playBellChime, playNoiseBurst, playPluck, playProceduralSfx, playSkinSignature, playTone, type SfxPlayOptions,
} from './sfxBank';

export { resolveAircraftSoundProfile };
export type { AircraftSoundProfile, FlightBedParams, SfxPlayOptions };
export type SfxId = SoundEventId;

export interface AudioBusMeter {
  peak: number;
  rms: number;
  rmsDb: number;
}

export interface AudioDiagnosticsSnapshot {
  ctxState: AudioContextState | 'none';
  muted: boolean;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  bgm: BgmDebugInfo & {
    ducked: boolean;
    tempDuckActive: boolean;
    duckGain: number;
    filterHz: number;
    meter: AudioBusMeter | null;
  };
  bed: FlightBedDebugInfo & { meter: AudioBusMeter | null };
  masterMeter: AudioBusMeter | null;
}

export interface AudioSettings {
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  muted: boolean;
  unlocked: boolean;
  loadedBuffers?: number;
}

type SfxBufferKey = keyof typeof SFX_ASSET_FILES;

const SFX_ASSET_FILES = {
  delivery: 'sfx-delivery.m4a', stage_clear: 'sfx-stage-clear.m4a', victory: 'sfx-victory.m4a',
  sonic_boom: 'sfx-sonic-boom.m4a', skill_gale: 'sfx-skill-gale.m4a', skill_ram: 'sfx-skill-ram.m4a',
  skill_crane: 'sfx-skill-crane.m4a', hit_damage: 'sfx-hit-damage.m4a', thunder: 'sfx-thunder.m4a',
  fever: 'sfx-fever.m4a', loot_scan: 'sfx-loot-scan.m4a', loot_gold: 'sfx-loot-gold.m4a',
  loot_red: 'sfx-loot-red.m4a', extract_alarm: 'sfx-extract-alarm.m4a',
  extract_success: 'sfx-extract-success.m4a', hunter_intercept: 'sfx-hunter-intercept.m4a',
  courier_accept: 'sfx-courier-accept.m4a', courier_pickup: 'sfx-courier-pickup.m4a',
  courier_dropoff: 'sfx-courier-dropoff.m4a', courier_depot: 'sfx-courier-depot.m4a',
  courier_warn: 'sfx-courier-warn.m4a', courier_shift_done: 'sfx-courier-shift-done.m4a',
} as const;

const CORE_SFX_KEYS: readonly SfxBufferKey[] = [
  'delivery', 'stage_clear', 'victory', 'sonic_boom',
  'skill_gale', 'skill_ram', 'skill_crane', 'hit_damage', 'thunder', 'fever',
];

const MODE_SFX_KEYS: Partial<Record<GameMode, readonly SfxBufferKey[]>> = {
  expedition: ['loot_scan', 'loot_gold', 'loot_red', 'extract_alarm', 'extract_success', 'hunter_intercept'],
  courier: ['courier_accept', 'courier_pickup', 'courier_dropoff', 'courier_depot', 'courier_warn', 'courier_shift_done'],
};

const BUFFER_SFX_CFG: Partial<
  Record<SfxId, { key: SfxBufferKey; gain: number; duck?: [number, number, number] }>
> = {
  deliver: { key: 'delivery', gain: 0.92 },
  stage_clear: { key: 'stage_clear', gain: 0.95, duck: [0.28, 1.85, 0.7] },
  victory: { key: 'victory', gain: 0.98, duck: [0.18, 2.8, 0.9] },
  skill_gale: { key: 'skill_gale', gain: 0.95 },
  skill_ram: { key: 'skill_ram', gain: 0.98 },
  skill_mach: { key: 'sonic_boom', gain: 0.92 },
  skill_crane: { key: 'skill_crane', gain: 0.95 },
  damage: { key: 'hit_damage', gain: 0.96 },
  thunder: { key: 'thunder', gain: 0.95 },
  fever_start: { key: 'fever', gain: 0.92 },
  loot_scan: { key: 'loot_scan', gain: 0.82 },
  loot_gold: { key: 'loot_gold', gain: 0.94, duck: [0.55, 0.95, 0.45] },
  loot_red: { key: 'loot_red', gain: 1.0, duck: [0.2, 2.2, 0.8] },
  extract_alarm: { key: 'extract_alarm', gain: 0.92 },
  extract_success: { key: 'extract_success', gain: 0.98, duck: [0.18, 2.4, 0.8] },
  hunter_intercept: { key: 'hunter_intercept', gain: 0.96 },
  courier_accept: { key: 'courier_accept', gain: 0.88 },
  courier_pickup: { key: 'courier_pickup', gain: 0.92 },
  courier_dropoff: { key: 'courier_dropoff', gain: 0.96 },
  courier_depot: { key: 'courier_depot', gain: 0.92 },
  courier_warn: { key: 'courier_warn', gain: 0.85 },
  courier_shift_done: { key: 'courier_shift_done', gain: 0.98, duck: [0.22, 1.9, 0.7] },
};

function resolveAudioAssetUrl(filename: string): string {
  const rawBase =
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL) || '/';
  return `${rawBase.endsWith('/') ? rawBase : `${rawBase}/`}assets/audio/${filename}`;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private musicDuckGain: GainNode | null = null;
  private musicFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private buffers = new Map<SfxBufferKey, AudioBuffer>();
  private sfxLoading = new Map<SfxBufferKey, Promise<AudioBuffer | null>>();
  private pendingModes = new Set<GameMode>();
  private preloadPromise: Promise<void> | null = null;
  private wasUnlocked = false;

  private bgm = new WeatherBgmPlayer();
  private bed = new FlightAmbienceBed();
  private currentWeather: WeatherType = 'dawn';
  private musicIntensity = 0.25;
  private musicDucked = false;
  private tempDuckUntil = 0;

  private masterVolume = 0.78;
  private sfxVolume = 0.88;
  private musicVolume = 0.48;
  private muted = false;

  // Dev-only DSP meter taps (zero-overhead / tree-shaken in production builds)
  private bedAnalyser: AnalyserNode | null = null;
  private bgmAnalyser: AnalyserNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;
  private meterScratch: Float32Array<ArrayBuffer> | null = null;

  getSettings(): AudioSettings {
    return {
      masterVolume: this.masterVolume,
      sfxVolume: this.sfxVolume,
      musicVolume: this.musicVolume,
      muted: this.muted,
      unlocked: this.ctx !== null && this.ctx.state === 'running',
      loadedBuffers: this.buffers.size + this.bgm.loadedCount,
    };
  }

  getActiveWeatherBgm(): WeatherType {
    return this.bgm.getActiveWeather();
  }

  isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  /** Safe autoplay unlock — call inside any pointerdown/touchend/keydown/WeixinJSBridgeReady handler. */
  unlock(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -7;
      limiter.knee.value = 10;
      limiter.ratio.value = 4;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.14;

      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.musicDuckGain = this.ctx.createGain();
      this.musicFilter = this.ctx.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 18000;

      this.sfxGain.connect(this.masterGain);
      this.musicGain.connect(this.musicFilter);
      this.musicFilter.connect(this.musicDuckGain);
      this.musicDuckGain.connect(this.masterGain);
      this.masterGain.connect(limiter);
      limiter.connect(this.ctx.destination);

      if (import.meta.env?.DEV && typeof this.ctx.createAnalyser === 'function') {
        this.bgmAnalyser = this.createDevAnalyser(this.ctx);
        this.masterAnalyser = this.createDevAnalyser(this.ctx);
        this.musicDuckGain.connect(this.bgmAnalyser);
        this.masterGain.connect(this.masterAnalyser);
      }

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.applyVolumes();
    }
    this.wasUnlocked = true;
    if (this.ctx.state !== 'running' && typeof this.ctx.resume === 'function') {
      void this.ctx.resume().catch(() => {});
    }
    if (this.bgm.isActive() && this.musicGain) {
      this.bgm.ensurePlaying(this.ctx, this.musicGain, () => this.muted);
      this.updateMusicFilter();
    }
    void this.preload();
    return true;
  }

  /** Eagerly fetches & decodes active weather BGM first, then core SFX in small batches to avoid mobile decode spikes. */
  preload(): Promise<void> {
    if (this.preloadPromise) return this.preloadPromise;
    if (!this.ctx || !this.musicGain || typeof window === 'undefined' || typeof fetch !== 'function') {
      return Promise.resolve();
    }
    const ctx = this.ctx;
    const musicGain = this.musicGain;
    const bgmLoad = this.bgm.preloadWeatherTracks(ctx, this.currentWeather, musicGain);
    const sfxLoad = (async () => {
      for (let i = 0; i < CORE_SFX_KEYS.length; i += 3) {
        await Promise.all(CORE_SFX_KEYS.slice(i, i + 3).map((key) => this.loadSfxBuffer(key)));
      }
    })();
    const queuedModes = Array.from(this.pendingModes).map((m) => this.preloadModeSfx(m));
    this.pendingModes.clear();

    this.preloadPromise = Promise.all([bgmLoad, sfxLoad, ...queuedModes]).then(() => undefined);
    return this.preloadPromise;
  }

  /** Lazily loads mode-specific SFX (`expedition` or `courier`) when entering that mode. */
  preloadModeSfx(mode: GameMode): Promise<void> {
    const keys = MODE_SFX_KEYS[mode];
    if (!keys) return Promise.resolve();
    if (!this.ctx || typeof window === 'undefined' || typeof fetch !== 'function') {
      this.pendingModes.add(mode);
      return Promise.resolve();
    }
    return Promise.all(keys.map((key) => this.loadSfxBuffer(key))).then(() => undefined);
  }

  /** Suspends AudioContext and pauses the continuous flight bed when tab/app goes to background. */
  suspendForBackground(): void {
    const bedInfo = this.bed.getDebugInfo();
    if (this.ctx && this.sfxGain && this.noiseBuffer && bedInfo.initialized) {
      this.bed.update(
        this.ctx, this.sfxGain, this.noiseBuffer,
        {
          speed01: 0, altitude01: 0.5, boosting: false, skimmingWater: false,
          inThermal: false, aircraftProfile: bedInfo.profile, paused: true,
        },
        this.currentWeather, this.muted
      );
    }
    if (this.ctx && this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  /** Resumes AudioContext when returning to foreground if already unlocked (handles iOS 'interrupted' state). */
  resumeFromBackground(): void {
    if (!this.ctx || !this.wasUnlocked) return;
    if (this.ctx.state !== 'running' && typeof this.ctx.resume === 'function') {
      void this.ctx.resume().catch(() => {});
    }
    if (this.bgm.isActive() && this.musicGain) {
      this.bgm.ensurePlaying(this.ctx, this.musicGain, () => this.muted);
      this.updateMusicFilter();
    }
  }

  setMasterVolume(v: number): void { this.masterVolume = clamp01(v); this.applyVolumes(); }
  setSfxVolume(v: number): void { this.sfxVolume = clamp01(v); this.applyVolumes(); }
  setMusicVolume(v: number): void { this.musicVolume = clamp01(v); this.applyVolumes(); }
  setMuted(muted: boolean): void { this.muted = muted; this.applyVolumes(); }
  toggleMute(): boolean { this.setMuted(!this.muted); return this.muted; }

  /** Switches active weather ambience & smoothly crossfades BGM (~1.4s equal-power) to that weather's track. */
  setWeather(weather: WeatherType): void {
    this.currentWeather = weather;
    if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    this.bgm.setWeather(this.ctx, this.musicGain, weather, () => this.muted);
  }

  setAircraftAudioProfile(aircraftId: AircraftId | AircraftSoundProfile | string): void {
    this.bed.setProfile(aircraftId);
  }

  setIntensity(intensity01: number, _stormOrFever?: boolean, weather?: WeatherType): void {
    this.musicIntensity = clamp01(intensity01);
    if (weather && weather !== this.currentWeather) {
      this.setWeather(weather);
    }
    this.bgm.setIntensity(this.ctx, this.musicIntensity);
    this.updateMusicFilter();
  }

  setMusicState(intensity01: number, nightOrStorm = false): void {
    this.setIntensity(intensity01, nightOrStorm);
  }

  setMusicDucked(ducked: boolean, clearTempDuck = false): void {
    const changed = this.musicDucked !== ducked;
    this.musicDucked = ducked;
    if (clearTempDuck && this.ctx && this.musicDuckGain && this.tempDuckUntil > this.ctx.currentTime) {
      const now = this.ctx.currentTime;
      this.tempDuckUntil = 0;
      this.musicDuckGain.gain.cancelScheduledValues(now);
      this.updateMusicFilter();
      return;
    }
    if (changed || clearTempDuck) this.updateMusicFilter();
  }

  /** Lazily starts and smoothly modulates continuous flight, altitude & snow ambience. */
  updateFlightBed(params: FlightBedParams): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    if (params.weatherPhase && params.weatherPhase !== this.currentWeather) {
      this.setWeather(params.weatherPhase);
    }
    this.bed.update(this.ctx, this.sfxGain, this.noiseBuffer, params, this.currentWeather, this.muted);
    if (import.meta.env?.DEV && !this.bedAnalyser) {
      const bedOut = this.bed.getOutputNode();
      if (bedOut && typeof this.ctx.createAnalyser === 'function') {
        this.bedAnalyser = this.createDevAnalyser(this.ctx);
        bedOut.connect(this.bedAnalyser);
      }
    }
  }

  // --- Semantic cue helpers ---

  playSkill(skillId: ActiveSkillId): void { this.playSfx(getSkillSpec(skillId).sfxId); }
  playStageClear(): void { this.playSfx('stage_clear'); }
  playVictory(): void { this.playSfx('victory'); }
  playDamage(): void { this.playSfx('damage'); }
  playThunder(): void { this.playSfx('thunder'); }
  playFeverStart(): void { this.playSfx('fever_start'); }
  playSonicBoom(pitch = 1): void { this.playSfx('skill_mach', { pitch }); }
  playPowerDive(fromStratosphere = false): void {
    this.playSfx('power_dive', { pitch: fromStratosphere ? 1.18 : 1.0, gain: fromStratosphere ? 1.15 : 1.0 });
  }
  playEnclaveDiscover(): void { this.playSfx('enclave_discover'); }
  playActTransition(): void { this.playSfx('act_transition'); }
  playVaultClaim(pitch = 1): void { this.playSfx('vault_claim', { pitch }); }
  playCraftSwap(): void { this.playSfx('craft_swap'); }
  playPaintToggle(enabled = true): void { this.playSfx('paint_toggle', { pitch: enabled ? 1.08 : 0.88 }); }
  playRadarToggle(expanded = true): void { this.playSfx('radar_toggle', { pitch: expanded ? 1.06 : 0.92 }); }
  playRadarPing(pitch = 1): void { this.playSfx('radar_ping', { pitch }); }
  playRadarLock(pitch = 1): void { this.playSfx('radar_lock', { pitch }); }
  playLootScan(pitch = 1): void { this.playSfx('loot_scan', { pitch }); }
  playLootGold(): void { this.playSfx('loot_gold'); }
  playLootRed(): void { this.playSfx('loot_red'); }
  playExtractAlarm(): void { this.playSfx('extract_alarm'); }
  playExtractSuccess(): void { this.playSfx('extract_success'); }
  playHunterIntercept(): void { this.playSfx('hunter_intercept'); }

  /** Plays a tiered procedural seal-slam + guzheng/bell flourish on extraction grade reveal. */
  playExtractGrade(grade: 'SSS' | 'SS' | 'S' | 'A' | 'B'): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    const ctx = this.ctx;
    const dest = this.sfxGain;
    const now = ctx.currentTime;
    const isMythic = grade === 'SSS';
    const isHigh = isMythic || grade === 'SS';
    const subF0 = isMythic ? 128 : isHigh ? 115 : 102;
    playTone(ctx, dest, subF0, 38, isMythic ? 0.52 : 0.36, 'sine', isHigh ? 0.42 : 0.3, now, undefined, 0.005);
    playNoiseBurst(ctx, dest, this.noiseBuffer, 0.12, 1600, 320, isHigh ? 0.22 : 0.14, now, 'lowpass', 1.2);
    const chords: Record<'SSS' | 'SS' | 'S' | 'A' | 'B', readonly number[]> = {
      SSS: [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98, 2093.0],
      SS: [523.25, 659.25, 783.99, 1046.5, 1567.98],
      S: [523.25, 659.25, 783.99, 1046.5],
      A: [440.0, 523.25, 659.25],
      B: [392.0, 523.25],
    };
    chords[grade].forEach((hz, i) => {
      playPluck(ctx, dest, hz, isMythic ? 0.85 : 0.56, isHigh ? 0.22 : 0.18, now + 0.02 + i * 0.045);
    });
    if (isHigh) {
      this.duckMusicTemporarily(0.24, isMythic ? 1.8 : 1.2, 0.6);
      playBellChime(ctx, dest, isMythic ? 2093.0 : 1567.98, isMythic ? 1.35 : 0.95, 0.28, now + 0.14, 2.0, 0.006);
      if (isMythic) playBellChime(ctx, dest, 1567.98, 1.2, 0.22, now + 0.24, 1.5, 0.008);
    }
  }

  /** Plays a Legendary skin's signature harmonic/percussive audio cue (Hangar equip/preview or Overdrive). */
  playSkinSignature(sig: SkinAudioSignature, gain = 1): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    playSkinSignature(
      {
        ctx: this.ctx, sfxGain: this.sfxGain, noiseBuffer: this.noiseBuffer,
        duckMusic: (target, hold, rec) => this.duckMusicTemporarily(target, hold, rec),
      },
      sig, { gain }
    );
  }

  /** Plays a hybrid sound effect (decoded audio buffer, lazy on-demand load, or procedural fallback). */
  playSfx(id: SfxId, opts?: SfxPlayOptions): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    const p = opts?.pitch ?? 1;
    const g = opts?.gain ?? 1;

    const bufCfg = BUFFER_SFX_CFG[id];
    if (bufCfg?.duck) this.duckMusicTemporarily(...bufCfg.duck);
    if (bufCfg) {
      if (this.playBuffer(bufCfg.key, bufCfg.gain * g, p)) {
        if (id === 'damage') {
          playTone(this.ctx, this.sfxGain, 95, 38, 0.18, 'sine', 0.22 * g, this.ctx.currentTime);
        }
        return;
      }
      void this.loadSfxBuffer(bufCfg.key);
    }

    playProceduralSfx(
      {
        ctx: this.ctx, sfxGain: this.sfxGain, noiseBuffer: this.noiseBuffer,
        duckMusic: (target, hold, rec) => this.duckMusicTemporarily(target, hold, rec),
      },
      id, opts
    );
  }

  // --- Adaptive Per-Weather BGM Lifecycle ---

  startMusic(weather?: WeatherType): void {
    if (weather) this.currentWeather = weather;
    if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    this.bgm.start(this.ctx, this.musicGain, this.currentWeather, () => this.muted);
    this.updateMusicFilter();
  }

  /** Ensures BGM is playing whenever AudioContext is already initialized (e.g. returning to title). */
  ensureMusicRunning(weather?: WeatherType): void {
    if (weather) this.currentWeather = weather;
    if (!this.ctx || !this.musicGain) return;
    if (!this.bgm.isActive()) {
      this.startMusic(this.currentWeather);
    } else {
      this.bgm.setWeather(this.ctx, this.musicGain, this.currentWeather, () => this.muted);
      this.bgm.ensurePlaying(this.ctx, this.musicGain, () => this.muted);
    }
  }

  stopMusic(): void {
    this.bgm.stop();
  }

  getAudioDiagnostics(): AudioDiagnosticsSnapshot {
    const now = this.ctx?.currentTime ?? 0;
    return {
      ctxState: this.ctx ? this.ctx.state : 'none',
      muted: this.muted,
      masterVolume: this.masterVolume,
      sfxVolume: this.sfxVolume,
      musicVolume: this.musicVolume,
      bgm: {
        ...this.bgm.getDebugInfo(),
        ducked: this.musicDucked,
        tempDuckActive: this.ctx !== null && now < this.tempDuckUntil,
        duckGain: this.musicDuckGain ? this.musicDuckGain.gain.value : 1,
        filterHz: this.musicFilter ? this.musicFilter.frequency.value : 18000,
        meter: this.sampleAnalyser(this.bgmAnalyser),
      },
      bed: {
        ...this.bed.getDebugInfo(),
        meter: this.sampleAnalyser(this.bedAnalyser),
      },
      masterMeter: this.sampleAnalyser(this.masterAnalyser),
    };
  }

  private loadSfxBuffer(key: SfxBufferKey): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(key);
    if (cached) return Promise.resolve(cached);
    const inflight = this.sfxLoading.get(key);
    if (inflight) return inflight;
    if (!this.ctx || typeof window === 'undefined' || typeof fetch !== 'function') {
      return Promise.resolve(null);
    }
    const ctx = this.ctx;
    const job = fetch(resolveAudioAssetUrl(SFX_ASSET_FILES[key]))
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((arr) => (arr ? ctx.decodeAudioData(arr) : null))
      .then((decoded) => {
        if (decoded) this.buffers.set(key, decoded);
        return decoded;
      })
      .catch(() => null)
      .finally(() => {
        this.sfxLoading.delete(key);
      });
    this.sfxLoading.set(key, job);
    return job;
  }

  private createDevAnalyser(ctx: AudioContext): AnalyserNode {
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    return analyser;
  }

  private sampleAnalyser(analyser: AnalyserNode | null): AudioBusMeter | null {
    if (!analyser || !this.ctx || this.ctx.state !== 'running') return null;
    if (!this.meterScratch || this.meterScratch.length !== analyser.fftSize) {
      this.meterScratch = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
    }
    analyser.getFloatTimeDomainData(this.meterScratch);
    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < this.meterScratch.length; i++) {
      const a = Math.abs(this.meterScratch[i]);
      if (a > peak) peak = a;
      sumSq += a * a;
    }
    const rms = Math.sqrt(sumSq / this.meterScratch.length);
    const rmsDb = rms > 1e-7 ? Math.round(20 * Math.log10(rms) * 10) / 10 : -140;
    return { peak: Math.round(peak * 1e6) / 1e6, rms: Math.round(rms * 1e6) / 1e6, rmsDb };
  }

  private duckMusicTemporarily(targetGain: number, holdSec: number, recoverSec = 0.6): void {
    if (!this.ctx || !this.musicDuckGain) return;
    const now = this.ctx.currentTime;
    this.tempDuckUntil = Math.max(this.tempDuckUntil, now + holdSec);
    this.musicDuckGain.gain.cancelScheduledValues(now);
    this.musicDuckGain.gain.setTargetAtTime(targetGain, now, 0.04);
    this.musicDuckGain.gain.setTargetAtTime(this.musicDucked ? 0.42 : 1.0, now + holdSec, recoverSec * 0.35);
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.masterGain || !this.sfxGain || !this.musicGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, now, 0.03);
    this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.03);
    this.musicGain.gain.setTargetAtTime(this.musicVolume, now, 0.05);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0; let b1 = 0; let b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.95 * b2 + w * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.18) * 1.4));
    }
    return buf;
  }

  private playBuffer(key: SfxBufferKey, gainValue: number, pitch = 1): boolean {
    if (!this.ctx || !this.sfxGain) return false;
    const buffer = this.buffers.get(key);
    if (!buffer) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = Math.max(0.5, Math.min(2, pitch));
    const g = this.ctx.createGain();
    g.gain.value = gainValue;
    src.connect(g);
    g.connect(this.sfxGain);
    src.start();
    return true;
  }

  private updateMusicFilter(): void {
    if (!this.ctx || !this.musicDuckGain || !this.musicFilter) return;
    const now = this.ctx.currentTime;
    if (now >= this.tempDuckUntil) {
      this.musicDuckGain.gain.setTargetAtTime(this.musicDucked ? 0.42 : 1.0, now, 0.14);
    }
    this.musicFilter.frequency.setTargetAtTime(
      this.musicDucked ? 2400 : 12000 + this.musicIntensity * 6000,
      now,
      0.18
    );
  }
}

function clamp01(v: number): number { return Math.max(0, Math.min(1, v)); }

export const soundEngine = new SoundEngine();
