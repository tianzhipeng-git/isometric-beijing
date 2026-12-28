import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowDownToLine, ArrowUpToLine, Award, BookMarked, Check, Compass, Heart, Lock, Plane, Ticket,
} from 'lucide-react';
import {
  canPurchaseAircraft, canPurchaseSkin, getAircraftCompositeLevel, getAircraftPrice,
  getSkinUnlockRule, isAircraftUnlocked, isSkinMilestoneMet, resolveAircraftBuild,
} from '../balance';
import { AIRCRAFT_BY_ID, AIRCRAFT_ROSTER } from '../data/aircraft';
import { getSkinsForAircraft, resolveSkin, SKIN_BY_ID } from '../data/skins';
import { getSkillIconUrl, preloadAllSkinSprites } from '../art/imageSprites';
import { getSkillSpec } from '../game/skills/registry';
import {
  FLIGHT_MODEL_META, RARITY_META, type AircraftId,
  type EconomyTransactionResult, type SkinId, type UpgradeTrackId,
} from '../types';
import type { PersistedProgress } from '../game/types';
import { soundEngine } from '../audio/soundEngine';
import { ArcadeDialog } from './ArcadeDialog';
import { HangarUpgradePanel } from './HangarUpgradePanel';
import { AircraftSpritePreview } from './PixelSpriteCanvas';
import { getSkinRarityLabelZh, SkinShowcaseCanvas } from './SkinShowcaseCanvas';
import { useMobileViewport } from './useMobileViewport';
import '../styles/hangar.css';
import '../styles/economy.css';

export interface HangarModalProps {
  open: boolean;
  onClose: () => void;
  selectedAircraft: AircraftId;
  progress: PersistedProgress;
  onSelectAircraft: (id: AircraftId) => void;
  onSelectSkin?: (aircraftId: AircraftId, skinId: SkinId) => void;
  onPurchaseAircraft: (aircraftId: AircraftId) => EconomyTransactionResult;
  onUpgradeTrack: (aircraftId: AircraftId, track: UpgradeTrackId) => EconomyTransactionResult;
  onPurchaseSkin: (skinId: SkinId) => EconomyTransactionResult;
  onTrialAircraft?: (aircraftId: AircraftId) => void;
  onOpenCodex?: () => void;
}

function ProfileBar({
  label, score10, deltaText, color,
}: {
  label: string; score10: number; deltaText?: string | null; color: string;
}) {
  const clamped = Math.max(1, Math.min(10, score10));
  const pct = Math.max(10, Math.min(100, Math.round(clamped * 10)));
  return (
    <div className="stat-bar-row">
      <div className="stat-bar-label">
        <span>{label}</span>
        <span className="mono-num">
          {Number.isInteger(clamped) ? clamped : clamped.toFixed(1)}/10
          {deltaText ? <strong className="stat-bar-delta"> {deltaText}</strong> : null}
        </span>
      </div>
      <div className="stat-bar-track">
        <div
          className="stat-bar-fill"
          style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${color}, var(--gold-bright))` }}
        />
      </div>
    </div>
  );
}

export function HangarModal({
  open, onClose, selectedAircraft, progress, onSelectAircraft, onSelectSkin,
  onPurchaseAircraft, onUpgradeTrack, onPurchaseSkin, onTrialAircraft, onOpenCodex,
}: HangarModalProps) {
  const { economy } = progress;
  const [previewId, setPreviewId] = useState<AircraftId>(selectedAircraft);
  const [previewSkinId, setPreviewSkinId] = useState<SkinId | null>(null);
  const [pendingSkinId, setPendingSkinId] = useState<SkinId | null>(null);
  const rosterRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setPreviewId(selectedAircraft);
      void preloadAllSkinSprites();
    }
    setPreviewSkinId(null);
    setPendingSkinId(null);
  }, [open, selectedAircraft]);

  const masteredSet = new Set<AircraftId>(progress.masteredAircraft);
  const craft = AIRCRAFT_BY_ID[previewId] ?? AIRCRAFT_BY_ID[selectedAircraft] ?? AIRCRAFT_ROSTER[0];
  const unlocked = isAircraftUnlocked(economy, craft.id);
  const compositeLevel = getAircraftCompositeLevel(economy, craft.id);
  const upgrades = economy.aircraftUpgrades[craft.id];
  const skill = getSkillSpec(craft.skillId);
  const modelMeta = FLIGHT_MODEL_META[craft.flightModel];
  const equippedSkin = resolveSkin(craft.id, progress.selectedSkins?.[craft.id]);
  const displayedSkin = resolveSkin(craft.id, previewSkinId ?? equippedSkin.id);
  const craftSkins = getSkinsForAircraft(craft.id);
  const isMastered = masteredSet.has(craft.id);

  const build = resolveAircraftBuild({
    aircraftId: craft.id,
    mode: 'express',
    upgrades: unlocked ? upgrades : undefined,
    baseSkillCooldownSec: skill.cooldownSec,
  });

  const baseCruise = craft.handling.stats.cruiseSpeed;
  const baseTurn = craft.handling.stats.turnRate;
  const speedBonusPct = Math.round(((build.stats.cruiseSpeed - baseCruise) / baseCruise) * 100);
  const turnBonusPct = Math.round(((build.stats.turnRate - baseTurn) / baseTurn) * 100);
  const hullGain = build.stats.maxHull - craft.handling.stats.maxHull;
  const effectiveCd = Number(build.effectiveSkillCooldownSec.toFixed(1));
  const cdReduced = effectiveCd < skill.cooldownSec - 0.05;

  const purchaseCheck = canPurchaseAircraft(economy, craft.id);
  const craftPrice = getAircraftPrice(craft.id);

  const displayedOwned = unlocked && economy.unlockedSkins.includes(displayedSkin.id);
  const { isTouchDevice, isMobileLandscape } = useMobileViewport();
  const isMobileUi = isTouchDevice || isMobileLandscape;

  useEffect(() => {
    if (!open || !isMobileLandscape) return;
    const activeTab = rosterRef.current?.querySelector<HTMLElement>('.hangar-tab--selected');
    activeTab?.scrollIntoView({ behavior: 'auto', inline: 'nearest', block: 'nearest' });
  }, [open, previewId, isMobileLandscape]);
  const displayedRule = getSkinUnlockRule(displayedSkin.id);
  const displayedMilestoneMet = isSkinMilestoneMet(economy, displayedSkin.id, progress.masteredAircraft);
  const displayedBuyCheck = canPurchaseSkin(economy, displayedSkin.id, progress.masteredAircraft);

  const stageStyle = {
    '--craft-accent': skill.color,
    '--craft-primary': displayedSkin.primaryColor,
    '--skin-glow': displayedSkin.vfx?.auraColor ?? displayedSkin.exhaust.outerColor,
  } as CSSProperties;

  const handleSelectRosterTab = (id: AircraftId) => {
    soundEngine.playSfx('ui_click');
    setPreviewId(id);
    setPreviewSkinId(null);
    setPendingSkinId(null);
    if (isAircraftUnlocked(economy, id)) onSelectAircraft(id);
  };

  const handleBuyAircraft = () => {
    const res = onPurchaseAircraft(craft.id);
    if (res.ok) {
      soundEngine.playSfx('ui_click');
      onSelectAircraft(craft.id);
    }
  };

  const handleSkinSelect = (skinId: SkinId) => {
    const owned = unlocked && economy.unlockedSkins.includes(skinId);
    setPreviewSkinId(skinId);
    if (owned) {
      soundEngine.playSfx('ui_click');
      onSelectSkin?.(craft.id, skinId);
    } else {
      soundEngine.playSfx('ui_hover');
    }
  };

  const pendingSkin = pendingSkinId ? SKIN_BY_ID[pendingSkinId] ?? null : null;
  const pendingSkinRule = pendingSkin ? getSkinUnlockRule(pendingSkin.id) : null;
  const pendingSkinCheck = pendingSkin
    ? canPurchaseSkin(economy, pendingSkin.id, progress.masteredAircraft)
    : null;
  const pendingSkinPrice = pendingSkinRule?.price ?? 0;
  const pendingSkinRarity = pendingSkin ? RARITY_META[pendingSkin.rarity] : null;

  const handleConfirmPurchaseSkin = () => {
    if (!pendingSkin) return;
    const res = onPurchaseSkin(pendingSkin.id);
    if (res.ok) {
      if (pendingSkin.audioSignature) soundEngine.playSkinSignature(pendingSkin.audioSignature);
      else soundEngine.playSfx('ui_click');
      setPreviewSkinId(pendingSkin.id);
      onSelectSkin?.(craft.id, pendingSkin.id);
    }
    setPendingSkinId(null);
  };

  return (
    <>
      <ArcadeDialog
        open={open}
        onClose={onClose}
        titleZh="云端机库"
        icon={<Plane size={20} color="var(--gold-bright)" />}
        headerExtra={
          <span className="sky-coin-pill sky-coin-pill--compact mono-num" aria-label="航券余额">
            <Ticket size={14} color="var(--gold-bright)" />
            <span className="sky-coin-pill__label">航券</span>
            <span>{economy.skyCoins.toLocaleString('zh-CN')}</span>
          </span>
        }
        maxWidth={980}
        footer={
          <>
            {onOpenCodex ? (
              <button
                type="button"
                className="arcade-btn arcade-btn--ghost"
                onClick={() => { soundEngine.playSfx('ui_click'); onOpenCodex(); }}
              >
                <BookMarked size={15} /> 技能图鉴
              </button>
            ) : null}
            {!unlocked && onTrialAircraft ? (
              <button
                type="button"
                className="arcade-btn arcade-btn--jade"
                onClick={() => { soundEngine.playSfx('ui_click'); onTrialAircraft(craft.id); }}
              >
                <Compass size={15} /> 自由试飞
              </button>
            ) : null}
            <button
              type="button"
              className="arcade-btn arcade-btn--gold"
              onClick={() => { soundEngine.playSfx('ui_click'); onClose(); }}
            >
              {unlocked ? '确认出击' : '关闭'}
            </button>
          </>
        }
      >
        <div className="hangar-showcase" style={stageStyle}>
          <div ref={rosterRef} className="hangar-roster" role="radiogroup" aria-label="选择战机">
            {AIRCRAFT_ROSTER.map((item) => {
              const isPreviewed = craft.id === item.id;
              const isEquipped = selectedAircraft === item.id;
              const itemUnlocked = isAircraftUnlocked(economy, item.id);
              const itemLv = getAircraftCompositeLevel(economy, item.id);
              const itemPrice = getAircraftPrice(item.id);
              const itemSkill = getSkillSpec(item.skillId);
              const itemSkin = resolveSkin(item.id, progress.selectedSkins?.[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={isPreviewed}
                  className={`hangar-tab ${isPreviewed ? 'hangar-tab--selected' : ''} ${!itemUnlocked ? 'hangar-tab--locked' : ''}`}
                  style={{ '--craft-accent': itemSkill.color } as CSSProperties}
                  onMouseEnter={() => soundEngine.playSfx('ui_hover')}
                  onClick={() => handleSelectRosterTab(item.id)}
                >
                  <AircraftSpritePreview
                    aircraftId={item.id}
                    skinId={itemSkin.id}
                    size={isMobileLandscape ? 26 : 40}
                    animate={isPreviewed}
                  />
                  <div className="hangar-tab__info">
                    <span className="hangar-tab__name">{item.nameZh}</span>
                    {itemUnlocked ? (
                      <span className="hangar-tab__lv mono-num">Lv.{itemLv}</span>
                    ) : (
                      <span className="hangar-tab__price mono-num">
                        <Lock size={9} /> {itemPrice.toLocaleString('zh-CN')}
                      </span>
                    )}
                  </div>
                  {isEquipped && itemUnlocked ? (
                    <span className="hangar-tab__check" title="当前出战" aria-hidden="true">
                      <Check size={isMobileLandscape ? 10 : 11} />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="hangar-hero">
            <div className={`hangar-pedestal hangar-pedestal--${displayedSkin.rarity}`}>
              <div className="hangar-pedestal__badges">
                <span className="hangar-hull-pill mono-num" title="机身耐久">
                  <Heart size={11} fill="currentColor" /> ×{build.stats.maxHull}
                  {hullGain > 0 ? <em className="hangar-hull-pill__plus">+{hullGain}</em> : null}
                </span>
                <span
                  className="hangar-model-pill"
                  style={{ borderColor: modelMeta.accentColor, color: modelMeta.accentColor }}
                >
                  {craft.flightModelTagZh}
                </span>
                {craft.handling.innateUltraLow ? (
                  <span className="hangar-selected-pill" style={{ background: '#18E0C0', color: '#05221e' }}>
                    <ArrowDownToLine size={10} /> 超低空
                  </span>
                ) : null}
                {craft.handling.innateStratosphere ? (
                  <span className="hangar-selected-pill" style={{ background: '#C985FF', color: '#1b072e' }}>
                    <ArrowUpToLine size={10} /> 平流层
                  </span>
                ) : null}
              </div>

              <SkinShowcaseCanvas aircraftId={craft.id} skin={displayedSkin} height={isMobileLandscape ? 136 : 244} />

              {craftSkins.length > 0 ? (
                <div className="hangar-skins" role="radiogroup" aria-label="涂装方案">
                  {craftSkins.map((skin) => {
                    const owned = unlocked && economy.unlockedSkins.includes(skin.id);
                    const equipped = owned && skin.id === equippedSkin.id;
                    const selected = skin.id === displayedSkin.id;
                    const rarity = RARITY_META[skin.rarity];
                    const rule = getSkinUnlockRule(skin.id);
                    const rarityLabel = getSkinRarityLabelZh(skin.rarity);
                    const metaText = owned
                      ? rarityLabel
                      : rule && rule.price > 0
                        ? `${rule.price.toLocaleString('zh-CN')} 航券`
                        : rarityLabel;

                    return (
                      <button
                        key={skin.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        className={`hangar-skin-card hangar-skin-card--${skin.rarity} ${selected ? 'hangar-skin-card--active' : ''} ${!owned ? 'hangar-skin-card--locked' : ''}`}
                        style={{
                          '--rarity-border': rarity.borderColor,
                          '--rarity-glow': rarity.glowColor,
                          '--rarity-text': rarity.textColor,
                        } as CSSProperties}
                        onMouseEnter={() => soundEngine.playSfx('ui_hover')}
                        onClick={() => handleSkinSelect(skin.id)}
                      >
                        <div className="hangar-skin-card__thumb">
                          <AircraftSpritePreview
                            aircraftId={craft.id}
                            skinId={skin.id}
                            size={isMobileLandscape ? 32 : 46}
                            animate={false}
                            dimmed={!owned && !selected}
                            showRarityGlow
                          />
                          {equipped ? (
                            <span className="hangar-skin-card__equip-dot" title="已装配" aria-hidden="true">
                              <Check size={10} />
                            </span>
                          ) : !owned ? (
                            <span className="hangar-skin-card__lock-dot" aria-hidden="true">
                              <Lock size={9} />
                            </span>
                          ) : null}
                        </div>
                        <span className="hangar-skin-card__name">{skin.nameZh}</span>
                        <span className={`hangar-skin-card__meta hangar-skin-card__meta--${skin.rarity} mono-num`}>
                          {metaText}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {!displayedOwned ? (
                <div className="hangar-skin-action">
                  {displayedBuyCheck.ok ? (
                    <button
                      type="button"
                      className="arcade-btn arcade-btn--gold arcade-btn--sm hangar-skin-action__btn mono-num"
                      onClick={() => {
                        soundEngine.playSfx('ui_click');
                        setPendingSkinId(displayedSkin.id);
                      }}
                    >
                      <Ticket size={13} />
                      <span>解锁涂装 · {(displayedRule?.price ?? 0).toLocaleString('zh-CN')} 航券</span>
                    </button>
                  ) : (
                    <span className="hangar-skin-action__lock mono-num">
                      <Lock size={12} />
                      {!unlocked
                        ? '需先解锁战机'
                        : displayedRule?.requiresMilestone && !displayedMilestoneMet
                          ? '需 Lv.5 或精通'
                          : `航券不足 · ${(displayedRule?.price ?? 0).toLocaleString('zh-CN')}`}
                    </span>
                  )}
                </div>
              ) : null}

              <div className={`hangar-mastery ${isMastered ? 'hangar-mastery--earned' : ''}`}>
                <Award size={13} />
                <span>{isMastered ? `已授勋 · ${craft.mastery.badgeZh}` : craft.mastery.goalZh}</span>
              </div>
            </div>

            <div className="hangar-specs">
              <div className="hangar-specs__head">
                <div className="hangar-specs__title-row">
                  <h2 className="hangar-specs__name">{craft.nameZh}</h2>
                  {unlocked ? (
                    <span className="econ-lv-pill mono-num">Lv.{compositeLevel}</span>
                  ) : (
                    <span className="hangar-locked-tag"><Lock size={11} /> 未解锁</span>
                  )}
                </div>
                <span className="hangar-specs__role">{craft.roleZh}</span>
              </div>

              <div className="stat-bars">
                <ProfileBar
                  label="极速"
                  score10={Math.min(10, craft.handling.ratings.speed + speedBonusPct * 0.08)}
                  deltaText={speedBonusPct > 0 ? `+${speedBonusPct}%` : null}
                  color={skill.color}
                />
                <ProfileBar
                  label="机动"
                  score10={Math.min(10, craft.handling.ratings.agility + turnBonusPct * 0.08)}
                  deltaText={turnBonusPct > 0 ? `+${turnBonusPct}%` : null}
                  color={skill.color}
                />
                <ProfileBar
                  label="抗风"
                  score10={Math.min(10, craft.handling.ratings.durability + (upgrades?.airframe ?? 0) * 0.4)}
                  deltaText={hullGain > 0 ? `耐久+${hullGain}` : null}
                  color={skill.color}
                />
                <ProfileBar label="高空" score10={craft.handling.ratings.altitude} color={skill.color} />
              </div>

              {unlocked ? (
                <HangarUpgradePanel aircraftId={craft.id} economy={economy} onUpgradeTrack={onUpgradeTrack} />
              ) : (
                <div className="hangar-unlock-panel">
                  <div className="hangar-unlock-panel__price">
                    <span className="hangar-unlock-panel__label">解锁价格</span>
                    <span className="hangar-unlock-panel__val mono-num">
                      <Ticket size={16} color="var(--gold-bright)" />
                      {craftPrice.toLocaleString('zh-CN')} 航券
                    </span>
                  </div>
                  <div className="hangar-unlock-panel__actions">
                    {onTrialAircraft ? (
                      <button
                        type="button"
                        className="arcade-btn arcade-btn--ghost arcade-btn--sm"
                        onClick={() => { soundEngine.playSfx('ui_click'); onTrialAircraft(craft.id); }}
                      >
                        <Compass size={13} /> 自由试飞
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="arcade-btn arcade-btn--gold arcade-btn--sm"
                      disabled={!purchaseCheck.ok}
                      title={purchaseCheck.reasonZh}
                      onClick={handleBuyAircraft}
                    >
                      {purchaseCheck.ok ? '购买战机' : '航券不足'}
                    </button>
                  </div>
                </div>
              )}

              <div className="hangar-skill-box">
                <img src={getSkillIconUrl(skill.id)} alt="" width={38} height={38} className="hangar-skill-icon" />
                <div className="hangar-skill-box__body">
                  <div className="hangar-skill-box__head">
                    <span className="hangar-skill-box__title">{skill.nameZh}</span>
                    <span className={`hangar-skill-box__meta mono-num ${cdReduced ? 'hangar-skill-box__meta--boost' : ''}`}>
                      {isMobileUi ? `${effectiveCd}s CD · ${skill.durationSec}s` : `[E] · ${effectiveCd}s CD · ${skill.durationSec}s`}
                    </span>
                  </div>
                  <p className="hangar-skill-box__desc">{skill.shortDescZh}</p>
                </div>
              </div>

              <div className="hangar-passive">
                <strong>被动 · {craft.passiveNameZh}：</strong>
                {craft.passiveDescZh}
              </div>
            </div>
          </div>
        </div>
      </ArcadeDialog>

      <ArcadeDialog
        open={Boolean(pendingSkin && pendingSkinRarity)}
        onClose={() => setPendingSkinId(null)}
        titleZh="确认购买涂装"
        icon={<Ticket size={18} color="var(--gold-bright)" />}
        maxWidth={420}
        footer={
          <>
            <button
              type="button"
              className="arcade-btn arcade-btn--ghost"
              autoFocus
              onClick={() => { soundEngine.playSfx('ui_click'); setPendingSkinId(null); }}
            >
              取消
            </button>
            <button
              type="button"
              className="arcade-btn arcade-btn--gold"
              disabled={!pendingSkinCheck?.ok}
              onClick={handleConfirmPurchaseSkin}
            >
              确认购买
            </button>
          </>
        }
      >
        {pendingSkin && pendingSkinRarity ? (
          <div
            className="hangar-skin-confirm"
            style={{
              '--rarity-border': pendingSkinRarity.borderColor,
              '--rarity-glow': pendingSkinRarity.glowColor,
              '--rarity-text': pendingSkinRarity.textColor,
            } as CSSProperties}
          >
            <div className="hangar-skin-confirm__stage">
              <SkinShowcaseCanvas aircraftId={craft.id} skin={pendingSkin} compact height={146} />
            </div>
            <div className="hangar-skin-confirm__title">
              <strong>{pendingSkin.nameZh}</strong>
              <span className={`skin-rarity-tag skin-rarity-tag--${pendingSkin.rarity}`}>
                {getSkinRarityLabelZh(pendingSkin.rarity)}
              </span>
            </div>
            <div className="hangar-skin-confirm__cost mono-num">
              <span>消耗</span>
              <strong className="hangar-skin-confirm__price">
                <Ticket size={14} color="var(--gold-bright)" />
                {pendingSkinPrice.toLocaleString('zh-CN')} 航券
              </strong>
            </div>
            <div className="hangar-skin-confirm__bal mono-num">
              <span>购买后余</span>
              <span>{Math.max(0, economy.skyCoins - pendingSkinPrice).toLocaleString('zh-CN')} 航券</span>
            </div>
          </div>
        ) : null}
      </ArcadeDialog>
    </>
  );
}
