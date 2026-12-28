/**
 * Mode 2 Plugin: 全境寻珍 · 京城摸金撤离 (`expedition`).
 * Slim session coordinator delegating runtime handlers to `expeditionSessionRuntime.ts`
 * and projections to `expeditionSessionHelpers.ts` (strictly <= 500 lines).
 */

import { soundEngine } from '../../audio/soundEngine';
import type { TelegraphScheduleEntry } from '../../data/entities';
import { LOOT_BY_ID } from '../../data/expeditionLoot';
import { getUnlockedRelicSetIds } from '../../data/expeditionMeta';
import { AIRCRAFT_CARGO_SPECS, RAID_DIFFICULTY_BY_ID } from '../../data/expeditionZones';
import type {
  ActiveExtractionPoint, AircraftId, ExpeditionStashState, ExpeditionWorldTelemetry,
  ExtractionPointKind, FlightPostcardData, RaidDifficultyId, ResolvedAircraftBuild,
  RunStageInfo, TacticalGearId, UpgradeEffects, WorldCoord,
} from '../../types';
import { AiRivalSystem } from '../expedition/aiRivals';
import { CargoManager, type AddItemResult, type ExpeditionRunSettlement } from '../expedition/cargoGrid';
import { computeExpeditionRating } from '../expedition/rating';
import { ExpeditionCombatSystem } from '../expedition/combatSystem';
import { ExpeditionConsumableSystem } from '../expedition/consumableSystem';
import { ExpeditionContractTracker } from '../expedition/contractTracker';
import { CrateSystem } from '../expedition/crateSystem';
import { ExtractionSystem } from '../expedition/extractionSystem';
import { InteractableSystem } from '../expedition/interactables';
import { WorldEventSystem } from '../expedition/worldEvents';
import { ExpeditionWorldRules } from '../expedition/worldRules';
import type { FlightState, FlightStepEvents } from '../physics';
import { addStatusEffect } from '../statusEffects';
import type {
  ExpeditionActiveExtractionHud,
  ExpeditionHudState,
  ExpeditionRevealFeedback,
} from '../types';
import type { WorldEvent } from '../worldSpawner';
import {
  buildExpeditionMarkers, buildExpeditionSummaryModel, collectExpeditionLootItem, fmtYuan,
  preserveRedLootToGround, RED_DROP_PICKUP_COOLDOWN_SEC, resolveRaidMetaBundle, type RaidMetaBundle,
} from './expeditionSessionHelpers';
import {
  applyExpeditionConsumable, applyInteractableCompleted, applyWorldEventTransitions,
  checkExpeditionEnclaveVaults, emitLootRevealFeedback, stepExpeditionCombatAndRivals,
  stepExpeditionExtraction, stepExpeditionWeatherSchedule, type ExpeditionRuntimeContext,
} from './expeditionSessionRuntime';
import type {
  ExpeditionRaidConfig, ModeAction, ModeActionContext, ModeMarker, ModeRules,
  ModeSession, ModeSimulationHost, ModeSummaryModel,
} from './types';

const DRAWER_TIME_SCALE = 0;
const CARGO_OVERLOAD_EFFECT_ID = 'cargo_overload';
const EMP_SLOW_EFFECT_ID = 'searchlight_emp_slow';
const CBD_TUNNEL_EFFECT_ID = 'cbd_wind_tunnel_surge';

export class ExpeditionSession implements ModeSession {
  readonly mode = 'expedition' as const;
  readonly rules: ModeRules;
  readonly dailySeed: string | null;
  readonly aircraftId: AircraftId;
  readonly difficultyId: RaidDifficultyId;
  readonly equippedGear: TacticalGearId[];
  readonly entryCost: number;
  readonly gearCost: number;

  private readonly meta: RaidMetaBundle;
  private readonly resolvedBuild?: ResolvedAircraftBuild;

  cargo!: CargoManager;
  crates!: CrateSystem;
  rivals!: AiRivalSystem;
  combat!: ExpeditionCombatSystem;
  extraction!: ExtractionSystem;
  worldRules!: ExpeditionWorldRules;
  worldEvents!: WorldEventSystem;
  interactables!: InteractableSystem;
  consumables!: ExpeditionConsumableSystem;
  contracts!: ExpeditionContractTracker;

  private drawerOpen = false;
  private gearAppliedToFlight = false;
  private lastRevealed: ExpeditionRevealFeedback | null = null;
  private activeExtraction: ExpeditionActiveExtractionHud | null = null;
  private chasingHunterCount = 0;
  private rivalsDowned = 0;
  private cratesOpened = 0;
  private enclaveVaultsSpawned = 0;
  private handledEnclaveIds = new Set<string>();
  private availableKeycards: Record<string, number> = {};
  private consumedKeycards: string[] = [];
  private blackboxCrateId: string | null = null;
  private extractedViaKind: ExtractionPointKind | null = null;
  private jammerSlowRemainingSec = 0;
  private hullHitsTaken = 0;
  private settlement: ExpeditionRunSettlement | null = null;
  private readonly pendingSwapCoordRef: { current: WorldCoord | null } = { current: null };

  constructor(
    rules: ModeRules,
    dailySeed: string | null,
    aircraftId: AircraftId = 'swallow-kite',
    raidConfig?: ExpeditionRaidConfig,
    resolvedBuild?: ResolvedAircraftBuild,
    expeditionStash?: ExpeditionStashState
  ) {
    this.rules = rules;
    this.dailySeed = dailySeed;
    this.aircraftId = aircraftId;
    this.resolvedBuild = resolvedBuild;
    this.meta = resolveRaidMetaBundle(raidConfig, expeditionStash, resolvedBuild);
    this.difficultyId = this.meta.difficultyId;
    this.equippedGear = this.meta.equippedGear;
    this.entryCost = this.meta.entryCost;
    this.gearCost = this.meta.gearCost;
  }

  init(host: ModeSimulationHost, startCoord: WorldCoord, _mods: UpgradeEffects): void {
    const diff = RAID_DIFFICULTY_BY_ID[this.difficultyId];
    host.clockSec = diff.durationSec;

    const baseSpec = AIRCRAFT_CARGO_SPECS[this.aircraftId] ?? AIRCRAFT_CARGO_SPECS['swallow-kite'];
    const resolvedExp = this.resolvedBuild?.expedition;
    const spec = resolvedExp
      ? {
          ...baseSpec,
          cargoCols: resolvedExp.cargoCols, cargoRows: resolvedExp.cargoRows,
          safeCols: resolvedExp.safeCols, safeRows: resolvedExp.safeRows, maxWeight: resolvedExp.maxWeight,
        }
      : {
          ...baseSpec,
          cargoCols: baseSpec.cargoCols + this.meta.hideout.extraCargoCols,
          safeCols: Math.min(4, baseSpec.safeCols + this.meta.hideout.extraSafeCols),
          safeRows: Math.min(2, baseSpec.safeRows + this.meta.hideout.extraSafeRows),
          maxWeight: baseSpec.maxWeight + this.meta.hideout.extraWeightKg,
        };

    this.cargo = new CargoManager({
      spec,
      equippedGear: resolvedExp ? [] : this.equippedGear,
      lootMult: diff.lootMult,
      metaValueMult: this.meta.hideout.lootValueMult * this.meta.relicSets.lootValueMult,
      autoSafePurple: this.meta.hideout.autoSafePurple,
      hotDemandItemIds: this.meta.stash.hotDemandItemIds,
    });
    this.extraction = new ExtractionSystem(() => host.nextRandom());
    this.interactables = new InteractableSystem(this.difficultyId, this.extraction.getPoints(), () => host.nextRandom());
    this.crates = new CrateSystem(
      this.difficultyId, () => host.nextRandom(), this.extraction.getPoints(), this.meta.relicSets.highTierWeightBonus
    );
    this.worldRules = new ExpeditionWorldRules(startCoord);
    this.worldEvents = new WorldEventSystem(this.difficultyId);
    this.rivals = new AiRivalSystem(this.difficultyId, this.extraction.getPoints(), () => host.nextRandom(), startCoord);
    this.combat = new ExpeditionCombatSystem(this.aircraftId, this.meta.weaponId, this.meta.combatMods);
    this.consumables = new ExpeditionConsumableSystem(this.meta.consumables);
    this.contracts = new ExpeditionContractTracker(this.meta.stash, this.meta.activeContractIds);

    this.drawerOpen = false;
    this.gearAppliedToFlight = false;
    this.lastRevealed = null;
    this.activeExtraction = null;
    this.chasingHunterCount = 0;
    this.rivalsDowned = 0;
    this.cratesOpened = 0;
    this.enclaveVaultsSpawned = 0;
    this.handledEnclaveIds.clear();
    this.availableKeycards = { ...this.meta.startingKeycards };
    this.consumedKeycards = [];
    this.blackboxCrateId = null;
    this.extractedViaKind = null;
    this.jammerSlowRemainingSec = 0;
    this.hullHitsTaken = 0;
    this.settlement = null;
    host.stage = this.getStageInfo(host);
  }

  getTimeScaleOverride(): number { return this.drawerOpen ? DRAWER_TIME_SCALE : 1.0; }
  getLightningDamageReduction(): number { return this.meta.lightningDamageReduction; }

  update(
    dt: number,
    host: ModeSimulationHost,
    flight: FlightState,
    flightEvents: FlightStepEvents,
    mods: UpgradeEffects,
    _collectedStacks: ReadonlyMap<string, number>,
    events: WorldEvent[]
  ): void {
    if (!this.gearAppliedToFlight) {
      this.gearAppliedToFlight = true;
      if (!this.resolvedBuild && this.meta.extraHull > 0) {
        const expectedMax = flight.effectiveStats.maxHull + Math.max(0, Math.round(mods.maxHullBonus)) + this.meta.extraHull;
        if (flight.maxHull < expectedMax) {
          const delta = expectedMax - flight.maxHull;
          flight.maxHull = expectedMax;
          flight.hull = Math.min(flight.maxHull, flight.hull + delta);
        }
      }
    }

    if (this.drawerOpen) {
      flight.timeScale = 0;
      return;
    }

    const simStep = dt * flight.timeScale;
    const rt = this.buildRuntimeContext();
    this.jammerSlowRemainingSec = Math.max(0, this.jammerSlowRemainingSec - simStep);
    this.consumables.update(simStep);
    stepExpeditionWeatherSchedule(this.difficultyId, this.rules.autoWeather, host, flight, events);
    this.enclaveVaultsSpawned += checkExpeditionEnclaveVaults(
      this.handledEnclaveIds, this.crates, this.difficultyId, host, events
    );

    const preCargo = this.cargo.getCargoSummary();
    if (preCargo.isOverloaded) {
      addStatusEffect(flight.activeEffects, {
        id: CARGO_OVERLOAD_EFFECT_ID, kind: 'speed_mult', polarity: 'negative',
        magnitude: -0.08 * this.meta.overloadPenaltyMult, durationSec: 0.2,
      });
    }

    // 1. Dynamic World Events
    const evRes = this.worldEvents.update({
      flight, raidElapsedSec: host.durationSec,
      interactables: this.interactables.getInteractables(), rng: () => host.nextRandom(),
    }, simStep);
    applyWorldEventTransitions(evRes, rt, host, events);
    this.extraction.setLockdownDistrict(evRes.lockdownDistrictId);

    // 2. District Rules, Searchlights, CBD Wind Shear & Heat
    const wr = this.worldRules.update({
      flight, raidElapsedSec: host.durationSec,
      heatRateMult: this.meta.heatRateMult, stealthMult: this.meta.combatMods.stealthMult,
      contrabandHeatPerSec: preCargo.contrabandHeatPerSec, lockdownDistrictId: evRes.lockdownDistrictId,
    }, simStep);
    if (wr.enteredNewDistrict && wr.enteredNewDistrict.id !== 'outer_suburbs') {
      host.pushBanner('phase', wr.enteredNewDistrict.nameZh, wr.enteredNewDistrict.traitLabelZh, wr.enteredNewDistrict.traitDescZh, '', wr.enteredNewDistrict.accentColor);
    }
    if (wr.waterCoolBoostBonus > 0) flight.boost = Math.min(flight.boostMax, flight.boost + wr.waterCoolBoostBonus);
    if (wr.cbdTunnelBoost) {
      addStatusEffect(flight.activeEffects, { id: CBD_TUNNEL_EFFECT_ID, kind: 'speed_mult', polarity: 'positive', magnitude: 0.14, durationSec: 0.25 });
    }
    if (wr.windShearDelta) { flight.x += wr.windShearDelta.dx; flight.y += wr.windShearDelta.dy; }
    if (wr.searchlightTriggered) {
      addStatusEffect(flight.activeEffects, { id: EMP_SLOW_EFFECT_ID, kind: 'speed_mult', polarity: 'negative', magnitude: -0.24, durationSec: 2.2 });
      host.pushBanner('warning', '防空探照锁定', '热度骤升', '贴地低飞或掠过筒子河可脱锁', '', '#FF4655');
      events.push({ kind: 'vfx', x: flight.x, y: flight.y, soundEvent: 'extract_alarm', text: '探照防空锁定', color: '#FF4655', trauma: 0.3 });
    }

    // 3. Tactical World Interactables (player progress stays 1.0x during self time-slow)
    const playerStep = dt;
    const intRes = this.interactables.update({
      flight, availableKeycards: this.availableKeycards, vipUnlockedVaultId: evRes.vipUnlockedVaultId,
    }, playerStep);
    if (intRes.breachNoiseDelta > 0 && intRes.breachNoiseCoord) {
      this.worldRules.emitNoise(intRes.breachNoiseCoord, intRes.breachNoiseDelta, 'vault_breach', this.meta.heatRateMult);
    }
    if (intRes.relayHeatReduction > 0) this.worldRules.reduceHeat(intRes.relayHeatReduction);
    for (const done of intRes.completed) applyInteractableCompleted(done, rt, host, flight, events);

    // 4. Crates & Dropped Bags (crate scanning stays 1.0x during self time-slow)
    const scanTimeComp = 1 / Math.max(0.2, flight.timeScale);
    const scanMult = this.meta.scanSpeedMult * wr.districtScanSpeedMult * (this.jammerSlowRemainingSec > 0 ? 0.55 : 1.0) * scanTimeComp;
    const crateRes = this.crates.update(flight, simStep, scanMult);
    if (crateRes.scanPulse) {
      events.push({ kind: 'vfx', x: flight.x, y: flight.y, soundEvent: 'loot_scan', scoreDelta: Math.round(crateRes.scanPulseProgress01 * 100) });
    }
    for (const rev of crateRes.revealedItems) {
      const added = collectExpeditionLootItem(this.cargo, this.crates, this.availableKeycards, this.pendingSwapCoordRef, rev.item, rev.crate.coord);
      if (added.status === 'placed') this.crates.markSlotTaken(rev.crate.id, rev.slotIndex);
      this.lastRevealed = emitLootRevealFeedback(rev.item, added, rev.crate.coord, this.cargo.lootMult, host, events);
    }
    this.cratesOpened += crateRes.crateDepleted.length;
    if (this.blackboxCrateId && crateRes.crateDepleted.some((c) => c.id === this.blackboxCrateId)) {
      this.worldEvents.notifyObjectiveClaimed('blackbox');
      this.blackboxCrateId = null;
    }
    for (const picked of crateRes.pickedUpBags) {
      for (const item of picked.items) {
        const added = collectExpeditionLootItem(this.cargo, this.crates, this.availableKeycards, this.pendingSwapCoordRef, item, picked.bag.coord);
        this.lastRevealed = emitLootRevealFeedback(item, added, picked.bag.coord, this.cargo.lootMult, host, events);
      }
    }

    // 5. Tactical AI Rivals & Aerial Combat (enemies/bullets slow with simStep; player weapon runs at playerStep)
    const combatStep = stepExpeditionCombatAndRivals(simStep, playerStep, rt, wr.combatMods, host, flight, flightEvents, events);
    this.chasingHunterCount = combatStep.chasingHunterCount;

    // 6. Asymmetric Extraction (player hover extraction stays 1.0x during self time-slow)
    const extStep = stepExpeditionExtraction(simStep, playerStep, rt, host, flight, events);
    this.activeExtraction = extStep.activeExtraction;

    host.score = this.cargo.getCargoSummary().totalValue;
    host.deliveries = this.cratesOpened;
    host.stage = this.getStageInfo(host);
    if (extStep.extractedPoint) this.completeExtraction(host, flight, extStep.extractedPoint, events);
  }

  onAction(action: ModeAction, ctx: ModeActionContext): boolean {
    if (action.type === 'expedition_fire') { this.combat.setFiring(action.active); return true; }
    if (action.type === 'expedition_flare') {
      const res = this.combat.triggerFlare(ctx.flight, this.rivals);
      if (!res.triggered) return false;
      const { x, y } = ctx.flight;
      soundEngine.playSfx(res.perfect ? 'shield_break' : 'boost');
      ctx.camera.addTrauma(res.perfect ? 0.36 : 0.16);
      ctx.vfx.spawnShockwave(x, y, res.perfect ? 120 : 86, res.perfect ? '#FFE48F' : '#38E8F5', res.perfect ? 4.2 : 3.2, 0.52, 'mach');
      ctx.vfx.spawnShockwave(x, y, res.perfect ? 72 : 52, '#FF9A4A', 2.8, 0.36, 'ring');
      ctx.vfx.spawnBurst(x, y, res.perfect ? 'gold' : 'cyan', res.perfect ? 34 : 24, 48);
      if (res.perfect) {
        this.worldRules.reduceHeat(12);
        ctx.vfx.spawnPopup(x, y - 24, '完美反制 · 破防!', '#FFE48F', 1.25, res.deflectedMissiles > 0 ? `偏转导弹 ×${res.deflectedMissiles}` : '降温并回能');
        ctx.host.pushBanner('stunt', '完美反制 · 敌机破防', '反制成功', '目标受伤 +50% · 武器降温并回能', '', '#F5B82E');
      } else if (res.deflectedMissiles > 0) {
        ctx.vfx.spawnPopup(x, y - 20, `反制偏转 ×${res.deflectedMissiles}`, '#5DE8D6', 1.1, '敌方导弹已诱偏');
      } else {
        ctx.vfx.spawnPopup(x, y - 18, '干扰弹释放', '#5DE8D6', 1.0, '2.2s 导弹偏转屏障');
      }
      return true;
    }
    if (action.type === 'expedition_use_consumable') return applyExpeditionConsumable(action.slotIndex, this.buildRuntimeContext(), ctx);
    if (action.type === 'expedition_jettison_contraband') {
      const droppedIds: string[] = [];
      if (action.instanceId) {
        const d = this.cargo.dropItem(action.instanceId);
        if (d) droppedIds.push(d.id);
      } else {
        for (const p of this.cargo.getCargoSummary().bayPlacements) {
          if (LOOT_BY_ID[p.itemId]?.itemKind === 'contraband') { const d = this.cargo.dropItem(p.instanceId); if (d) droppedIds.push(d.id); }
        }
      }
      if (droppedIds.length === 0) return false;
      this.crates.spawnDroppedBag({ x: ctx.flight.x, y: ctx.flight.y }, droppedIds, '抛弃违禁品');
      ctx.host.score = this.cargo.getCargoSummary().totalValue;
      return true;
    }
    if (action.type === 'cargo_toggle_drawer') {
      this.drawerOpen = action.open !== undefined ? action.open : !this.drawerOpen;
      ctx.flight.timeScale = this.drawerOpen ? 0 : 1.0;
      return true;
    }
    if (action.type === 'cargo_accept_swap') {
      const res = this.cargo.acceptQuickSwap();
      if (!res) return false;
      this.pendingSwapCoordRef.current = null;
      if (res.evicted.length > 0) {
        this.crates.spawnDroppedBag(
          { x: ctx.flight.x, y: ctx.flight.y },
          res.evicted.map((e) => e.itemId),
          '替换遗落',
          undefined,
          { pickupCooldownSec: RED_DROP_PICKUP_COOLDOWN_SEC }
        );
      }
      ctx.host.score = this.cargo.getCargoSummary().totalValue;
      return true;
    }
    if (action.type === 'cargo_dismiss_swap') {
      const dismissed = this.cargo.getPendingQuickSwap();
      const dropCoord = this.pendingSwapCoordRef.current ?? { x: ctx.flight.x, y: ctx.flight.y };
      this.cargo.dismissQuickSwap();
      this.pendingSwapCoordRef.current = null;
      if (dismissed) preserveRedLootToGround(this.crates, dismissed.incomingItem, dropCoord, '大红暂落');
      return true;
    }
    if (action.type === 'cargo_move_to_safe') return this.cargo.moveToSafe(action.instanceId);
    if (action.type === 'cargo_move_to_bay') return this.cargo.moveToBay(action.instanceId);
    if (action.type === 'cargo_drop_item') {
      const prevSwap = this.cargo.getPendingQuickSwap();
      const dropped = this.cargo.dropItem(action.instanceId);
      if (!dropped) return false;
      if (prevSwap && !this.cargo.getPendingQuickSwap()) {
        preserveRedLootToGround(this.crates, prevSwap.incomingItem, this.pendingSwapCoordRef.current ?? { x: ctx.flight.x, y: ctx.flight.y }, '大红暂落');
        this.pendingSwapCoordRef.current = null;
      }
      this.crates.spawnDroppedBag({ x: ctx.flight.x, y: ctx.flight.y }, [dropped.id], '主动丢弃', undefined, { pickupCooldownSec: RED_DROP_PICKUP_COOLDOWN_SEC });
      ctx.host.score = this.cargo.getCargoSummary().totalValue;
      return true;
    }
    return false;
  }

  getStageInfo(_host: ModeSimulationHost): RunStageInfo {
    const diff = RAID_DIFFICULTY_BY_ID[this.difficultyId];
    return {
      act: 1, titleZh: diff.nameZh, titleEn: diff.nameZh,
      subtitleZh: `货舱估值 ${fmtYuan(this.cargo?.getCargoSummary().totalValue ?? 0)}`,
      mechanicTagZh: diff.badgeZh, stageStopsDone: this.cratesOpened, stageStopsTarget: 0,
      totalStopsDone: this.cratesOpened, victoryTargetStops: null, endlessOverdrive: false,
      threatLevel: diff.threatMult, accentColor: diff.accentColor,
    };
  }

  getTelegraphSchedule(): readonly TelegraphScheduleEntry[] {
    const scale = Math.max(0.45, RAID_DIFFICULTY_BY_ID[this.difficultyId].stormIntensity + 0.35);
    return this.rules.spawnProfile.telegraphs.map((entry) => ({
      ...entry, intervalSec: Math.max(4, Math.round((entry.intervalSec / scale) * 10) / 10),
    }));
  }

  getPrimaryNavTarget(coord: WorldCoord): WorldCoord | null {
    const ev = this.worldEvents.getActiveEvent();
    if (ev && ev.phase === 'active') return ev.coord;
    const summary = this.cargo?.getCargoSummary();
    if (summary && (summary.hasAnyRedItem || summary.hasContraband || summary.bayUsedCells >= summary.bayTotalCells * 0.7)) {
      return this.extraction.getNearestPoint(coord, summary.totalWeight)?.coord ?? null;
    }
    let best: WorldCoord | null = null;
    let bestSq = Infinity;
    for (const c of this.crates.getCrates()) {
      if (c.depleted) continue;
      const dSq = (c.coord.x - coord.x) ** 2 + (c.coord.y - coord.y) ** 2;
      if (dSq < bestSq) { bestSq = dSq; best = c.coord; }
    }
    return best ?? this.extraction.getNearestPoint(coord, summary?.totalWeight ?? 0)?.coord ?? null;
  }

  getMarkers(playerCoord: WorldCoord): ModeMarker[] {
    return buildExpeditionMarkers(
      this.extraction, this.interactables.getInteractables(),
      this.worldEvents.getActiveEvent(), this.cargo.getCargoSummary().totalWeight, playerCoord
    );
  }

  getExpeditionBeacons(): [] { return []; }
  getVaultStats() { return { claimed: this.cratesOpened, streak: this.rivalsDowned, outerClaimed: this.enclaveVaultsSpawned }; }
  getExpeditionSettlement(): ExpeditionRunSettlement | null { return this.settlement; }

  getWorldTelemetry(): ExpeditionWorldTelemetry {
    return {
      districtsVisited: this.worldRules.getVisitedDistricts(),
      vaultsBreached: this.interactables.getVaultsBreached(),
      relaysHacked: this.interactables.getRelaysHacked(),
      eventsCompleted: this.worldEvents.getCompletedCount(),
      extractedViaKind: this.extractedViaKind,
    };
  }

  getExpeditionState(playerCoord: WorldCoord): ExpeditionHudState {
    const diff = RAID_DIFFICULTY_BY_ID[this.difficultyId];
    const dist = this.worldRules.getCurrentDistrict();
    const cargo = this.cargo.getCargoSummary();
    const telemetry = this.getWorldTelemetry();
    const combatStats = this.combat.getStats();
    const revealRadius = Math.max(
      this.meta.revealRedRadiusPx, this.interactables.getRelayRevealRadiusPx(), this.consumables.getScanPulseRadius()
    );

    return {
      difficultyId: this.difficultyId, difficultyNameZh: diff.nameZh,
      equippedGear: [...this.equippedGear], entryCost: this.entryCost, gearCost: this.gearCost,
      cargo, drawerOpen: this.drawerOpen, scanState: this.crates.getScanState(),
      lastRevealed: this.lastRevealed ? { ...this.lastRevealed } : null,
      bountyActive: this.rivals.isBountyActive(),
      bountyDelayRemaining: Math.round(this.rivals.getBountyDelayRemaining() * 10) / 10,
      chasingHunterCount: this.chasingHunterCount,
      activeExtraction: this.activeExtraction ? { ...this.activeExtraction } : null,
      crates: this.crates.getCrates(), droppedBags: this.crates.getDroppedBags(),
      extractionPoints: this.extraction.getPoints(), rivals: this.rivals.getRivals(),
      redSignalCrateIds: revealRadius > 0 ? this.crates.findRedSignals(playerCoord, revealRadius).map((c) => c.id) : [],
      rivalsDowned: this.rivalsDowned, cratesOpened: this.cratesOpened, enclaveVaultsSpawned: this.enclaveVaultsSpawned,
      settlement: this.settlement,
      currentDistrictId: dist.id, districtNameZh: dist.nameZh, districtTraitZh: dist.traitLabelZh, districtAccentColor: dist.accentColor,
      heat: this.worldRules.getHeatState(), activeEvent: this.worldEvents.getActiveEvent(),
      interactables: this.interactables.getInteractables(), searchlights: this.worldRules.getSearchlights(),
      relayRevealRemainingSec: this.interactables.getRelayRevealRemainingSec(), worldTelemetry: telemetry,
      combat: this.combat.getHudState(), projectiles: this.combat.getProjectiles(),
      telegraphs: this.combat.getTelegraphs(), flares: this.combat.getFlares(), combatStats,
      consumables: this.consumables.getSlots(), keycards: { ...this.availableKeycards },
      activeContracts: this.contracts.getHudProgress({ cargo, worldTelemetry: telemetry, combatStats, hullHitsTaken: this.hullHitsTaken }),
      hotDemandItemIds: this.meta.stash.hotDemandItemIds,
    };
  }

  onFinishEarly(host: ModeSimulationHost): void { host.outcome = 'manual_finish'; this.finalizeSettlement(false, host); }
  onHullDestroyed(host: ModeSimulationHost): void { this.finalizeSettlement(false, host); }
  onClockExpired(host: ModeSimulationHost, flight: FlightState, events: WorldEvent[]): void {
    host.outcome = 'clock_expired';
    this.finalizeSettlement(false, host);
    events.push({ kind: 'run_end', x: flight.x, y: flight.y, text: '航时耗尽 · 撤离失败', color: '#FF4655' });
  }

  buildSummaryModel(data: FlightPostcardData): ModeSummaryModel {
    const extracted = data.outcome === 'expedition_complete';
    const s = this.settlement ?? this.cargo?.buildRunSettlement(
      extracted, this.difficultyId, this.equippedGear, this.entryCost, this.gearCost,
      { weaponId: this.meta.weaponId, weaponCost: this.meta.weaponCost, consumableCost: this.meta.consumableCost }
    ) ?? {
      extracted, difficultyId: this.difficultyId, equippedGear: [...this.equippedGear],
      entryCost: this.entryCost, gearCost: this.gearCost, totalCost: this.entryCost + this.gearCost,
      keptItems: [], lostItems: [], safeKeptValue: 0, bayKeptValue: extracted ? data.score : 0,
      lostValue: 0, totalExtractedValue: extracted ? data.score : 0,
      netProfit: (extracted ? data.score : 0) - (this.entryCost + this.gearCost), redExtractedCount: 0,
    };
    return buildExpeditionSummaryModel(data, s, this.rivalsDowned);
  }

  debugSpawnLoot(itemId: string, host: ModeSimulationHost, flight: FlightState): AddItemResult | null {
    const def = LOOT_BY_ID[itemId];
    if (!def) return null;
    const res = this.cargo.addItem(def);
    if (res.status === 'full') this.crates.spawnDroppedBag({ x: flight.x, y: flight.y }, [def.id], '调试空投');
    host.score = this.cargo.getCargoSummary().totalValue;
    this.lastRevealed = emitLootRevealFeedback(def, res, { x: flight.x, y: flight.y }, this.cargo.lootMult, host, []);
    return res;
  }

  debugTriggerBounty(): void { this.rivals.forceTriggerBounty(); }

  debugCompleteExtract(host: ModeSimulationHost, flight: FlightState, events: WorldEvent[] = []): boolean {
    const pt = this.extraction.forceCompleteNearest({ x: flight.x, y: flight.y });
    if (!pt) return false;
    this.completeExtraction(host, flight, pt, events);
    return true;
  }

  private buildRuntimeContext(): ExpeditionRuntimeContext {
    return {
      difficultyId: this.difficultyId, rules: this.rules, heatRateMult: this.meta.heatRateMult,
      bountyDelaySec: this.meta.bountyDelaySec, hunterLockMult: this.meta.hunterLockMult,
      extractTimeMult: this.meta.relicSets.extractTimeMult,
      contrabandStabilityMult: this.meta.contrabandStabilityMult, cargo: this.cargo, crates: this.crates,
      rivals: this.rivals, combat: this.combat, extraction: this.extraction, worldRules: this.worldRules,
      worldEvents: this.worldEvents, interactables: this.interactables, consumables: this.consumables,
      availableKeycards: this.availableKeycards,
      consumeKeycard: (id) => this.consumeKeycard(id),
      setBlackboxCrateId: (id) => { this.blackboxCrateId = id; },
      recordHullHit: () => { this.hullHitsTaken += 1; },
      recordRivalDowned: () => { this.rivalsDowned += 1; },
      setJammerSlow: (sec) => { this.jammerSlowRemainingSec = Math.max(this.jammerSlowRemainingSec, sec); },
    };
  }

  private consumeKeycard(keycardId: string): void {
    if ((this.availableKeycards[keycardId] ?? 0) > 0) {
      this.availableKeycards[keycardId] -= 1;
      if (this.availableKeycards[keycardId] <= 0) delete this.availableKeycards[keycardId];
      this.consumedKeycards.push(keycardId);
    }
  }

  private completeExtraction(host: ModeSimulationHost, flight: FlightState, point: ActiveExtractionPoint, events: WorldEvent[]): void {
    this.drawerOpen = false;
    flight.timeScale = 1.0;
    this.extractedViaKind = point.kind;
    host.outcome = 'expedition_complete';
    this.finalizeSettlement(true, host);
    events.push({
      kind: 'extract_complete', x: point.coord.x, y: point.coord.y, soundEvent: 'extract_success',
      text: `成功撤离 · ${point.nameZh}`, subtext: `带出 ${fmtYuan(this.settlement?.totalExtractedValue ?? 0)}`,
      color: '#4CD98A', trauma: 0.35,
      vfxEvent: { kind: 'extract_beam_burst', x: point.coord.x, y: point.coord.y, color: '#4CD98A', radius: 110, intensity: 1.5 },
    });
  }

  private finalizeSettlement(extracted: boolean, host: ModeSimulationHost): void {
    this.drawerOpen = false;
    const base = this.cargo.buildRunSettlement(
      extracted, this.difficultyId, this.equippedGear, this.entryCost, this.gearCost,
      { weaponId: this.meta.weaponId, weaponCost: this.meta.weaponCost, consumableCost: this.meta.consumableCost }
    );
    const museumAfter = { ...this.meta.stash.museum };
    for (const item of base.keptItems) {
      museumAfter[item.itemId] = {
        itemId: item.itemId, firstExtractedAt: '', extractedCount: (museumAfter[item.itemId]?.extractedCount ?? 0) + 1,
        highestValue: Math.max(museumAfter[item.itemId]?.highestValue ?? 0, item.value),
      };
    }
    const telemetry = this.getWorldTelemetry();
    const unlockedSetsAfter = getUnlockedRelicSetIds({ museum: museumAfter }).length;
    const delta = this.contracts.evaluateSettlement(
      base, telemetry, this.combat.getStats(), this.hullHitsTaken, unlockedSetsAfter
    );
    const rating = extracted
      ? computeExpeditionRating({
          difficultyId: this.difficultyId,
          totalExtractedValue: base.totalExtractedValue,
          netProfit: base.netProfit,
          keptItems: base.keptItems,
          redExtractedCount: base.redExtractedCount,
          contrabandExtractedCount: base.contrabandExtractedCount ?? 0,
          completedContractsCount: delta.newlyReachedIds.length,
          rivalsDowned: this.rivalsDowned,
          vaultsBreached: telemetry.vaultsBreached,
          eventsCompleted: telemetry.eventsCompleted,
          hullHitsTaken: this.hullHitsTaken,
          clockRemainingSec: host.clockSec ?? 0,
        })
      : undefined;
    this.settlement = {
      ...base,
      completedContractIds: delta.newlyReachedIds,
      contractProgressUpdates: delta.updatedProgress,
      consumedKeycards: [...this.consumedKeycards],
      ...(rating ? { rating } : {}),
    };
    host.score = this.settlement.totalExtractedValue;
  }
}
