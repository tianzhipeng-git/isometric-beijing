/**
 * Central Game Mode Registry (`MODE_REGISTRY`, `MODE_BY_ID`, `getModeDef`).
 * Adding a new game mode = create a `ModeSession` file + register its `GameModeDefinition` here.
 */

import {
  COURIER_SPAWN_PROFILE,
  EXPEDITION_SPAWN_PROFILE,
  EXPRESS_SPAWN_PROFILE,
  FREE_FLIGHT_SPAWN_PROFILE,
  SKYWRITING_SPAWN_PROFILE,
} from '../../data/entities';
import { COURIER_SHIFT_BY_ID } from '../../data/courierCatalog';
import { RAID_DIFFICULTY_BY_ID } from '../../data/expeditionZones';
import { EXPEDITION_TIER_META, type GameMode } from '../../types';
import { getCourierRankMeta } from '../courierCareer';
import { getMuseumProgress } from '../expeditionStash';
import { CourierSession } from './courierSession';
import { ExpeditionSession } from './expeditionSession';
import { ExpressSession } from './expressSession';
import { FreeFlightSession } from './freeFlightSession';
import { SkywritingSession } from './skywritingSession';
import type { GameModeDefinition, ModeRules } from './types';

function formatJingchaoCompact(amount: number): string {
  const n = Math.max(0, Math.round(amount));
  if (n >= 10_000) {
    const w = n / 10_000;
    return `¥${w >= 100 || n % 10_000 === 0 ? Math.round(w) : w.toFixed(1)}万`;
  }
  return `¥${n.toLocaleString()}`;
}

export const EXPRESS_RULES: ModeRules = {
  invulnerable: false,
  infiniteBoost: false,
  zeroSkillCooldown: false,
  unlockAllAltitudes: false,
  initialClockSec: 68,
  allowDrafts: true,
  allowHotSwap: false,
  allowManualWeather: false,
  allowTeleport: false,
  allowPaint: false,
  autoWeather: true,
  spawnProfile: EXPRESS_SPAWN_PROFILE,
  enclaveScoreMult: 1.0,
  enclaveDraftRarity: 'epic',
};

export const EXPEDITION_RULES: ModeRules = {
  invulnerable: false,
  infiniteBoost: false,
  zeroSkillCooldown: false,
  unlockAllAltitudes: false,
  initialClockSec: RAID_DIFFICULTY_BY_ID.hutong_knife.durationSec,
  allowDrafts: false,
  allowHotSwap: false,
  allowManualWeather: false,
  allowTeleport: false,
  allowPaint: false,
  autoWeather: true,
  spawnProfile: EXPEDITION_SPAWN_PROFILE,
  enclaveScoreMult: EXPEDITION_TIER_META.enclave_mythic.multiplier,
  enclaveClockBonusSec: EXPEDITION_TIER_META.enclave_mythic.clockBonusSec,
  enclaveDraftRarity: 'legendary',
  suppressArcadeScore: true,
};

export const COURIER_RULES: ModeRules = {
  invulnerable: false,
  infiniteBoost: false,
  zeroSkillCooldown: false,
  unlockAllAltitudes: false,
  initialClockSec: COURIER_SHIFT_BY_ID.morning_core.durationSec,
  allowDrafts: false,
  allowHotSwap: false,
  allowManualWeather: false,
  allowTeleport: false,
  allowPaint: false,
  autoWeather: true,
  spawnProfile: COURIER_SPAWN_PROFILE,
  enclaveScoreMult: 1.0,
};

export const FREE_FLIGHT_RULES: ModeRules = {
  invulnerable: true,
  infiniteBoost: true,
  zeroSkillCooldown: true,
  unlockAllAltitudes: true,
  allowBrake: true,
  initialClockSec: null,
  allowDrafts: false,
  allowHotSwap: true,
  allowManualWeather: true,
  allowTeleport: true,
  allowPaint: true,
  autoWeather: false,
  spawnProfile: FREE_FLIGHT_SPAWN_PROFILE,
  enclaveScoreMult: 1.0,
};

export const SKYWRITING_RULES: ModeRules = {
  invulnerable: true,
  infiniteBoost: true,
  zeroSkillCooldown: true,
  unlockAllAltitudes: true,
  calmAirspace: true,
  suppressDiscoveries: true,
  initialClockSec: null,
  allowDrafts: false,
  allowHotSwap: false,
  allowManualWeather: true,
  allowTeleport: false,
  allowPaint: true,
  autoWeather: false,
  spawnProfile: SKYWRITING_SPAWN_PROFILE,
  enclaveScoreMult: 1.0,
};

export const MODE_REGISTRY: readonly GameModeDefinition[] = [
  {
    id: 'express',
    titleZh: '极速冲关',
    titleEn: 'Express 3-Act Campaign',
    descZh: '古堡晨钟 → 环城逐风 → 雷雪决战，10 站构筑进化凯旋',
    accentColor: '#F5B82E',
    iconKind: 'zap',
    postcardLabel: '极速冲关 · EXPRESS 3-ACT',
    rules: EXPRESS_RULES,
    formatTitleBadge(progress) {
      const wins = progress.modeRecords?.express?.wins ?? progress.expressVictories ?? 0;
      return wins > 0
        ? { text: `已凯旋 ×${wins}`, tone: 'gold' }
        : { text: '3幕 · 10站', tone: 'default' };
    },
    createSession: ({ expressDifficultyId }) => new ExpressSession(EXPRESS_RULES, expressDifficultyId),
  },
  {
    id: 'expedition',
    titleZh: '全境寻珍',
    titleEn: 'Cloud Extraction',
    descZh: '低空搜箱装仓，躲避猎手拦截，限时悬停带宝撤离',
    accentColor: '#F5B82E',
    iconKind: 'gem',
    postcardLabel: '全境寻珍 · 摸金撤离',
    rules: EXPEDITION_RULES,
    usesDailySeed: false,
    formatTitleBadge(progress) {
      const stash = progress.expeditionStash;
      const museum = getMuseumProgress(stash);
      return {
        text: `${formatJingchaoCompact(stash.jingchao)} · ${museum.unlockedCount}/${museum.totalCount}`,
        tone: museum.unlockedCount > 0 ? 'gold' : 'default',
      };
    },
    createSession: ({ dailySeed, aircraftId, raidConfig, resolvedBuild, expeditionStash }) =>
      new ExpeditionSession(EXPEDITION_RULES, dailySeed, aircraftId, raidConfig, resolvedBuild, expeditionStash),
  },
  {
    id: 'courier',
    titleZh: '云端专送',
    titleEn: 'Cloud Courier',
    descZh: '接单取送、控温减震，规划容量与航线',
    accentColor: '#18E0C0',
    iconKind: 'package',
    postcardLabel: '云端专送 · 专运航线',
    rules: COURIER_RULES,
    usesDailySeed: false,
    formatTitleBadge(progress) {
      const cp = progress.courierProfile;
      const rank = getCourierRankMeta(cp.rankLevel);
      return {
        text: `${rank.titleZh} · ${cp.careerRating.toFixed(1)}★`,
        tone: cp.completedShifts > 0 ? 'jade' : 'default',
      };
    },
    createSession: ({ aircraftId, courierConfig, courierProfile, resolvedBuild }) =>
      new CourierSession(COURIER_RULES, aircraftId, courierConfig, courierProfile, resolvedBuild),
  },
  {
    id: 'free-flight',
    titleZh: '自由巡游',
    titleEn: 'Free Flight · Sky Canvas',
    descZh: '无伤零冷却，1–4 空中换机，随心切天气与航迹作画',
    accentColor: '#38D6FF',
    iconKind: 'compass',
    postcardLabel: '自由巡游 · FREE FLIGHT',
    rules: FREE_FLIGHT_RULES,
    formatTitleBadge() {
      return { text: '天际画布', tone: 'default' };
    },
    createSession: () => new FreeFlightSession(FREE_FLIGHT_RULES),
  },
  {
    id: 'skywriting',
    titleZh: '天际彩绘',
    titleEn: 'Skywriting Studio',
    descZh: '输入文字或导入图形，自动执飞拉烟并导出明信片与航拍视频',
    accentColor: '#F5C445',
    iconKind: 'paintbrush',
    postcardLabel: '天际彩绘 · SKYWRITING STUDIO',
    rules: SKYWRITING_RULES,
    formatTitleBadge(progress) {
      const runs = progress.modeRecords?.skywriting?.runs ?? 0;
      return runs > 0
        ? { text: `已创作 ×${runs}`, tone: 'gold' }
        : { text: '自动执飞', tone: 'gold' };
    },
    createSession: ({ skywritingConfig }) => new SkywritingSession(SKYWRITING_RULES, skywritingConfig),
  },
] as const;

export const MODE_BY_ID: Record<GameMode, GameModeDefinition> = {
  express: MODE_REGISTRY[0],
  expedition: MODE_REGISTRY[1],
  courier: MODE_REGISTRY[2],
  'free-flight': MODE_REGISTRY[3],
  skywriting: MODE_REGISTRY[4],
};

export function getModeDef(id: GameMode): GameModeDefinition {
  return MODE_BY_ID[id] ?? MODE_REGISTRY[0];
}
