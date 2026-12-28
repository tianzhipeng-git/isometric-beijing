/**
 * Continuous reactive flight ambience bed for Cloud Wings (云端飞翼).
 * Data-driven propulsion presets (`AUDIO_BED_PRESETS`) referenced by `audioProfileId`,
 * plus aerodynamic wind, water-skim spray, snow wind/bells, ultra_low ground-effect
 * bass hum, and stratosphere shimmer.
 */

import { AIRCRAFT_BY_ID } from '../data/aircraft';
import type { AircraftId, AltitudeTier, AudioProfileId, WeatherType } from '../types';
import { SNOW_BELL_HZ, playBellChime } from './sfxBank';

export type AircraftSoundProfile = AudioProfileId;

/** Linear modulation curve: `[base, kSpeed, kAlt, kBoost]`. */
type ModCurve4 = readonly [number, number, number, number];
/** Linear modulation curve: `[base, kSpeed]`. */
type ModCurve2 = readonly [number, number];

export interface AudioBedSpec {
  id: AudioProfileId;
  osc1: OscillatorType;
  osc2: OscillatorType;
  filterType: BiquadFilterType;
  filterQ: number;
  timeConstant: number;
  f1: ModCurve4;
  /** If set, f2 = f1 * f2Ratio; otherwise `f2` curve is evaluated. */
  f2Ratio?: number;
  f2?: ModCurve4;
  lfoHz: ModCurve2;
  lfoDepth: ModCurve2;
  cutoff: ModCurve4;
  vol: ModCurve4;
}

export const AUDIO_BED_PRESETS: Record<AudioProfileId, AudioBedSpec> = {
  kite: {
    id: 'kite',
    osc1: 'sine',
    osc2: 'triangle',
    filterType: 'bandpass',
    filterQ: 1.8,
    timeConstant: 0.09,
    f1: [370, 175, 110, 0],
    f2Ratio: 1.498,
    lfoHz: [5.5, 4.5],
    lfoDepth: [0.005, 0.008],
    cutoff: [920, 640, 280, 0],
    vol: [0.015, 0.024, 0, 0],
  },
  biplane: {
    id: 'biplane',
    osc1: 'sawtooth',
    osc2: 'square',
    filterType: 'lowpass',
    filterQ: 0.9,
    timeConstant: 0.07,
    f1: [46, 54, 0, 24],
    f2Ratio: 0.5,
    lfoHz: [14, 18],
    lfoDepth: [0.012, 0.016],
    cutoff: [210, 330, 0, 180],
    vol: [0.036, 0.044, 0, 0],
  },
  pigeon_jet: {
    id: 'pigeon_jet',
    osc1: 'sawtooth',
    osc2: 'sine',
    filterType: 'lowpass',
    filterQ: 0.9,
    timeConstant: 0.06,
    f1: [230, 490, 0, 220],
    f2: [659.25, 220, 85, 0],
    lfoHz: [26, 12],
    lfoDepth: [0.004, 0],
    cutoff: [1050, 1950, 0, 900],
    vol: [0.02, 0.036, 0, 0.016],
  },
  crane: {
    id: 'crane',
    osc1: 'sine',
    osc2: 'triangle',
    filterType: 'lowpass',
    filterQ: 0.9,
    timeConstant: 0.11,
    f1: [293.66, 42, 68, 0],
    f2Ratio: 1.498,
    lfoHz: [2.4, 1.2],
    lfoDepth: [0.004, 0],
    cutoff: [760, 320, 620, 0],
    vol: [0.018, 0.022, 0.012, 0],
  },
  heli: {
    id: 'heli',
    osc1: 'triangle',
    osc2: 'sawtooth',
    filterType: 'lowpass',
    filterQ: 1.2,
    timeConstant: 0.06,
    f1: [52, 34, 6, 22],
    f2Ratio: 0.5,
    lfoHz: [10.5, 8.5],
    lfoDepth: [0.018, 0.016],
    cutoff: [195, 240, 60, 190],
    vol: [0.034, 0.032, 0, 0.016],
  },
  maglev: {
    id: 'maglev',
    osc1: 'sine',
    osc2: 'triangle',
    filterType: 'bandpass',
    filterQ: 2.2,
    timeConstant: 0.05,
    f1: [260, 420, 90, 260],
    f2Ratio: 1.498,
    lfoHz: [18, 22],
    lfoDepth: [0.006, 0.009],
    cutoff: [680, 1450, 220, 880],
    vol: [0.022, 0.032, 0, 0.018],
  },
  rocket: {
    id: 'rocket',
    osc1: 'sawtooth',
    osc2: 'square',
    filterType: 'lowpass',
    filterQ: 1.1,
    timeConstant: 0.05,
    f1: [76, 118, 18, 86],
    f2Ratio: 2.0,
    lfoHz: [24, 16],
    lfoDepth: [0.009, 0.014],
    cutoff: [340, 880, 120, 960],
    vol: [0.024, 0.038, 0, 0.028],
  },
  ornithopter: {
    id: 'ornithopter',
    osc1: 'triangle',
    osc2: 'sine',
    filterType: 'bandpass',
    filterQ: 1.6,
    timeConstant: 0.08,
    f1: [185, 110, 48, 64],
    f2Ratio: 2.0,
    lfoHz: [2.2, 2.0],
    lfoDepth: [0.014, 0.012],
    cutoff: [540, 560, 180, 320],
    vol: [0.022, 0.026, 0.006, 0.012],
  },
};

export function resolveAircraftSoundProfile(
  id: AircraftId | AudioProfileId
): AudioProfileId {
  if (id in AUDIO_BED_PRESETS) return id;
  const craft = AIRCRAFT_BY_ID[id];
  if (craft && craft.audioProfileId in AUDIO_BED_PRESETS) return craft.audioProfileId;
  return 'kite';
}

export function resolveAudioBedSpec(id: AircraftId | AudioProfileId): AudioBedSpec {
  return AUDIO_BED_PRESETS[resolveAircraftSoundProfile(id)] ?? AUDIO_BED_PRESETS.kite;
}

export interface FlightBedParams {
  speed01: number;
  altitude01: number;
  boosting: boolean;
  skimmingWater: boolean;
  inThermal: boolean;
  aircraftProfile: AircraftId | AudioProfileId;
  paused: boolean;
  weatherPhase?: WeatherType;
  altitudeTier?: AltitudeTier;
}

interface BedNodes {
  bedMasterGain: GainNode;
  windFilter: BiquadFilterNode;
  windGain: GainNode;
  skimGain: GainNode;
  snowWindFilter: BiquadFilterNode;
  snowWindGain: GainNode;
  groundHumOsc: OscillatorNode;
  groundHumGain: GainNode;
  stratoOsc1: OscillatorNode;
  stratoOsc2: OscillatorNode;
  stratoGain: GainNode;
  engineOsc: OscillatorNode;
  engineOsc2: OscillatorNode;
  engineLfo: OscillatorNode;
  engineLfoGain: GainNode;
  engineFilter: BiquadFilterNode;
  engineGain: GainNode;
}

export interface FlightBedDebugInfo {
  initialized: boolean;
  paused: boolean;
  profile: AudioProfileId;
  masterGain: number;
  engineGain: number;
  engineLfoGain: number;
  windGain: number;
}

function eval4(c: ModCurve4, spd: number, alt: number, boost: number): number {
  return c[0] + spd * c[1] + alt * c[2] + boost * c[3];
}

function eval2(c: ModCurve2, spd: number): number {
  return c[0] + spd * c[1];
}

export class FlightAmbienceBed {
  private nodes: BedNodes | null = null;
  private profile: AudioProfileId = 'biplane';
  private paused = true;
  private nextSnowBellAt = 0;
  private snowBellStep = 0;

  getOutputNode(): GainNode | null {
    return this.nodes?.bedMasterGain ?? null;
  }

  getDebugInfo(): FlightBedDebugInfo {
    const b = this.nodes;
    return {
      initialized: b !== null,
      paused: this.paused,
      profile: this.profile,
      masterGain: b ? b.bedMasterGain.gain.value : 0,
      engineGain: b ? b.engineGain.gain.value : 0,
      engineLfoGain: b ? b.engineLfoGain.gain.value : 0,
      windGain: b ? b.windGain.gain.value : 0,
    };
  }

  setProfile(id: AircraftId | AudioProfileId): void {
    const next = resolveAircraftSoundProfile(id);
    if (next === this.profile) return;
    this.profile = next;
    this.applyOscTypes(resolveAudioBedSpec(next));
  }

  update(
    ctx: AudioContext,
    sfxGain: GainNode,
    noiseBuffer: AudioBuffer,
    params: FlightBedParams,
    weather: WeatherType,
    muted: boolean
  ): void {
    this.paused = params.paused;
    if (!this.nodes) {
      if (params.paused) return;
      this.init(ctx, sfxGain, noiseBuffer);
    }
    const b = this.nodes;
    if (!b) return;

    const now = ctx.currentTime;
    if (params.paused) {
      b.bedMasterGain.gain.setTargetAtTime(0, now, 0.04);
      b.windGain.gain.setTargetAtTime(0, now, 0.05);
      b.engineGain.gain.setTargetAtTime(0, now, 0.05);
      b.engineLfoGain.gain.setTargetAtTime(0, now, 0.04);
      b.skimGain.gain.setTargetAtTime(0, now, 0.05);
      b.snowWindGain.gain.setTargetAtTime(0, now, 0.05);
      b.groundHumGain.gain.setTargetAtTime(0, now, 0.05);
      b.stratoGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    b.bedMasterGain.gain.setTargetAtTime(1, now, 0.04);

    const spd = Math.max(0, Math.min(1.6, params.speed01));
    const alt = Math.max(0, Math.min(1.45, params.altitude01));
    const altClamped = Math.max(0, Math.min(1, alt));
    const boost = params.boosting ? 1 : 0;
    this.setProfile(params.aircraftProfile);
    const spec = resolveAudioBedSpec(this.profile);

    const isUltraLow = params.altitudeTier === 'ultra_low' || alt < 0.08;
    const isStratosphere = params.altitudeTier === 'stratosphere' || alt > 1.08;
    const isSnow = (params.weatherPhase ?? weather) === 'snow';

    const windCutoff = isUltraLow
      ? 420 + spd * 1100 + boost * 420
      : isStratosphere
        ? 980 + spd * 1150 + boost * 520
        : 260 + spd * 920 + altClamped * 540 + boost * 560;
    b.windFilter.frequency.setTargetAtTime(windCutoff, now, 0.06);
    b.windGain.gain.setTargetAtTime(
      Math.min(
        0.24,
        0.024 + spd * 0.092 + boost * 0.055 + (params.inThermal ? 0.035 : 0) + (isUltraLow ? 0.032 : 0)
      ),
      now,
      0.07
    );

    const f1 = eval4(spec.f1, spd, altClamped, boost);
    const f2 = spec.f2 ? eval4(spec.f2, spd, altClamped, boost) : f1 * (spec.f2Ratio ?? 1);
    const tc = spec.timeConstant;
    b.engineOsc.frequency.setTargetAtTime(f1, now, tc);
    b.engineOsc2.frequency.setTargetAtTime(f2, now, tc);
    b.engineLfo.frequency.setTargetAtTime(eval2(spec.lfoHz, spd), now, tc);
    b.engineLfoGain.gain.setTargetAtTime(eval2(spec.lfoDepth, spd), now, tc);
    b.engineFilter.frequency.setTargetAtTime(eval4(spec.cutoff, spd, altClamped, boost), now, tc);
    b.engineGain.gain.setTargetAtTime(eval4(spec.vol, spd, altClamped, boost), now, tc);

    b.skimGain.gain.setTargetAtTime(params.skimmingWater ? (isUltraLow ? 0.165 : 0.125) : 0, now, 0.05);

    b.groundHumOsc.frequency.setTargetAtTime(60 + spd * 26 + boost * 14, now, 0.08);
    b.groundHumGain.gain.setTargetAtTime(isUltraLow ? 0.068 + spd * 0.04 : 0, now, 0.1);

    b.stratoOsc1.frequency.setTargetAtTime(587.33 + spd * 16, now, 0.18);
    b.stratoOsc2.frequency.setTargetAtTime(880.0 + spd * 24, now, 0.18);
    b.stratoGain.gain.setTargetAtTime(isStratosphere ? 0.028 + spd * 0.012 : 0, now, 0.18);

    b.snowWindFilter.frequency.setTargetAtTime(2400 + spd * 1450, now, 0.12);
    b.snowWindGain.gain.setTargetAtTime(isSnow ? 0.054 + spd * 0.03 : 0, now, 0.16);
    if (isSnow && !muted && now >= this.nextSnowBellAt) {
      this.nextSnowBellAt = now + 1.55 + Math.random() * 1.35;
      const bellHz = SNOW_BELL_HZ[this.snowBellStep % SNOW_BELL_HZ.length];
      this.snowBellStep += 1 + Math.floor(Math.random() * 2);
      playBellChime(ctx, sfxGain, bellHz, 1.05, 0.052, now + 0.02, 2.0, 0.015);
    }
  }

  private applyOscTypes(spec: AudioBedSpec): void {
    if (!this.nodes) return;
    this.nodes.engineOsc.type = spec.osc1;
    this.nodes.engineOsc2.type = spec.osc2;
    this.nodes.engineFilter.type = spec.filterType;
    this.nodes.engineFilter.Q.value = spec.filterQ;
  }

  private init(ctx: AudioContext, sfxGain: GainNode, noiseBuffer: AudioBuffer): void {
    const bedMasterGain = ctx.createGain();
    bedMasterGain.gain.value = 0;
    bedMasterGain.connect(sfxGain);

    const makeNoiseLoop = (type: BiquadFilterType, freq: number, q = 1) => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      src.loop = true;
      const filt = ctx.createBiquadFilter();
      filt.type = type;
      filt.frequency.value = freq;
      filt.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filt);
      filt.connect(gain);
      gain.connect(bedMasterGain);
      src.start();
      return { filt, gain };
    };

    const wind = makeNoiseLoop('bandpass', 480, 1.15);
    const skim = makeNoiseLoop('highpass', 1850);
    const snowWind = makeNoiseLoop('bandpass', 2800, 2.2);

    const groundHumOsc = ctx.createOscillator();
    groundHumOsc.type = 'triangle';
    groundHumOsc.frequency.value = 68;
    const groundHumFilter = ctx.createBiquadFilter();
    groundHumFilter.type = 'lowpass';
    groundHumFilter.frequency.value = 170;
    const groundHumGain = ctx.createGain();
    groundHumGain.gain.value = 0;
    groundHumOsc.connect(groundHumFilter);
    groundHumFilter.connect(groundHumGain);
    groundHumGain.connect(bedMasterGain);
    groundHumOsc.start();

    const stratoOsc1 = ctx.createOscillator();
    const stratoOsc2 = ctx.createOscillator();
    stratoOsc1.type = 'sine';
    stratoOsc2.type = 'sine';
    stratoOsc1.frequency.value = 587.33;
    stratoOsc2.frequency.value = 880.0;
    const stratoGain = ctx.createGain();
    stratoGain.gain.value = 0;
    stratoOsc1.connect(stratoGain);
    stratoOsc2.connect(stratoGain);
    stratoGain.connect(bedMasterGain);
    stratoOsc1.start();
    stratoOsc2.start();

    const engineOsc = ctx.createOscillator();
    const engineOsc2 = ctx.createOscillator();
    const engineFilter = ctx.createBiquadFilter();
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    const engineLfo = ctx.createOscillator();
    engineLfo.frequency.value = 10;
    const engineLfoGain = ctx.createGain();
    engineLfoGain.gain.value = 0;
    engineLfo.connect(engineLfoGain);
    engineLfoGain.connect(engineGain.gain);
    engineOsc.connect(engineFilter);
    engineOsc2.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(bedMasterGain);
    engineOsc.start();
    engineOsc2.start();
    engineLfo.start();

    this.nodes = {
      bedMasterGain,
      windFilter: wind.filt, windGain: wind.gain, skimGain: skim.gain,
      snowWindFilter: snowWind.filt, snowWindGain: snowWind.gain,
      groundHumOsc, groundHumGain, stratoOsc1, stratoOsc2, stratoGain,
      engineOsc, engineOsc2, engineLfo, engineLfoGain, engineFilter, engineGain,
    };
    this.applyOscTypes(resolveAudioBedSpec(this.profile));
  }
}
