/**
 * Expedition (Mode 2) World Districts, Alert Heat, Dynamic Events,
 * Tactical Interactables, and Asymmetric Extraction TypeScript contracts.
 */

import type { AltitudeTier, WorldCoord } from './core';
import type { RegionTier } from './world';
import type { LootZoneTier } from './expedition';

export type ExpeditionDistrictId =
  | 'forbidden_citadel'
  | 'hutong_alley'
  | 'cbd_canyon'
  | 'royal_lakes'
  | 'olympic_corridor'
  | 'airport_hangars'
  | 'greatwall_highlands'
  | 'qinghe_enclave'
  | 'outer_suburbs';

export type DistrictTraitKind =
  | 'searchlight_grid'
  | 'radar_blindspot'
  | 'wind_shear'
  | 'water_stealth'
  | 'drone_relay'
  | 'encrypted_hangar'
  | 'storm_highland'
  | 'enclave_vault'
  | 'open_airspace';

export interface ExpeditionDistrictDef {
  id: ExpeditionDistrictId;
  nameZh: string;
  shortNameZh: string;
  traitKind: DistrictTraitKind;
  traitLabelZh: string;
  traitDescZh: string;
  accentColor: string;
  center: WorldCoord;
  radius: number;
  /** Optional secondary zones (e.g. dual airports or dual Qinghe enclaves). */
  extraCenters?: readonly { coord: WorldCoord; radius: number }[];
  stealthMult: number;
  heatDecayMult: number;
  coolRateMult: number;
  scanSpeedMult: number;
  zoneTier: LootZoneTier;
  landmarkIds: readonly string[];
  specialtyLootIds?: readonly string[];
}

export interface SearchlightSweepState {
  id: string;
  origin: WorldCoord;
  angleRad: number;
  sweepHalfAngleRad: number;
  rangePx: number;
  sweepSpeedRad: number;
  lockProgress01: number;
  alerted: boolean;
}

export type HeatTier = 'stealth' | 'alert' | 'lockdown' | 'red_alert';

export interface HeatTierMeta {
  id: HeatTier;
  labelZh: string;
  color: string;
  minHeat: number;
}

export const HEAT_TIER_META: Record<HeatTier, HeatTierMeta> = {
  stealth: { id: 'stealth', labelZh: '隐蔽', color: '#4CD98A', minHeat: 0 },
  alert: { id: 'alert', labelZh: '警戒', color: '#F5B82E', minHeat: 30 },
  lockdown: { id: 'lockdown', labelZh: '封锁', color: '#FF8A54', minHeat: 60 },
  red_alert: { id: 'red_alert', labelZh: '红缉', color: '#FF4655', minHeat: 85 },
};

export type NoiseEventKind =
  | 'weapon_fire'
  | 'missile_launch'
  | 'emp_pulse'
  | 'active_skill'
  | 'vault_breach'
  | 'flare_extract'
  | 'searchlight_lock'
  | 'jammer_ping'
  | 'contraband_pulse'
  | 'rival_takedown'
  | 'convoy_hijack';

export interface RaidHeatState {
  /** 0..100 current citywide alert heat. */
  heat: number;
  tier: HeatTier;
  tierLabelZh: string;
  tierColor: string;
  /** 0..1 current player radar signature. */
  signature01: number;
  /** True when actively shedding heat (hutong stealth, water skim, or ECM). */
  coolingActive: boolean;
  /** Remaining seconds of signal jammer suppression. */
  jammedRemainingSec: number;
  lastNoiseCoord: WorldCoord | null;
  lastNoiseAgeSec: number;
}

export type WorldEventKind =
  | 'supply_convoy'
  | 'blackbox_drop'
  | 'vip_vault_unlock'
  | 'airspace_lockdown';

export type WorldEventPhase = 'preview' | 'active' | 'completed' | 'expired';

export interface ActiveWorldEvent {
  id: string;
  kind: WorldEventKind;
  phase: WorldEventPhase;
  titleZh: string;
  subtitleZh: string;
  accentColor: string;
  coord: WorldCoord;
  targetCoord?: WorldCoord;
  radius: number;
  districtId?: ExpeditionDistrictId;
  remainingSec: number;
  durationSec: number;
  progress01: number;
  headingRad?: number;
  hull?: number;
  maxHull?: number;
  routeCoords?: readonly WorldCoord[];
}

export type InteractableKind = 'radar_relay' | 'locked_vault' | 'repair_buoy';

export interface ActiveInteractable {
  id: string;
  kind: InteractableKind;
  nameZh: string;
  districtId: ExpeditionDistrictId;
  coord: WorldCoord;
  radius: number;
  maxAlt: AltitudeTier;
  progress01: number;
  durationSec: number;
  used: boolean;
  active: boolean;
  /** Optional keycard itemId that silently & instantly unlocks this vault. */
  keycardId?: string;
  accentColor: string;
  statusLabelZh: string;
}

export type ExtractionPointKind =
  | 'safe_corridor'
  | 'contested_flare'
  | 'smuggler_key'
  | 'lightweight_glider';

export interface ExtractionPointDef {
  id: string;
  nameZh: string;
  kind: ExtractionPointKind;
  landmarkId: string;
  districtId?: ExpeditionDistrictId;
  coord: WorldCoord;
  radius: number;
  hoverDurationSec: number;
  maxAlt: AltitudeTier;
  openAfterSec: number;
  leverCoord?: WorldCoord;
  leverLandmarkId?: string;
  maxCargoWeight?: number;
  /** Optional keycard itemId or toll cost for `smuggler_key`. */
  keycardId?: string;
  keyCost?: number;
  conditionZh: string;
  regionTier: RegionTier;
}

export interface ActiveExtractionPoint {
  id: string;
  defId: string;
  nameZh: string;
  kind: ExtractionPointKind;
  districtId?: ExpeditionDistrictId;
  coord: WorldCoord;
  radius: number;
  hoverDurationSec: number;
  maxAlt: AltitudeTier;
  openAfterSec: number;
  isOpen: boolean;
  leverActivated: boolean;
  leverCoord?: WorldCoord;
  maxCargoWeight?: number;
  keycardId?: string;
  keyCost?: number;
  /** True after entering `contested_flare` fires the perimeter alert flare. */
  flareActive?: boolean;
  flareCountdownSec?: number;
  /** True while `airspace_lockdown` temporarily pauses this pad. */
  lockdownPaused?: boolean;
  /** True for temporary emergency pads spawned by `extract_flare` or lockdown shift. */
  temporary?: boolean;
  hoverProgressSec: number;
  conditionZh: string;
}

export interface ExpeditionWorldTelemetry {
  districtsVisited: ExpeditionDistrictId[];
  vaultsBreached: number;
  relaysHacked: number;
  eventsCompleted: number;
  extractedViaKind: ExtractionPointKind | null;
}
