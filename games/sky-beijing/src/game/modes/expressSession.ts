/**
 * Mode 1 Plugin: 京城急递 · 三幕冲关 (`express`).
 * Owns active contracts, 3-Act transitions, Endless Overdrive, and Express summary/markers.
 */

import { BEIJING_PALETTE } from '../../art/palette';
import { soundEngine } from '../../audio/soundEngine';
import { EXPRESS_DIFFICULTY_BY_ID } from '../../balance';
import type { TelegraphScheduleEntry } from '../../data/entities';
import { LANDMARK_BY_ID } from '../../data/landmarks';
import {
  EXPRESS_ACTS,
  EXPRESS_VICTORY_STOPS,
  type ActiveContract,
  type ActTransitionBanner,
  type ExpressDifficultyContract,
  type ExpressDifficultyId,
  type FlightPostcardData,
  type RunOutcome,
  type RunStageInfo,
  type UpgradeEffects,
  type WorldCoord,
} from '../../types';
import {
  checkExpressContractDeliveries,
  ensureExpressContracts,
  type ExpressDirectorHost,
} from '../expressCampaign';
import type { FlightState, FlightStepEvents } from '../physics';
import { buildExpressStageInfo, createActTransitionBanner } from '../runArc';
import type { WorldEvent } from '../worldSpawner';
import type {
  ModeAction,
  ModeActionContext,
  ModeMarker,
  ModeRules,
  ModeSession,
  ModeSimulationHost,
  ModeSummaryModel,
} from './types';

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

export class ExpressSession implements ModeSession {
  readonly mode = 'express' as const;
  readonly rules: ModeRules;
  readonly dailySeed = null;
  readonly difficultyId: ExpressDifficultyId;
  private readonly difficulty: ExpressDifficultyContract;

  contracts: ActiveContract[] = [];
  endlessOverdrive = false;
  actTransitionBanner: ActTransitionBanner | null = null;
  deliveriesSinceDraft = 0;
  deliveriesSinceShield = 0;
  precisionDeliveries = 0;
  centralAxisStreak = 0;
  lastDeliveredLandmarkId: string | null = null;
  private contractSeq = 1;

  constructor(rules: ModeRules, difficultyId: ExpressDifficultyId = 'standard') {
    this.rules = rules;
    this.difficulty = EXPRESS_DIFFICULTY_BY_ID[difficultyId] ?? EXPRESS_DIFFICULTY_BY_ID.standard;
    this.difficultyId = this.difficulty.id;
  }

  init(host: ModeSimulationHost, startCoord: WorldCoord, mods: UpgradeEffects): void {
    this.contracts = [];
    this.endlessOverdrive = false;
    this.deliveriesSinceDraft = 0;
    this.deliveriesSinceShield = 0;
    this.precisionDeliveries = 0;
    this.centralAxisStreak = 0;
    this.lastDeliveredLandmarkId = null;
    host.clockSec = this.difficulty.startingClockSec;
    if (this.difficultyId === 'apex') host.setWeatherManual('sunset');
    this.actTransitionBanner = createActTransitionBanner(1);
    host.stage = this.getStageInfo(host);
    ensureExpressContracts(this.createCampaignHost(host), startCoord, mods);
  }

  update(
    dt: number,
    host: ModeSimulationHost,
    flight: FlightState,
    _flightEvents: FlightStepEvents,
    mods: UpgradeEffects,
    collectedStacks: ReadonlyMap<string, number>,
    events: WorldEvent[]
  ): void {
    const rawStep = Math.min(0.05, Math.max(0, dt));
    if (this.actTransitionBanner && (this.actTransitionBanner.remainingSec -= rawStep) <= 0) {
      this.actTransitionBanner = null;
    }
    checkExpressContractDeliveries(this.createCampaignHost(host), flight, mods, collectedStacks, events);
  }

  getStageInfo(host: ModeSimulationHost): RunStageInfo {
    return buildExpressStageInfo(host.deliveries, this.endlessOverdrive, this.difficulty.threatMult);
  }

  getTelegraphSchedule(host: ModeSimulationHost): readonly TelegraphScheduleEntry[] {
    const actDef = EXPRESS_ACTS[Math.min(2, Math.max(0, host.stage.act - 1))];
    const stormScale = Math.max(1, this.difficulty.stormIntensityMult);
    const baseLightning = this.endlessOverdrive
      ? Math.max(3.0, 4.4 - (host.stage.act - 3) * 0.35)
      : actDef.lightningIntervalSec;
    const baseGust = this.endlessOverdrive ? 5.5 : actDef.gustIntervalSec;
    return [
      {
        kind: 'lightning_strike',
        intervalSec:
          baseLightning > 0
            ? Math.max(2.4, Math.round((baseLightning / stormScale) * 10) / 10)
            : 0,
      },
      {
        kind: 'crosswind_gust',
        intervalSec:
          baseGust > 0
            ? Math.max(3.0, Math.round((baseGust / stormScale) * 10) / 10)
            : 0,
      },
    ];
  }

  getPrimaryContract(coord: WorldCoord): ActiveContract | null {
    if (this.contracts.length === 0) return null;
    let best = this.contracts[0];
    let bestDist = Infinity;
    for (const c of this.contracts) {
      const lm = LANDMARK_BY_ID[c.landmarkId];
      if (!lm) continue;
      const d = Math.hypot(lm.coord.x - coord.x, lm.coord.y - coord.y);
      if (d < bestDist) { bestDist = d; best = c; }
    }
    return best;
  }

  getPrimaryNavTarget(coord: WorldCoord): WorldCoord | null {
    const primary = this.getPrimaryContract(coord);
    return primary ? LANDMARK_BY_ID[primary.landmarkId]?.coord ?? null : null;
  }

  getMarkers(playerCoord: WorldCoord): ModeMarker[] {
    const primary = this.getPrimaryContract(playerCoord);
    const markers: ModeMarker[] = [];
    for (const c of this.contracts) {
      const lm = LANDMARK_BY_ID[c.landmarkId];
      if (!lm) continue;
      const isPrimary = primary?.id === c.id;
      markers.push({
        id: c.id,
        landmarkId: c.landmarkId,
        coord: lm.coord,
        radius: lm.deliveryRadius,
        nameZh: lm.nameZh,
        nameEn: lm.nameEn,
        visual: 'delivery_beacon',
        isPrimary,
        color: c.tier === 'imperial' ? '#FFF0A6' : isPrimary ? '#38E8D8' : '#F3C75E',
        compassTier: c.tier,
        condition: c.condition,
        radarKind: isPrimary ? 'contract_primary' : 'contract_secondary',
        label: lm.sealGlyph,
        urgent: c.tier === 'imperial' || isPrimary,
      });
    }
    return markers;
  }

  enterEndlessOverdrive(host: ModeSimulationHost, flight: FlightState, mods: UpgradeEffects): void {
    this.endlessOverdrive = true;
    host.outcome = 'in_progress';
    host.clockSec = Math.max(host.clockSec ?? 0, 45) + 20;
    host.weather.cycleLoop += 1;
    host.stage = this.getStageInfo(host);
    ensureExpressContracts(this.createCampaignHost(host), { x: flight.x, y: flight.y }, mods);
    host.pushBanner(
      'stage_clear', '无尽超频启动!', 'ENDLESS OVERDRIVE',
      '+20s 航时 · 雷雪全面升级', '+20s Clock · Storm Escalates', '#FF5A36'
    );
  }

  onAction(action: ModeAction, ctx: ModeActionContext): boolean {
    if (action.type !== 'continue_endless') return false;
    if (ctx.status !== 'summary' || ctx.host.outcome !== 'express_victory') return false;
    this.enterEndlessOverdrive(ctx.host, ctx.flight, ctx.modifiers);
    ctx.resumeFromSummary();
    soundEngine.setMusicDucked(false);
    soundEngine.playSfx('run_start');
    ctx.vfx.spawnShockwave(ctx.flight.x, ctx.flight.y, 56, BEIJING_PALETTE.vermilionLight, 4, 0.6);
    return true;
  }

  onFinishEarly(host: ModeSimulationHost): void {
    if (host.outcome === 'in_progress') host.outcome = 'manual_finish';
  }

  onClockExpired(host: ModeSimulationHost, flight: FlightState, events: WorldEvent[]): void {
    host.outcome = 'clock_expired';
    events.push({ kind: 'run_end', x: flight.x, y: flight.y, text: '航时耗尽' });
  }

  getActTransitionBanner(): ActTransitionBanner | null { return this.actTransitionBanner; }
  getActiveContracts(): readonly ActiveContract[] { return this.contracts; }
  getDeliveriesToNextDraft(): number { return Math.max(0, 3 - this.deliveriesSinceDraft); }
  getExpressDifficultyId(): ExpressDifficultyId { return this.difficultyId; }
  getExpressPrecisionDeliveries(): number { return this.precisionDeliveries; }
  isEndlessOverdrive(): boolean { return this.endlessOverdrive; }
  canContinueEndless(outcome: RunOutcome): boolean { return outcome === 'express_victory'; }

  buildSummaryModel(data: FlightPostcardData): ModeSummaryModel {
    const isVictory = data.outcome === 'express_victory';
    const isManual = data.outcome === 'manual_finish';
    const isHull = data.outcome === 'hull_destroyed';

    const titleZh = isVictory
      ? '圆满凯旋 · 三幕十站全通'
      : isManual
        ? '航程结算'
        : isHull
          ? '机身损毁 · 航程中断'
          : '航时耗尽 · 航程结算';
    const subtitleZh = isVictory
      ? '可保存纪念明信片或开启无尽超频'
      : isHull
        ? `止步第 ${data.actReached} 幕（已完成 ${data.deliveries}/${EXPRESS_VICTORY_STOPS} 站）`
        : isManual
          ? undefined
          : `已完成 ${data.deliveries} 站`;
    const ribbon = isVictory
      ? { text: data.endlessOverdrive ? '圆满凯旋 · 无尽超频' : '圆满凯旋 · VICTORY', bg: '#D99B38', fg: '#171005' }
      : isManual
        ? { text: `主动结算 · 第 ${data.actReached} 幕`, bg: '#D99B38', fg: '#171005' }
        : isHull
          ? { text: `止步第 ${data.actReached} 幕 · 机身损毁`, bg: '#B83326', fg: '#FFF5E8' }
          : { text: `止步第 ${data.actReached} 幕 · 航时耗尽`, bg: '#3B4662', fg: '#F3E8D0' };

    const diffTag = this.difficulty.badgeZh;
    return {
      titleZh,
      subtitleZh,
      ribbonText: ribbon.text,
      ribbonBg: ribbon.bg,
      ribbonFg: ribbon.fg,
      heroVariant: isVictory ? 'victory' : isManual ? 'daily' : 'ended',
      crestKind: 'grade',
      crestText: data.grade,
      headlineLabelZh: '最终航程得分',
      headlineLabelEn: 'TOTAL SCORE · 总分',
      headlineValue: Math.round(data.score).toLocaleString(),
      badgeText: data.endlessOverdrive ? `${diffTag} · 无尽超频` : this.difficultyId !== 'standard' ? `${diffTag}难度` : undefined,
      badgeRarity: data.endlessOverdrive || this.difficultyId === 'apex' ? 'epic' : this.difficultyId === 'gale' ? 'rare' : undefined,
      canContinueEndless: isVictory,
      metrics: [
        { labelZh: '地标投递', labelEn: '投递 STOPS', value: String(data.deliveries), color: '#F5B82E' },
        { labelZh: '最高连击', labelEn: '最高连击 COMBO', value: `×${data.maxCombo}`, color: '#68E4CD' },
        { labelZh: '战机阶位 / 幕次', labelEn: '推进 ACT', value: `Lv.${data.aircraftRank} · Act ${data.actReached}${data.endlessOverdrive ? '+' : ''}`, color: '#FFB88C' },
        { labelZh: '里程 / 时长', labelEn: '里程 DISTANCE', value: `${data.distanceKm.toFixed(1)}km · ${formatDuration(data.durationSec)}`, color: '#D6CCBA' },
      ],
    };
  }

  private createCampaignHost(host: ModeSimulationHost): ExpressDirectorHost {
    const self = this;
    return {
      autoWeather: this.rules.autoWeather,
      difficulty: this.difficulty,
      nextRandom: () => host.nextRandom(),
      nextEntityId: () => host.nextEntityId(),
      nextContractId: () => self.contractSeq++,
      get contracts() { return self.contracts; },
      set contracts(v) { self.contracts = v; },
      get entities() { return host.entities; },
      get weather() { return host.weather; },
      get stage() { return host.stage; },
      set stage(v) { host.stage = v; },
      get outcome() { return host.outcome; },
      set outcome(v) { host.outcome = v; },
      get endlessOverdrive() { return self.endlessOverdrive; },
      get actTransitionBanner() { return self.actTransitionBanner; },
      set actTransitionBanner(v) { self.actTransitionBanner = v; },
      get score() { return host.score; },
      set score(v) { host.score = v; },
      get combo() { return host.combo; },
      set combo(v) { host.combo = v; },
      get maxCombo() { return host.maxCombo; },
      set maxCombo(v) { host.maxCombo = v; },
      get comboTimer() { return host.comboTimer; },
      set comboTimer(v) { host.comboTimer = v; },
      get feverActive() { return host.feverActive; },
      get deliveries() { return host.deliveries; },
      set deliveries(v) { host.deliveries = v; },
      get deliveriesSinceDraft() { return self.deliveriesSinceDraft; },
      set deliveriesSinceDraft(v) { self.deliveriesSinceDraft = v; },
      get deliveriesSinceShield() { return self.deliveriesSinceShield; },
      set deliveriesSinceShield(v) { self.deliveriesSinceShield = v; },
      get precisionDeliveries() { return self.precisionDeliveries; },
      set precisionDeliveries(v) { self.precisionDeliveries = v; },
      get centralAxisStreak() { return self.centralAxisStreak; },
      set centralAxisStreak(v) { self.centralAxisStreak = v; },
      get lastDeliveredLandmarkId() { return self.lastDeliveredLandmarkId; },
      set lastDeliveredLandmarkId(v) { self.lastDeliveredLandmarkId = v; },
      get clockSec() { return host.clockSec; },
      set clockSec(v) { host.clockSec = v; },
      getMaxComboCap: (mods) => host.getMaxComboCap(mods),
      getComboTimerMax: (mods) => host.getComboTimerMax(mods),
      pushBanner: (k, tz, te, sz, se, c, g) => host.pushBanner(k, tz, te, sz, se, c, g),
      triggerStunt: (id, f, m, evs) => host.triggerStunt(id, f, m, evs),
      triggerUpgradeDraft: (stacks, f, evs, minR) => {
        self.deliveriesSinceDraft = 0;
        host.triggerUpgradeDraft(stacks, f, evs, minR);
      },
    };
  }
}
