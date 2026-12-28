/**
 * Procedural SFX synthesizer & sound cue bank for Cloud Wings (云端飞翼).
 * Handles all arcade cues: boosted radar sonar chimes, snow-bell chimes,
 * altitude breakthroughs, Power Dive impact, Enclave imperial guzheng fanfare,
 * Act transitions, Expedition vaults, craft hot-swap, and Sky-Paint brush cues.
 */

import type { SkinAudioSignature, SoundEventId } from '../types';

export interface SfxPlayOptions {
  comboStep?: number;
  pitch?: number;
  gain?: number;
}

export interface SfxSynthContext {
  ctx: AudioContext;
  sfxGain: GainNode;
  noiseBuffer: AudioBuffer | null;
  duckMusic: (targetGain: number, holdSec: number, recoverSec?: number) => void;
}

export const PENTATONIC_HZ = [
  523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0,
] as const;

export const SNOW_BELL_HZ = [
  1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0, 2349.32,
] as const;

const ARP_PRESETS: Partial<
  Record<SoundEventId, { notes: readonly number[]; spacing: number; dur: number; vol: number }>
> = {
  token: { notes: [1046.5, 1318.5], spacing: 0.048, dur: 0.24, vol: 0.16 },
  objective_done: { notes: [587.33, 783.99, 1046.5, 1318.5], spacing: 0.055, dur: 0.44, vol: 0.22 },
  upgrade_open: { notes: [392.0, 523.25, 659.25, 783.99], spacing: 0.05, dur: 0.45, vol: 0.17 },
  upgrade_pick: { notes: [523.25, 659.25, 783.99, 1046.5], spacing: 0.06, dur: 0.54, vol: 0.22 },
  run_start: { notes: [392, 523.25, 659.25, 1046.5], spacing: 0.065, dur: 0.45, vol: 0.2 },
  run_end: { notes: [783.99, 659.25, 587.33, 523.25], spacing: 0.11, dur: 0.58, vol: 0.18 },
  stage_clear: { notes: [392, 523.25, 659.25, 783.99, 1046.5], spacing: 0.08, dur: 0.65, vol: 0.24 },
  victory: { notes: [523.25, 659.25, 783.99, 1046.5, 1318.5], spacing: 0.1, dur: 0.85, vol: 0.26 },
  skill_crane: { notes: [587.33, 880, 1174.66, 1760], spacing: 0.06, dur: 0.65, vol: 0.2 },
  fever_start: {
    notes: [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98],
    spacing: 0.045,
    dur: 0.42,
    vol: 0.2,
  },
};

export function playTone(
  ctx: AudioContext,
  dest: GainNode,
  f0: number,
  f1: number,
  dur: number,
  type: OscillatorType,
  vol: number,
  t0: number,
  lpHz?: number,
  attackSec = 0.01
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, f0), t0);
  if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + Math.min(attackSec, dur * 0.45));
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  if (lpHz) {
    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = lpHz;
    osc.connect(flt);
    flt.connect(gain);
  } else {
    osc.connect(gain);
  }
  gain.connect(dest);
  osc.start(t0);
  osc.stop(t0 + dur + 0.025);
}

export function playPluck(
  ctx: AudioContext,
  dest: GainNode,
  freq: number,
  dur: number,
  vol: number,
  t0: number
): void {
  const osc = ctx.createOscillator();
  const harm = ctx.createOscillator();
  const flt = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  harm.type = 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  harm.frequency.setValueAtTime(freq * 2, t0);
  flt.type = 'lowpass';
  flt.frequency.setValueAtTime(Math.min(16000, freq * 5.0), t0);
  flt.frequency.exponentialRampToValueAtTime(Math.max(300, freq * 1.3), t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(flt);
  harm.connect(flt);
  flt.connect(gain);
  gain.connect(dest);
  osc.start(t0);
  harm.start(t0);
  osc.stop(t0 + dur + 0.025);
  harm.stop(t0 + dur + 0.025);
}

/** Crystalline metallic bell / sonar-chime harmonic partial voice. */
export function playBellChime(
  ctx: AudioContext,
  dest: GainNode,
  freq: number,
  dur: number,
  vol: number,
  t0: number,
  harmonicRatio = 2.0,
  attackSec = 0.005
): void {
  const fund = ctx.createOscillator();
  const overtone = ctx.createOscillator();
  const bodyGain = ctx.createGain();
  const overGain = ctx.createGain();

  fund.type = 'sine';
  overtone.type = 'triangle';
  fund.frequency.setValueAtTime(freq, t0);
  overtone.frequency.setValueAtTime(freq * harmonicRatio, t0);

  bodyGain.gain.setValueAtTime(0.0001, t0);
  bodyGain.gain.linearRampToValueAtTime(vol, t0 + attackSec);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  overGain.gain.setValueAtTime(0.0001, t0);
  overGain.gain.linearRampToValueAtTime(vol * 0.38, t0 + attackSec);
  overGain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * 0.62);

  fund.connect(bodyGain);
  overtone.connect(overGain);
  bodyGain.connect(dest);
  overGain.connect(dest);

  fund.start(t0);
  overtone.start(t0);
  fund.stop(t0 + dur + 0.03);
  overtone.stop(t0 + dur + 0.03);
}

export function playNoiseBurst(
  ctx: AudioContext,
  dest: GainNode,
  noiseBuffer: AudioBuffer | null,
  dur: number,
  f0: number,
  f1: number,
  vol: number,
  t0: number,
  fType: BiquadFilterType,
  q = 1.0
): void {
  if (!noiseBuffer) return;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const flt = ctx.createBiquadFilter();
  flt.type = fType;
  flt.Q.value = q;
  flt.frequency.setValueAtTime(Math.max(40, f0), t0);
  flt.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.014, dur * 0.3));
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(flt);
  flt.connect(gain);
  gain.connect(dest);
  src.start(t0);
  src.stop(t0 + dur + 0.03);
}

function playArp(
  ctx: AudioContext,
  dest: GainNode,
  notes: readonly number[],
  spacing: number,
  dur: number,
  vol: number,
  start: number
): void {
  notes.forEach((f, i) => playPluck(ctx, dest, f, dur, vol, start + i * spacing));
}

/** Synthesizes procedural SFX for all SoundEventIds not covered by decoded MP3 buffers. */
export function playProceduralSfx(
  env: SfxSynthContext,
  id: SoundEventId,
  opts?: SfxPlayOptions
): void {
  if (!env?.ctx || !env.sfxGain) return;
  const { ctx, sfxGain, noiseBuffer, duckMusic } = env;
  const now = ctx.currentTime;
  const p = opts?.pitch ?? 1;
  const g = opts?.gain ?? 1;

  const arp = ARP_PRESETS[id];
  if (arp) {
    playArp(ctx, sfxGain, arp.notes.map((n) => n * p), arp.spacing, arp.dur, arp.vol * g, now);
    return;
  }

  switch (id) {
    // --- Boosted Lower-Right Beijing Radar / Map Audio (High Presence, Crisp Sonar Harmonics) ---
    case 'radar_toggle': {
      // Tactile switch transient + bright dual-harmonic jade sonar chirp
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.045, 3200, 1400, 0.24 * g, now, 'bandpass', 2.4);
      playBellChime(ctx, sfxGain, 880 * p, 0.16, 0.36 * g, now, 1.5, 0.004);
      playBellChime(ctx, sfxGain, 1318.51 * p, 0.28, 0.4 * g, now + 0.048, 2.0, 0.004);
      break;
    }
    case 'radar_ping': {
      // Clear resonant aerial sonar ping with harmonic fifth + subtle radar echo
      playBellChime(ctx, sfxGain, 1174.66 * p, 0.42, 0.42 * g, now, 2.0, 0.004);
      playTone(ctx, sfxGain, 587.33 * p, 587.33 * p, 0.28, 'sine', 0.22 * g, now, undefined, 0.006);
      playBellChime(ctx, sfxGain, 1760.0 * p, 0.22, 0.18 * g, now + 0.012, 1.5, 0.004);
      // Soft sonar bounce echo
      playBellChime(ctx, sfxGain, 1174.66 * p, 0.26, 0.19 * g, now + 0.14, 2.0, 0.008);
      break;
    }
    case 'radar_lock': {
      // Crisp 2-pulse target acquisition chirp -> resonant imperial-jade lock chime
      playBellChime(ctx, sfxGain, 1046.5 * p, 0.11, 0.36 * g, now, 1.5, 0.003);
      playBellChime(ctx, sfxGain, 1567.98 * p, 0.13, 0.4 * g, now + 0.068, 1.5, 0.003);
      playBellChime(ctx, sfxGain, 2093.0 * p, 0.44, 0.42 * g, now + 0.135, 1.5, 0.004);
      playPluck(ctx, sfxGain, 1318.51 * p, 0.38, 0.28 * g, now + 0.135);
      break;
    }

    // --- Altitude Breakthroughs & Power Dive (`F`) ---
    case 'power_dive': {
      // Dramatic pitch-drop whistle + roaring vertical rush + chesty impact bass boom
      playTone(ctx, sfxGain, 1680 * p, 195 * p, 0.42, 'sine', 0.26 * g, now, undefined, 0.008);
      playTone(ctx, sfxGain, 840 * p, 118 * p, 0.4, 'triangle', 0.2 * g, now + 0.015, 2200, 0.01);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.48, 3400, 320, 0.34 * g, now, 'bandpass', 1.4);
      // Impact bass boom on pull-up shockwave
      playTone(ctx, sfxGain, 132, 34, 0.42, 'sine', 0.46 * g, now + 0.2, undefined, 0.006);
      playTone(ctx, sfxGain, 98, 42, 0.28, 'sawtooth', 0.24 * g, now + 0.2, 260, 0.005);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.36, 920, 110, 0.34 * g, now + 0.2, 'lowpass', 1.1);
      break;
    }
    case 'alt_ultra_low': {
      // Visceral rooftop air-rush + resonant ground-effect bass hum drop
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.38, 1650, 320, 0.28 * g, now, 'bandpass', 1.5);
      playTone(ctx, sfxGain, 145 * p, 68 * p, 0.42, 'sine', 0.34 * g, now, undefined, 0.012);
      playTone(ctx, sfxGain, 218 * p, 102 * p, 0.34, 'triangle', 0.18 * g, now + 0.02, 460, 0.015);
      break;
    }
    case 'alt_stratosphere': {
      // Deep stratospheric airy expansion whoosh + celestial glass-harmonic shimmer
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.62, 540, 3800, 0.22 * g, now, 'bandpass', 1.2);
      const chord = [783.99, 1174.66, 1567.98, 2349.32];
      chord.forEach((f, idx) => {
        playBellChime(ctx, sfxGain, f * p, 0.88 - idx * 0.08, (0.16 - idx * 0.015) * g, now + idx * 0.055, 2.0, 0.04);
      });
      break;
    }

    // --- Enclave Easter Egg Discovery (Imperial Guzheng & Bianzhong Chime Fanfare) ---
    case 'enclave_discover': {
      duckMusic(0.24, 2.2, 0.85);
      // Warm ceremonial bronze gong foundation
      playTone(ctx, sfxGain, 196.0, 194.5, 1.45, 'sine', 0.3 * g, now, undefined, 0.015);
      playBellChime(ctx, sfxGain, 392.0, 1.25, 0.22 * g, now, 1.5, 0.01);
      // Cascading imperial guzheng pentatonic glissando
      const guzhengNotes = [
        261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98,
      ];
      guzhengNotes.forEach((hz, i) => {
        const t = now + 0.05 + i * 0.058;
        playPluck(ctx, sfxGain, hz * p, 0.62 + i * 0.04, (0.2 + (i / guzhengNotes.length) * 0.08) * g, t);
      });
      // Celebratory golden imperial chord bloom
      const finaleT = now + 0.72;
      playBellChime(ctx, sfxGain, 1046.5 * p, 1.15, 0.24 * g, finaleT, 2.0, 0.01);
      playBellChime(ctx, sfxGain, 1318.51 * p, 1.05, 0.2 * g, finaleT + 0.04, 1.5, 0.01);
      playBellChime(ctx, sfxGain, 1567.98 * p, 1.2, 0.22 * g, finaleT + 0.08, 2.0, 0.01);
      break;
    }

    // --- Act Transition / Expedition Vault / Craft Hot-Swap / Sky-Paint Toggle ---
    case 'act_transition': {
      duckMusic(0.32, 1.5, 0.65);
      // Ceremonial drum thump + rising wind sweep + heroic pentatonic call
      playTone(ctx, sfxGain, 130, 46, 0.38, 'sine', 0.36 * g, now, undefined, 0.008);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.42, 420, 2200, 0.2 * g, now + 0.04, 'bandpass', 1.3);
      const fanfare = [392.0, 523.25, 587.33, 783.99, 1046.5];
      fanfare.forEach((hz, i) => {
        playPluck(ctx, sfxGain, hz * p, 0.58, 0.24 * g, now + 0.08 + i * 0.075);
        if (i === fanfare.length - 1) {
          playBellChime(ctx, sfxGain, hz * p, 0.85, 0.24 * g, now + 0.08 + i * 0.075, 2.0, 0.008);
        }
      });
      break;
    }
    case 'vault_claim': {
      // Crisp vault-seal pop + ascending golden treasure chime arpeggio
      playTone(ctx, sfxGain, 240, 88, 0.14, 'triangle', 0.26 * g, now, undefined, 0.005);
      const notes = [587.33, 880.0, 1174.66, 1760.0];
      notes.forEach((hz, i) => {
        playBellChime(ctx, sfxGain, hz * p, 0.42 + i * 0.06, 0.26 * g, now + 0.02 + i * 0.052, 1.5, 0.005);
      });
      break;
    }
    case 'craft_swap': {
      // Crisp hangar air-whoosh + sleek 3-note jade mechanical lock
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.22, 520, 2400, 0.22 * g, now, 'bandpass', 1.6);
      playPluck(ctx, sfxGain, 523.25 * p, 0.18, 0.22 * g, now + 0.02);
      playBellChime(ctx, sfxGain, 783.99 * p, 0.24, 0.24 * g, now + 0.07, 1.5, 0.004);
      playBellChime(ctx, sfxGain, 1046.5 * p, 0.3, 0.22 * g, now + 0.12, 2.0, 0.004);
      break;
    }
    case 'paint_toggle': {
      // Silky calligraphic brush swoosh + delicate porcelain chime tap
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.14, 1400, 3200, 0.18 * g, now, 'bandpass', 1.8);
      playBellChime(ctx, sfxGain, 1046.5 * p, 0.2, 0.24 * g, now + 0.015, 2.0, 0.004);
      playBellChime(ctx, sfxGain, 1318.51 * p, 0.22, 0.18 * g, now + 0.055, 1.5, 0.004);
      break;
    }

    // --- Core Flight, Combat & Arcade SFX ---
    case 'deliver':
      playTone(ctx, sfxGain, 135, 62, 0.16, 'triangle', 0.26 * g, now);
      playArp(ctx, sfxGain, [523.25, 783.99, 1046.5], 0.06, 0.45, 0.24 * g, now + 0.02);
      break;
    case 'skill_gale':
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.45, 700, 2600, 0.24 * g, now, 'bandpass');
      playArp(ctx, sfxGain, [783.99, 1046.5, 1318.5], 0.045, 0.35, 0.18 * g, now + 0.03);
      break;
    case 'skill_ram':
      playTone(ctx, sfxGain, 120, 48, 0.32, 'sawtooth', 0.28 * g, now, 480);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.35, 1100, 240, 0.25 * g, now, 'lowpass');
      break;
    case 'skill_mach':
      playTone(ctx, sfxGain, 150 * p, 42 * p, 0.36, 'sawtooth', 0.28 * g, now, 620);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.55, 2800, 260, 0.3 * g, now, 'bandpass');
      break;
    case 'skill_rotor':
      playTone(ctx, sfxGain, 115 * p, 44 * p, 0.42, 'triangle', 0.32 * g, now, 360);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.48, 1200, 320, 0.28 * g, now, 'bandpass', 1.8);
      playBellChime(ctx, sfxGain, 659.25 * p, 0.45, 0.2 * g, now + 0.03, 1.5, 0.005);
      break;
    case 'skill_warp':
      playTone(ctx, sfxGain, 1840 * p, 240 * p, 0.22, 'sine', 0.26 * g, now, undefined, 0.004);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.28, 3800, 620, 0.26 * g, now, 'bandpass', 2.2);
      playBellChime(ctx, sfxGain, 1567.98 * p, 0.36, 0.24 * g, now + 0.05, 1.5, 0.003);
      break;
    case 'skill_nova':
      playTone(ctx, sfxGain, 138 * p, 38 * p, 0.46, 'sawtooth', 0.34 * g, now, 520);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.62, 2400, 220, 0.34 * g, now, 'lowpass', 1.2);
      playArp(ctx, sfxGain, [523.25 * p, 783.99 * p, 1046.5 * p], 0.045, 0.42, 0.2 * g, now + 0.04);
      break;
    case 'skill_talon':
      playTone(ctx, sfxGain, 880 * p, 293.66 * p, 0.38, 'triangle', 0.24 * g, now, 1600);
      playBellChime(ctx, sfxGain, 1174.66 * p, 0.56, 0.26 * g, now + 0.02, 2.0, 0.004);
      playBellChime(ctx, sfxGain, 1760.0 * p, 0.48, 0.18 * g, now + 0.09, 1.5, 0.005);
      break;
    case 'drift_release':
      playTone(ctx, sfxGain, 260 * p, 780 * p, 0.24, 'sawtooth', 0.22 * g, now, 1600);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.24, 1800, 3600, 0.2 * g, now, 'bandpass', 1.8);
      playBellChime(ctx, sfxGain, 987.77 * p, 0.26, 0.2 * g, now + 0.03, 1.5, 0.004);
      break;
    case 'wing_flap':
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.22, 1180, 290, 0.28 * g, now, 'bandpass', 1.3);
      playTone(ctx, sfxGain, 170 * p, 92 * p, 0.14, 'triangle', 0.22 * g, now, 420, 0.005);
      playPluck(ctx, sfxGain, 659.25 * p, 0.24, 0.22 * g, now + 0.012);
      break;
    case 'rocket_blast':
      playTone(ctx, sfxGain, 148 * p, 36 * p, 0.36, 'sine', 0.42 * g, now, undefined, 0.004);
      playTone(ctx, sfxGain, 185 * p, 64 * p, 0.30, 'sawtooth', 0.26 * g, now, 520, 0.004);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.48, 2800, 260, 0.34 * g, now, 'lowpass', 1.1);
      playBellChime(ctx, sfxGain, 880 * p, 0.28, 0.16 * g, now + 0.02, 1.5, 0.004);
      break;
    case 'skip_bounce':
      playTone(ctx, sfxGain, 128 * p, 48 * p, 0.22, 'sine', 0.34 * g, now, undefined, 0.005);
      playTone(ctx, sfxGain, 220 * p, 640 * p, 0.28, 'triangle', 0.22 * g, now + 0.04, 1500);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.32, 1600, 380, 0.24 * g, now, 'bandpass', 1.3);
      break;
    case 'damage':
      playTone(ctx, sfxGain, 190, 48, 0.28, 'sawtooth', 0.26 * g, now, 420);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.24, 900, 180, 0.22 * g, now, 'lowpass');
      break;
    case 'thunder':
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.18, 2200, 320, 0.3 * g, now, 'lowpass');
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 1.1, 240, 65, 0.28 * g, now + 0.08, 'lowpass');
      break;
    case 'boost':
      playTone(ctx, sfxGain, 115 * p, 290 * p, 0.26, 'sawtooth', 0.18 * g, now, 720);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.32, 950, 3200, 0.2 * g, now, 'bandpass');
      break;
    case 'dive':
      playTone(ctx, sfxGain, 940 * p, 240 * p, 0.38, 'sine', 0.18 * g, now);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.36, 2200, 480, 0.2 * g, now, 'bandpass');
      break;
    case 'climb':
      playTone(ctx, sfxGain, 310 * p, 680 * p, 0.24, 'triangle', 0.14 * g, now);
      break;
    case 'thermal':
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
        playTone(ctx, sfxGain, f * p, f * 1.02 * p, 0.24, 'sine', 0.11 * g, now + i * 0.042)
      );
      break;
    case 'water_skim':
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.24, 2400, 950, 0.19 * g, now, 'bandpass');
      playTone(ctx, sfxGain, 480, 790, 0.12, 'sine', 0.1 * g, now);
      break;
    case 'combo': {
      const step = Math.max(0, opts?.comboStep ?? 0);
      const freq = PENTATONIC_HZ[Math.min(PENTATONIC_HZ.length - 1, step)];
      playPluck(ctx, sfxGain, freq * p, 0.36, 0.24 * g, now);
      playTone(ctx, sfxGain, freq * 2 * p, freq * 2 * p, 0.18, 'sine', 0.08 * g, now);
      if (step > 0 && step % 5 === 0) {
        playPluck(ctx, sfxGain, freq * 1.5, 0.42, 0.17 * g, now + 0.055);
        playPluck(ctx, sfxGain, freq * 2, 0.48, 0.15 * g, now + 0.11);
      }
      break;
    }
    case 'stamp':
      playTone(ctx, sfxGain, 155, 56, 0.14, 'sine', 0.28 * g, now);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.07, 980, 380, 0.16 * g, now, 'lowpass');
      playPluck(ctx, sfxGain, 880, 0.38, 0.2 * g, now + 0.055);
      break;
    case 'near_miss':
      playTone(ctx, sfxGain, 900 * p, 1580 * p, 0.13, 'triangle', 0.17 * g, now);
      playTone(ctx, sfxGain, 1580 * p, 720 * p, 0.11, 'sine', 0.12 * g, now + 0.085);
      break;
    case 'slalom_gate':
      playArp(ctx, sfxGain, [659.25 * p, 987.77 * p, 1318.5 * p], 0.04, 0.32, 0.2 * g, now);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.16, 1600, 3400, 0.14 * g, now, 'bandpass');
      break;
    case 'shield_break':
      playTone(ctx, sfxGain, 1120, 340, 0.26, 'triangle', 0.22 * g, now);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.22, 3600, 900, 0.2 * g, now, 'highpass');
      playPluck(ctx, sfxGain, 1567.98, 0.25, 0.15 * g, now + 0.02);
      break;
    case 'lightning_warn':
      playTone(ctx, sfxGain, 880, 1240, 0.09, 'sawtooth', 0.13 * g, now, 1600);
      playTone(ctx, sfxGain, 980, 1480, 0.09, 'sawtooth', 0.13 * g, now + 0.12, 1800);
      break;
    case 'warning':
      playTone(ctx, sfxGain, 620, 620, 0.08, 'square', 0.12 * g, now, 1100);
      playTone(ctx, sfxGain, 490, 490, 0.08, 'square', 0.12 * g, now + 0.11, 1100);
      break;
    case 'ui_hover':
      playTone(ctx, sfxGain, 760, 860, 0.042, 'sine', 0.07 * g, now);
      break;
    case 'ui_click':
      playPluck(ctx, sfxGain, 659.25, 0.12, 0.16 * g, now);
      break;

    // --- Mode 2 Expedition Loot, Bounty & Extraction SFX ---
    case 'loot_scan':
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.032, 2800 * p, 1400 * p, 0.14 * g, now, 'bandpass', 2.8);
      playBellChime(ctx, sfxGain, 740 * p, 0.14, 0.24 * g, now, 1.5, 0.003);
      break;
    case 'loot_gold':
      duckMusic(0.55, 0.95, 0.45);
      playTone(ctx, sfxGain, 220 * p, 146.8 * p, 0.24, 'triangle', 0.22 * g, now);
      playArp(ctx, sfxGain, [659.25 * p, 880 * p, 1318.51 * p, 1760 * p], 0.055, 0.52, 0.25 * g, now + 0.015);
      playBellChime(ctx, sfxGain, 1760 * p, 0.72, 0.26 * g, now + 0.18, 2.0, 0.005);
      break;
    case 'loot_red':
      duckMusic(0.2, 2.2, 0.8);
      playTone(ctx, sfxGain, 110, 44, 0.75, 'sine', 0.44 * g, now, undefined, 0.006);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.32, 1800, 260, 0.24 * g, now, 'lowpass', 1.2);
      playArp(ctx, sfxGain, [392 * p, 587.33 * p, 783.99 * p, 1174.66 * p, 1567.98 * p], 0.068, 0.82, 0.26 * g, now + 0.04);
      playBellChime(ctx, sfxGain, 1567.98 * p, 1.25, 0.28 * g, now + 0.32, 2.0, 0.008);
      break;
    case 'extract_alarm':
      playTone(ctx, sfxGain, 660 * p, 980 * p, 0.16, 'sawtooth', 0.2 * g, now, 1800, 0.006);
      playTone(ctx, sfxGain, 660 * p, 980 * p, 0.16, 'sawtooth', 0.2 * g, now + 0.22, 1800, 0.006);
      playTone(ctx, sfxGain, 440 * p, 880 * p, 0.22, 'triangle', 0.16 * g, now + 0.44, 1500, 0.008);
      break;
    case 'extract_success':
      duckMusic(0.18, 2.4, 0.8);
      playTone(ctx, sfxGain, 130.81, 261.63, 0.48, 'triangle', 0.26 * g, now, 680);
      playArp(ctx, sfxGain, [523.25 * p, 659.25 * p, 783.99 * p, 1046.5 * p, 1567.98 * p], 0.075, 0.88, 0.26 * g, now + 0.03);
      playBellChime(ctx, sfxGain, 1567.98 * p, 1.15, 0.28 * g, now + 0.34, 1.5, 0.008);
      break;
    case 'hunter_intercept':
      playTone(ctx, sfxGain, 180 * p, 42 * p, 0.34, 'sawtooth', 0.34 * g, now, 520, 0.005);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.28, 2600, 220, 0.3 * g, now, 'bandpass', 1.3);
      playBellChime(ctx, sfxGain, 1046.5 * p, 0.28, 0.24 * g, now + 0.06, 1.5, 0.004);
      break;

    // --- Mode 4 Courier Dispatch, Pickup, Dropoff, Depot & Shift Complete SFX ---
    case 'courier_accept':
      // Crisp dispatch chime + wooden clapper tap
      playTone(ctx, sfxGain, 640 * p, 420 * p, 0.05, 'triangle', 0.2 * g, now, 1800, 0.003);
      playBellChime(ctx, sfxGain, 880 * p, 0.16, 0.26 * g, now + 0.015, 1.5, 0.004);
      playBellChime(ctx, sfxGain, 1174.66 * p, 0.24, 0.28 * g, now + 0.075, 2.0, 0.004);
      break;
    case 'courier_pickup':
      // Winch magnetic latch click + ascending pentatonic confirmation
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.06, 2600, 1100, 0.2 * g, now, 'bandpass', 2.4);
      playTone(ctx, sfxGain, 220 * p, 330 * p, 0.09, 'triangle', 0.22 * g, now, 1200, 0.004);
      playArp(ctx, sfxGain, [659.25 * p, 880 * p, 1174.66 * p], 0.05, 0.32, 0.24 * g, now + 0.03);
      break;
    case 'courier_dropoff':
      // Coin sparkle + warm bianzhong delivery chord
      playBellChime(ctx, sfxGain, 1567.98 * p, 0.22, 0.24 * g, now, 2.0, 0.003);
      playBellChime(ctx, sfxGain, 2093.0 * p, 0.32, 0.22 * g, now + 0.045, 2.0, 0.003);
      playArp(ctx, sfxGain, [523.25 * p, 659.25 * p, 783.99 * p, 1046.5 * p], 0.055, 0.48, 0.24 * g, now + 0.05);
      break;
    case 'courier_depot':
      // Pressurized recharge hiss + cool-warm crystalline reset chimes
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.28, 900, 3200, 0.22 * g, now, 'bandpass', 1.6);
      playBellChime(ctx, sfxGain, 783.99 * p, 0.36, 0.24 * g, now + 0.05, 1.5, 0.006);
      playBellChime(ctx, sfxGain, 1174.66 * p, 0.42, 0.24 * g, now + 0.14, 2.0, 0.006);
      playBellChime(ctx, sfxGain, 1567.98 * p, 0.48, 0.22 * g, now + 0.24, 2.0, 0.006);
      break;
    case 'courier_warn':
      // Restrained dual-pulse SLA/condition alert (non-harsh)
      playTone(ctx, sfxGain, 740 * p, 700 * p, 0.1, 'triangle', 0.2 * g, now, 1500, 0.008);
      playTone(ctx, sfxGain, 622.25 * p, 587.33 * p, 0.14, 'triangle', 0.22 * g, now + 0.15, 1400, 0.008);
      break;
    case 'courier_shift_done':
      // Celebratory Yu-mode pentatonic shift completion fanfare
      duckMusic(0.22, 1.9, 0.7);
      playTone(ctx, sfxGain, 220 * p, 220 * p, 0.45, 'triangle', 0.24 * g, now, 720, 0.01);
      playArp(ctx, sfxGain, [440 * p, 523.25 * p, 659.25 * p, 783.99 * p, 880 * p], 0.085, 0.68, 0.24 * g, now + 0.04);
      playBellChime(ctx, sfxGain, 880 * p, 0.95, 0.26 * g, now + 0.42, 2.0, 0.008);
      playBellChime(ctx, sfxGain, 1318.51 * p, 0.9, 0.22 * g, now + 0.46, 1.5, 0.008);
      break;
  }
}

/** Synthesizes harmonic/percussive signature cues for the 8 Legendary skins. */
export function playSkinSignature(
  env: SfxSynthContext,
  sig: SkinAudioSignature,
  opts?: { gain?: number }
): void {
  if (!env?.ctx || !env.sfxGain) return;
  const { ctx, sfxGain, noiseBuffer } = env;
  const now = ctx.currentTime;
  const g = opts?.gain ?? 1;
  const bells = (fs: readonly number[], t0: number, step: number, dur: number, vol: number, ratio = 1.5) =>
    fs.forEach((f, i) => playBellChime(ctx, sfxGain, f, dur, vol * g, t0 + i * step, ratio, 0.005));
  switch (sig) {
    case 'phoenix':
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.36, 900, 3400, 0.2 * g, now, 'bandpass', 1.6);
      playTone(ctx, sfxGain, 1046.5, 1760, 0.22, 'sine', 0.22 * g, now + 0.02, undefined, 0.015);
      playTone(ctx, sfxGain, 1760, 1318.51, 0.26, 'triangle', 0.18 * g, now + 0.18, 3200, 0.01);
      playArp(ctx, sfxGain, [1046.5, 1318.51, 1567.98, 2093.0], 0.055, 0.56, 0.2 * g, now + 0.08);
      break;
    case 'thunder':
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.18, 4200, 520, 0.28 * g, now, 'bandpass', 1.4);
      playTone(ctx, sfxGain, 145, 42, 0.44, 'sine', 0.38 * g, now + 0.01, undefined, 0.005);
      playTone(ctx, sfxGain, 220, 88, 0.28, 'sawtooth', 0.2 * g, now + 0.01, 560, 0.005);
      bells([880, 1318.51], now + 0.06, 0.05, 0.5, 0.21, 2.0);
      break;
    case 'astral':
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.42, 1200, 4400, 0.14 * g, now, 'bandpass', 2.0);
      bells([587.33, 739.99, 880, 1108.73, 1318.51, 1760], now, 0.048, 0.56, 0.17, 2.0);
      break;
    case 'celestial':
      playArp(ctx, sfxGain, [523.25, 659.25, 783.99, 1046.5, 1318.51], 0.052, 0.58, 0.19 * g, now);
      bells([523.25, 783.99, 1567.98], now + 0.14, 0.05, 0.85, 0.18, 1.5);
      break;
    case 'dragon':
      playTone(ctx, sfxGain, 130, 52, 0.52, 'sawtooth', 0.26 * g, now, 380, 0.01);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.48, 600, 2600, 0.22 * g, now + 0.02, 'bandpass', 1.3);
      bells([392.0, 587.33, 1174.66], now + 0.06, 0.06, 0.65, 0.21, 1.5);
      break;
    case 'sword':
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.16, 4600, 1500, 0.24 * g, now, 'bandpass', 2.8);
      playTone(ctx, sfxGain, 196, 293.66, 0.34, 'triangle', 0.16 * g, now, 720, 0.008);
      bells([1760, 2349.32, 2637.02], now + 0.02, 0.036, 0.46, 0.2, 1.5);
      break;
    case 'solar':
      playTone(ctx, sfxGain, 118, 48, 0.5, 'sine', 0.36 * g, now, undefined, 0.008);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.44, 1400, 3800, 0.2 * g, now + 0.02, 'bandpass', 1.4);
      [440, 659.25, 880, 1318.51].forEach((f, i) => playTone(ctx, sfxGain, f, f * 1.01, 0.54, 'triangle', 0.14 * g, now + 0.04 + i * 0.03, 2800, 0.012));
      playBellChime(ctx, sfxGain, 1760, 0.62, 0.18 * g, now + 0.14, 2.0, 0.006);
      break;
    case 'apex_sonic':
      // Supersonic jet turbine spool + sharp radar-lock metallic ping + Mach shock boom
      playTone(ctx, sfxGain, 92, 38, 0.48, 'sine', 0.36 * g, now, undefined, 0.006);
      playNoiseBurst(ctx, sfxGain, noiseBuffer, 0.42, 4800, 620, 0.28 * g, now + 0.01, 'bandpass', 1.5);
      playTone(ctx, sfxGain, 320, 1280, 0.26, 'sawtooth', 0.14 * g, now + 0.02, 2200, 0.012);
      bells([1318.51, 1760.0, 2637.02], now + 0.05, 0.042, 0.44, 0.18, 2.0);
      break;
    case 'armillary':
      bells([1200, 1460, 1720], now, 0.055, 0.07, 0.14, 2.0);
      playTone(ctx, sfxGain, 220, 220, 0.72, 'sine', 0.2 * g, now + 0.08, undefined, 0.015);
      bells([440, 659.25, 987.77, 1479.98, 1975.53], now + 0.12, 0.045, 0.68, 0.17, 1.5);
      break;
  }
}
