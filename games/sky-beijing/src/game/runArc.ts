/**
 * Express 3-Act campaign stage metadata & Act transition banners, Aircraft Rank calculation,
 * Expedition Daily Medal objectives, weather stepping (including Snow), and stunt rewards.
 */

import {
  AIRCRAFT_RANK_META,
  EXPRESS_ACTS,
  EXPRESS_VICTORY_STOPS,
  WEATHER_META,
  type ActTransitionBanner,
  type AircraftRank,
  type DailyMedal,
  type DailyObjective,
  type RunStageInfo,
  type StuntId,
  type UpgradeEffects,
  type WeatherPhase,
  type WeatherState,
  type WorldCoord,
} from '../types';
import type { FlightState } from './physics';
import { STUNT_META, type WorldEvent } from './worldSpawner';

export function computeAircraftRank(totalUpgrades: number): {
  rank: AircraftRank;
  nextRankUpgradesNeeded: number;
} {
  let current = AIRCRAFT_RANK_META[0];
  for (const meta of AIRCRAFT_RANK_META) {
    if (totalUpgrades >= meta.minUpgrades) current = meta;
  }
  const next = AIRCRAFT_RANK_META.find((m) => m.rank === current.rank + 1);
  return {
    rank: current.rank,
    nextRankUpgradesNeeded: next ? Math.max(0, next.minUpgrades - totalUpgrades) : 0,
  };
}

export function buildExpressStageInfo(
  deliveries: number,
  endlessOverdrive: boolean,
  threatMult = 1
): RunStageInfo {
  const safeThreat = Number.isFinite(threatMult) && threatMult > 0 ? threatMult : 1;
  if (endlessOverdrive) {
    const overdriveStops = Math.max(0, deliveries - EXPRESS_VICTORY_STOPS);
    const loopIdx = Math.floor(overdriveStops / 4);
    const act = 4 + loopIdx;
    return {
      act,
      titleZh: `第${act}幕 · 无尽超频`,
      titleEn: `Act ${act} · Endless Overdrive`,
      subtitleZh: '全境雷雪超频空域，冲击最高连击与云端传奇分数',
      mechanicTagZh: '无尽雷雪 · 极限倍率',
      stageStopsDone: overdriveStops % 4,
      stageStopsTarget: 4,
      totalStopsDone: deliveries,
      victoryTargetStops: null,
      endlessOverdrive: true,
      threatLevel: Math.round((2.6 + loopIdx * 0.35) * safeThreat * 100) / 100,
      accentColor: '#FF5A36',
    };
  }

  const actDef =
    deliveries < EXPRESS_ACTS[0].cumulativeTarget
      ? EXPRESS_ACTS[0]
      : deliveries < EXPRESS_ACTS[1].cumulativeTarget
        ? EXPRESS_ACTS[1]
        : EXPRESS_ACTS[2];
  const prevTarget = actDef.act === 1 ? 0 : EXPRESS_ACTS[actDef.act - 2].cumulativeTarget;
  return {
    act: actDef.act,
    titleZh: actDef.titleZh,
    titleEn: actDef.titleEn,
    subtitleZh: actDef.subtitleZh,
    mechanicTagZh: actDef.mechanicTagZh,
    stageStopsDone: Math.min(actDef.stopsRequired, Math.max(0, deliveries - prevTarget)),
    stageStopsTarget: actDef.stopsRequired,
    totalStopsDone: deliveries,
    victoryTargetStops: EXPRESS_VICTORY_STOPS,
    endlessOverdrive: false,
    threatLevel: Math.round(actDef.hazardDensity * safeThreat * 100) / 100,
    accentColor: actDef.accentColor,
  };
}

export function createActTransitionBanner(act: 1 | 2 | 3, rewardTextZh?: string): ActTransitionBanner {
  const def = EXPRESS_ACTS[act - 1];
  return {
    act: def.act,
    titleZh: def.bannerTitleZh,
    titleEn: def.titleEn,
    subtitleZh: def.bannerSubtitleZh,
    mechanicTagZh: def.mechanicTagZh,
    rewardTextZh: rewardTextZh ?? def.rewardSummaryZh,
    accentColor: def.accentColor,
    remainingSec: 1.8,
    durationSec: 1.8,
  };
}

export function generateExpeditionObjectives(rng: () => number): DailyObjective[] {
  const scoreTarget = 16000 + Math.floor(rng() * 3) * 4000;
  const comboTarget = 6 + Math.floor(rng() * 3);
  const thirdPool: DailyObjective[] = [
    {
      id: 'exp_outer_vaults',
      kind: 'outer_vaults',
      titleZh: '夺取 2 座远环外远郊秘宝',
      titleEn: 'Claim 2 Outer-Ring Relics',
      target: 2,
      current: 0,
      completed: false,
      failed: false,
      rewardScore: 3600,
    },
    {
      id: 'exp_enclave_find',
      kind: 'enclave_find',
      titleZh: '发现 1 处东南隐藏孤岛',
      titleEn: 'Discover 1 Hidden Enclave',
      target: 1,
      current: 0,
      completed: false,
      failed: false,
      rewardScore: 4500,
    },
    {
      id: 'exp_low_damage',
      kind: 'low_damage',
      titleZh: '全境巡航受损 ≤ 1 次',
      titleEn: 'Clean Flight (≤ 1 Hull Hit)',
      target: 1,
      current: 0,
      completed: false,
      failed: false,
      rewardScore: 2800,
    },
    {
      id: 'exp_skills',
      kind: 'skill_mastery',
      titleZh: '实战释放 4 次主动技能',
      titleEn: 'Trigger Active Skill 4 Times',
      target: 4,
      current: 0,
      completed: false,
      failed: false,
      rewardScore: 2400,
    },
    {
      id: 'exp_stunts',
      kind: 'stunt_count',
      titleZh: '完成 3 项不同的云端特技',
      titleEn: 'Perform 3 Distinct Aerial Stunts',
      target: 3,
      current: 0,
      completed: false,
      failed: false,
      rewardScore: 2600,
    },
  ];
  return [
    {
      id: 'exp_score',
      kind: 'score_target',
      titleZh: `单局淘金达到 ${scoreTarget.toLocaleString()} 分`,
      titleEn: `Reach ${scoreTarget.toLocaleString()} Expedition Score`,
      target: scoreTarget,
      current: 0,
      completed: false,
      failed: false,
      rewardScore: 3000,
    },
    {
      id: 'exp_combo',
      kind: 'combo_target',
      titleZh: `连击倍率达到 ×${comboTarget}`,
      titleEn: `Reach ×${comboTarget} Chain Combo`,
      target: comboTarget,
      current: 0,
      completed: false,
      failed: false,
      rewardScore: 2400,
    },
    thirdPool[Math.floor(rng() * thirdPool.length)],
  ];
}

export function computeExpeditionMedal(
  objectives: readonly DailyObjective[],
  score: number,
  vaultsClaimed: number
): DailyMedal {
  const done = objectives.filter((o) => o.completed).length;
  if (done >= 3 && score >= 20000) return 's_plus';
  if (done >= 2 || score >= 18000) return 'gold';
  if (done === 1 || score >= 10000 || vaultsClaimed >= 3) return 'silver';
  if (vaultsClaimed >= 1 || score >= 3000) return 'bronze';
  return 'none';
}

export interface ExpeditionObjectiveMetrics {
  score: number;
  maxCombo: number;
  outerVaultsClaimed: number;
  enclavesFoundCount: number;
  hullHitsTaken: number;
  skillsUsedCount: number;
  stuntsCount: number;
}

export function evaluateExpeditionObjectives(
  objectives: DailyObjective[],
  metrics: ExpeditionObjectiveMetrics,
  finishingRun: boolean
): DailyObjective[] {
  const newlyCompleted: DailyObjective[] = [];
  for (const obj of objectives) {
    if (obj.completed || obj.failed) continue;
    let done = false;
    if (obj.kind === 'score_target') {
      obj.current = metrics.score;
      if (metrics.score >= obj.target) done = true;
    } else if (obj.kind === 'outer_vaults') {
      obj.current = metrics.outerVaultsClaimed;
      if (metrics.outerVaultsClaimed >= obj.target) done = true;
    } else if (obj.kind === 'combo_target') {
      obj.current = metrics.maxCombo;
      if (metrics.maxCombo >= obj.target) done = true;
    } else if (obj.kind === 'enclave_find') {
      obj.current = metrics.enclavesFoundCount;
      if (metrics.enclavesFoundCount >= obj.target) done = true;
    } else if (obj.kind === 'low_damage') {
      obj.current = metrics.hullHitsTaken;
      if (metrics.hullHitsTaken > obj.target) obj.failed = true;
      else if (finishingRun) done = true;
    } else if (obj.kind === 'skill_mastery') {
      obj.current = metrics.skillsUsedCount;
      if (metrics.skillsUsedCount >= obj.target) done = true;
    } else if (obj.kind === 'stunt_count') {
      obj.current = metrics.stuntsCount;
      if (metrics.stuntsCount >= obj.target) done = true;
    }
    if (done) {
      obj.completed = true;
      newlyCompleted.push(obj);
    }
  }
  return newlyCompleted;
}

export function stepWeatherState(
  weather: WeatherState,
  thunderTimer: number,
  rng: () => number,
  step: number,
  events: WorldEvent[]
): number {
  if (weather.blend < 1) {
    weather.blend = Math.min(1, weather.blend + step * 0.32);
    const fromW = WEATHER_META[weather.phase];
    const toW = WEATHER_META[weather.nextPhase];
    const t = weather.blend;
    weather.windX = fromW.windX + (toW.windX - fromW.windX) * t;
    weather.windY = fromW.windY + (toW.windY - fromW.windY) * t;
    weather.gustStrength = fromW.gustStrength + (toW.gustStrength - fromW.gustStrength) * t;
    if (weather.blend >= 1) weather.phase = weather.nextPhase;
  }
  if (weather.lightningFlash > 0) {
    weather.lightningFlash = Math.max(0, weather.lightningFlash - step * 2.4);
  }
  let nextThunder = thunderTimer;
  if (weather.phase === 'storm' || weather.nextPhase === 'storm') {
    nextThunder -= step;
    if (nextThunder <= 0) {
      nextThunder = 5 + rng() * 6;
      weather.lightningFlash = Math.max(weather.lightningFlash, 0.58);
      events.push({ kind: 'thunder', x: 0, y: 0, trauma: 0.26 });
    }
  }
  return nextThunder;
}

export function shiftWeatherPhase(
  autoWeather: boolean,
  weather: WeatherState,
  nextPhase: WeatherPhase,
  pos: WorldCoord,
  events: WorldEvent[]
): void {
  if (!autoWeather || weather.nextPhase === nextPhase) return;
  weather.phase = weather.nextPhase;
  weather.nextPhase = nextPhase;
  weather.blend = 0;
  const meta = WEATHER_META[nextPhase];
  events.push({
    kind: 'phase_change',
    x: pos.x,
    y: pos.y,
    phase: nextPhase,
    text: `${meta.icon} ${meta.labelZh}`,
    color: meta.accentColor,
  });
}

export interface StuntRewardResult {
  pts: number;
  rewardText: string;
  comboDelta: number;
  clockDelta: number;
  comboTimerDelta: number;
  resetComboTimer: boolean;
}

export function computeStuntReward(
  id: StuntId,
  combo: number,
  flight: FlightState,
  mods: UpgradeEffects,
  suppressScore = false
): StuntRewardResult {
  const meta = STUNT_META[id];
  const pts = suppressScore ? 0 : Math.round(meta.score * Math.max(1, combo * 0.5 + 0.5));
  const fmt = (effectText: string) => (suppressScore ? effectText : `+${pts} · ${effectText}`);
  const res: StuntRewardResult = {
    pts,
    rewardText: suppressScore ? '' : `+${pts}`,
    comboDelta: 0,
    clockDelta: 0,
    comboTimerDelta: 0,
    resetComboTimer: false,
  };
  if (id === 'central_axis') {
    res.comboDelta = 2;
    res.resetComboTimer = true;
    res.rewardText = fmt('+2 连击');
  } else if (id === 'thread_cbd') {
    flight.boost = Math.min(flight.boostMax, flight.boost + 32);
    res.rewardText = fmt('+32 气流');
  } else if (id === 'kunming_skim') {
    flight.boost = flight.boostMax;
    res.rewardText = fmt('满格气流');
  } else if (id === 'supersonic_dive') {
    res.clockDelta = 3;
    res.rewardText = fmt('+3s 航时');
  } else if (id === 'stratosphere_drop') {
    res.clockDelta = 5;
    res.comboDelta = 2;
    res.resetComboTimer = true;
    flight.boost = flight.boostMax;
    res.rewardText = fmt('+5s · 天降陨星!');
  } else if (id === 'hutong_skimmer') {
    flight.boost = Math.min(flight.boostMax, flight.boost + 40);
    res.comboTimerDelta = 4;
    res.rewardText = fmt('贴地疾风!');
  } else if (id === 'ring_drift') {
    res.comboTimerDelta = 4;
    res.rewardText = fmt('+4s 连击');
  } else if (id === 'storm_graze') {
    flight.boost = mods.stormGrazeFullBoost
      ? flight.boostMax
      : Math.min(flight.boostMax, flight.boost + 42);
    res.rewardText = fmt(mods.stormGrazeFullBoost ? '雷链满能!' : '+42 气流');
  } else if (id === 'lightning_dodge') {
    flight.boost = Math.min(flight.boostMax, flight.boost + 30);
    res.rewardText = fmt('惊险避雷!');
  } else if (id === 'hazard_smash') {
    res.rewardText = fmt('破障加时!');
  } else if (id === 'enclave_explorer') {
    res.clockDelta = 6;
    res.comboDelta = 3;
    res.resetComboTimer = true;
    res.rewardText = fmt('飞地传奇!');
  }
  return res;
}
