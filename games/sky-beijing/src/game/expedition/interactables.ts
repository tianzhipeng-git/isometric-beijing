/**
 * Tactical World Interactables for Beijing Expedition:
 * - `radar_relay`: 2.5s low/mid orbit -> reveals crates/enemies within 2800px for 30s & -25 Heat
 * - `locked_vault`: silent 0.5s unlock with Keycard (or VIP event) OR 5.5s loud breach (+40 Heat)
 * - `repair_buoy`: single-use 0.6s low/mid pass -> +1 Hull & +60 Boost
 */

import { INTERACTABLE_PRESETS, type InteractablePresetDef } from '../../data/expeditionZones';
import { ALTITUDE_TIER_ORDER, type AltitudeTier, type WorldCoord } from '../../types/core';
import type { ActiveInteractable, InteractableKind, RaidDifficultyId } from '../../types/expedition';
import type { FlightState } from '../physics';

const RELAY_REVEAL_SEC = 30;
const RELAY_REVEAL_RADIUS_PX = 2800;
const RELAY_HEAT_REDUCTION = 25;
const VAULT_BREACH_NOISE_PER_SEC = 8;
const VAULT_SILENT_UNLOCK_SEC = 0.45;
const DECAY_RATE = 0.7;

export interface InteractableExclusionZone {
  coord: WorldCoord;
  radius: number;
}

export interface InteractableUpdateInput {
  flight: Pick<FlightState, 'x' | 'y' | 'altitudeTier'>;
  /** Keycard inventory carried into / found during raid (itemId -> count). */
  availableKeycards?: Readonly<Record<string, number>>;
  /** Vault ID temporarily keyless due to `vip_vault_unlock` event. */
  vipUnlockedVaultId?: string | null;
}

export interface CompletedInteractableEvent {
  interactable: ActiveInteractable;
  kind: InteractableKind;
  /** Consumed keycard ID when silently unlocking a vault, if any. */
  consumedKeycardId: string | null;
  /** True when a vault was broken open loudly without a keycard. */
  loudBreach: boolean;
}

export interface InteractableUpdateResult {
  activeInteractable: ActiveInteractable | null;
  completed: CompletedInteractableEvent[];
  /** Continuous noise emitted this tick (e.g. while force-breaching a locked vault). */
  breachNoiseDelta: number;
  breachNoiseCoord: WorldCoord | null;
  relayRevealRemainingSec: number;
  relayRevealRadiusPx: number;
  relayHeatReduction: number;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const altLeq = (tier: AltitudeTier, maxAlt: AltitudeTier) =>
  ALTITUDE_TIER_ORDER.indexOf(tier) <= ALTITUDE_TIER_ORDER.indexOf(maxAlt);

function assertFinite(label: string, v: number): void {
  if (import.meta.env?.DEV && !Number.isFinite(v)) {
    throw new Error(`[interactables] Non-finite ${label}: ${v}`);
  }
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function accentFor(kind: InteractableKind): string {
  if (kind === 'radar_relay') return '#B86BFF';
  if (kind === 'locked_vault') return '#F5B82E';
  return '#38E8D8';
}

function statusFor(kind: InteractableKind, used: boolean, keyless: boolean): string {
  if (used) return '已完成';
  if (kind === 'radar_relay') return '中低空停 2.5s · 透视30s/降热';
  if (kind === 'locked_vault') return keyless ? '低空密钥速开' : '低空强破 5.5s（高热）';
  return '中低空掠过 +1耐久';
}

function pushClearOfExclusions(
  coord: WorldCoord,
  radius: number,
  exclusions: readonly InteractableExclusionZone[]
): WorldCoord {
  let x = coord.x;
  let y = coord.y;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const ex of exclusions) {
      const minD = ex.radius + radius + 36;
      const dx = x - ex.coord.x;
      const dy = y - ex.coord.y;
      const d = Math.hypot(dx, dy);
      if (d < minD) {
        const ux = d > 1e-3 ? dx / d : 1;
        const uy = d > 1e-3 ? dy / d : 0;
        x = ex.coord.x + ux * (minD + 4);
        y = ex.coord.y + uy * (minD + 4);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return { x, y };
}

function toActive(
  preset: InteractablePresetDef,
  exclusions: readonly InteractableExclusionZone[]
): ActiveInteractable {
  return {
    id: preset.id,
    kind: preset.kind,
    nameZh: preset.nameZh,
    districtId: preset.districtId,
    coord: pushClearOfExclusions(preset.coord, preset.radius, exclusions),
    radius: preset.radius,
    maxAlt: preset.kind === 'locked_vault' ? 'low' : 'mid',
    progress01: 0,
    durationSec: preset.durationSec,
    used: false,
    active: false,
    ...(preset.keycardId ? { keycardId: preset.keycardId } : {}),
    accentColor: accentFor(preset.kind),
    statusLabelZh: statusFor(preset.kind, false, false),
  };
}

export class InteractableSystem {
  private readonly items: ActiveInteractable[] = [];
  private relayRevealRemainingSec = 0;
  private vaultsBreached = 0;
  private relaysHacked = 0;

  constructor(
    difficultyId: RaidDifficultyId,
    exclusions: readonly InteractableExclusionZone[] = [],
    rng: () => number = Math.random
  ) {
    const relays = shuffle(
      INTERACTABLE_PRESETS.filter((p) => p.kind === 'radar_relay'),
      rng
    ).slice(0, 3);
    const vaultCount = difficultyId === 'hutong_knife' ? 2 : 3;
    const vaults = shuffle(
      INTERACTABLE_PRESETS.filter((p) => p.kind === 'locked_vault'),
      rng
    ).slice(0, vaultCount);
    const buoys = shuffle(
      INTERACTABLE_PRESETS.filter((p) => p.kind === 'repair_buoy'),
      rng
    ).slice(0, 3);

    for (const preset of [...relays, ...vaults, ...buoys]) {
      this.items.push(toActive(preset, exclusions));
    }
  }

  getInteractables(): readonly ActiveInteractable[] {
    return this.items;
  }

  getVaultsBreached(): number {
    return this.vaultsBreached;
  }

  getRelaysHacked(): number {
    return this.relaysHacked;
  }

  getRelayRevealRemainingSec(): number {
    return Math.round(this.relayRevealRemainingSec * 10) / 10;
  }

  getRelayRevealRadiusPx(): number {
    return this.relayRevealRemainingSec > 0 ? RELAY_REVEAL_RADIUS_PX : 0;
  }

  /** Grants temporary wide radar reveal (also callable by `scan_pulse` consumable). */
  grantRadarReveal(durationSec: number): void {
    if (!Number.isFinite(durationSec) || durationSec <= 0) return;
    this.relayRevealRemainingSec = Math.max(this.relayRevealRemainingSec, durationSec);
  }

  update(input: InteractableUpdateInput, dt: number): InteractableUpdateResult {
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    this.relayRevealRemainingSec = Math.max(0, this.relayRevealRemainingSec - step);

    const { flight } = input;
    const completed: CompletedInteractableEvent[] = [];
    let activeInteractable: ActiveInteractable | null = null;
    let breachNoiseDelta = 0;
    let breachNoiseCoord: WorldCoord | null = null;
    let relayHeatReduction = 0;

    for (const item of this.items) {
      if (item.used) {
        item.active = false;
        item.statusLabelZh = '已完成';
        continue;
      }

      const isVipOpen = item.kind === 'locked_vault' && input.vipUnlockedVaultId === item.id;
      const matchingKey =
        item.kind === 'locked_vault' && item.keycardId && (input.availableKeycards?.[item.keycardId] ?? 0) > 0
          ? item.keycardId
          : null;
      const silentVault = isVipOpen || matchingKey !== null;
      item.statusLabelZh = isVipOpen
        ? '临时解封 · 速开'
        : statusFor(item.kind, false, silentVault);

      const dSq = (flight.x - item.coord.x) ** 2 + (flight.y - item.coord.y) ** 2;
      const inRange = dSq <= item.radius * item.radius && altLeq(flight.altitudeTier, item.maxAlt);

      if (inRange) {
        item.active = true;
        activeInteractable = item;
        const effectiveDur =
          item.kind === 'locked_vault' && silentVault ? VAULT_SILENT_UNLOCK_SEC : item.durationSec;
        item.progress01 = clamp(item.progress01 + step / Math.max(0.1, effectiveDur), 0, 1);

        if (item.kind === 'locked_vault' && !silentVault) {
          breachNoiseDelta += VAULT_BREACH_NOISE_PER_SEC * step;
          breachNoiseCoord = { ...item.coord };
        }

        if (item.progress01 >= 1) {
          item.used = true;
          item.active = false;
          item.progress01 = 1;
          item.statusLabelZh = '已完成';

          if (item.kind === 'radar_relay') {
            this.relaysHacked += 1;
            this.relayRevealRemainingSec = Math.max(this.relayRevealRemainingSec, RELAY_REVEAL_SEC);
            relayHeatReduction += RELAY_HEAT_REDUCTION;
          } else if (item.kind === 'locked_vault') {
            this.vaultsBreached += 1;
          }

          completed.push({
            interactable: item,
            kind: item.kind,
            consumedKeycardId: !isVipOpen ? matchingKey : null,
            loudBreach: item.kind === 'locked_vault' && !silentVault,
          });
        }
      } else {
        item.active = false;
        if (item.progress01 > 0) {
          item.progress01 = Math.max(0, item.progress01 - DECAY_RATE * step);
        }
      }
      assertFinite(`interactable:${item.id}`, item.progress01);
    }

    return {
      activeInteractable,
      completed,
      breachNoiseDelta,
      breachNoiseCoord,
      relayRevealRemainingSec: this.getRelayRevealRemainingSec(),
      relayRevealRadiusPx: this.getRelayRevealRadiusPx(),
      relayHeatReduction,
    };
  }
}
