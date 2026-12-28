import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  CloudLightning,
  CloudSnow,
  HelpCircle,
  LayoutGrid,
  Moon,
  Palette,
  Pause,
  Play,
  Sun,
  Sunrise,
  Sunset,
  Trophy,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import {
  MAP_CONSTANTS,
  WEATHER_META,
  type AircraftId,
  type ContractCondition,
  type PaintStroke,
  type SkinId,
  type WeatherType,
} from '../types';
import type { ModeAction } from '../game/modes/types';
import type { HudSnapshot, VirtualFlightInput } from '../game/types';
import { soundEngine } from '../audio/soundEngine';
import { BeijingRadar } from './BeijingRadar';
import { HudActBanner } from './HudActBanner';
import { HudAltitudeRail } from './HudAltitudeRail';
import { HudScoreCluster } from './HudScoreCluster';
import { HudStageTracker } from './HudSkillDock';
import { HudTouchControls } from './HudTouchControls';
import { ModeHudSlot } from './ModeHudSlot';
import { useMobileViewport } from './useMobileViewport';

export interface FlightHudProps {
  snapshot: HudSnapshot;
  paintStrokes: readonly PaintStroke[];
  onPause: () => void;
  onToggleMute: () => void;
  onModeAction: (action: ModeAction) => void;
  onSelectSkin?: (aircraftId: AircraftId, skinId: SkinId) => void;
  onOpenPassport: () => void;
  onOpenCodex: () => void;
  onOpenGuide: () => void;
  onToggleMapStyle: () => void;
  mapStyleOpen: boolean;
  onSetVirtualInput: (input: Partial<VirtualFlightInput>) => void;
  onTriggerSkill: () => void;
  onTriggerPowerDive: () => void;
  onFinishRunEarly?: () => void;
}

const WEATHER_ICONS: Record<WeatherType, typeof Sun> = {
  dawn: Sunrise,
  noon: Sun,
  sunset: Sunset,
  night: Moon,
  storm: CloudLightning,
  snow: CloudSnow,
};

const CONDITION_HINT: Record<ContractCondition, string | null> = {
  any: null,
  low_pass: '低空精准 +50%',
  dive_finish: '俯冲冲线奖励',
  boost_pass: '喷射穿标奖励',
};

const [FX, FY, FW, FH] = MAP_CONSTANTS.FINE_BOUNDS;

export function FlightHud({
  snapshot,
  paintStrokes,
  onPause,
  onToggleMute,
  onModeAction,
  onSelectSkin,
  onOpenPassport,
  onOpenCodex,
  onOpenGuide,
  onToggleMapStyle,
  mapStyleOpen,
  onSetVirtualInput,
  onTriggerSkill,
  onTriggerPowerDive,
  onFinishRunEarly,
}: FlightHudProps) {
  const [displayScore, setDisplayScore] = useState(snapshot.score);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [radarExpanded, setRadarExpanded] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const { width: vw, height: vh, isMobileLandscape } = useMobileViewport();
  const currentScoreRef = useRef(snapshot.score);
  const targetScoreRef = useRef(snapshot.score);
  targetScoreRef.current = snapshot.score;

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreMenuOpen]);

  useEffect(() => {
    if (currentScoreRef.current === snapshot.score) return;
    let rafId = 0;
    const step = () => {
      const diff = targetScoreRef.current - currentScoreRef.current;
      if (Math.abs(diff) <= 4) {
        currentScoreRef.current = targetScoreRef.current;
        setDisplayScore(targetScoreRef.current);
        return;
      }
      currentScoreRef.current = Math.round(currentScoreRef.current + diff * 0.26);
      setDisplayScore(currentScoreRef.current);
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [snapshot.score]);

  const { rules } = snapshot;
  const weatherMeta = WEATHER_META[snapshot.weather.phase];
  const WeatherIcon = WEATHER_ICONS[snapshot.weather.phase];
  const primary = snapshot.primaryContract;
  const isOuterBeijing =
    snapshot.playerCoord.x < FX ||
    snapshot.playerCoord.x > FX + FW ||
    snapshot.playerCoord.y < FY ||
    snapshot.playerCoord.y > FY + FH;

  const isSkywritingAuto =
    snapshot.mode === 'skywriting' && snapshot.skywriting?.phase !== 'manual_takeover';

  return (
    <div className={`flight-hud ${snapshot.feverActive ? 'flight-hud--fever' : ''} ${radarExpanded ? 'flight-hud--radar-expanded' : ''}`}>
      {/* Off-Screen Directional Compass Pins (edge-aware; capped on mobile landscape to keep sky clear) */}
      {snapshot.compassTargets
        .filter((t) => !t.onScreen)
        .slice(0, isMobileLandscape ? 2 : snapshot.compassTargets.length)
        .map((target) => {
          const deg = (target.bearingRad * 180) / Math.PI;
          const pinClass =
            target.tier === 'imperial'
              ? 'compass-pin compass-pin--imperial'
              : target.isPrimary
                ? 'compass-pin compass-pin--primary'
                : 'compass-pin';
          const nearRight = target.screenX > vw - (isMobileLandscape ? 160 : 260);
          const nearLeft = target.screenX < (isMobileLandscape ? 120 : 180);
          const posX = nearRight
            ? Math.min(target.screenX, vw - (isMobileLandscape ? 136 : 198))
            : nearLeft
              ? Math.max(target.screenX, 16)
              : target.screenX;
          let posY = target.screenY;
          const hasExpContracts = Boolean(snapshot.expedition?.activeContracts?.length);
          const topLeftClearY = isMobileLandscape
            ? 74
            : (snapshot.mechanicHud ? 268 : 205) + (hasExpContracts ? 76 : 0);
          if (posX < 320 && posY < topLeftClearY) {
            posY = topLeftClearY;
          } else if (isMobileLandscape && nearRight && posY < 152) {
            posY = 152;
          } else if (isMobileLandscape && posY > vh - 110) {
            posY = vh - 110;
          } else if (snapshot.courier && posX < 340 && posY > vh - 196) {
            posY = vh - 196;
          } else if (snapshot.expedition && posX < 340 && posY > vh - 156) {
            posY = vh - 156;
          }
          const anchorX = nearRight ? '-100%' : nearLeft ? '0%' : '-50%';
          return (
            <div
              key={target.contractId}
              className={pinClass}
              style={{
                transform: `translate3d(${Math.round(posX)}px, ${Math.round(posY)}px, 0) translate(${anchorX}, -50%)`,
              }}
            >
              <span className="compass-pin__arrow" style={{ transform: `rotate(${deg}deg)` }} aria-hidden="true">
                ➤
              </span>
              <span>{target.nameZh}</span>
              <span className="compass-pin__dist">{target.distanceKm.toFixed(1)}km</span>
            </div>
          );
        })}

      {/* Dramatic Non-Blocking Act Transition Title Card */}
      <HudActBanner banner={snapshot.actTransitionBanner} />

      {/* Top Row: Left Telemetry | Center Mode & Objectives | Right Actions */}
      <div className="flight-hud__top">
        {!isSkywritingAuto ? (
          <HudScoreCluster
            snapshot={snapshot}
            displayScore={displayScore}
            isFreeFlight={rules.invulnerable}
            isOuterBeijing={isOuterBeijing}
          />
        ) : <div />}

        {/* Top-Center: Location, Mode Stage/Expedition Tracker, Active Contract/Clock & Banners */}
        <div className="hud-center-cluster">
          <div className="hud-location-bar lacquer-pill">
            <span className="hud-location-district">{snapshot.currentDistrict}</span>
            <span className="hud-location-sep">·</span>
            <span className="hud-location-landmark">
              {snapshot.nearestLandmarkNameZh ? `${snapshot.nearestLandmarkNameZh}上空` : '云端全境'}
            </span>
            <span
              className="hud-weather-tag"
              style={{ color: weatherMeta.accentColor, borderColor: weatherMeta.accentColor }}
            >
              <WeatherIcon size={12} />
              {weatherMeta.labelZh}
            </span>
          </div>

          <div className="hud-top-mission-row">
            {snapshot.mode !== 'courier' && !isSkywritingAuto ? (
              <HudStageTracker
                rules={rules}
                stage={snapshot.stage}
                dailyObjectives={snapshot.dailyObjectives}
                expeditionBeacons={snapshot.expeditionBeacons}
                vaultsClaimed={snapshot.vaultsClaimed}
                vaultStreak={snapshot.vaultStreak}
                enclavesFound={snapshot.enclavesFound}
              />
            ) : null}

            {/* Primary Contract Target Bar (Sky Clock moved to Top-Left Aircraft Vitals) */}
            {primary ? (
              <div
                className={`hud-contract-bar lacquer-panel ${primary.tier === 'imperial' ? 'hud-contract-bar--imperial' : ''}`}
              >
                <div className="hud-contract-info">
                  <span className={`hud-tier-pill hud-tier-pill--${primary.tier}`}>
                    {primary.tier === 'imperial'
                      ? isMobileLandscape ? '金单' : '加急金单'
                      : primary.tier === 'express'
                        ? '快件'
                        : '短途'}
                  </span>
                  <div className="hud-contract-target">
                    <div className="hud-contract-name">{primary.landmarkNameZh}</div>
                    <div className="hud-contract-sub mono-num">
                      <span>{primary.distanceKm.toFixed(1)}{isMobileLandscape ? 'km' : ' km'}</span>
                      <span>+{primary.rewardScore}{isMobileLandscape ? '' : ' PTS'}</span>
                      {!isMobileLandscape && CONDITION_HINT[primary.condition] ? (
                        <span style={{ color: 'var(--jade-bright)' }}>{CONDITION_HINT[primary.condition]}</span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {/* Live Hazard Warnings */}
          {snapshot.lightningWarningActive || snapshot.crosswindWarningActive ? (
            <div className="hud-hazard-warnings" role="alert">
              {snapshot.lightningWarningActive ? (
                <span className="hud-hazard-pill hud-hazard-pill--lightning">
                  <AlertTriangle size={13} /> 雷击预警 · 速离红圈！
                </span>
              ) : null}
              {snapshot.crosswindWarningActive ? (
                <span className="hud-hazard-pill hud-hazard-pill--wind">
                  <Wind size={13} /> 强侧风锋面来袭！
                </span>
              ) : null}
            </div>
          ) : null}

          {/* Dramatic Non-Blocking Event Callouts (suppressed during cinematic Act Transition Card) */}
          {!snapshot.actTransitionBanner && snapshot.activeBanner ? (
            <div
              key={snapshot.activeBanner.id}
              className={`hud-event-banner hud-event-banner--${snapshot.activeBanner.kind}`}
              style={{ ['--banner-accent' as string]: snapshot.activeBanner.accentColor }}
              role="status"
              aria-live="polite"
            >
              {snapshot.activeBanner.sealGlyph ? (
                <span className="seal-stamp seal-stamp--solid hud-event-banner__seal">
                  {snapshot.activeBanner.sealGlyph}
                </span>
              ) : null}
              <div className="hud-event-banner__body">
                <div className="hud-event-banner__title">{snapshot.activeBanner.titleZh}</div>
                <div className="hud-event-banner__sub">{snapshot.activeBanner.subtitleZh}</div>
              </div>
            </div>
          ) : null}
        </div>

        {/* Top-Right: Utility Actions */}
        <div className="hud-actions-cluster">
          <div className="hud-action-row">
            {isMobileLandscape ? (
              <div className="hud-more-wrap" ref={moreMenuRef}>
                <button
                  type="button"
                  className={`icon-btn ${moreMenuOpen || mapStyleOpen ? 'icon-btn--accent' : ''}`}
                  aria-label="更多功能"
                  aria-expanded={moreMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => {
                    soundEngine.playSfx('ui_click');
                    setMoreMenuOpen((v) => !v);
                  }}
                >
                  <LayoutGrid size={17} />
                </button>
                {moreMenuOpen ? (
                  <div className="hud-more-popover lacquer-panel" role="menu" aria-label="局内功能">
                    {rules.allowTeleport ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="hud-more-item"
                        onClick={() => {
                          soundEngine.playSfx('ui_click');
                          setMoreMenuOpen(false);
                          onOpenPassport();
                        }}
                      >
                        <Trophy size={15} />
                        <span>瞬移地标</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      role="menuitem"
                      className="hud-more-item"
                      onClick={() => {
                        soundEngine.playSfx('ui_click');
                        setMoreMenuOpen(false);
                        onOpenCodex();
                      }}
                    >
                      <BookMarked size={15} />
                      <span>技能图鉴</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={`hud-more-item ${mapStyleOpen ? 'hud-more-item--active' : ''}`}
                      onClick={() => {
                        soundEngine.playSfx('ui_click');
                        setMoreMenuOpen(false);
                        onToggleMapStyle();
                      }}
                    >
                      <Palette size={15} />
                      <span>地图画风</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="hud-more-item"
                      onClick={() => {
                        soundEngine.playSfx('ui_click');
                        setMoreMenuOpen(false);
                        onOpenGuide();
                      }}
                    >
                      <HelpCircle size={15} />
                      <span>玩法说明</span>
                    </button>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                {rules.allowTeleport ? (
                  <button
                    type="button"
                    className="icon-btn"
                    title="云端成就 · 瞬移地标"
                    aria-label="打开云端成就并选择瞬移地标"
                    onClick={() => {
                      soundEngine.playSfx('ui_click');
                      onOpenPassport();
                    }}
                  >
                    <Trophy size={16} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="icon-btn"
                  title="技能与遗物图鉴"
                  aria-label="打开技能与遗物图鉴"
                  onClick={() => {
                    soundEngine.playSfx('ui_click');
                    onOpenCodex();
                  }}
                >
                  <BookMarked size={16} />
                </button>
                <button
                  type="button"
                  className={`icon-btn ${mapStyleOpen ? 'icon-btn--accent' : ''}`}
                  title="地图画风"
                  aria-label="切换地图画风设置"
                  onClick={() => {
                    soundEngine.playSfx('ui_click');
                    onToggleMapStyle();
                  }}
                >
                  <Palette size={16} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="玩法说明"
                  aria-label="打开当前模式玩法说明"
                  onClick={() => {
                    soundEngine.playSfx('ui_click');
                    onOpenGuide();
                  }}
                >
                  <HelpCircle size={16} />
                </button>
              </>
            )}
            <button
              type="button"
              className="icon-btn"
              title={isMobileLandscape ? undefined : '静音切换 (M)'}
              aria-label={snapshot.progress.audio.muted ? '取消静音' : '静音'}
              onClick={onToggleMute}
            >
              {snapshot.progress.audio.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <button
              type="button"
              className={`icon-btn ${snapshot.status === 'paused' ? 'icon-btn--accent' : ''}`}
              title={
                isMobileLandscape
                  ? undefined
                  : snapshot.status === 'paused'
                    ? '继续飞行 (Esc)'
                    : '暂停 (Esc)'
              }
              aria-label={snapshot.status === 'paused' ? '继续飞行' : '暂停游戏'}
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onPause();
              }}
            >
              {snapshot.status === 'paused' ? <Play size={16} /> : <Pause size={16} />}
            </button>
          </div>
        </div>
      </div>

      {/* Right Rail: Flight Controls (Altimeter) + Skills Zone ([E] Active Skill, [F] Power Dive, Relics) */}
      {!isSkywritingAuto ? (
        <HudAltitudeRail
          rules={rules}
          aircraftId={snapshot.activeAircraftId}
          skill={snapshot.skill}
          altitudeTier={snapshot.altitudeTier}
          altitude01={snapshot.altitude01}
          altitudeMeters={snapshot.altitudeMeters}
          minAltitude01={snapshot.minAltitude01}
          maxAltitude01={snapshot.maxAltitude01}
          altVelocity={snapshot.altVelocity}
          canUltraLow={snapshot.canUltraLow}
          canStratosphere={snapshot.canStratosphere}
          canPowerDive={snapshot.canPowerDive}
          powerDiveCooldown={snapshot.powerDiveCooldown}
          collectedUpgrades={snapshot.collectedUpgrades}
          onSelectTier={(tier) => onSetVirtualInput({ targetTier: tier })}
          onSelectAltitude01={(targetAltitude01) => onSetVirtualInput({ targetAltitude01 })}
          onTriggerSkill={onTriggerSkill}
          onTriggerPowerDive={onTriggerPowerDive}
        />
      ) : null}

      {/* Bottom-Left: Mode-specific HUD slot */}
      <ModeHudSlot
        snapshot={snapshot}
        onModeAction={onModeAction}
        onSelectSkin={onSelectSkin}
        onFinishRunEarly={onFinishRunEarly}
      />

      {/* Bottom-Right: Full Airspace Mini-Radar */}
      {!isSkywritingAuto ? (
        <BeijingRadar
          playerCoord={snapshot.playerCoord}
          heading={snapshot.heading}
          radarBlips={snapshot.radarBlips}
          enclavesFound={snapshot.enclavesFound}
          paintStrokes={paintStrokes}
          courierRoute={snapshot.courier?.routePreviewCoords}
          expedition={snapshot.expedition}
          onMobileExpandedChange={setRadarExpanded}
        />
      ) : null}

      {/* Mobile / Touch Controls */}
      {!isSkywritingAuto ? (
        <HudTouchControls
          snapshot={snapshot}
          onSetVirtualInput={onSetVirtualInput}
          onTriggerSkill={onTriggerSkill}
          onTriggerPowerDive={onTriggerPowerDive}
          onModeAction={onModeAction}
        />
      ) : null}
    </div>
  );
}
