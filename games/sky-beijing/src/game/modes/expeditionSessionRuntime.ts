/**
 * Runtime event, interactable, combat-damage, consumable, and reveal handlers
 * extracted from `ExpeditionSession` so every mode file stays well under 550 lines.
 */

import { getDistrictAt } from '../../data/expeditionDistricts';
import { CRATE_BY_TIER, RAID_DIFFICULTY_BY_ID } from '../../data/expeditionZones';
import {
  LOOT_RARITY_META,
  type CargoContainerKind,
  type LootItemDef,
  type RaidDifficultyId,
  type WorldCoord,
} from '../../types';
import type { AiRivalSystem } from '../expedition/aiRivals';
import type { AddItemResult, CargoManager } from '../expedition/cargoGrid';
import type { ExpeditionCombatSystem } from '../expedition/combatSystem';
import type { ExpeditionConsumableSystem } from '../expedition/consumableSystem';
import type { CrateSystem } from '../expedition/crateSystem';
import { ExtractionSystem, FLARE_EXTRACT_NOISE } from '../expedition/extractionSystem';
import type { InteractableSystem } from '../expedition/interactables';
import type { WorldEventSystem } from '../expedition/worldEvents';
import type { ExpeditionWorldRules } from '../expedition/worldRules';
import type { FlightState, FlightStepEvents } from '../physics';
import { shiftWeatherPhase } from '../runArc';
import type { ExpeditionActiveExtractionHud, ExpeditionRevealFeedback } from '../types';
import type { WorldEvent } from '../worldSpawner';
import { fmtYuan } from './expeditionSessionHelpers';
import type { ModeActionContext, ModeRules, ModeSimulationHost } from './types';

export interface ExpeditionRuntimeContext {
  difficultyId: RaidDifficultyId;
  rules: ModeRules;
  heatRateMult: number;
  bountyDelaySec: number;
  hunterLockMult: number;
  extractTimeMult: number;
  contrabandStabilityMult: number;
  cargo: CargoManager;
  crates: CrateSystem;
  rivals: AiRivalSystem;
  combat: ExpeditionCombatSystem;
  extraction: ExtractionSystem;
  worldRules: ExpeditionWorldRules;
  worldEvents: WorldEventSystem;
  interactables: InteractableSystem;
  consumables: ExpeditionConsumableSystem;
  availableKeycards: Record<string, number>;
  consumeKeycard: (keycardId: string) => void;
  setBlackboxCrateId: (id: string | null) => void;
  recordHullHit: () => void;
  recordRivalDowned: () => void;
  setJammerSlow: (sec: number) => void;
}

export function applyExpeditionConsumable(
  slotIndex: 0 | 1,
  rt: ExpeditionRuntimeContext,
  ctx: ModeActionContext
): boolean {
  const eff = rt.consumables.useSlot(slotIndex);
  if (!eff) return false;
  if (eff.healHull > 0) ctx.flight.hull = Math.min(ctx.flight.maxHull, ctx.flight.hull + eff.healHull);
  if (eff.boostAdd > 0) ctx.flight.boost = Math.min(ctx.flight.boostMax, ctx.flight.boost + eff.boostAdd);
  if (eff.clearHeatAmount > 0) rt.worldRules.reduceHeat(eff.clearHeatAmount);
  if (eff.refillFlares) rt.combat.addBonusFlareCharge(1);
  if (eff.breakLocks) rt.combat.triggerFlare(ctx.flight, rt.rivals);
  if (eff.jamDurationSec > 0) rt.worldRules.applySignalJam(eff.jamDurationSec);
  if (eff.scanPulseDurationSec > 0) rt.interactables.grantRadarReveal(eff.scanPulseDurationSec);
  if (eff.spawnEmergencyExtract) {
    rt.extraction.spawnTemporaryFlarePad({ x: ctx.flight.x, y: ctx.flight.y }, '信标紧急撤离点', true);
    rt.rivals.spawnEventSquad({ x: ctx.flight.x, y: ctx.flight.y }, ['interceptor'], () => ctx.host.nextRandom());
  }
  if (eff.noiseBurst > 0) {
    rt.worldRules.emitNoise({ x: ctx.flight.x, y: ctx.flight.y }, eff.noiseBurst, 'flare_extract', rt.heatRateMult);
  }
  ctx.host.pushBanner('skill', `已启用 · ${eff.nameZh}`, '战术消耗品', '', '', eff.accentColor);
  return true;
}

export function applyWorldEventTransitions(
  res: ReturnType<WorldEventSystem['update']>,
  rt: ExpeditionRuntimeContext,
  host: ModeSimulationHost,
  events: WorldEvent[]
): void {
  if (res.startedPreview) {
    host.pushBanner('objective', `事件预警 · ${res.startedPreview.titleZh}`, '动态事件', res.startedPreview.subtitleZh, '', res.startedPreview.accentColor);
  }
  if (res.activatedEvent) {
    host.pushBanner('warning', res.activatedEvent.titleZh, '事件激活', res.activatedEvent.subtitleZh, '', res.activatedEvent.accentColor);
    if (res.activatedEvent.kind === 'supply_convoy') {
      rt.rivals.spawnEventSquad(res.activatedEvent.coord, ['gunship'], () => host.nextRandom());
    } else if (res.activatedEvent.kind === 'blackbox_drop') {
      rt.rivals.spawnEventSquad(res.activatedEvent.coord, ['interceptor', 'scavenger'], () => host.nextRandom());
    }
  }
  if (res.spawnBlackboxAt) {
    const crate = rt.crates.spawnHighValueCrate(
      res.spawnBlackboxAt.coord,
      getDistrictAt(res.spawnBlackboxAt.coord).id,
      res.spawnBlackboxAt.landmarkId,
      () => host.nextRandom()
    );
    rt.setBlackboxCrateId(crate.id);
  }
  if (res.spawnConvoyLootAt) {
    rt.crates.spawnDroppedBag(res.spawnConvoyLootAt.coord, res.spawnConvoyLootAt.itemIds, '装甲补给队战利品');
    rt.worldRules.emitNoise(res.spawnConvoyLootAt.coord, 25, 'convoy_hijack', rt.heatRateMult);
    host.pushBanner('vault', '补给编队已劫掠', '战利品掉落', '掉落高阶大金大红补给包', '', '#F5B82E');
    events.push({
      kind: 'loot_reveal', x: res.spawnConvoyLootAt.coord.x, y: res.spawnConvoyLootAt.coord.y,
      soundEvent: 'loot_gold', text: '劫掠补给编队', color: '#F5B82E', trauma: 0.35,
    });
  }
  if (res.spawnLockdownEmergencyPad) {
    rt.extraction.spawnTemporaryFlarePad(res.spawnLockdownEmergencyPad.coord, '封锁应急撤离点', false);
  }
}

export function applyInteractableCompleted(
  done: ReturnType<InteractableSystem['update']>['completed'][number],
  rt: ExpeditionRuntimeContext,
  host: ModeSimulationHost,
  flight: FlightState,
  events: WorldEvent[]
): void {
  const it = done.interactable;
  if (done.kind === 'radar_relay') {
    host.pushBanner('objective', `中继骇入 · ${it.nameZh}`, '广域透视', '30 秒透视 2800m 密库与敌机，热度下降', '', '#B86BFF');
  } else if (done.kind === 'locked_vault') {
    if (done.consumedKeycardId) rt.consumeKeycard(done.consumedKeycardId);
    rt.crates.spawnHighValueCrate({ x: it.coord.x + 28, y: it.coord.y + 18 }, it.districtId, undefined, () => host.nextRandom());
    rt.worldEvents.notifyObjectiveClaimed('vip_vault');
    host.pushBanner('vault', `金库开启 · ${it.nameZh}`, done.loudBreach ? '强破警报' : '静默开启', '绝密保险箱已刷新', '', '#F5B82E');
    events.push({ kind: 'loot_reveal', x: it.coord.x, y: it.coord.y, soundEvent: 'loot_gold', text: '金库解锁', color: '#F5B82E' });
  } else if (done.kind === 'repair_buoy') {
    flight.hull = Math.min(flight.maxHull, flight.hull + 1);
    flight.boost = Math.min(flight.boostMax, flight.boost + 60);
    host.pushBanner('shield', '补给浮标整备', '耐久恢复', '耐久 +1 · 喷射充能 +60', '', '#38E8D8');
  }
}

export function emitLootRevealFeedback(
  item: LootItemDef,
  added: AddItemResult,
  coord: WorldCoord,
  lootMult: number,
  host: ModeSimulationHost,
  events: WorldEvent[]
): ExpeditionRevealFeedback {
  const meta = LOOT_RARITY_META[item.rarity];
  const val = added.status === 'placed'
    ? added.placement.value
    : added.status === 'quick_swap'
      ? added.proposal.incomingValue
      : Math.round(item.baseValue * lootMult);
  const container: CargoContainerKind | 'swap' | 'full' =
    added.status === 'placed' ? added.container : added.status === 'quick_swap' ? 'swap' : 'full';
  const isRed = item.rarity === 'red';
  const isGold = item.rarity === 'gold';
  if (isRed || isGold) {
    host.pushBanner('vault', `${meta.labelZh} · ${item.nameZh}`, meta.labelZh, `${fmtYuan(val)}${container === 'safe' ? ' · 已入安全箱' : ''}`, '', meta.color);
  }
  events.push({
    kind: 'loot_reveal', x: coord.x, y: coord.y, scoreDelta: val, soundEvent: meta.soundId,
    text: `${meta.labelZh} · ${item.nameZh}`, subtext: fmtYuan(val), color: meta.color,
    hitstopSec: isRed ? 0.08 : isGold ? 0.04 : undefined,
    trauma: isRed ? 0.52 : isGold ? 0.28 : undefined,
    vfxEvent: isRed || isGold || item.rarity === 'purple'
      ? { kind: 'loot_reveal_burst', x: coord.x, y: coord.y, color: meta.color, radius: isRed ? 96 : isGold ? 68 : 50, intensity: isRed ? 1.6 : isGold ? 1.2 : 0.9 }
      : undefined,
  });
  return { itemId: item.id, nameZh: item.nameZh, rarity: item.rarity, value: val, container, revealedAtSec: host.durationSec };
}

export function applyExpeditionCombatDamage(
  sourceZh: string,
  damage: number,
  rt: ExpeditionRuntimeContext,
  host: ModeSimulationHost,
  flight: FlightState,
  events: WorldEvent[]
): void {
  flight.invulnTimer = 1.45;
  flight.damageBlinkTimer = flight.shields > 0 ? 0.7 : 1.45;
  if (flight.shields > 0) {
    flight.shields -= 1;
    host.pushBanner('shield', '玉盾抵挡火力', '护盾', `格挡 ${sourceZh} 攻击`, '', '#68E4CD');
    events.push({ kind: 'shield_block', x: flight.x, y: flight.y, text: '玉盾抵挡', color: '#68E4CD', soundEvent: 'shield_break', trauma: 0.26 });
    return;
  }
  rt.recordHullHit();
  host.hullHitsTaken += 1;
  const contraRes = rt.cargo.damageContrabandOnHit(rt.contrabandStabilityMult);
  const totalDmg = damage + contraRes.totalExplodeDamage;
  flight.hull = Math.max(0, flight.hull - totalDmg);
  const dropped = rt.cargo.dropRandomBayItem(() => host.nextRandom());
  if (dropped) rt.crates.spawnDroppedBag({ x: flight.x, y: flight.y }, [dropped.item.id], '受击遗落');
  const explodeNote = contraRes.destroyedItems.length > 0 ? ' · 违禁品失稳引爆' : '';
  events.push({
    kind: 'damage', x: flight.x, y: flight.y,
    text: dropped ? `${sourceZh}命中 · 掉落${dropped.item.nameZh}${explodeNote}` : `${sourceZh}命中 耐久 -${totalDmg}${explodeNote}`,
    color: '#FF4655', soundEvent: 'damage', hitstopSec: 0.055, trauma: 0.56,
    vfxEvent: { kind: 'hull_hit', x: flight.x, y: flight.y, color: '#FF4655', intensity: 1.1 },
  });
}

export function checkExpeditionEnclaveVaults(
  handledEnclaveIds: Set<string>,
  crates: CrateSystem,
  difficultyId: RaidDifficultyId,
  host: ModeSimulationHost,
  events: WorldEvent[]
): number {
  let spawned = 0;
  for (const ev of events) {
    if (ev.kind !== 'enclave_discover' || !ev.enclaveId || handledEnclaveIds.has(ev.enclaveId)) continue;
    handledEnclaveIds.add(ev.enclaveId);
    if (crates.spawnEnclaveVault(ev.enclaveId, () => host.nextRandom(), difficultyId)) {
      spawned += 1;
      const def = CRATE_BY_TIER.enclave_vault;
      host.pushBanner('enclave', def.nameZh, '孤岛金库', '东南孤岛绝密金库已刷新', '', def.accentColor);
    }
  }
  return spawned;
}

export function stepExpeditionWeatherSchedule(
  difficultyId: RaidDifficultyId,
  autoWeather: boolean,
  host: ModeSimulationHost,
  flight: FlightState,
  events: WorldEvent[]
): void {
  const scale = 1.25 - RAID_DIFFICULTY_BY_ID[difficultyId].stormIntensity * 0.5;
  const pos = { x: flight.x, y: flight.y };
  if (host.durationSec >= 115 * scale && host.weather.nextPhase !== 'storm') shiftWeatherPhase(autoWeather, host.weather, 'storm', pos, events);
  else if (host.durationSec >= 75 * scale && host.durationSec < 115 * scale && host.weather.nextPhase !== 'snow') shiftWeatherPhase(autoWeather, host.weather, 'snow', pos, events);
  else if (host.durationSec >= 35 * scale && host.durationSec < 75 * scale && host.weather.nextPhase !== 'sunset') shiftWeatherPhase(autoWeather, host.weather, 'sunset', pos, events);
}

export function stepExpeditionCombatAndRivals(
  simStep: number,
  playerStep: number,
  rt: ExpeditionRuntimeContext,
  combatMods: import('../../types').DistrictCombatMods,
  host: ModeSimulationHost,
  flight: FlightState,
  flightEvents: FlightStepEvents,
  events: WorldEvent[]
): { chasingHunterCount: number } {
  const cargoNow = rt.cargo.getCargoSummary();
  const heatNow = rt.worldRules.getHeatState();
  const aiRes = rt.rivals.update({
    flight, crateSystem: rt.crates, extractionPoints: rt.extraction.getPoints(),
    playerHasUnsafedRed: cargoNow.hasBayRedItem && !rt.consumables.isJammerActive(),
    playerCargoValue: cargoNow.totalValue, bountyDelaySec: rt.bountyDelaySec,
    hunterLockMult: rt.hunterLockMult, playerSignatureMult: heatNow.signature01 / 0.5,
    heatTier: heatNow.tier, lastNoiseCoord: heatNow.lastNoiseCoord, lastNoiseAgeSec: heatNow.lastNoiseAgeSec,
    rng: () => host.nextRandom(),
  }, simStep);

  if (aiRes.bountyTriggeredThisTick) {
    host.pushBanner('warning', '全城大红通缉', '高危警报', '王牌猎手已锁定货舱信号，移入安全箱或速撤', '', '#FF4655');
    events.push({
      kind: 'red_bounty', x: flight.x, y: flight.y, soundEvent: 'extract_alarm', text: '大红通缉警报', color: '#FF4655', trauma: 0.42,
      vfxEvent: { kind: 'red_bounty_pulse', x: flight.x, y: flight.y, color: '#FF4655', radius: 110, intensity: 1.4 },
    });
  }

  const convoyTarget = rt.worldEvents.getConvoyTarget();
  const combatRes = rt.combat.update({
    flight, flightEvents, rivalSystem: rt.rivals, crateSystem: rt.crates,
    emittedAttacks: aiRes.emittedAttacks, activeTelegraphs: aiRes.telegraphs, districtMods: combatMods,
    worldEventTarget: convoyTarget ? { id: 'supply_convoy', coord: convoyTarget.coord, altNorm: 0.35, radius: convoyTarget.radius } : null,
    playerInvulnerable: rt.rules.invulnerable, rng: () => host.nextRandom(),
  }, simStep, playerStep);

  for (const noise of combatRes.noiseEmissions) rt.worldRules.emitNoise(noise.coord, noise.amount, noise.kind, rt.heatRateMult);
  if (combatRes.worldEventDamageDealt > 0) rt.worldEvents.damageConvoy(combatRes.worldEventDamageDealt);
  if (combatRes.jammerHitPlayer) {
    rt.setJammerSlow(3.0);
    rt.worldRules.emitNoise({ x: flight.x, y: flight.y }, 10, 'jammer_ping', rt.heatRateMult);
  }
  for (const smashed of combatRes.smashedRivals) {
    rt.recordRivalDowned();
    host.pushBanner('stunt', `击溃 ${smashed.callsignZh}`, '战利品掉落', `掉落 ${smashed.droppedItemIds.length} 件战利品`, '', '#FF8A54');
    events.push({
      kind: 'rival_smash', x: smashed.coord.x, y: smashed.coord.y, soundEvent: 'hunter_intercept',
      text: `击溃 ${smashed.callsignZh}`, subtext: `掉落 ${smashed.droppedItemIds.length} 件`, color: '#FF8A54', hitstopSec: 0.05, trauma: 0.34,
      vfxEvent: { kind: 'rival_smash_burst', x: smashed.coord.x, y: smashed.coord.y, color: '#FF8A54', radius: 74, intensity: 1.2 },
    });
  }
  for (const dmgEv of combatRes.playerDamageEvents) applyExpeditionCombatDamage(dmgEv.labelZh, dmgEv.damage, rt, host, flight, events);

  return { chasingHunterCount: aiRes.chasingHunterCount };
}

export function stepExpeditionExtraction(
  simStep: number,
  playerStep: number,
  rt: ExpeditionRuntimeContext,
  host: ModeSimulationHost,
  flight: FlightState,
  events: WorldEvent[]
): {
  activeExtraction: ExpeditionActiveExtractionHud | null;
  extractedPoint: import('../../types').ActiveExtractionPoint | null;
} {
  const finalSummary = rt.cargo.getCargoSummary();
  const heatTier = rt.worldRules.getHeatState().tier;
  const timeComp = simStep > 1e-4 ? Math.min(4, playerStep / simStep) : 1;
  const hoverSpeedMult = (1 / Math.max(0.5, rt.extractTimeMult)) * (heatTier === 'lockdown' || heatTier === 'red_alert' ? 0.85 : 1.0) * timeComp;
  const extRes = rt.extraction.update({
    flight, currentCargoWeightKg: finalSummary.totalWeight,
    raidElapsedSec: host.durationSec, availableKeycards: rt.availableKeycards, hoverSpeedMult,
  }, simStep);

  for (const pt of extRes.leverActivated) {
    host.pushBanner('objective', `拉闸开放 · ${pt.nameZh}`, '暗巷解锁', '静默撤离点已开放', '', '#38E8D8');
    events.push({ kind: 'extract_ready', x: pt.leverCoord?.x ?? pt.coord.x, y: pt.leverCoord?.y ?? pt.coord.y, soundEvent: 'extract_alarm', text: `拉闸 · ${pt.nameZh}`, color: '#38E8D8' });
  }
  for (const ku of extRes.keycardUnlocked) {
    rt.consumeKeycard(ku.keycardId);
    host.pushBanner('objective', `密钥静默解锁 · ${ku.point.nameZh}`, '无警报', '静默快撤已就绪', '', '#38E8D8');
  }
  for (const fl of extRes.flareTriggered) {
    rt.worldRules.emitNoise(fl.coord, FLARE_EXTRACT_NOISE, 'flare_extract', rt.heatRateMult);
    rt.rivals.spawnEventSquad(fl.coord, ['interceptor'], () => host.nextRandom());
    host.pushBanner('warning', `信号弹已升空 · ${fl.nameZh}`, '警戒坚守', '坚守倒计时结束即可强撤', '', '#FF8A54');
    events.push({ kind: 'extract_ready', x: fl.coord.x, y: fl.coord.y, soundEvent: 'extract_alarm', text: '撤离信号弹', color: '#FF8A54', trauma: 0.3 });
  }

  let activeExtraction: ExpeditionActiveExtractionHud | null = null;
  if (extRes.activePoint) {
    activeExtraction = {
      pointId: extRes.activePoint.id, nameZh: extRes.activePoint.nameZh, progress01: extRes.extractProgress01,
      remainingSec: Math.round(Math.max(0, extRes.activePoint.hoverDurationSec - extRes.activePoint.hoverProgressSec) * 10) / 10,
      isHovering: extRes.isHovering, blockedReason: extRes.blockedReason,
    };
  } else if (extRes.blockedPoint && extRes.blockedReason) {
    const rem = extRes.blockedReason === 'flare_countdown'
      ? Math.ceil(extRes.blockedPoint.flareCountdownSec ?? 0)
      : extRes.blockedPoint.hoverDurationSec;
    activeExtraction = {
      pointId: extRes.blockedPoint.id, nameZh: extRes.blockedPoint.nameZh, progress01: 0,
      remainingSec: rem, isHovering: false, blockedReason: extRes.blockedReason,
    };
  }
  return { activeExtraction, extractedPoint: extRes.extractedPoint };
}
