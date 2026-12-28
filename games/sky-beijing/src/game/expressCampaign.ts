/**
 * Mode 1: 极速冲关 · 三幕航线 (`express`) contract generation, delivery scoring,
 * unmistakable 3-Act transitions (古堡晨钟 -> 环城逐风 -> 雷雪决战), Stop 10 Victory,
 * and Endless Overdrive weather cycling.
 */

import { LANDMARK_BY_ID } from '../data/landmarks';
import {
  EXPRESS_ACTS,
  EXPRESS_VICTORY_STOPS,
  WEATHER_META,
  WEATHER_ORDER,
  type ActTransitionBanner,
  type ActiveContract,
  type ContractTier,
  type ExpressDifficultyContract,
  type RunOutcome,
  type RunStageInfo,
  type StuntId,
  type UpgradeEffects,
  type UpgradeRarity,
  type WeatherPhase,
  type WeatherState,
  type WorldCoord,
} from '../types';
import type { FlightState } from './physics';
import { getActiveSkillSpec } from './skills/registry';
import { STATUS_EFFECT_IDS, addStatusEffect, getStatusEffectRemaining } from './statusEffects';
import { buildExpressStageInfo, createActTransitionBanner, shiftWeatherPhase } from './runArc';
import type { HudBannerKind } from './types';
import {
  pickContractCondition,
  pickLandmarkForContract,
  spawnRouteEntities,
  type WorldEntity,
  type WorldEvent,
} from './worldSpawner';

export interface ExpressDirectorHost {
  readonly autoWeather: boolean;
  readonly difficulty: ExpressDifficultyContract;
  nextRandom(): number;
  nextEntityId(): number;
  nextContractId(): number;
  contracts: ActiveContract[];
  entities: WorldEntity[];
  weather: WeatherState;
  stage: RunStageInfo;
  outcome: RunOutcome;
  endlessOverdrive: boolean;
  actTransitionBanner: ActTransitionBanner | null;
  score: number;
  combo: number;
  maxCombo: number;
  comboTimer: number;
  feverActive: boolean;
  deliveries: number;
  deliveriesSinceDraft: number;
  deliveriesSinceShield: number;
  precisionDeliveries: number;
  centralAxisStreak: number;
  lastDeliveredLandmarkId: string | null;
  clockSec: number | null;
  getMaxComboCap(mods: UpgradeEffects): number;
  getComboTimerMax(mods: UpgradeEffects): number;
  pushBanner(
    kind: HudBannerKind,
    titleZh: string,
    titleEn: string,
    subtitleZh: string,
    subtitleEn: string,
    accentColor: string,
    sealGlyph?: string
  ): void;
  triggerStunt(id: StuntId, flight: FlightState, mods: UpgradeEffects, events: WorldEvent[]): void;
  triggerUpgradeDraft(
    collectedStacks: ReadonlyMap<string, number>,
    flight: FlightState,
    events: WorldEvent[],
    guaranteedMinRarity?: UpgradeRarity
  ): void;
}

export function ensureExpressContracts(
  host: ExpressDirectorHost,
  origin: WorldCoord,
  mods: UpgradeEffects
): void {
  const activeIds = new Set(host.contracts.map((c) => c.landmarkId));
  if (host.lastDeliveredLandmarkId) activeIds.add(host.lastDeliveredLandmarkId);
  const existingTiers = new Set(host.contracts.map((c) => c.tier));

  const rng = () => host.nextRandom();
  const nextEntityId = () => host.nextEntityId();

  for (const tier of ['hop', 'express', 'imperial'] as ContractTier[]) {
    if (host.contracts.length >= 3 || existingTiers.has(tier)) continue;
    const picked = pickLandmarkForContract(
      rng, origin, tier, host.stage.act, activeIds, mods
    );
    if (!picked) continue;
    activeIds.add(picked.id);
    const finalTier: ContractTier =
      tier === 'imperial' || (mods.imperialChanceMult > 0 && rng() < 0.25 * mods.imperialChanceMult)
        ? 'imperial'
        : tier;
    host.contracts.push({
      id: `c_${host.nextContractId()}`,
      landmarkId: picked.id,
      tier: finalTier,
      condition: pickContractCondition(rng, finalTier, host.stage.act),
      rewardScore: Math.round(
        picked.baseScore * (finalTier === 'imperial' ? 2.8 : finalTier === 'express' ? 1.7 : 1.0)
      ),
      rewardClock: finalTier === 'imperial' ? 18 : finalTier === 'express' ? 13 : 9,
      distancePx: Math.hypot(picked.coord.x - origin.x, picked.coord.y - origin.y),
    });
    spawnRouteEntities(
      host.entities, nextEntityId, rng, origin, picked.coord,
      host.weather, mods, host.stage.threatLevel
    );
  }
}

export function checkExpressContractDeliveries(
  host: ExpressDirectorHost,
  flight: FlightState,
  mods: UpgradeEffects,
  collectedStacks: ReadonlyMap<string, number>,
  events: WorldEvent[]
): void {
  const autoDeliver = Boolean(getActiveSkillSpec(flight)?.autoDeliverOnContact);
  if (flight.altitude01 > 0.68 && !autoDeliver) return;

  for (let i = 0; i < host.contracts.length; i++) {
    const contract = host.contracts[i];
    const lm = LANDMARK_BY_ID[contract.landmarkId];
    if (!lm) continue;
    const radius = lm.deliveryRadius * (1 + mods.deliveryRadiusMult) * (autoDeliver ? 1.25 : 1.0);
    if ((flight.x - lm.coord.x) ** 2 + (flight.y - lm.coord.y) ** 2 > radius * radius) continue;

    host.deliveries += 1;
    host.deliveriesSinceDraft += 1;
    host.deliveriesSinceShield += 1;
    host.lastDeliveredLandmarkId = lm.id;
    host.combo = Math.min(host.getMaxComboCap(mods), host.combo + 1);
    if (host.combo > host.maxCombo) host.maxCombo = host.combo;
    host.comboTimer = host.getComboTimerMax(mods);

    const isUltraLow = flight.altitudeTier === 'ultra_low';
    const isLowPass = autoDeliver || isUltraLow || flight.altitudeTier === 'low' || flight.altitude01 <= 0.28;
    const diveSurging = getStatusEffectRemaining(flight.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE) > 0;
    const condMet =
      contract.condition === 'any' ||
      (contract.condition === 'low_pass' && isLowPass) ||
      (contract.condition === 'dive_finish' && diveSurging) ||
      (contract.condition === 'boost_pass' && (flight.boosting || autoDeliver));
    if (isLowPass || (contract.condition !== 'any' && condMet)) host.precisionDeliveries += 1;

    const weatherMult = WEATHER_META[host.weather.nextPhase].scoreMult;
    const lowBonus = isUltraLow
      ? 1.85 + mods.lowPassScoreMult
      : isLowPass
        ? 1.5 + mods.lowPassScoreMult
        : 1.0;
    const earned = Math.round(
      contract.rewardScore *
        host.difficulty.scoreMult *
        (1 + mods.contractScoreMult) *
        lowBonus *
        weatherMult *
        (host.feverActive ? 1.25 : 1.0) *
        (contract.condition !== 'any' && condMet ? 1.35 : 1.0) *
        Math.max(1, host.combo)
    );
    host.score += earned;

    const clockGain =
      Math.round(contract.rewardClock * host.difficulty.clockGainMult * 10) / 10 +
      mods.clockOnDelivery;
    if (host.clockSec !== null) host.clockSec = Math.min(160, host.clockSec + clockGain);
    if (mods.deliveryBurstSec > 0) {
      addStatusEffect(flight.activeEffects, {
        id: STATUS_EFFECT_IDS.DELIVERY_BURST,
        kind: 'auto_boost',
        polarity: 'positive',
        magnitude: 1,
        durationSec: mods.deliveryBurstSec,
      });
    }
    if (mods.shieldCharges > 0 && host.deliveriesSinceShield >= 3) {
      host.deliveriesSinceShield = 0;
      flight.shields = Math.min(flight.maxShields, flight.shields + 1);
    }

    host.pushBanner(
      'delivery',
      `${isUltraLow ? '穿巷极限投递' : isLowPass ? '低空精准投递' : '地标飞递送达'} +${earned}`,
      `Delivered +${earned}`,
      `${lm.nameZh} · ×${host.combo}${host.clockSec !== null ? ` · +${clockGain.toFixed(0)}s` : ''}`,
      `${lm.nameEn} · ×${host.combo}`,
      '#F5B82E',
      lm.sealGlyph
    );
    events.push({
      kind: 'deliver',
      x: lm.coord.x,
      y: lm.coord.y,
      landmarkId: lm.id,
      scoreDelta: earned,
      clockDelta: clockGain,
      comboStep: host.combo,
      text: `+${earned}`,
      subtext: isLowPass ? `${lm.nameZh} · 低空精准!` : lm.nameZh,
      color: '#F5B82E',
      hitstopSec: 0.045,
      trauma: 0.28,
      vfxEvent: { kind: 'delivery_burst', x: lm.coord.x, y: lm.coord.y, color: '#F5B82E', intensity: 1.0 },
    });

    if (isLowPass && diveSurging) host.triggerStunt('supersonic_dive', flight, mods, events);
    if (lm.centralAxis) {
      if (++host.centralAxisStreak >= 3) {
        host.centralAxisStreak = 0;
        host.triggerStunt('central_axis', flight, mods, events);
      }
    } else {
      host.centralAxisStreak = 0;
    }

    const completedTier = contract.tier;
    host.contracts.splice(i, 1);
    advanceExpressPostDelivery(host, completedTier, flight, mods, collectedStacks, events);
    break;
  }
}

function advanceExpressPostDelivery(
  host: ExpressDirectorHost,
  completedTier: ContractTier,
  flight: FlightState,
  mods: UpgradeEffects,
  collectedStacks: ReadonlyMap<string, number>,
  events: WorldEvent[]
): void {
  const pos = { x: flight.x, y: flight.y };
  const prevAct = host.stage.act;
  host.stage = buildExpressStageInfo(
    host.deliveries,
    host.endlessOverdrive,
    host.difficulty.threatMult
  );

  if (!host.endlessOverdrive && host.deliveries >= EXPRESS_VICTORY_STOPS) {
    const bonus = Math.round(EXPRESS_ACTS[2].scoreBonusOnClear * host.difficulty.scoreMult);
    host.score += bonus;
    host.outcome = 'express_victory';
    events.push({
      kind: 'victory', x: pos.x, y: pos.y, scoreDelta: bonus, soundEvent: 'victory',
      text: '三幕凯旋 · VICTORY!', color: '#F5B82E',
      vfxEvent: { kind: 'stage_clear_burst', x: pos.x, y: pos.y, color: '#F5B82E', intensity: 1.6 },
    });
    return;
  }

  if (host.stage.act > prevAct && !host.endlessOverdrive) {
    const cleared = EXPRESS_ACTS[Math.min(2, prevAct - 1)];
    const nextActIdx = Math.min(3, host.stage.act) as 1 | 2 | 3;
    const clearScore = Math.round(cleared.scoreBonusOnClear * host.difficulty.scoreMult);
    const clearClock = Math.round(cleared.clockBonusOnClear * host.difficulty.clockGainMult);
    host.score += clearScore;
    if (host.clockSec !== null) host.clockSec = Math.min(160, host.clockSec + clearClock);
    if (cleared.hullRepairOnClear > 0) {
      flight.hull = Math.min(flight.maxHull, flight.hull + cleared.hullRepairOnClear);
    }

    const nextWeather: WeatherPhase =
      host.difficulty.id === 'apex'
        ? nextActIdx === 2 ? 'snow' : 'storm'
        : host.difficulty.id === 'gale'
          ? nextActIdx === 2 ? 'snow' : 'storm'
          : nextActIdx === 2 ? 'sunset' : 'storm';
    shiftWeatherPhase(host.autoWeather, host.weather, nextWeather, pos, events);

    // Refresh contracts so the new Act immediately showcases its signature region!
    host.contracts = [];
    ensureExpressContracts(host, pos, mods);

    const rewardLine = `+${clearScore} 分 · +${clearClock}s${cleared.hullRepairOnClear > 0 ? ` · +${cleared.hullRepairOnClear} 耐久` : ''}`;
    host.actTransitionBanner = createActTransitionBanner(nextActIdx, rewardLine);
    host.pushBanner(
      'act_transition', `第${prevAct}幕完成 · ${host.stage.titleZh}`, `ACT ${prevAct} CLEAR!`,
      rewardLine, `+${clearScore} pts · +${clearClock}s`, host.stage.accentColor
    );
    events.push({
      kind: 'act_transition', x: pos.x, y: pos.y, scoreDelta: clearScore,
      clockDelta: clearClock, soundEvent: 'act_transition',
      text: `第${nextActIdx}幕 · ${EXPRESS_ACTS[nextActIdx - 1].titleZh}`,
      color: host.stage.accentColor, trauma: 0.36,
      vfxEvent: { kind: 'stage_clear_burst', x: pos.x, y: pos.y, color: host.stage.accentColor, intensity: 1.4 },
    });
    host.triggerUpgradeDraft(collectedStacks, flight, events, nextActIdx === 3 ? 'epic' : undefined);
    return;
  }

  // Intra-Act signature weather beats scaled by Express difficulty pace
  if (host.deliveries === 1) {
    const w: WeatherPhase = host.difficulty.id === 'apex' ? 'snow' : host.difficulty.id === 'gale' ? 'sunset' : 'noon';
    shiftWeatherPhase(host.autoWeather, host.weather, w, pos, events);
  } else if (host.deliveries === 2 && host.difficulty.id === 'apex') {
    shiftWeatherPhase(host.autoWeather, host.weather, 'storm', pos, events);
  } else if (host.deliveries === 5) {
    const w: WeatherPhase = host.difficulty.id === 'standard' ? 'snow' : 'storm';
    shiftWeatherPhase(host.autoWeather, host.weather, w, pos, events);
  } else if (host.deliveries === 8) shiftWeatherPhase(host.autoWeather, host.weather, 'snow', pos, events);
  else if (host.deliveries === 9) shiftWeatherPhase(host.autoWeather, host.weather, 'storm', pos, events);
  else if (host.endlessOverdrive && host.deliveries % 3 === 0) {
    const nextIdx = (WEATHER_ORDER.indexOf(host.weather.nextPhase) + 1) % WEATHER_ORDER.length;
    shiftWeatherPhase(host.autoWeather, host.weather, WEATHER_ORDER[nextIdx], pos, events);
  }

  ensureExpressContracts(host, pos, mods);
  if (host.deliveriesSinceDraft >= 3 || completedTier === 'imperial') {
    host.triggerUpgradeDraft(collectedStacks, flight, events);
  }
}
