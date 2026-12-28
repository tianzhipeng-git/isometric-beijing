import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Award, Check, Coins, HelpCircle, Lock, Package, Plane, Star } from 'lucide-react';
import {
  getAircraftCompositeLevel,
  getModeDifficultyMapping,
  isAircraftUnlocked,
  resolveAircraftBuild,
} from '../balance';
import { getCourierIconUrl } from '../art/imageSprites';
import { soundEngine } from '../audio/soundEngine';
import { AIRCRAFT_ROSTER } from '../data/aircraft';
import {
  COURIER_RIGS,
  COURIER_SHIFTS,
  getCourierSpecForAircraft,
} from '../data/courierCatalog';
import { resolveSkin } from '../data/skins';
import { computeCourierRigRepairCost } from '../game/courierCareer';
import {
  COURIER_RANK_META,
  type AircraftId,
  type CourierLoadoutConfig,
  type CourierProfile,
  type CourierRigId,
  type CourierShiftId,
  type EconomyState,
  type ExchangeTransactionResult,
  type SkinId,
} from '../types';
import { ArcadeDialog } from './ArcadeDialog';
import { useMobileViewport } from './useMobileViewport';
import { CurrencyExchangeBar } from './CurrencyExchangeBar';
import { ModeGuideModal } from './ModeGuideModal';
import { AircraftSpritePreview } from './PixelSpriteCanvas';
import '../styles/courier-modals.css';
import '../styles/economy.css';

export interface CourierPrepModalProps {
  open: boolean;
  profile: CourierProfile;
  economy: EconomyState;
  selectedAircraftId: AircraftId;
  selectedSkins?: Record<AircraftId, SkinId>;
  onSelectAircraft: (id: AircraftId) => void;
  onExchangeCourierFunds: (amount?: number) => ExchangeTransactionResult;
  onOpenHangar?: () => void;
  onUpgradeRig: (rigId: CourierRigId) => boolean;
  onSetLoadout: (config: CourierLoadoutConfig) => void;
  onLaunch: (config: CourierLoadoutConfig) => void;
  onClose: () => void;
}

const fmtYuan = (n: number) => `¥${Math.max(0, Math.round(n)).toLocaleString('zh-CN')}`;
const fmtRecLevel = (lv: number) => (lv >= 5 ? '推荐 Lv.5' : `推荐 Lv.${lv}+`);

function resolveInitialShift(profile: CourierProfile): CourierShiftId {
  if (profile.unlockedShiftIds.includes(profile.lastShiftId)) {
    return profile.lastShiftId;
  }
  return profile.unlockedShiftIds[0] ?? 'morning_core';
}

function sanitizeEquippedRigs(
  rigs: readonly CourierRigId[],
  profile: CourierProfile,
  maxSlots: number
): CourierRigId[] {
  const result: CourierRigId[] = [];
  for (const id of rigs) {
    if (result.length >= maxSlots) break;
    if ((profile.rigLevels[id] ?? 0) >= 1 && !result.includes(id)) {
      result.push(id);
    }
  }
  return result;
}

export function CourierPrepModal({
  open,
  profile,
  economy,
  selectedAircraftId,
  selectedSkins,
  onSelectAircraft,
  onExchangeCourierFunds,
  onOpenHangar,
  onUpgradeRig,
  onSetLoadout,
  onLaunch,
  onClose,
}: CourierPrepModalProps) {
  const rankMeta =
    COURIER_RANK_META[Math.max(0, Math.min(COURIER_RANK_META.length - 1, profile.rankLevel - 1))];
  const maxSlots = rankMeta.maxLoadoutSlots;

  const [shiftId, setShiftId] = useState<CourierShiftId>(() => resolveInitialShift(profile));
  const [equippedRigs, setEquippedRigs] = useState<CourierRigId[]>(() =>
    sanitizeEquippedRigs(profile.lastEquippedRigs, profile, maxSlots)
  );
  const [guideOpen, setGuideOpen] = useState(false);

  const prevOpenRef = useRef(false);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;
    const latest = profileRef.current;
    const latestRank =
      COURIER_RANK_META[Math.max(0, Math.min(COURIER_RANK_META.length - 1, latest.rankLevel - 1))];
    setShiftId(resolveInitialShift(latest));
    setEquippedRigs(sanitizeEquippedRigs(latest.lastEquippedRigs, latest, latestRank.maxLoadoutSlots));
  }, [open]);

  const currentCraftLevel = getAircraftCompositeLevel(economy, selectedAircraftId);
  const currentCraftUnlocked = isAircraftUnlocked(economy, selectedAircraftId);

  const handleSelectShift = (nextId: CourierShiftId) => {
    if (!profile.unlockedShiftIds.includes(nextId)) return;
    soundEngine.playSfx('ui_click');
    setShiftId(nextId);
    onSetLoadout({ shiftId: nextId, equippedRigs });
  };

  const handleToggleRig = (rigId: CourierRigId) => {
    const lvl = profile.rigLevels[rigId] ?? 0;
    if (lvl <= 0) return;
    let next: CourierRigId[];
    if (equippedRigs.includes(rigId)) {
      next = equippedRigs.filter((id) => id !== rigId);
    } else {
      if (equippedRigs.length >= maxSlots) return;
      next = [...equippedRigs, rigId];
    }
    soundEngine.playSfx('ui_click');
    setEquippedRigs(next);
    onSetLoadout({ shiftId, equippedRigs: next });
  };

  const handleUpgrade = (rigId: CourierRigId) => {
    const prevLvl = profile.rigLevels[rigId] ?? 0;
    const ok = onUpgradeRig(rigId);
    if (!ok) return;
    soundEngine.playSfx('ui_click');
    if (prevLvl === 0 && !equippedRigs.includes(rigId) && equippedRigs.length < maxSlots) {
      const next = [...equippedRigs, rigId];
      setEquippedRigs(next);
      onSetLoadout({ shiftId, equippedRigs: next });
    }
  };

  const handleLaunch = () => {
    if (!currentCraftUnlocked) return;
    soundEngine.playSfx('ui_click');
    const config: CourierLoadoutConfig = { shiftId, equippedRigs: [...equippedRigs] };
    onSetLoadout(config);
    onLaunch(config);
  };

  const selectedShift = COURIER_SHIFTS.find((s) => s.id === shiftId) ?? COURIER_SHIFTS[0];
  const crashRepairCost = computeCourierRigRepairCost(profile, equippedRigs);
  const { isTouchDevice, isMobileLandscape } = useMobileViewport();
  const isMobileUi = isTouchDevice || isMobileLandscape;

  return (
    <>
    <ArcadeDialog
      open={open}
      onClose={onClose}
      titleZh="专送整备"
      icon={<Package size={20} color="var(--gold-bright)" />}
      headerExtra={
        <button
          type="button"
          className="arcade-btn arcade-btn--ghost arcade-btn--sm"
          onClick={() => {
            soundEngine.playSfx('ui_click');
            setGuideOpen(true);
          }}
        >
          <HelpCircle size={14} color="var(--gold-bright)" />
          <span>玩法说明</span>
        </button>
      }
      maxWidth={920}
      footer={
        <div className="cr-prep-footer">
          <div className="cr-prep-footer__info">
            <span>{selectedShift.nameZh}</span>
            <strong className="mono-num">
              装备 {equippedRigs.length}/{maxSlots}
            </strong>
            {crashRepairCost > 0 ? (
              <span className="cr-prep-footer__repair mono-num">
                坠毁维修 {fmtYuan(crashRepairCost)}
              </span>
            ) : null}
          </div>
          <div className="cr-prep-footer__actions">
            <button
              type="button"
              className="arcade-btn arcade-btn--ghost"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onClose();
              }}
            >
              返回
            </button>
            <button
              type="button"
              className="arcade-btn arcade-btn--primary"
              disabled={!currentCraftUnlocked}
              onClick={handleLaunch}
            >
              出班专送
            </button>
          </div>
        </div>
      }
    >
      <div className="cr-prep-root">
        {/* Career Rank / Rating / Funds Bar */}
        <div className="cr-prep-career">
          <div className="cr-prep-career__group">
            <span
              className="cr-prep-rank-chip mono-num"
              style={{ '--rank-color': rankMeta.color } as CSSProperties}
            >
              <Award size={14} /> Lv.{rankMeta.level} {rankMeta.titleZh}
            </span>
            <span className="econ-lv-pill mono-num">当前机型 Lv.{currentCraftLevel}</span>
            <span className="cr-prep-metric mono-num">
              <Star size={14} color="var(--gold-bright)" fill="var(--gold-bright)" />
              <strong>{profile.careerRating.toFixed(2)}</strong>
            </span>
            <span className="cr-prep-metric mono-num">
              <span>达标</span>
              <strong>{profile.completedShifts} 班</strong>
            </span>
          </div>

          <div className="cr-prep-metric cr-prep-metric--gold mono-num">
            <Coins size={16} color="var(--gold-bright)" />
            <span>专送余额</span>
            <strong>{fmtYuan(profile.courierFunds)}</strong>
          </div>
        </div>

        <CurrencyExchangeBar
          source="courierFunds"
          currentSourceBalance={profile.courierFunds}
          skyCoins={economy.skyCoins}
          onExchange={onExchangeCourierFunds}
        />

        {/* Shift Selector */}
        <section className="cr-prep-section" aria-label="班次合同">
          <div className="cr-prep-section__label">班次合同</div>
          <div className="cr-prep-shifts" role="radiogroup" aria-label="选择班次">
            {COURIER_SHIFTS.map((shift) => {
              const unlocked = profile.unlockedShiftIds.includes(shift.id);
              const selected = shiftId === shift.id;
              const mapping = getModeDifficultyMapping('courier', shift.id);
              const recLv = mapping?.recommendedLevel ?? 1;
              const lvMet = currentCraftLevel >= recLv;
              return (
                <button
                  key={shift.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={!unlocked}
                  style={{ '--shift-accent': shift.accentColor } as CSSProperties}
                  className={`cr-prep-shift ${selected ? 'cr-prep-shift--selected' : ''} ${
                    !unlocked ? 'cr-prep-shift--locked' : ''
                  }`}
                  onMouseEnter={() => unlocked && soundEngine.playSfx('ui_hover')}
                  onClick={() => handleSelectShift(shift.id)}
                >
                  <div className="cr-prep-shift__head">
                    <span className="cr-prep-shift__name">{shift.nameZh}</span>
                    <span className="cr-prep-shift__surge mono-num">
                      {shift.baseSurge}×→{shift.rushSurge}×
                    </span>
                  </div>
                  <div className="cr-prep-shift__foot">
                    {unlocked ? (
                      <span className="cr-prep-shift__stats mono-num">
                        {shift.durationSec}s · {shift.targetOrders} 单 · {fmtYuan(shift.targetEarnings)}
                      </span>
                    ) : (
                      <span className="cr-prep-shift__lock">
                        <Lock size={11} />
                        <span>{shift.unlockHintZh}</span>
                      </span>
                    )}
                    <span
                      className={`econ-rec-badge mono-num ${
                        lvMet ? 'econ-rec-badge--met' : 'econ-rec-badge--warn'
                      }`}
                    >
                      {fmtRecLevel(recLv)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* 6 Persistent Rig Upgrades & Loadout Slot Toggles */}
        <section className="cr-prep-section" aria-label="专送装备研发与装配">
          <div className="cr-prep-section__head">
            <span className="cr-prep-section__label">专送装备</span>
            <span className="cr-prep-slots-pill mono-num">
              装配槽 {equippedRigs.length}/{maxSlots}
              {rankMeta.level < 2 ? '（Lv.2 解锁 3 槽）' : ''}
            </span>
          </div>
          <div className="cr-prep-rigs">
            {COURIER_RIGS.map((rig) => {
              const lvl = profile.rigLevels[rig.id] ?? 0;
              const isEquipped = equippedRigs.includes(rig.id);
              const isMax = lvl >= 3;
              const nextCost = isMax ? 0 : rig.costs[lvl];
              const canAfford = !isMax && profile.courierFunds >= nextCost;
              const canEquip = lvl >= 1 && (isEquipped || equippedRigs.length < maxSlots);
              const desc = rig.descByLevel[Math.max(0, Math.min(2, lvl > 0 ? lvl - 1 : 0))];

              return (
                <div
                  key={rig.id}
                  style={{ '--rig-accent': rig.accentColor } as CSSProperties}
                  className={`cr-prep-rig ${isEquipped ? 'cr-prep-rig--equipped' : ''}`}
                >
                  <div className="cr-prep-rig__icon">
                    <img src={getCourierIconUrl(rig.iconId)} alt={rig.nameZh} />
                  </div>

                  <div className="cr-prep-rig__body">
                    <div className="cr-prep-rig__head">
                      <span className="cr-prep-rig__name">{rig.nameZh}</span>
                      <span className="cr-prep-rig__lvl mono-num">Lv.{lvl}/3</span>
                    </div>
                    <div className="cr-prep-rig__desc">{desc}</div>
                  </div>

                  <div className="cr-prep-rig__actions">
                    {lvl >= 1 ? (
                      <button
                        type="button"
                        className={`cr-rig-btn ${isEquipped ? 'cr-rig-btn--equip-on' : ''}`}
                        disabled={!canEquip}
                        onClick={() => handleToggleRig(rig.id)}
                      >
                        {isEquipped ? (
                          <>
                            <Check size={11} /> 已装配
                          </>
                        ) : (
                          '装配'
                        )}
                      </button>
                    ) : null}

                    {isMax ? (
                      <span className="cr-rig-btn cr-rig-btn--max">满级</span>
                    ) : (
                      <button
                        type="button"
                        className="cr-rig-btn cr-rig-btn--upgrade mono-num"
                        disabled={!canAfford}
                        title={lvl > 0 ? `下一级：${rig.descByLevel[lvl]}` : rig.descByLevel[0]}
                        onClick={() => handleUpgrade(rig.id)}
                      >
                        {lvl === 0 ? '研发' : '升级'} {fmtYuan(nextCost)}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Aircraft Courier Spec Preview (4×2 compact grid for all 8 aircraft) */}
        <section className="cr-prep-section" aria-label="出班机型">
          <div className="cr-prep-section__head">
            <span className="cr-prep-section__label">出班机型</span>
            {onOpenHangar ? (
              <button
                type="button"
                className="cr-prep-hangar-btn"
                onClick={() => {
                  soundEngine.playSfx('ui_click');
                  onOpenHangar();
                }}
              >
                <Plane size={12} /> 机库强化与解锁
              </button>
            ) : null}
          </div>
          <div className="cr-prep-crafts" role="radiogroup" aria-label="选择出班机型">
            {AIRCRAFT_ROSTER.map((craft) => {
              const unlocked = isAircraftUnlocked(economy, craft.id);
              const selected = unlocked && selectedAircraftId === craft.id;
              const craftSkin = resolveSkin(craft.id, selectedSkins?.[craft.id]);
              const craftLv = getAircraftCompositeLevel(economy, craft.id);
              const base = getCourierSpecForAircraft(craft.id);
              const resolved = resolveAircraftBuild({
                aircraftId: craft.id,
                mode: 'courier',
                upgrades: unlocked ? economy.aircraftUpgrades[craft.id] : undefined,
                courierShiftId: shiftId,
                courierRigLevels: profile.rigLevels,
                equippedCourierRigs: equippedRigs,
              }).courier;

              return (
                <button
                  key={craft.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={!unlocked}
                  title={unlocked ? base.skillSynergyDescZh : '请先在机库解锁'}
                  className={`cr-prep-craft ${selected ? 'cr-prep-craft--selected' : ''} ${
                    !unlocked ? 'cr-prep-craft--locked' : ''
                  }`}
                  onMouseEnter={() => unlocked && soundEngine.playSfx('ui_hover')}
                  onClick={() => {
                    if (!unlocked) return;
                    soundEngine.playSfx('ui_click');
                    onSelectAircraft(craft.id);
                  }}
                >
                  <div className="cr-prep-craft__top">
                    <AircraftSpritePreview
                      aircraftId={craft.id}
                      skinId={craftSkin.id}
                      size={34}
                      animate={selected}
                    />
                    <div className="cr-prep-craft__title">
                      <div className="cr-prep-craft__name-row">
                        <span className="cr-prep-craft__name">{craft.nameZh}</span>
                        {unlocked ? (
                          <span className="cr-prep-craft__lv mono-num">Lv.{craftLv}</span>
                        ) : (
                          <span className="cr-prep-craft__lock">
                            <Lock size={9} />
                          </span>
                        )}
                      </div>
                      <span className="cr-prep-craft__role">
                        {unlocked
                          ? isMobileUi
                            ? `${base.roleZh} · ${base.skillSynergyNameZh}`
                            : `${base.roleZh} · [E] ${base.skillSynergyNameZh}`
                          : '未解锁'}
                      </span>
                    </div>
                  </div>
                  <div className="cr-prep-craft__specs mono-num">
                    <span className={resolved.cols > base.cols || resolved.rows > base.rows ? 'cr-prep-craft__boost' : ''}>
                      {resolved.cols}×{resolved.rows}箱
                    </span>
                    <span className={resolved.maxWeightKg > base.maxWeightKg ? 'cr-prep-craft__boost' : ''}>
                      {Math.round(resolved.maxWeightKg)}kg
                    </span>
                    <span className={resolved.insulatedSlots > base.insulatedSlots ? 'cr-prep-craft__boost' : ''}>
                      温{resolved.insulatedSlots}
                    </span>
                    <span className={resolved.paddedSlots > base.paddedSlots ? 'cr-prep-craft__boost' : ''}>
                      震{resolved.paddedSlots}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </ArcadeDialog>
    <ModeGuideModal open={guideOpen} mode="courier" onClose={() => setGuideOpen(false)} />
    </>
  );
}
