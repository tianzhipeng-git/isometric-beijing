/**
 * Pure runtime Tactical Consumable Belt (`[1]` / `[2]`) for Mode 2 Expedition.
 * Handles charges, cooldowns, active durations (jammer / scan pulse), and effect emission.
 */

import { EXPEDITION_CONSUMABLE_BY_ID } from '../../data/expeditionLoadout';
import type {
  ActiveConsumableSlot,
  ConsumableLoadoutSlot,
  ExpeditionConsumableId,
} from '../../types/expedition';

export interface ConsumableTriggerEffect {
  id: ExpeditionConsumableId;
  nameZh: string;
  accentColor: string;
  healHull: number;
  boostAdd: number;
  clearHeatAmount: number;
  refillFlares: boolean;
  breakLocks: boolean;
  jamDurationSec: number;
  scanPulseDurationSec: number;
  spawnEmergencyExtract: boolean;
  noiseBurst: number;
}

export const SCAN_PULSE_RADIUS_PX = 1800;

interface InternalSlot {
  slotIndex: 0 | 1;
  id: ExpeditionConsumableId;
  remaining: number;
  maxCount: number;
  cooldownRemaining: number;
  cooldownMax: number;
  activeRemaining: number;
}

export class ExpeditionConsumableSystem {
  private readonly slots: InternalSlot[] = [];
  private jammerRemainingSec = 0;
  private scanPulseRemainingSec = 0;

  constructor(loadout: readonly ConsumableLoadoutSlot[] = []) {
    const clean = loadout.filter((s) => s && s.id in EXPEDITION_CONSUMABLE_BY_ID && s.count > 0).slice(0, 2);
    clean.forEach((entry, idx) => {
      const def = EXPEDITION_CONSUMABLE_BY_ID[entry.id];
      const count = Math.max(1, Math.min(def.maxStack, Math.round(entry.count)));
      this.slots.push({
        slotIndex: idx as 0 | 1,
        id: entry.id,
        remaining: count,
        maxCount: count,
        cooldownRemaining: 0,
        cooldownMax: def.cooldownSec,
        activeRemaining: 0,
      });
    });
  }

  update(dt: number): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (import.meta.env?.DEV && !Number.isFinite(dt)) {
      throw new Error('ExpeditionConsumableSystem.update received non-finite dt');
    }
    this.jammerRemainingSec = Math.max(0, this.jammerRemainingSec - safeDt);
    this.scanPulseRemainingSec = Math.max(0, this.scanPulseRemainingSec - safeDt);
    for (const s of this.slots) {
      s.cooldownRemaining = Math.max(0, s.cooldownRemaining - safeDt);
      s.activeRemaining = Math.max(0, s.activeRemaining - safeDt);
    }
  }

  useSlot(slotIndex: 0 | 1): ConsumableTriggerEffect | null {
    const slot = this.slots.find((s) => s.slotIndex === slotIndex);
    if (!slot || slot.remaining <= 0 || slot.cooldownRemaining > 0) return null;
    const def = EXPEDITION_CONSUMABLE_BY_ID[slot.id];

    slot.remaining -= 1;
    slot.cooldownRemaining = slot.cooldownMax;

    const base: ConsumableTriggerEffect = {
      id: slot.id,
      nameZh: def.nameZh,
      accentColor: def.accentColor,
      healHull: 0,
      boostAdd: 0,
      clearHeatAmount: 0,
      refillFlares: false,
      breakLocks: false,
      jamDurationSec: 0,
      scanPulseDurationSec: 0,
      spawnEmergencyExtract: false,
      noiseBurst: 0,
    };

    if (slot.id === 'repair_kit') {
      base.healHull = 1;
      base.boostAdd = 35;
    } else if (slot.id === 'flare_decoy') {
      base.clearHeatAmount = 25;
      base.refillFlares = true;
      base.breakLocks = true;
    } else if (slot.id === 'signal_jammer') {
      base.jamDurationSec = 15;
      slot.activeRemaining = 15;
      this.jammerRemainingSec = Math.max(this.jammerRemainingSec, 15);
    } else if (slot.id === 'scan_pulse') {
      base.scanPulseDurationSec = 12;
      slot.activeRemaining = 12;
      this.scanPulseRemainingSec = Math.max(this.scanPulseRemainingSec, 12);
    } else if (slot.id === 'extract_flare') {
      base.spawnEmergencyExtract = true;
      base.noiseBurst = 42;
    }
    return base;
  }

  isJammerActive(): boolean { return this.jammerRemainingSec > 0; }
  getJammerRemainingSec(): number { return this.jammerRemainingSec; }
  isScanPulseActive(): boolean { return this.scanPulseRemainingSec > 0; }
  getScanPulseRadius(): number { return this.scanPulseRemainingSec > 0 ? SCAN_PULSE_RADIUS_PX : 0; }

  getSlots(): ActiveConsumableSlot[] {
    return this.slots.map((s) => {
      const def = EXPEDITION_CONSUMABLE_BY_ID[s.id];
      return {
        slotIndex: s.slotIndex,
        id: s.id,
        nameZh: def.nameZh,
        remaining: s.remaining,
        maxCount: s.maxCount,
        cooldownRemaining: Math.round(s.cooldownRemaining * 10) / 10,
        cooldownMax: s.cooldownMax,
        activeRemaining: Math.round(s.activeRemaining * 10) / 10,
        accentColor: def.accentColor,
      };
    });
  }
}
