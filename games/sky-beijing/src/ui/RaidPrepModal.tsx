import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Check,
  Coins,
  Crosshair,
  Gem,
  HelpCircle,
  KeyRound,
  Lock,
  Palette,
  Plane,
  Radar,
  Radio,
  Shield,
  Target,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  applyHideoutToExpeditionBuild,
  getAircraftCompositeLevel,
  getModeDifficultyMapping,
  isAircraftUnlocked,
  resolveAircraftBuild,
} from '../balance';
import { AIRCRAFT_ROSTER } from '../data/aircraft';
import {
  EXPEDITION_CONSUMABLES,
  EXPEDITION_CONSUMABLE_BY_ID,
  EXPEDITION_WEAPONS,
  MAX_TACTICAL_GEAR_SLOTS,
  RAID_DIFFICULTIES,
  TACTICAL_GEAR_BY_ID,
  TACTICAL_GEAR_LIST,
} from '../data/expeditionLoadout';
import { LOOT_BY_ID } from '../data/expeditionLoot';
import { EXPEDITION_CONTRACTS, computeHideoutBonuses } from '../data/expeditionMeta';
import { getSkinsForAircraft, resolveSkin } from '../data/skins';
import {
  canEnterDifficulty,
  computeRaidCostForStash,
  getMuseumProgress,
} from '../game/expeditionStash';
import type { ExpeditionRaidConfig } from '../game/modes/types';
import {
  RARITY_META,
  type AircraftId,
  type ConsumableLoadoutSlot,
  type EconomyState,
  type ExchangeTransactionResult,
  type ExpeditionConsumableId,
  type ExpeditionStashState,
  type ExpeditionWeaponId,
  type HideoutFacilityId,
  type RaidDifficultyId,
  type SkinId,
  type TacticalGearId,
} from '../types';
import { soundEngine } from '../audio/soundEngine';
import { ArcadeDialog } from './ArcadeDialog';
import { CurrencyExchangeBar } from './CurrencyExchangeBar';
import { ExpeditionContractsTab } from './ExpeditionContractsTab';
import { ModeGuideModal } from './ModeGuideModal';
import { ExpeditionHideoutTab } from './ExpeditionHideoutTab';
import { AircraftSpritePreview } from './PixelSpriteCanvas';
import '../styles/expedition-modals.css';
import '../styles/expedition-meta.css';
import '../styles/economy.css';

export interface RaidPrepModalProps {
  open: boolean;
  /** Incremented only on fresh opens from Title/Summary so Museum/Hangar returns preserve loadout. */
  openSessionId?: number;
  stash: ExpeditionStashState;
  economy: EconomyState;
  selectedAircraftId: AircraftId;
  selectedSkins?: Record<AircraftId, SkinId>;
  onSelectAircraft: (id: AircraftId) => void;
  onSelectSkin?: (aircraftId: AircraftId, skinId: SkinId) => void;
  onExchangeJingchao: (amount?: number) => ExchangeTransactionResult;
  onUpgradeFacility?: (facilityId: HideoutFacilityId) => void;
  onToggleContract?: (contractId: string) => void;
  onClaimContract?: (contractId: string) => void;
  onBuyMarketOffer?: (offerId: string) => void;
  onRefreshMarket?: () => void;
  onOpenHangar?: () => void;
  onLaunch: (config: ExpeditionRaidConfig) => void;
  onClose: () => void;
  onOpenMuseum: () => void;
}

type PrepTabId = 'loadout' | 'contracts' | 'hideout';

const fmtYuan = (n: number) => `¥${Math.max(0, Math.round(n)).toLocaleString('zh-CN')}`;
const fmtRecLevel = (lv: number) => (lv >= 5 ? 'Lv.5' : `Lv.${lv}+`);

function renderGearIcon(id: TacticalGearId) {
  if (id === 'red_radar') return <Radar size={16} />;
  if (id === 'titanium_safebox') return <Lock size={16} />;
  if (id === 'ecm_chaff' || id === 'stealth_baffle') return <Radio size={16} />;
  return <Shield size={16} />;
}

function resolveInitialDiff(stash: ExpeditionStashState): RaidDifficultyId {
  return canEnterDifficulty(stash, stash.lastDifficultyId).ok ? stash.lastDifficultyId : 'hutong_knife';
}

export function RaidPrepModal({
  open,
  openSessionId = 0,
  stash,
  economy,
  selectedAircraftId,
  selectedSkins,
  onSelectAircraft,
  onSelectSkin,
  onExchangeJingchao,
  onUpgradeFacility,
  onToggleContract,
  onClaimContract,
  onBuyMarketOffer,
  onRefreshMarket,
  onOpenHangar,
  onLaunch,
  onClose,
  onOpenMuseum,
}: RaidPrepModalProps) {
  const [tab, setTab] = useState<PrepTabId>('loadout');
  const [guideOpen, setGuideOpen] = useState(false);
  const [difficultyId, setDifficultyId] = useState<RaidDifficultyId>(() => resolveInitialDiff(stash));
  const [weaponId, setWeaponId] = useState<ExpeditionWeaponId>(stash.lastWeaponId ?? 'pulse_cannon');
  const [equippedGear, setEquippedGear] = useState<TacticalGearId[]>(() => stash.lastGearIds.slice(0, MAX_TACTICAL_GEAR_SLOTS));
  const [consumables, setConsumables] = useState<ConsumableLoadoutSlot[]>(() => stash.lastConsumables);
  const [keycardIds, setKeycardIds] = useState<string[]>(() => stash.lastKeycardIds);

  const prevSessionRef = useRef(openSessionId);
  const stashRef = useRef(stash);
  stashRef.current = stash;

  const hideout = useMemo(() => computeHideoutBonuses(stash.hideoutLevels), [stash.hideoutLevels]);
  const museum = useMemo(() => getMuseumProgress(stash), [stash]);

  useEffect(() => {
    if (!open || prevSessionRef.current === openSessionId) return;
    prevSessionRef.current = openSessionId;
    const latest = stashRef.current;
    const nextDiff = resolveInitialDiff(latest);
    setTab('loadout');
    setDifficultyId(nextDiff);
    setWeaponId(latest.lastWeaponId ?? 'pulse_cannon');
    setEquippedGear(latest.lastGearIds.slice(0, MAX_TACTICAL_GEAR_SLOTS));
    setConsumables(latest.lastConsumables.slice(0, computeHideoutBonuses(latest.hideoutLevels).consumableSlots));
    setKeycardIds(latest.lastKeycardIds.filter((id) => (latest.keycards[id] ?? 0) > 0));
  }, [open, openSessionId]);

  const cost = useMemo(
    () => computeRaidCostForStash(stash, difficultyId, equippedGear, weaponId, consumables),
    [stash, difficultyId, equippedGear, weaponId, consumables]
  );

  // Keep selections valid when balance drops (e.g. after upgrading hideout or exchanging)
  useEffect(() => {
    if (!canEnterDifficulty(stash, difficultyId).ok) {
      setDifficultyId('hutong_knife');
    }
    if (cost.totalCost > stash.jingchao) {
      if (consumables.length > 0) setConsumables([]);
      else if (equippedGear.length > 0) setEquippedGear([]);
      else if (weaponId !== 'pulse_cannon') setWeaponId('pulse_cannon');
    }
  }, [stash, difficultyId, cost.totalCost, consumables.length, equippedGear.length, weaponId]);

  const ownedKeycards = useMemo(
    () => Object.entries(stash.keycards).filter(([, cnt]) => cnt > 0),
    [stash.keycards]
  );
  const claimableCount = useMemo(() => {
    const doneSet = new Set(stash.completedContractIds);
    return EXPEDITION_CONTRACTS.filter(
      (c) => !doneSet.has(c.id) && (stash.contractProgress[c.id] ?? 0) >= c.targetCount
    ).length;
  }, [stash.contractProgress, stash.completedContractIds]);

  const currentCraftLevel = getAircraftCompositeLevel(economy, selectedAircraftId);
  const currentCraftUnlocked = isAircraftUnlocked(economy, selectedAircraftId);
  const gate = canEnterDifficulty(stash, difficultyId);
  const canLaunch = currentCraftUnlocked && gate.ok && (cost.totalCost === 0 || stash.jingchao >= cost.totalCost);
  const remainingBalance = Math.max(0, stash.jingchao - cost.totalCost);

  const handleToggleGear = (gearId: TacticalGearId) => {
    if (equippedGear.includes(gearId)) {
      soundEngine.playSfx('ui_click');
      setEquippedGear((prev) => prev.filter((id) => id !== gearId));
      return;
    }
    if (equippedGear.length >= MAX_TACTICAL_GEAR_SLOTS) return;
    const nextCost = computeRaidCostForStash(stash, difficultyId, [...equippedGear, gearId], weaponId, consumables);
    if (nextCost.totalCost > stash.jingchao) return;
    soundEngine.playSfx('ui_click');
    setEquippedGear((prev) => [...prev, gearId]);
  };

  const handleToggleConsumable = (consId: ExpeditionConsumableId) => {
    const existing = consumables.find((c) => c.id === consId);
    const def = EXPEDITION_CONSUMABLE_BY_ID[consId];
    let next: ConsumableLoadoutSlot[];
    if (existing) {
      if (existing.count < def.maxStack) {
        next = consumables.map((c) => (c.id === consId ? { ...c, count: c.count + 1 } : c));
      } else {
        next = consumables.filter((c) => c.id !== consId);
      }
    } else {
      if (consumables.length >= hideout.consumableSlots) return;
      next = [...consumables, { id: consId, count: 1 }];
    }
    const nextCost = computeRaidCostForStash(stash, difficultyId, equippedGear, weaponId, next);
    if (nextCost.totalCost > stash.jingchao) {
      if (existing) {
        soundEngine.playSfx('ui_click');
        setConsumables(consumables.filter((c) => c.id !== consId));
      }
      return;
    }
    soundEngine.playSfx('ui_click');
    setConsumables(next);
  };

  const handleToggleKeycard = (id: string) => {
    soundEngine.playSfx('ui_click');
    setKeycardIds((prev) => (prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]));
  };

  const handleLaunch = () => {
    if (!canLaunch) return;
    soundEngine.playSfx('ui_click');
    onLaunch({
      difficultyId,
      equippedGear: [...equippedGear],
      weaponId,
      consumables: consumables.map((c) => ({ ...c })),
      keycardIds: keycardIds.filter((id) => (stash.keycards[id] ?? 0) > 0),
      activeContractIds: [...stash.activeContractIds],
    });
  };

  return (
    <>
    <ArcadeDialog
      open={open}
      onClose={onClose}
      titleZh="摸金整备"
      icon={<Crosshair size={20} color="var(--gold-bright)" />}
      headerExtra={
        <button type="button" className="arcade-btn arcade-btn--ghost arcade-btn--sm" onClick={() => { soundEngine.playSfx('ui_click'); setGuideOpen(true); }}>
          <HelpCircle size={14} color="var(--gold-bright)" />
          <span>玩法说明</span>
        </button>
      }
      maxWidth={920}
      footer={
        <div className="exp-prep-footer">
          <div className="exp-prep-footer__cost">
            <div className="exp-prep-footer__line">
              <span>本局投入</span>
              <strong className="mono-num">{fmtYuan(cost.totalCost)}</strong>
            </div>
            <div className="exp-prep-footer__line exp-prep-footer__line--sub">
              <span>出击后余</span>
              <span className="mono-num">{fmtYuan(remainingBalance)}</span>
            </div>
          </div>
          <div className="exp-prep-footer__actions">
            <button type="button" className="arcade-btn arcade-btn--ghost" onClick={() => { soundEngine.playSfx('ui_click'); onClose(); }}>
              返回
            </button>
            <button type="button" className="arcade-btn arcade-btn--primary" disabled={!canLaunch} onClick={handleLaunch}>
              出击摸金
            </button>
          </div>
        </div>
      }
    >
      <div className="exp-prep-root">
        {/* Top Balance & Navigation Tabs */}
        <div className="exp-prep-topbar">
          <div className="exp-prep-balance">
            <Coins size={17} color="var(--gold-bright)" />
            <strong className="exp-prep-balance__val mono-num">{fmtYuan(stash.jingchao)}</strong>
            <span className="econ-lv-pill mono-num">Lv.{currentCraftLevel}</span>
          </div>

          <div className="exp-prep-tabs" role="tablist" aria-label="整备页签">
            <button type="button" role="tab" aria-selected={tab === 'loadout'} className={`exp-prep-tab ${tab === 'loadout' ? 'exp-prep-tab--active' : ''}`} onClick={() => { soundEngine.playSfx('ui_click'); setTab('loadout'); }}>
              <Crosshair size={13} /> 出击整备
            </button>
            <button type="button" role="tab" aria-selected={tab === 'contracts'} className={`exp-prep-tab ${tab === 'contracts' ? 'exp-prep-tab--active' : ''}`} onClick={() => { soundEngine.playSfx('ui_click'); setTab('contracts'); }}>
              <Target size={13} /> 委托悬赏
              {claimableCount > 0 ? <span className="exp-prep-tab__dot mono-num">{claimableCount}</span> : null}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'hideout'} className={`exp-prep-tab ${tab === 'hideout' ? 'exp-prep-tab--active' : ''}`} onClick={() => { soundEngine.playSfx('ui_click'); setTab('hideout'); }}>
              <Wrench size={13} /> 藏身处与黑市
            </button>
          </div>

          <div className="exp-prep-topbar__actions">
            <button type="button" className="arcade-btn arcade-btn--ghost arcade-btn--sm" onClick={() => { soundEngine.playSfx('ui_click'); onOpenMuseum(); }}>
              <Gem size={14} color="var(--gold-bright)" />
              <span>珍宝馆</span>
              <span className="mono-num exp-prep-vault-count">{museum.unlockedCount}/{museum.totalCount}</span>
            </button>
          </div>
        </div>

        {tab === 'contracts' ? (
          <ExpeditionContractsTab
            stash={stash}
            onToggleContract={(id) => onToggleContract?.(id)}
            onClaimContract={(id) => onClaimContract?.(id)}
          />
        ) : tab === 'hideout' ? (
          <ExpeditionHideoutTab
            stash={stash}
            onUpgradeFacility={(id) => onUpgradeFacility?.(id)}
            onBuyOffer={(id) => onBuyMarketOffer?.(id)}
            onRefreshMarket={() => onRefreshMarket?.()}
          />
        ) : (
          <>
            <CurrencyExchangeBar source="jingchao" currentSourceBalance={stash.jingchao} skyCoins={economy.skyCoins} onExchange={onExchangeJingchao} />

            {/* 4 Escalating Threat Tiers */}
            <section className="exp-prep-section" aria-label="行动险级">
              <div className="exp-prep-section__label">行动险级</div>
              <div className="exp-prep-diffs exp-prep-diffs--4" role="radiogroup" aria-label="选择行动险级">
                {RAID_DIFFICULTIES.map((diff) => {
                  const selected = difficultyId === diff.id;
                  const entryCheck = canEnterDifficulty(stash, diff.id);
                  const mapping = getModeDifficultyMapping('expedition', diff.id);
                  const recLv = mapping?.recommendedLevel ?? 1;
                  const lvMet = currentCraftLevel >= recLv;
                  return (
                    <button
                      key={diff.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={!entryCheck.ok}
                      style={{ '--exp-accent': diff.accentColor } as CSSProperties}
                      className={`exp-prep-diff ${selected ? 'exp-prep-diff--selected' : ''} ${!entryCheck.ok ? 'exp-prep-diff--locked' : ''}`}
                      onClick={() => { soundEngine.playSfx('ui_click'); setDifficultyId(diff.id); }}
                    >
                      <div className="exp-prep-diff__head">
                        <span className="exp-prep-diff__name">{diff.nameZh}</span>
                        <span className="exp-prep-diff__fee mono-num">
                          {diff.entryFee === 0 ? '¥0' : fmtYuan(diff.entryFee)}
                        </span>
                      </div>
                      <div className="exp-prep-diff__foot">
                        <span
                          className="exp-prep-diff__stats mono-num"
                          title={!entryCheck.ok && diff.requiredKeycardId ? `需「天网通行证」密钥卡（消耗入场）或任意联络人声望 Lv.${diff.minContactRepLevel}（委托悬赏提升后免通行证）` : undefined}
                        >
                          {entryCheck.ok ? `${diff.durationSec}s · ${diff.lootMult}×` : entryCheck.reasonZh}
                        </span>
                        <span
                          className={`econ-rec-badge mono-num ${lvMet ? 'econ-rec-badge--met' : 'econ-rec-badge--warn'}`}
                          title={`推荐出击战机综合等级 ${fmtRecLevel(recLv)}（在机库强化推进/机体/航电提升）`}
                        >
                          {fmtRecLevel(recLv)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Weapon Hardpoint (1 slot) */}
            <section className="exp-prep-section" aria-label="武器挂架">
              <div className="exp-prep-section__label">武器挂架（选 1）</div>
              <div className="exp-prep-weapons" role="radiogroup" aria-label="选择武器挂架">
                {EXPEDITION_WEAPONS.map((w) => {
                  const selected = weaponId === w.id;
                  const nextCost = computeRaidCostForStash(stash, difficultyId, equippedGear, w.id, consumables);
                  const affordable = selected || nextCost.totalCost <= stash.jingchao;
                  const shownCost = Math.round(w.cost * hideout.loadoutCostMult);
                  return (
                    <button
                      key={w.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={!affordable}
                      style={{ '--exp-accent': w.accentColor } as CSSProperties}
                      className={`exp-prep-weapon ${selected ? 'exp-prep-weapon--selected' : ''} ${!affordable ? 'exp-prep-gear--locked' : ''}`}
                      onClick={() => { soundEngine.playSfx('ui_click'); setWeaponId(w.id); }}
                    >
                      <div className="exp-prep-weapon__head">
                        <Zap size={13} color={w.accentColor} />
                        <span className="exp-prep-gear__name">{w.nameZh}</span>
                        <span className="exp-prep-weapon__cost mono-num">{shownCost === 0 ? '免费' : fmtYuan(shownCost)}</span>
                      </div>
                      <div className="exp-prep-gear__effect">{w.shortTagZh} · {w.coneDeg}° / 伤害 {w.damage}</div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Tactical Modules (max 2) + Consumables */}
            <div className="exp-prep-split">
              <section className="exp-prep-section" aria-label="战术模块">
                <div className="exp-prep-section__label">
                  战术模块（{equippedGear.length}/{MAX_TACTICAL_GEAR_SLOTS}）
                </div>
                <div className="exp-prep-gear-grid">
                  {TACTICAL_GEAR_LIST.map((gear) => {
                    const active = equippedGear.includes(gear.id);
                    const slotFull = !active && equippedGear.length >= MAX_TACTICAL_GEAR_SLOTS;
                    const unitCost = Math.round(gear.cost * hideout.loadoutCostMult);
                    const affordable = active || (!slotFull && cost.totalCost + unitCost <= stash.jingchao);
                    return (
                      <button
                        key={gear.id}
                        type="button"
                        aria-pressed={active}
                        disabled={!affordable}
                        style={{ '--exp-accent': gear.accentColor } as CSSProperties}
                        className={`exp-prep-gear ${active ? 'exp-prep-gear--active' : ''} ${!affordable ? 'exp-prep-gear--locked' : ''}`}
                        onClick={() => handleToggleGear(gear.id)}
                      >
                        <div className="exp-prep-gear__icon">{renderGearIcon(gear.id)}</div>
                        <div className="exp-prep-gear__body">
                          <div className="exp-prep-gear__head">
                            <span className="exp-prep-gear__name">{gear.nameZh}</span>
                            <span className="exp-prep-gear__cost mono-num">
                              {fmtYuan(unitCost)}
                              {active ? <span className="exp-prep-gear__check" aria-hidden="true"><Check size={10} /></span> : null}
                            </span>
                          </div>
                          <div className="exp-prep-gear__effect">{gear.effectZh}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="exp-prep-section" aria-label="战术消耗品与密钥扣">
                <div className="exp-prep-section__label">
                  战术消耗品（{consumables.length}/{hideout.consumableSlots} 槽）
                </div>
                <p className="exp-cons-hint">单局应急道具，局内按 1 / 2 键触发，点击卡片叠层或取消。</p>
                <div className="exp-cons-grid">
                  {EXPEDITION_CONSUMABLES.map((c) => {
                    const entry = consumables.find((s) => s.id === c.id);
                    const slotFull = !entry && consumables.length >= hideout.consumableSlots;
                    const unitCost = Math.round(c.cost * hideout.loadoutCostMult);
                    const canAdd = !slotFull && cost.totalCost + unitCost <= stash.jingchao;
                    const disabled = !entry && !canAdd;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        disabled={disabled}
                        style={{ '--exp-accent': c.accentColor } as CSSProperties}
                        className={`exp-cons-pill ${entry ? 'exp-cons-pill--active' : ''} ${disabled ? 'exp-prep-gear--locked' : ''}`}
                        onClick={() => handleToggleConsumable(c.id)}
                      >
                        <div className="exp-cons-pill__head">
                          <span className="exp-cons-pill__name">{c.nameZh}</span>
                          <span className="exp-cons-pill__meta mono-num">
                            {entry ? `×${entry.count}/${c.maxStack}` : fmtYuan(unitCost)}
                          </span>
                        </div>
                        <div className="exp-cons-pill__effect">{c.effectZh}</div>
                      </button>
                    );
                  })}
                </div>

                {ownedKeycards.length > 0 ? (
                  <div className="exp-keychain-row">
                    <span className="exp-keychain-row__label"><KeyRound size={12} /> 钥匙扣</span>
                    {ownedKeycards.map(([kId, cnt]) => {
                      const active = keycardIds.includes(kId);
                      return (
                        <button
                          key={kId}
                          type="button"
                          aria-pressed={active}
                          className={`exp-key-pill mono-num ${active ? 'exp-key-pill--active' : ''}`}
                          onClick={() => handleToggleKeycard(kId)}
                        >
                          {LOOT_BY_ID[kId]?.nameZh ?? kId} ×{cnt}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            </div>

            {/* Aircraft & Skin */}
            <section className="exp-prep-section" aria-label="出击战机与货舱">
              <div className="exp-prep-craft-head">
                <span className="exp-prep-section__label">出击战机</span>
                {onOpenHangar ? (
                  <button type="button" className="exp-prep-hangar-btn" onClick={() => { soundEngine.playSfx('ui_click'); onOpenHangar(); }}>
                    <Plane size={12} /> 机库强化
                  </button>
                ) : null}
              </div>

              <div className="exp-prep-crafts" role="radiogroup" aria-label="选择出击战机">
                {AIRCRAFT_ROSTER.map((craft) => {
                  const unlocked = isAircraftUnlocked(economy, craft.id);
                  const selected = unlocked && selectedAircraftId === craft.id;
                  const craftSkin = resolveSkin(craft.id, selectedSkins?.[craft.id]);
                  const craftLv = getAircraftCompositeLevel(economy, craft.id);
                  const baseExp = resolveAircraftBuild({
                    aircraftId: craft.id,
                    mode: 'expedition',
                    upgrades: unlocked ? economy.aircraftUpgrades[craft.id] : undefined,
                    raidDifficultyId: difficultyId,
                    tacticalGearIds: equippedGear,
                  }).expedition;
                  const resolved = applyHideoutToExpeditionBuild(baseExp, stash.hideoutLevels);
                  return (
                    <button
                      key={craft.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={!unlocked}
                      className={`exp-prep-craft ${selected ? 'exp-prep-craft--selected' : ''} ${!unlocked ? 'exp-prep-craft--locked' : ''}`}
                      onClick={() => { if (!unlocked) return; soundEngine.playSfx('ui_click'); onSelectAircraft(craft.id); }}
                    >
                      <div className="exp-prep-craft__top">
                        <AircraftSpritePreview aircraftId={craft.id} skinId={craftSkin.id} size={34} animate={selected} />
                        <div className="exp-prep-craft__head-meta">
                          <span className="exp-prep-craft__name">{craft.nameZh}</span>
                          {unlocked ? <span className="exp-prep-craft__lv mono-num">Lv.{craftLv}</span> : <span className="exp-prep-craft__lock"><Lock size={9} /> 未解锁</span>}
                        </div>
                      </div>
                      <div className="exp-prep-craft__specs mono-num">
                        <span>舱 {resolved.cargoCols}×{resolved.cargoRows}</span>
                        <span className="exp-prep-craft__safe--boost">保 {resolved.safeCols}×{resolved.safeRows}</span>
                        <span>{Math.round(resolved.maxWeight)}kg</span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {onSelectSkin ? (
                <div className="exp-prep-skins" role="group" aria-label="选择涂装">
                  <span className="exp-prep-skins__label"><Palette size={12} /> 涂装</span>
                  {getSkinsForAircraft(selectedAircraftId).map((skin) => {
                    const owned = economy.unlockedSkins.includes(skin.id);
                    const currentSkin = resolveSkin(selectedAircraftId, selectedSkins?.[selectedAircraftId]);
                    const active = owned && skin.id === currentSkin.id;
                    const rarity = RARITY_META[skin.rarity];
                    return (
                      <button
                        key={skin.id}
                        type="button"
                        aria-pressed={active}
                        disabled={!owned}
                        className={`exp-prep-skin-pill ${active ? 'exp-prep-skin-pill--active' : ''} ${!owned ? 'exp-prep-skin-pill--locked' : ''}`}
                        style={{ '--skin-border': rarity.borderColor, '--skin-glow': rarity.glowColor } as CSSProperties}
                        onClick={() => { if (!owned) return; soundEngine.playSfx('ui_click'); onSelectSkin(selectedAircraftId, skin.id); }}
                      >
                        <span className="exp-prep-skin-swatch" aria-hidden="true">
                          <span style={{ background: skin.primaryColor }} />
                          <span style={{ background: skin.accentColor }} />
                        </span>
                        <span>{skin.nameZh}</span>
                        {!owned ? <Lock size={10} /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </section>
          </>
        )}
      </div>
    </ArcadeDialog>
    <ModeGuideModal open={guideOpen} mode="expedition" onClose={() => setGuideOpen(false)} />
    </>
  );
}
