import { afterEach, describe, expect, it } from 'vitest';
import { AIRCRAFT_BY_ID, ALL_AIRCRAFT_IDS } from '../data/aircraft';
import type { WeatherType } from '../types';
import { WeatherBgmPlayer } from './bgmPlayer';
import { FlightAmbienceBed } from './flightBed';
import { SoundEngine } from './soundEngine';

/**
 * Minimal graph-aware Web Audio stub that models `AudioParam` modulation inputs
 * (e.g. `engineLfo -> engineLfoGain -> engineGain.gain`) so LFO/gain leakage
 * into `sfxGain` is caught mathematically in unit tests.
 */
class FakeAudioParam {
  value: number;
  target: number;
  readonly modulators: FakeAudioNode[] = [];
  throwOnCurve = false;

  constructor(initial = 0) {
    this.value = initial;
    this.target = initial;
  }

  setValueAtTime(v: number): this {
    this.value = v;
    this.target = v;
    return this;
  }

  setTargetAtTime(v: number): this {
    this.value = v;
    this.target = v;
    return this;
  }

  linearRampToValueAtTime(v: number): this {
    this.value = v;
    this.target = v;
    return this;
  }

  exponentialRampToValueAtTime(v: number): this {
    this.value = v;
    this.target = v;
    return this;
  }

  setValueCurveAtTime(values: Float32Array): this {
    if (this.throwOnCurve) throw new Error('NotSupportedError: overlapping curve');
    const last = values.length > 0 ? values[values.length - 1] : this.value;
    this.value = last;
    this.target = last;
    return this;
  }

  cancelScheduledValues(): this {
    return this;
  }

  cancelAndHoldAtTime(): this {
    return this;
  }
}

class FakeAudioNode {
  readonly kind: string;
  readonly inputs: FakeAudioNode[] = [];
  readonly outputs: Array<FakeAudioNode | FakeAudioParam> = [];
  started = false;
  stopped = false;
  disconnected = false;
  gain?: FakeAudioParam;
  frequency?: FakeAudioParam;
  Q?: FakeAudioParam;
  type?: string;
  loop = false;
  buffer: unknown = null;
  playbackRate?: FakeAudioParam;
  threshold = new FakeAudioParam(0);
  knee = new FakeAudioParam(0);
  ratio = new FakeAudioParam(1);
  attack = new FakeAudioParam(0);
  release = new FakeAudioParam(0);
  fftSize = 2048;

  constructor(kind: string) {
    this.kind = kind;
    if (kind === 'gain') this.gain = new FakeAudioParam(1);
    if (kind === 'osc') this.frequency = new FakeAudioParam(440);
    if (kind === 'filter') {
      this.frequency = new FakeAudioParam(350);
      this.Q = new FakeAudioParam(1);
    }
    if (kind === 'bufferSource') this.playbackRate = new FakeAudioParam(1);
  }

  connect(dest: FakeAudioNode | FakeAudioParam): FakeAudioNode | void {
    this.outputs.push(dest);
    if (dest instanceof FakeAudioParam) {
      dest.modulators.push(this);
      return;
    }
    dest.inputs.push(this);
    return dest;
  }

  disconnect(): void {
    this.disconnected = true;
  }

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.stopped = true;
  }

  getFloatTimeDomainData(arr: Float32Array): void {
    arr.fill(0);
  }
}

/** Computes steady-state peak amplitude at a node, including any AudioParam modulators. */
function computeEffectivePeak(node: FakeAudioNode, visited = new Set<FakeAudioNode>()): number {
  if (visited.has(node) || node.disconnected) return 0;
  visited.add(node);

  if (node.kind === 'osc' || node.kind === 'bufferSource') {
    return node.started && !node.stopped ? 1 : 0;
  }

  let inputPeak = 0;
  for (const src of node.inputs) {
    inputPeak += computeEffectivePeak(src, new Set(visited));
  }

  if (node.kind === 'gain' && node.gain) {
    let modPeak = 0;
    for (const mod of node.gain.modulators) {
      modPeak += computeEffectivePeak(mod, new Set(visited));
    }
    const effectiveGain = Math.abs(node.gain.target) + modPeak;
    return inputPeak * effectiveGain;
  }

  return inputPeak;
}

class FakeAudioContext {
  state: AudioContextState = 'running';
  currentTime = 1.0;
  sampleRate = 44100;
  destination = new FakeAudioNode('destination');
  readonly createdNodes: FakeAudioNode[] = [];
  throwOnCurve = false;

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.state = 'suspended';
    return Promise.resolve();
  }

  decodeAudioData(_arr: ArrayBuffer): Promise<AudioBuffer> {
    return Promise.resolve(this.createBuffer(2, 1024));
  }

  createGain(): GainNode {
    const n = new FakeAudioNode('gain');
    if (this.throwOnCurve && n.gain) n.gain.throwOnCurve = true;
    this.createdNodes.push(n);
    return n as unknown as GainNode;
  }

  createOscillator(): OscillatorNode {
    const n = new FakeAudioNode('osc');
    this.createdNodes.push(n);
    return n as unknown as OscillatorNode;
  }

  createBiquadFilter(): BiquadFilterNode {
    const n = new FakeAudioNode('filter');
    this.createdNodes.push(n);
    return n as unknown as BiquadFilterNode;
  }

  createBufferSource(): AudioBufferSourceNode {
    const n = new FakeAudioNode('bufferSource');
    this.createdNodes.push(n);
    return n as unknown as AudioBufferSourceNode;
  }

  createDynamicsCompressor(): DynamicsCompressorNode {
    const n = new FakeAudioNode('compressor');
    this.createdNodes.push(n);
    return n as unknown as DynamicsCompressorNode;
  }

  createAnalyser(): AnalyserNode {
    const n = new FakeAudioNode('analyser');
    this.createdNodes.push(n);
    return n as unknown as AnalyserNode;
  }

  createBuffer(_channels: number, length: number): AudioBuffer {
    const data = new Float32Array(length);
    return {
      length,
      duration: length / this.sampleRate,
      numberOfChannels: 1,
      sampleRate: this.sampleRate,
      getChannelData: () => data,
    } as unknown as AudioBuffer;
  }
}

describe('Audio Invariants (FlightBed Silence & BGM Lifecycle)', () => {
  const origWindow = (globalThis as { window?: unknown }).window;
  const origFetch = (globalThis as { fetch?: unknown }).fetch;

  afterEach(() => {
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = origWindow;
    }
    if (origFetch === undefined) {
      delete (globalThis as { fetch?: unknown }).fetch;
    } else {
      (globalThis as { fetch?: unknown }).fetch = origFetch;
    }
  });

  it('does not initialize continuous bed nodes while paused on first title visit', () => {
    const ctx = new FakeAudioContext();
    const sfxGain = ctx.createGain();
    const noise = ctx.createBuffer(1, 1024);
    const bed = new FlightAmbienceBed();

    bed.update(
      ctx as unknown as AudioContext,
      sfxGain,
      noise,
      {
        speed01: 0.4,
        altitude01: 0.5,
        boosting: false,
        skimmingWater: false,
        inThermal: false,
        aircraftProfile: 'biplane',
        paused: true,
      },
      'dawn',
      false
    );

    expect(bed.getDebugInfo().initialized).toBe(false);
    expect(ctx.createdNodes.filter((n) => n.kind === 'osc')).toHaveLength(0);
    expect(computeEffectivePeak(sfxGain as unknown as FakeAudioNode)).toBe(0);
  });

  it('silences FlightAmbienceBed (including LFO modulation) after gameplay and across all 8 Hangar aircraft switches', () => {
    const ctx = new FakeAudioContext();
    const sfxGain = ctx.createGain();
    const noise = ctx.createBuffer(1, 1024);
    const bed = new FlightAmbienceBed();

    // 1. Fly actively with every aircraft profile so engine/LFO/filter nodes are fully excited
    for (const craftId of ALL_AIRCRAFT_IDS) {
      const profile = AIRCRAFT_BY_ID[craftId].audioProfileId;
      bed.update(
        ctx as unknown as AudioContext,
        sfxGain,
        noise,
        {
          speed01: 1.0,
          altitude01: 0.05,
          altitudeTier: 'ultra_low',
          weatherPhase: 'snow',
          boosting: true,
          skimmingWater: true,
          inThermal: true,
          aircraftProfile: profile,
          paused: false,
        },
        'snow',
        false
      );
      expect(computeEffectivePeak(sfxGain as unknown as FakeAudioNode)).toBeGreaterThan(0);
    }

    // 2. End run and return to title (paused = true)
    ctx.currentTime += 1.0;
    bed.update(
      ctx as unknown as AudioContext,
      sfxGain,
      noise,
      {
        speed01: 0.35,
        altitude01: 0.5,
        boosting: false,
        skimmingWater: false,
        inThermal: false,
        aircraftProfile: 'biplane',
        paused: true,
      },
      'dawn',
      false
    );

    // 3. Click through all 8 aircraft in the Hangar while on Title screen
    for (const craftId of ALL_AIRCRAFT_IDS) {
      bed.setProfile(AIRCRAFT_BY_ID[craftId].audioProfileId);
      const info = bed.getDebugInfo();
      expect(info.masterGain).toBe(0);
      expect(info.engineGain).toBe(0);
      expect(info.engineLfoGain).toBe(0);
      expect(computeEffectivePeak(sfxGain as unknown as FakeAudioNode)).toBe(0);
    }
  });

  it('keeps title BGM unducked & running after summary victory duck, paused bed updates, and stop/restart', () => {
    let createdCtx: FakeAudioContext | null = null;
    class MockAudioCtx extends FakeAudioContext {
      constructor() {
        super();
        createdCtx = this;
      }
    }
    (globalThis as { window?: unknown }).window = { AudioContext: MockAudioCtx };

    const engine = new SoundEngine();
    expect(engine.unlock()).toBe(true);
    engine.startMusic('noon');

    // Simulate run finishing with ducked summary + victory temp duck
    engine.setMusicDucked(true);
    engine.playVictory();
    let diag = engine.getAudioDiagnostics();
    expect(diag.bgm.ducked).toBe(true);

    // Simulate returnToTitle: clear duck, ensure music running, then run paused flight bed updates
    engine.setMusicDucked(false, true);
    engine.ensureMusicRunning('dawn');
    for (let i = 0; i < 10; i++) {
      engine.updateFlightBed({
        speed01: 0.3,
        altitude01: 0.5,
        boosting: false,
        skimmingWater: false,
        inThermal: false,
        aircraftProfile: 'biplane',
        paused: true,
        weatherPhase: 'dawn',
      });
      engine.setIntensity(0.25, false, 'dawn');
    }

    diag = engine.getAudioDiagnostics();
    expect(diag.bgm.active).toBe(true);
    expect(diag.bgm.ducked).toBe(false);
    expect(diag.bgm.tempDuckActive).toBe(false);
    expect(diag.bgm.duckGain).toBe(1);
    expect(diag.bgm.filterHz).toBeGreaterThanOrEqual(12000);
    expect(diag.bed.initialized).toBe(false);

    // Simulate HMR/destroy stopMusic followed by remount ensureMusicRunning
    engine.stopMusic();
    expect(engine.getAudioDiagnostics().bgm.active).toBe(false);
    engine.ensureMusicRunning('dawn');
    expect(engine.getAudioDiagnostics().bgm.active).toBe(true);
    expect(createdCtx).not.toBeNull();
  });

  it('survives rapid weather crossfades even when setValueCurveAtTime throws', () => {
    (globalThis as { window?: unknown }).window = {};
    const ctx = new FakeAudioContext();
    ctx.throwOnCurve = true;
    const musicGain = ctx.createGain();
    const bgm = new WeatherBgmPlayer();

    // Seed decoded buffers for all 6 weather tracks via internal cache
    const weathers: readonly WeatherType[] = ['dawn', 'noon', 'sunset', 'night', 'storm', 'snow'];
    const bufMap = (bgm as unknown as { buffers: Map<WeatherType, AudioBuffer> }).buffers;
    for (const w of weathers) bufMap.set(w, ctx.createBuffer(2, 1024));

    bgm.start(ctx as unknown as AudioContext, musicGain, 'dawn', () => false);
    for (const w of [...weathers, 'dawn' as const]) {
      ctx.currentTime += 0.001;
      expect(() => bgm.setWeather(ctx as unknown as AudioContext, musicGain, w, () => false)).not.toThrow();
    }

    const info = bgm.getDebugInfo();
    expect(info.active).toBe(true);
    expect(info.desiredWeather).toBe('dawn');
    expect(info.currentWeather).toBe('dawn');
    bgm.stop();
  });

  it('preloads only core .m4a SFX + active weather BGM, and lazily loads mode SFX via preloadModeSfx / on-demand', async () => {
    const fetchedUrls: string[] = [];
    (globalThis as { fetch?: unknown }).fetch = (url: string) => {
      fetchedUrls.push(String(url));
      return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)) });
    };
    (globalThis as { window?: unknown }).window = { AudioContext: FakeAudioContext };

    const engine = new SoundEngine();
    expect(engine.unlock()).toBe(true);
    await engine.preload();

    expect(fetchedUrls.every((u) => u.endsWith('.m4a'))).toBe(true);
    expect(fetchedUrls.filter((u) => u.includes('/bgm-'))).toEqual(['/assets/audio/bgm-dawn.m4a']);
    expect(fetchedUrls.filter((u) => u.includes('/sfx-'))).toHaveLength(10);
    expect(fetchedUrls.some((u) => u.includes('loot') || u.includes('courier'))).toBe(false);

    // On-demand fallback fetch when playing an unloaded mode SFX
    engine.playSfx('courier_warn');
    await Promise.resolve();
    expect(fetchedUrls).toContain('/assets/audio/sfx-courier-warn.m4a');

    // Explicit mode preloads
    await engine.preloadModeSfx('expedition');
    expect(fetchedUrls.filter((u) => u.includes('sfx-loot-') || u.includes('sfx-extract-') || u.includes('sfx-hunter-'))).toHaveLength(6);

    await engine.preloadModeSfx('courier');
    expect(fetchedUrls.filter((u) => u.includes('sfx-courier-'))).toHaveLength(6);
    engine.stopMusic();
  });

  it('enforces a 2-track LRU RAM budget in WeatherBgmPlayer across all 6 weather transitions', async () => {
    const fetchedBgm: string[] = [];
    (globalThis as { fetch?: unknown }).fetch = (url: string) => {
      fetchedBgm.push(String(url));
      return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)) });
    };
    (globalThis as { window?: unknown }).window = {};

    const ctx = new FakeAudioContext();
    const musicGain = ctx.createGain();
    const bgm = new WeatherBgmPlayer();

    await bgm.preloadWeatherTracks(ctx as unknown as AudioContext, 'dawn', musicGain);
    expect(fetchedBgm).toEqual(['/assets/audio/bgm-dawn.m4a']);
    expect(bgm.loadedCount).toBe(1);

    bgm.start(ctx as unknown as AudioContext, musicGain, 'dawn', () => false);
    const seq: readonly WeatherType[] = ['noon', 'sunset', 'night', 'storm', 'snow'];
    for (const w of seq) {
      ctx.currentTime += 2.0;
      bgm.setWeather(ctx as unknown as AudioContext, musicGain, w, () => false);
      await bgm.ensureTrack(ctx as unknown as AudioContext, w);
      expect(bgm.loadedCount).toBeLessThanOrEqual(2);
    }

    expect(bgm.getCachedWeathers().sort()).toEqual(['snow', 'storm']);
    bgm.stop();
  });

  it('suspends/resumes AudioContext and pauses FlightBed on background lifecycle', () => {
    const holder: { ctx: FakeAudioContext | null } = { ctx: null };
    class TrackedCtx extends FakeAudioContext {
      constructor() {
        super();
        holder.ctx = this;
      }
    }
    (globalThis as { window?: unknown }).window = { AudioContext: TrackedCtx };

    const engine = new SoundEngine();
    // Safe no-op before unlock
    engine.resumeFromBackground();
    expect(engine.getAudioDiagnostics().ctxState).toBe('none');

    engine.unlock();
    engine.startMusic('dawn');
    engine.updateFlightBed({
      speed01: 0.8,
      altitude01: 0.3,
      boosting: true,
      skimmingWater: false,
      inThermal: false,
      aircraftProfile: 'biplane',
      paused: false,
    });
    expect(engine.getAudioDiagnostics().bed.paused).toBe(false);

    engine.suspendForBackground();
    expect(holder.ctx?.state).toBe('suspended');
    expect(engine.getAudioDiagnostics().bed.paused).toBe(true);
    expect(engine.getAudioDiagnostics().bed.masterGain).toBe(0);

    engine.resumeFromBackground();
    expect(holder.ctx?.state).toBe('running');
    expect(engine.getAudioDiagnostics().bgm.active).toBe(true);
    engine.stopMusic();
  });

  it('prevents [audio.bgm_silent] race when startMusic precedes unlock or track fetch is pending', async () => {
    const pendingResolvers: Array<() => void> = [];
    (globalThis as { fetch?: unknown }).fetch = () =>
      new Promise((resolve) => {
        pendingResolvers.push(() =>
          resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)) })
        );
      });

    let createdCtx: FakeAudioContext | null = null;
    class TrackedCtx extends FakeAudioContext {
      constructor() {
        super();
        createdCtx = this;
      }
    }
    (globalThis as { window?: unknown }).window = { AudioContext: TrackedCtx };

    const engine = new SoundEngine();
    // startMusic called BEFORE unlock() (ctx is null)
    engine.startMusic('dawn');
    expect(engine.unlock()).toBe(true);

    // Procedural fallback must emit continuous non-zero signal immediately while .m4a is still fetching
    const musicGain = (engine as unknown as { musicGain: FakeAudioNode }).musicGain;
    expect(engine.getAudioDiagnostics().bgm.proceduralFallback).toBe(true);
    expect(computeEffectivePeak(musicGain)).toBeGreaterThan(0);

    // Once fetches resolve, BGM crossfades smoothly into decoded track with zero silent gap
    for (const r of pendingResolvers) r();
    await new Promise((r) => setTimeout(r, 15));
    expect(engine.getAudioDiagnostics().bgm.currentWeather).toBe('dawn');
    expect(computeEffectivePeak(musicGain)).toBeGreaterThan(0);

    engine.stopMusic();
    expect(computeEffectivePeak(musicGain)).toBe(0);
    expect(createdCtx).not.toBeNull();
  });
});
