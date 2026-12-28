import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowRight,
  Compass,
  Flame,
  Lock,
  Package,
  Radio,
  Scale,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { LOOT_BY_ID } from '../data/expeditionLoot';
import { EXPEDITION_CONSUMABLE_BY_ID, RAID_DIFFICULTY_BY_ID } from '../data/expeditionLoadout';
import type { ExtractionBlockReason } from '../game/expedition/extractionSystem';
import type { ModeAction } from '../game/modes/types';
import type { ExpeditionHudState, ExpeditionRevealFeedback } from '../game/types';
import { LOOT_RARITY_META, type ActiveExtractionPoint, type LootScanSlot } from '../types/expedition';
import { ExpeditionCombatHud } from './ExpeditionCombatHud';
import { ExpeditionItemIcon } from './ExpeditionItemIcon';
import '../styles/expedition-guide.css';

export interface ExpeditionHudProps {
  state: ExpeditionHudState;
  onDispatchAction: (action: ModeAction) => void;
}

const EXTRACT_RING_R = 44;
const EXTRACT_RING_C = 2 * Math.PI * EXTRACT_RING_R;

const CRATE_TIER_STYLE = {
  common: { nameZh: '青铜巷弄箱', accent: '#68E4CD' },
  royal: { nameZh: '鎏金秘宝匣', accent: '#F5B82E' },
  secret: { nameZh: '绝密航空保险箱', accent: '#FF4655' },
  enclave_vault: { nameZh: '孤岛绝密金库', accent: '#FF6B4A' },
} as const;

const fmtYuan = (v: number): string => `¥${Math.max(0, Math.round(v)).toLocaleString()}`;
const fmtYuanShort = (v: number): string => {
  const n = Math.max(0, Math.round(v));
  if (n >= 10_000) {
    const w = n / 10_000;
    return `¥${w >= 100 || n % 10_000 === 0 ? Math.round(w) : w.toFixed(1)}万`;
  }
  return `¥${n.toLocaleString()}`;
};

function getBlockLabel(reason: ExtractionBlockReason, pt?: ActiveExtractionPoint): string {
  if (reason === 'overweight') return `超重 · 需 ≤${pt?.maxCargoWeight ?? 18}kg`;
  if (reason === 'locked_lever') return '需拉闸或密钥卡';
  if (reason === 'locked_timer') return '暂未开放';
  if (reason === 'flare_countdown') return `信号警戒 ${(pt?.flareCountdownSec ?? 0).toFixed(1)}s`;
  if (reason === 'lockdown_paused') return '空域封锁暂停';
  return '请降至低空';
}

function getEventTooltip(kind: string): string {
  if (kind === 'supply_convoy') return '击落或近距截获空运补给车队，掉落大金/大红战利品包';
  if (kind === 'blackbox_drop') return '前往标定地标抢夺空投绝密航空保险箱';
  if (kind === 'vip_vault_unlock') return '期间指定加密金库免密钥卡快速开启';
  if (kind === 'airspace_lockdown') return '封锁区内常规撤离点暂停，请转往临时应急撤离坪';
  return '局内动态空域事件，完成后可获得高价值回报';
}

function getSlotSuspense(slot: LootScanSlot, isActive: boolean): 'idle' | 'normal' | 'gold' | 'red' {
  if (!isActive) return 'idle';
  if (slot.scannedSec >= 1.45) return 'red';
  if (slot.scannedSec >= 0.9) return 'gold';
  return 'normal';
}

export function ExpeditionHud({ state, onDispatchAction }: ExpeditionHudProps) {
  const { cargo, scanState, lastRevealed, activeExtraction } = state;
  const [visibleReveal, setVisibleReveal] = useState<ExpeditionRevealFeedback | null>(null);
  const shownRevealKeyRef = useRef<string | null>(null);
  const revealTimerRef = useRef<number | null>(null);
  const lastRevealedRef = useRef(lastRevealed);
  lastRevealedRef.current = lastRevealed;

  const revealKey =
    lastRevealed && (lastRevealed.rarity === 'red' || lastRevealed.rarity === 'gold')
      ? `${lastRevealed.itemId}:${lastRevealed.revealedAtSec}`
      : null;

  useEffect(() => {
    const reveal = lastRevealedRef.current;
    if (!revealKey || !reveal || revealKey === shownRevealKeyRef.current) return;
    shownRevealKeyRef.current = revealKey;
    setVisibleReveal(reveal);
    if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current);
    revealTimerRef.current = window.setTimeout(() => {
      revealTimerRef.current = null;
      setVisibleReveal(null);
    }, reveal.rarity === 'red' ? 3800 : 2800);
  }, [revealKey]);

  useEffect(() => () => { if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current); }, []);

  const activeCrate = scanState.activeCrateId
    ? state.crates.find((c) => c.id === scanState.activeCrateId) ?? null
    : null;
  const activeCrateStyle = activeCrate ? CRATE_TIER_STYLE[activeCrate.tier] : null;
  const lootMult = RAID_DIFFICULTY_BY_ID[state.difficultyId]?.lootMult ?? 1;
  const quickSwap = cargo.pendingQuickSwap;
  const weightWarn = cargo.isOverloaded || cargo.weightRatio01 > 0.8;
  const weightPct = Math.max(0, Math.min(100, Math.round(cargo.weightRatio01 * 100)));
  const activeExtPt = activeExtraction ? state.extractionPoints.find((p) => p.id === activeExtraction.pointId) : undefined;
  const extractOffset = activeExtraction
    ? EXTRACT_RING_C * (1 - Math.max(0, Math.min(1, activeExtraction.progress01)))
    : EXTRACT_RING_C;

  const heat = state.heat;
  const activeEvent = state.activeEvent;
  const consumables = state.consumables ?? [];
  const activeInteractable = state.interactables?.find((it) => it.active && !it.used) ?? null;
  const relayRevealSec = state.relayRevealRemainingSec ?? 0;

  return (
    <div className="exp-hud" aria-label="摸金撤离战况">
      {/* Top-Center Tactical Pills: District Trait + Alert Heat + Active World Event */}
      <div className="exp-hud-top-pills">
        {state.districtNameZh && state.districtTraitZh ? (
          <span
            className="exp-hud-pill exp-hud-pill--district lacquer-pill"
            style={{ '--pill-accent': state.districtAccentColor ?? '#68E4CD' } as CSSProperties}
          >
            <Compass size={12} />
            <strong>{state.districtNameZh}</strong>
            <span className="exp-hud-pill__sub">{state.districtTraitZh}</span>
          </span>
        ) : null}

        {heat ? (
          <span
            className={`exp-hud-pill exp-hud-pill--heat exp-hud-tip-anchor lacquer-pill ${heat.coolingActive ? 'exp-hud-pill--cooling' : ''}`}
            style={{ '--pill-accent': heat.tierColor } as CSSProperties}
            data-tip={
              heat.jammedRemainingSec > 0
                ? '黑市干扰生效中：屏蔽大红与违禁品信号，并冻结警戒热度上涨'
                : '空域警戒热度：越高敌机与猎手刷新越密集，脱战或升至高空可降温'
            }
          >
            <Flame size={12} />
            <strong>{heat.tierLabelZh}</strong>
            <span className="mono-num">{Math.round(heat.heat)}%</span>
            {heat.jammedRemainingSec > 0 ? (
              <span className="exp-hud-pill__sub mono-num">干扰 {heat.jammedRemainingSec.toFixed(0)}s</span>
            ) : null}
          </span>
        ) : null}

        {relayRevealSec > 0 ? (
          <span
            className="exp-hud-pill exp-hud-tip-anchor lacquer-pill"
            style={{ '--pill-accent': '#B86BFF' } as CSSProperties}
            data-tip="中继透视生效中：雷达显示 2800m 内绝密箱、加密金库与敌机位置"
          >
            <Radio size={12} />
            <strong>中继透视</strong>
            <span className="exp-hud-pill__sub mono-num">{Math.ceil(relayRevealSec)}s</span>
          </span>
        ) : null}

        {activeEvent && (activeEvent.phase === 'preview' || activeEvent.phase === 'active') ? (
          <span
            className="exp-hud-pill exp-hud-pill--event exp-hud-tip-anchor lacquer-pill"
            style={{ '--pill-accent': activeEvent.accentColor } as CSSProperties}
            data-tip={getEventTooltip(activeEvent.kind)}
          >
            <Radio size={12} />
            <strong>{activeEvent.titleZh}</strong>
            <span className="exp-hud-pill__sub mono-num">{Math.ceil(activeEvent.remainingSec)}s</span>
          </span>
        ) : null}
      </div>

      {/* Left-Rail Valuation + Consumables [1][2] + Combat Strip */}
      <div className="exp-hud-left-stack">
        {state.combat ? (
          <div className="exp-hud-combat-slot">
            <ExpeditionCombatHud
              combat={state.combat}
              onFireChange={(active) => onDispatchAction({ type: 'expedition_fire', active })}
              onFlare={() => onDispatchAction({ type: 'expedition_flare' })}
            />
          </div>
        ) : null}

        <section
          className={`exp-hud-valuation lacquer-panel ${state.drawerOpen ? 'exp-hud-valuation--open' : ''}`}
          aria-label="货舱估值与载重"
          onClick={(e) => {
            if (e.target instanceof Element && e.target.closest('.exp-hud-cons-btn, .exp-hud-cargo-btn')) {
              return;
            }
            onDispatchAction({ type: 'cargo_toggle_drawer' });
          }}
        >
          <div className="exp-hud-val-head">
            <span className="exp-hud-val-total mono-num">{fmtYuan(cargo.totalValue)}</span>
            <span className="exp-hud-val-safe mono-num" title="撤离失败仍保留">
              <ShieldCheck size={12} /> 安全箱 {fmtYuanShort(cargo.safeValue)}
            </span>
          </div>

          <div className={`exp-hud-weight ${weightWarn ? 'exp-hud-weight--warn' : ''}`}>
            <div className="exp-hud-weight__row">
              <span className="exp-hud-weight__label">
                <Scale size={11} /> 载重{weightWarn ? ' · 过载' : ''}{cargo.hasContraband ? ' · 违禁' : ''}
              </span>
              <span className="mono-num">{cargo.totalWeight.toFixed(1)} / {cargo.maxWeight} kg</span>
            </div>
            <div className="exp-hud-weight__track">
              <div className="exp-hud-weight__fill" style={{ width: `${weightPct}%` }} />
            </div>
          </div>

          {consumables.length > 0 ? (
            <div className="exp-hud-consumables">
              {consumables.map((slot) => {
                const ready = slot.remaining > 0 && slot.cooldownRemaining <= 0;
                const consDef = EXPEDITION_CONSUMABLE_BY_ID[slot.id];
                const stateHint =
                  slot.activeRemaining > 0
                    ? `生效中 ${slot.activeRemaining.toFixed(0)}s`
                    : slot.cooldownRemaining > 0
                      ? `冷却中 ${slot.cooldownRemaining.toFixed(0)}s`
                      : `按 ${slot.slotIndex + 1} 键触发`;
                const tipText = consDef ? `${consDef.effectZh}（${stateHint}）` : stateHint;
                return (
                  <div
                    key={slot.slotIndex}
                    className="exp-hud-tip-anchor exp-hud-tip-anchor--top"
                    data-tip={tipText}
                  >
                    <button
                      type="button"
                      disabled={!ready}
                      style={{ '--exp-accent': slot.accentColor } as CSSProperties}
                      className={`exp-hud-cons-btn ${ready ? '' : 'exp-hud-cons-btn--cd'}`}
                      onClick={() => onDispatchAction({ type: 'expedition_use_consumable', slotIndex: slot.slotIndex })}
                    >
                      <kbd className="keycap">{slot.slotIndex + 1}</kbd>
                      <span className="exp-hud-cons-btn__name">{slot.nameZh}</span>
                      <span className="exp-hud-cons-btn__count mono-num">
                        {slot.activeRemaining > 0
                          ? `${slot.activeRemaining.toFixed(0)}s`
                          : slot.cooldownRemaining > 0
                            ? `${slot.cooldownRemaining.toFixed(0)}s`
                            : `×${slot.remaining}`}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}

          <button
            type="button"
            className={`exp-hud-cargo-btn ${state.drawerOpen ? 'exp-hud-cargo-btn--open' : ''}`}
            onClick={() => onDispatchAction({ type: 'cargo_toggle_drawer' })}
            aria-label="打开或关闭货舱"
          >
            <span className="exp-hud-cargo-btn__left">
              <Package size={13} />
              <span>货舱 {cargo.bayPlacements.length}</span>
              <span className="exp-hud-cargo-btn__sep">·</span>
              <span>安全箱 {cargo.safePlacements.length}</span>
            </span>
            <kbd className="keycap">Tab</kbd>
          </button>
        </section>
      </div>

      {/* Top-Center Red-Loot Bounty / ECM Delay Banner */}
      {state.bountyActive ? (
        <div
          className="exp-hud-bounty exp-hud-bounty--active exp-hud-tip-anchor exp-hud-tip-anchor--center"
          role="alert"
          data-tip="货舱携有未入安全箱的大红或违禁品，已暴露方位并引来空域猎手追击"
        >
          <AlertTriangle size={15} />
          <span className="exp-hud-bounty__title">全城大红通缉</span>
          <span className="exp-hud-bounty__meta mono-num">
            {state.chasingHunterCount > 0 ? `猎手 ${state.chasingHunterCount}` : '信号暴露'}
          </span>
        </div>
      ) : state.bountyDelayRemaining > 0 ? (
        <div
          className="exp-hud-bounty exp-hud-bounty--delay exp-hud-tip-anchor exp-hud-tip-anchor--center"
          role="status"
          data-tip="电子干扰箔条生效中：暂缓触发「全城大红通缉」，趁机将大红移入安全箱或冲向撤离点"
        >
          <Radio size={14} />
          <span className="exp-hud-bounty__title">箔条干扰</span>
          <span className="exp-hud-bounty__meta mono-num">{state.bountyDelayRemaining.toFixed(1)}s</span>
        </div>
      ) : null}

      {/* Mythic Red / Gold Reveal Toast */}
      {visibleReveal ? (
        <div
          key={`${visibleReveal.itemId}:${visibleReveal.revealedAtSec}`}
          className={`exp-hud-reveal exp-hud-reveal--${visibleReveal.rarity}`}
          style={{
            '--reveal-color': LOOT_RARITY_META[visibleReveal.rarity].color,
            '--reveal-glow': LOOT_RARITY_META[visibleReveal.rarity].glowColor,
          } as CSSProperties}
          role="status"
          aria-live="polite"
        >
          <div className="exp-hud-reveal__thumb">
            <ExpeditionItemIcon itemId={visibleReveal.itemId} alt={visibleReveal.nameZh} className="exp-hud-reveal__img" />
          </div>
          <div className="exp-hud-reveal__body">
            <div className="exp-hud-reveal__top">
              <span className="exp-hud-reveal__badge">
                <Sparkles size={11} /> {LOOT_RARITY_META[visibleReveal.rarity].labelZh}
              </span>
              {visibleReveal.container === 'safe' ? <span className="exp-hud-reveal__safe">已入安全箱</span> : null}
            </div>
            <div className="exp-hud-reveal__name">{visibleReveal.nameZh}</div>
            <div className="exp-hud-reveal__val mono-num">{fmtYuan(visibleReveal.value)}</div>
          </div>
        </div>
      ) : null}

      {/* Extraction Hover Progress Ring (or Compact Blocked Pill) */}
      {activeExtraction ? (
        activeExtraction.blockedReason ? (
          <div
            className={`exp-hud-extract exp-hud-extract--blocked ${
              activeExtraction.blockedReason === 'altitude_too_high' ? 'exp-hud-extract--alt' : ''
            }`}
            role="status"
            aria-live="polite"
          >
            <div className="exp-hud-extract__pill lacquer-pill">
              {activeExtraction.blockedReason === 'altitude_too_high' ? (
                <ArrowDownToLine size={13} className="exp-hud-extract__icon" aria-hidden="true" />
              ) : (
                <Lock size={12} className="exp-hud-extract__lock" aria-hidden="true" />
              )}
              <span className="exp-hud-extract__name">{activeExtraction.nameZh}</span>
              <span className="exp-hud-extract__sep" aria-hidden="true">·</span>
              <span className="exp-hud-extract__reason">
                {getBlockLabel(activeExtraction.blockedReason, activeExtPt)}
              </span>
            </div>
          </div>
        ) : (
          <div className="exp-hud-extract" role="status" aria-live="polite">
            <div className="exp-hud-extract__ring-wrap">
              <svg viewBox="0 0 104 104" className="exp-hud-extract__svg" aria-hidden="true">
                <circle cx="52" cy="52" r={EXTRACT_RING_R} className="exp-hud-extract__track" />
                <circle cx="52" cy="52" r={EXTRACT_RING_R} className="exp-hud-extract__fill" strokeDasharray={EXTRACT_RING_C} strokeDashoffset={extractOffset} />
              </svg>
              <div className="exp-hud-extract__center">
                <span className="exp-hud-extract__time mono-num">{activeExtraction.remainingSec.toFixed(1)}s</span>
                <span className="exp-hud-extract__status">正在撤离</span>
              </div>
            </div>
            <div className="exp-hud-extract__caption lacquer-pill">
              <span className="exp-hud-extract__name">{activeExtraction.nameZh}</span>
            </div>
          </div>
        )
      ) : null}

      {/* Bottom-Center Dock: Interactable Progress, Quick-Swap [G] Bar & Crate Scan Suspense Card */}
      {(activeCrate && activeCrateStyle) || quickSwap || activeInteractable ? (
        <div className="exp-hud-bottom-dock">
          {activeInteractable ? (
            <div
              className="exp-hud-interact lacquer-panel"
              style={{ '--interact-accent': activeInteractable.accentColor } as CSSProperties}
              role="status"
              aria-live="polite"
            >
              <div className="exp-hud-interact__head">
                <span className="exp-hud-interact__title">
                  <Radio size={13} color={activeInteractable.accentColor} />
                  <span>
                    {activeInteractable.kind === 'radar_relay'
                      ? '中继骇入中'
                      : activeInteractable.kind === 'locked_vault'
                        ? '金库破解中'
                        : '浮标修补中'}
                  </span>
                </span>
                <span className="exp-hud-interact__pct mono-num">
                  {Math.round(activeInteractable.progress01 * 100)}%
                </span>
              </div>
              <div className="exp-hud-interact__hint">
                {activeInteractable.kind === 'radar_relay'
                  ? '保持中低空圈内 · 完成透视 30s 并降热'
                  : activeInteractable.kind === 'locked_vault'
                    ? '保持低空圈内 · 开启掉落高阶密匣'
                    : '保持中低空掠过 · 回复 1 耐久与气流'}
              </div>
              <div className="exp-hud-interact__track">
                <div
                  className="exp-hud-interact__fill"
                  style={{ width: `${Math.round(activeInteractable.progress01 * 100)}%` }}
                />
              </div>
            </div>
          ) : null}
          {quickSwap ? (
            <div className="exp-hud-swap lacquer-panel" role="region" aria-label="满舱快速替换">
              <div className="exp-hud-swap__items">
                <div className="exp-hud-swap__card" style={{ '--rarity-color': LOOT_RARITY_META[quickSwap.incomingItem.rarity].color } as CSSProperties}>
                  <ExpeditionItemIcon itemId={quickSwap.incomingItem.id} alt={quickSwap.incomingItem.nameZh} className="exp-hud-swap__img" />
                  <div className="exp-hud-swap__meta">
                    <span className="exp-hud-swap__name">{quickSwap.incomingItem.nameZh}</span>
                    <span className="exp-hud-swap__val mono-num">{fmtYuanShort(quickSwap.incomingValue)}</span>
                  </div>
                </div>
                <ArrowRight size={15} className="exp-hud-swap__arrow" />
                <div className="exp-hud-swap__evicted">
                  {quickSwap.evictedItems.slice(0, 3).map((ev) => {
                    const def = LOOT_BY_ID[ev.itemId];
                    const rColor = def ? LOOT_RARITY_META[def.rarity].color : '#938b7d';
                    return (
                      <div key={ev.instanceId} className="exp-hud-swap__evicted-chip" style={{ '--rarity-color': rColor } as CSSProperties} title={def?.nameZh ?? ev.itemId}>
                        <ExpeditionItemIcon itemId={ev.itemId} alt={def?.nameZh ?? ''} />
                      </div>
                    );
                  })}
                  <span className="exp-hud-swap__gain mono-num">+{fmtYuanShort(quickSwap.netValueGain)}</span>
                </div>
              </div>
              <div className="exp-hud-swap__actions">
                <button type="button" className="arcade-btn arcade-btn--gold arcade-btn--sm" onClick={() => onDispatchAction({ type: 'cargo_accept_swap' })}>
                  <kbd className="keycap">G</kbd> 替换
                </button>
                <button type="button" className="arcade-btn arcade-btn--ghost arcade-btn--sm" onClick={() => onDispatchAction({ type: 'cargo_dismiss_swap' })} aria-label="忽略替换">
                  <X size={13} /> 忽略
                </button>
              </div>
            </div>
          ) : null}

          {activeCrate && activeCrateStyle ? (
            <div className="exp-hud-scan lacquer-panel" style={{ '--crate-accent': activeCrateStyle.accent } as CSSProperties} role="status" aria-live="polite">
              <div className="exp-hud-scan__head">
                <span className="exp-hud-scan__title">{activeCrateStyle.nameZh}</span>
                <span className="exp-hud-scan__count mono-num">{scanState.totalRevealed} / {scanState.totalSlots}</span>
              </div>
              <div className="exp-hud-scan__slots">
                {activeCrate.items.map((slot) => {
                  const isActive = slot.slotIndex === scanState.activeSlotIndex && !slot.revealed;
                  const item = LOOT_BY_ID[slot.itemId];
                  if (slot.revealed && item) {
                    const meta = LOOT_RARITY_META[item.rarity];
                    return (
                      <div key={slot.slotIndex} className={`exp-hud-slot exp-hud-slot--revealed exp-hud-slot--${item.rarity}`} style={{ '--rarity-color': meta.color, '--rarity-glow': meta.glowColor } as CSSProperties}>
                        <ExpeditionItemIcon itemId={item.id} alt={item.nameZh} className="exp-hud-slot__img" />
                        <span className="exp-hud-slot__name">{item.nameZh}</span>
                        <span className="exp-hud-slot__val mono-num">{fmtYuanShort(item.baseValue * lootMult)}</span>
                      </div>
                    );
                  }
                  const suspense = getSlotSuspense(slot, isActive);
                  return (
                    <div key={slot.slotIndex} className={`exp-hud-slot exp-hud-slot--hidden exp-hud-slot--suspense-${suspense}`}>
                      {isActive ? (
                        <>
                          <span className="exp-hud-slot__spinner" aria-hidden="true" />
                          <span className="exp-hud-slot__pct mono-num">{Math.round(scanState.progress01 * 100)}%</span>
                        </>
                      ) : (
                        <span className="exp-hud-slot__pending-dot" aria-hidden="true" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
