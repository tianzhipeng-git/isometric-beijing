/**
 * Flight & World Event FX dispatcher for Sky Beijing:
 * translates typed physics and director events into camera punch/trauma,
 * VFX bursts/shockwaves/popups, and non-duplicated SFX triggers.
 */

import { BEIJING_PALETTE } from '../art/palette';
import type { VfxSystem } from '../art/vfx';
import { soundEngine } from '../audio/soundEngine';
import { resolveSkin } from '../data/skins';
import type { FlightCamera } from '../engine/camera';
import type { VfxEvent } from '../types';
import type { FlightState, FlightStepEvents } from './physics';
import { getSkillSpec } from './skills/registry';
import type { WorldEvent } from './worldDirector';

function dispatchCourierVfxEvent(ev: VfxEvent, vfx: VfxSystem): boolean {
  const r = ev.radius ?? 56;
  switch (ev.kind) {
    case 'courier_pickup_burst':
      vfx.spawnShockwave(ev.x, ev.y, r, ev.color ?? '#F5B82E', 3.6, 0.48, 'seal');
      vfx.spawnShockwave(ev.x, ev.y, r * 0.58, '#FFF0A8', 2.2, 0.32, 'ring');
      vfx.spawnBurst(ev.x, ev.y, 'gold', 20, 40);
      vfx.spawnBurst(ev.x, ev.y, 'spark', 10, 46);
      return true;
    case 'courier_dropoff_burst':
      vfx.spawnShockwave(ev.x, ev.y, r, ev.color ?? '#3CE69A', 4.2, 0.56, 'seal');
      vfx.spawnShockwave(ev.x, ev.y, r * 0.64, '#F5B82E', 2.8, 0.4, 'ring');
      vfx.spawnBurst(ev.x, ev.y, 'jade', 22, 46);
      vfx.spawnBurst(ev.x, ev.y, 'imperial', 14, 38);
      return true;
    case 'courier_depot_burst':
      vfx.spawnShockwave(ev.x, ev.y, r, ev.color ?? '#38D8FF', 3.8, 0.52, 'mach');
      vfx.spawnShockwave(ev.x, ev.y, r * 0.62, '#F5B82E', 2.4, 0.36, 'ring');
      vfx.spawnBurst(ev.x, ev.y, 'cyan', 22, 42);
      vfx.spawnBurst(ev.x, ev.y, 'jade', 10, 32);
      return true;
    default:
      return false;
  }
}

export function dispatchFlightEventFx(
  ev: FlightStepEvents,
  flight: FlightState,
  camera: FlightCamera,
  vfx: VfxSystem
): void {
  const skin = resolveSkin(flight.aircraftId, flight.skinId);
  if (ev.startedBoost) {
    soundEngine.playSfx('boost');
    // Calm boost trauma (~65% lower jitter) with stronger FOV pull-out punch for crisp speed feel
    camera.addTrauma(0.06 * flight.cameraPunch);
    camera.addZoomPunch(-0.095 * flight.cameraPunch);
    camera.addPunch(-Math.cos(flight.heading) * 4.5, -Math.sin(flight.heading) * 4.5);
    vfx.spawnBurst(flight.x, flight.y, skin.boostBurstPreset, 16, 36);
    if (skin.vfx?.overdrive && skin.vfx.overdrive !== 'none') {
      vfx.spawnShockwave(flight.x, flight.y, 46, skin.vfx.auraColor, 2.8, 0.36, 'mach');
    }
  }
  if (ev.triggeredSkill) {
    const skillSpec = getSkillSpec(ev.triggeredSkill);
    const skillColor = skin.vfx?.skillColor ?? skillSpec.color;
    const skillAccent = skin.vfx?.skillAccentColor ?? skin.vfx?.auraSecondaryColor ?? skillSpec.accentColor;
    const invZoom = 1 / Math.max(0.32, Math.min(1, camera.zoom));
    soundEngine.playSkill(ev.triggeredSkill);
    if (skin.audioSignature) {
      soundEngine.playSkinSignature(skin.audioSignature);
    }
    camera.addTrauma(skillSpec.cameraTrauma * flight.cameraPunch);
    camera.addZoomPunch(skillSpec.cameraZoomPunch);
    if (skin.vfx?.skillColor && skillSpec.onTriggerVfx) {
      skillSpec.onTriggerVfx(vfx, flight.x, flight.y, 64, {
        color: skillColor,
        accentColor: skillAccent,
        coreColor: skin.exhaust.coreColor,
        burstColors: skin.vfx.burstColors,
      });
    } else {
      vfx.triggerVfxEvent({ kind: 'skill_activate', x: flight.x, y: flight.y, skillId: ev.triggeredSkill, radius: 64 });
    }
    if (invZoom > 1.05) {
      vfx.spawnShockwave(flight.x, flight.y, 68, skillColor, 4.2, 0.48, 'ring', 112);
      vfx.spawnBurst(flight.x, flight.y, skin.boostBurstPreset, 16, 52 * invZoom);
    }
    if (ev.triggeredSkill === 'rail_warp' && flight.modelRuntime.railWarpSegment) {
      const seg = flight.modelRuntime.railWarpSegment;
      vfx.spawnChainZap(seg.fromX, seg.fromY, seg.toX, seg.toY, skillColor);
      vfx.spawnChainZap(seg.fromX, seg.fromY, seg.toX, seg.toY, skillAccent);
    }
    if (skin.vfx?.overdrive && skin.vfx.overdrive !== 'none') {
      vfx.spawnShockwave(flight.x, flight.y, 92, skillAccent, 3.6, 0.56, 'seal', 128);
      vfx.spawnBurst(flight.x, flight.y, skin.boostBurstPreset, 22, 54 * invZoom);
    }
    vfx.spawnPopup(flight.x, flight.y, skillSpec.nameZh, skillColor, 1.18, skillSpec.nameEn);
  }
  // Routine continuous W/S glides emit zero jarring shockwaves or zoom punches.
  if (ev.enteredUltraLow) {
    soundEngine.playSfx('alt_ultra_low');
    vfx.spawnPopup(flight.x, flight.y, '穿巷贴地', '#18E0C0', 1.08, 'ULTRA-LOW GROUND EFFECT');
  }
  if (ev.enteredStratosphere) {
    soundEngine.playSfx('alt_stratosphere');
    vfx.spawnPopup(flight.x, flight.y, '九霄平流层', '#B86BFF', 1.12, 'STRATOSPHERE');
  }

  if (ev.triggeredPowerDive) {
    // Audio `playPowerDive` is dispatched in gameController.ts
    camera.addTrauma((ev.powerDiveFromStratosphere ? 0.52 : 0.36) * flight.cameraPunch);
    camera.addZoomPunch(ev.powerDiveFromStratosphere ? -0.14 : -0.09);
    vfx.spawnShockwave(flight.x, flight.y, ev.powerDiveFromStratosphere ? 68 : 48, '#5CEBFF', 4, 0.45, 'mach');
    vfx.spawnPopup(
      flight.x,
      flight.y,
      ev.powerDiveFromStratosphere ? '天降陨星俯冲!' : '极速俯冲!',
      ev.powerDiveFromStratosphere ? '#B86BFF' : BEIJING_PALETTE.neonCbdCyan,
      1.24,
      ev.powerDiveFromStratosphere ? 'METEOR POWER DIVE' : 'POWER DIVE'
    );
  }
  if (ev.powerDiveImpact) {
    camera.addTrauma(0.46 * flight.cameraPunch);
    camera.addZoomPunch(0.08);
    vfx.triggerVfxEvent({ kind: 'power_dive_impact', x: flight.x, y: flight.y, radius: Math.max(82, ev.diveShockRadius) });
  } else if (ev.triggeredDiveSurge && !ev.triggeredPowerDive) {
    soundEngine.playSonicBoom(1.04);
    camera.addTrauma(0.36 * flight.cameraPunch);
    camera.addZoomPunch(-0.1);
    vfx.triggerVfxEvent({ kind: 'dive_shockwave', x: flight.x, y: flight.y, radius: ev.diveShockRadius });
    vfx.spawnPopup(flight.x, flight.y, '九天俯冲!', BEIJING_PALETTE.neonCbdCyan, 1.18, 'SKY DIVE SURGE');
  }

  if (ev.startedWaterSkim) soundEngine.playSfx('water_skim');

  if (ev.triggeredThermal) {
    soundEngine.playSfx('thermal');
    vfx.spawnShockwave(flight.x, flight.y, 34, BEIJING_PALETTE.imperialGoldLight, 2.5, 0.45);
    vfx.spawnPopup(flight.x, flight.y, ev.triggeredThermal.nameZh, BEIJING_PALETTE.imperialGoldLight, 1.0, '+气流抬升');
  }
}

export interface WorldEventFxResult {
  hitstopSec: number;
  damageFlash: number;
  shouldEmitNow: boolean;
  stampedLandmarkIds: string[];
  draftReady: boolean;
  runEnded: boolean;
}

export function dispatchWorldEventFx(
  events: WorldEvent[],
  camera: FlightCamera,
  vfx: VfxSystem
): WorldEventFxResult {
  const res: WorldEventFxResult = {
    hitstopSec: 0,
    damageFlash: 0,
    shouldEmitNow: false,
    stampedLandmarkIds: [],
    draftReady: false,
    runEnded: false,
  };

  for (const ev of events) {
    if (ev.hitstopSec) res.hitstopSec = Math.max(res.hitstopSec, ev.hitstopSec);
    if (ev.trauma) camera.addTrauma(ev.trauma);
    if (ev.vfxEvent && !dispatchCourierVfxEvent(ev.vfxEvent, vfx)) {
      vfx.triggerVfxEvent(ev.vfxEvent);
    }

    switch (ev.kind) {
      case 'deliver':
        soundEngine.playSfx('deliver');
        soundEngine.playSfx('combo', { comboStep: ev.comboStep ?? 1 });
        camera.addZoomPunch(0.055);
        if (!ev.vfxEvent) vfx.triggerVfxEvent({ kind: 'delivery_burst', x: ev.x, y: ev.y, radius: 58 });
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F3C75E', 1.28, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'vault_claim':
        // Audio `playVaultClaim` is dispatched in gameController.ts
        camera.addZoomPunch(0.065);
        if (!ev.vfxEvent) vfx.triggerVfxEvent({ kind: 'vault_claim_burst', x: ev.x, y: ev.y, color: ev.color ?? '#B86BFF', radius: 68 });
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F5B82E', 1.32, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'enclave_discover':
        // Audio `playEnclaveDiscover` is dispatched in gameController.ts
        camera.addZoomPunch(0.09);
        if (!ev.vfxEvent) vfx.triggerVfxEvent({ kind: 'enclave_burst', x: ev.x, y: ev.y, radius: 110 });
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F5B82E', 1.42, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'act_transition':
        // Audio `playActTransition` is dispatched in gameController.ts
        camera.addZoomPunch(0.08);
        if (!ev.vfxEvent) vfx.triggerVfxEvent({ kind: 'stage_clear_burst', x: ev.x, y: ev.y, color: ev.color ?? '#F5B82E' });
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F5B82E', 1.36, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'ring':
        soundEngine.playSfx('combo', { comboStep: ev.comboStep ?? 1 });
        vfx.spawnShockwave(ev.x, ev.y, 28, BEIJING_PALETTE.imperialGoldLight, 2.4, 0.35);
        vfx.spawnBurst(ev.x, ev.y, 'gold', 10, 26);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F3C75E', 0.96, ev.subtext);
        break;
      case 'slalom':
        soundEngine.playSfx('slalom_gate');
        camera.addZoomPunch(-0.04);
        if (!ev.vfxEvent) vfx.triggerVfxEvent({ kind: 'slalom_flash', x: ev.x, y: ev.y });
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#38E8D8', 1.06, ev.subtext);
        break;
      case 'token':
      case 'lantern':
        soundEngine.playSfx('token', { pitch: ev.kind === 'lantern' ? 1.14 : 1.0 });
        vfx.spawnBurst(ev.x, ev.y, ev.kind === 'lantern' ? 'gold' : 'jade', 9, 22);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#68E4CD', 0.86);
        break;
      case 'skill_pickup':
        soundEngine.playSfx('upgrade_pick');
        camera.addZoomPunch(0.055);
        vfx.spawnShockwave(ev.x, ev.y, 62, ev.color ?? '#D89CFF', 3.6, 0.52, 'seal');
        vfx.spawnBurst(ev.x, ev.y, 'imperial', 20, 42);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#D89CFF', 1.24, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'near_miss':
        soundEngine.playSfx('near_miss');
        vfx.spawnBurst(ev.x, ev.y, 'spark', 12, 32);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#3CE8F5', 1.06);
        break;
      case 'shatter':
        soundEngine.playSfx('near_miss', { pitch: 1.22 });
        camera.addZoomPunch(0.045);
        if (!ev.vfxEvent) vfx.triggerVfxEvent({ kind: 'hazard_smash', x: ev.x, y: ev.y, radius: 40 });
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#FF5A36', 1.08, ev.subtext);
        break;
      case 'shield_block':
        soundEngine.playSfx('shield_break');
        if (!ev.vfxEvent) vfx.triggerVfxEvent({ kind: 'shield_shatter', x: ev.x, y: ev.y });
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, '#68E4CD', 1.12);
        res.shouldEmitNow = true;
        break;
      case 'damage':
        soundEngine.playDamage();
        res.damageFlash = 0.9;
        camera.addZoomPunch(0.06);
        if (!ev.vfxEvent) vfx.triggerVfxEvent({ kind: 'hull_hit', x: ev.x, y: ev.y });
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, '#E05B3E', 1.2, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'stunt':
        soundEngine.playSfx('deliver');
        vfx.spawnBurst(ev.x, ev.y, 'cyan', 18, 38);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F3C75E', 1.2, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'stamp':
        soundEngine.playSfx('stamp');
        vfx.spawnShockwave(ev.x, ev.y, 48, BEIJING_PALETTE.vermilionLight, 3.2, 0.56, 'seal');
        if (ev.landmarkId) res.stampedLandmarkIds.push(ev.landmarkId);
        res.shouldEmitNow = true;
        break;
      case 'stage_clear':
        soundEngine.playStageClear();
        camera.addZoomPunch(0.08);
        if (!ev.vfxEvent) vfx.triggerVfxEvent({ kind: 'stage_clear_burst', x: ev.x, y: ev.y });
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F3C75E', 1.35, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'victory':
        if (!ev.vfxEvent) vfx.triggerVfxEvent({ kind: 'stage_clear_burst', x: ev.x, y: ev.y });
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, '#F3C75E', 1.4, ev.subtext);
        res.runEnded = true;
        return res;
      case 'fever_start':
        soundEngine.playFeverStart();
        camera.addZoomPunch(-0.07);
        vfx.spawnShockwave(ev.x, ev.y, 64, '#F2C14E', 4, 0.55, 'seal');
        vfx.spawnBurst(ev.x, ev.y, 'imperial', 26, 48);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, '#F2C14E', 1.25, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'objective_done':
        soundEngine.playSfx('objective_done');
        vfx.spawnBurst(ev.x, ev.y, 'jade', 18, 36);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, '#68E4CD', 1.15, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'rank_up':
        soundEngine.playSfx('upgrade_pick');
        vfx.spawnShockwave(ev.x, ev.y, 56, ev.color ?? '#F2C14E', 3.5, 0.52, 'seal');
        vfx.spawnBurst(ev.x, ev.y, 'imperial', 22, 42);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, '#F2C14E', 1.2, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'skill_activate':
        if (ev.skillId && !ev.vfxEvent) {
          vfx.triggerVfxEvent({ kind: 'skill_activate', x: ev.x, y: ev.y, skillId: ev.skillId });
        }
        break;
      case 'lightning_warn':
        soundEngine.playSfx('lightning_warn');
        break;
      case 'lightning_strike':
        soundEngine.playThunder();
        if (!ev.vfxEvent) vfx.spawnLightningBolt(ev.x, ev.y, 44);
        break;
      case 'phase_change':
        soundEngine.playSfx('upgrade_open');
        res.shouldEmitNow = true;
        break;
      case 'thunder':
        soundEngine.playThunder();
        break;
      case 'vfx':
        if (ev.soundEvent === 'loot_scan') {
          const prog = Math.max(0, Math.min(1, (ev.scoreDelta ?? 0) / 100));
          soundEngine.playLootScan(0.92 + prog * 0.35);
        } else if (ev.soundEvent) {
          soundEngine.playSfx(ev.soundEvent);
        }
        break;
      case 'loot_reveal':
        if (ev.soundEvent === 'loot_red') {
          soundEngine.playLootRed();
          camera.addZoomPunch(0.11);
          vfx.spawnShockwave(ev.x, ev.y, 108, '#FF4655', 5, 0.72, 'seal');
          vfx.spawnShockwave(ev.x, ev.y, 68, '#F5B82E', 3.4, 0.52);
          vfx.spawnBurst(ev.x, ev.y, 'vermilion', 32, 60);
          vfx.spawnBurst(ev.x, ev.y, 'imperial', 20, 48);
        } else if (ev.soundEvent === 'loot_gold') {
          soundEngine.playLootGold();
          camera.addZoomPunch(0.065);
          vfx.spawnShockwave(ev.x, ev.y, 72, '#F5B82E', 4, 0.56, 'seal');
          vfx.spawnBurst(ev.x, ev.y, 'gold', 24, 46);
        } else if (ev.soundEvent === 'vault_claim') {
          soundEngine.playVaultClaim(1.05);
          vfx.spawnShockwave(ev.x, ev.y, 48, ev.color ?? '#B86BFF', 3, 0.44);
          vfx.spawnBurst(ev.x, ev.y, 'imperial', 14, 34);
        } else {
          soundEngine.playSfx('token', { pitch: 1.08 });
          vfx.spawnBurst(ev.x, ev.y, 'jade', 10, 24);
        }
        if (ev.text) {
          vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F5B82E', ev.soundEvent === 'loot_red' ? 1.4 : 1.12, ev.subtext);
        }
        res.shouldEmitNow = true;
        break;
      case 'red_bounty':
        soundEngine.playExtractAlarm();
        camera.addZoomPunch(0.075);
        vfx.spawnShockwave(ev.x, ev.y, 112, '#FF4655', 4.5, 0.72, 'seal');
        vfx.spawnBurst(ev.x, ev.y, 'vermilion', 26, 52);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, '#FF4655', 1.32, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'rival_smash':
        soundEngine.playHunterIntercept();
        camera.addZoomPunch(0.06);
        vfx.spawnShockwave(ev.x, ev.y, 72, '#FF8A54', 4, 0.52, 'mach');
        vfx.spawnBurst(ev.x, ev.y, 'flame', 24, 48);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#FF8A54', 1.24, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'extract_ready':
        if (ev.soundEvent === 'extract_alarm') soundEngine.playExtractAlarm();
        else soundEngine.playSfx('objective_done');
        vfx.spawnShockwave(ev.x, ev.y, 64, ev.color ?? '#18E0C0', 3.5, 0.56, 'seal');
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#18E0C0', 1.18, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'extract_complete':
        soundEngine.playExtractSuccess();
        camera.addZoomPunch(0.14);
        camera.addTrauma(0.32);
        if (!ev.vfxEvent) {
          vfx.triggerVfxEvent({ kind: 'extract_beam_burst', x: ev.x, y: ev.y, color: '#4CD98A', radius: 120, intensity: 1.6 });
        }
        vfx.spawnShockwave(ev.x, ev.y, 148, '#FFE48F', 4.8, 1.05, 'seal');
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, '#FFE48F', 1.5, ev.subtext);
        res.runEnded = true;
        return res;
      case 'courier_accept':
        soundEngine.playSfx(ev.soundEvent ?? 'courier_accept');
        vfx.spawnShockwave(ev.x, ev.y, 34, ev.color ?? '#F5B82E', 2.4, 0.36, 'ring');
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F5B82E', 1.04, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'courier_pickup':
        soundEngine.playSfx(ev.soundEvent ?? 'courier_pickup');
        camera.addZoomPunch(0.045);
        if (!ev.vfxEvent) {
          dispatchCourierVfxEvent({ kind: 'courier_pickup_burst', x: ev.x, y: ev.y, radius: 54, color: ev.color }, vfx);
        }
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F5B82E', 1.18, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'courier_dropoff':
        soundEngine.playSfx(ev.soundEvent ?? 'courier_dropoff', { comboStep: ev.comboStep });
        camera.addZoomPunch(0.06);
        if (!ev.vfxEvent) {
          dispatchCourierVfxEvent({ kind: 'courier_dropoff_burst', x: ev.x, y: ev.y, radius: 66, color: ev.color }, vfx);
        }
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#3CE69A', 1.28, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'courier_depot':
        soundEngine.playSfx(ev.soundEvent ?? 'courier_depot');
        camera.addZoomPunch(0.055);
        if (!ev.vfxEvent) {
          dispatchCourierVfxEvent({ kind: 'courier_depot_burst', x: ev.x, y: ev.y, radius: 70, color: ev.color }, vfx);
        }
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#38D8FF', 1.22, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'courier_warn':
        soundEngine.playSfx(ev.soundEvent ?? 'courier_warn');
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#FF7A38', 1.08, ev.subtext);
        res.shouldEmitNow = true;
        break;
      case 'courier_shift_done':
        soundEngine.playSfx(ev.soundEvent ?? 'courier_shift_done');
        camera.addZoomPunch(0.085);
        vfx.spawnShockwave(ev.x, ev.y, 92, ev.color ?? '#F5B82E', 4.6, 0.72, 'seal');
        vfx.spawnBurst(ev.x, ev.y, 'imperial', 28, 52);
        vfx.spawnBurst(ev.x, ev.y, 'confetti', 22, 46);
        if (ev.text) vfx.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#F5B82E', 1.38, ev.subtext);
        res.shouldEmitNow = true;
        res.runEnded = true;
        break;
      case 'draft_ready':
        soundEngine.playSfx('upgrade_open');
        res.draftReady = true;
        res.shouldEmitNow = true;
        break;
      case 'run_end':
        res.runEnded = true;
        return res;
    }
  }
  return res;
}
