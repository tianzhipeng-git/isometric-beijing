import { useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  CheckCircle2,
  ChevronDown,
  Compass,
  Gem,
  LayoutGrid,
  LocateFixed,
  Lock,
  Map as MapIcon,
  MapPin,
  Package,
  Paintbrush,
  Palette,
  Plane,
  SlidersHorizontal,
  Ticket,
  Trophy,
  User,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { platform, type PlatformUser } from '../platform';
import { getAircraftCompositeLevel, isAircraftUnlocked } from '../balance';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { getSkillSpec } from '../game/skills/registry';
import { getMuseumProgress } from '../game/expeditionStash';
import { BEIJING_ENCLAVES, LANDMARKS } from '../data/landmarks';
import type { SpawnLocationState } from '../engine/geo';
import { MODE_REGISTRY } from '../game/modes/registry';
import { getMapViewerUrl } from '../mapViewer/route';
import type { AircraftId, GameMode } from '../types';
import type { PersistedProgress } from '../game/types';
import { soundEngine } from '../audio/soundEngine';
import { AircraftSpritePreview } from './PixelSpriteCanvas';
import { useMobileViewport } from './useMobileViewport';
import '../styles/economy.css';

export interface TitleOverlayProps {
  selectedAircraft: AircraftId;
  dailySeed: string | null;
  progress: PersistedProgress;
  spawnLocation: SpawnLocationState;
  useGeoSpawn: boolean;
  onLaunchMode: (mode: GameMode) => void;
  onRequestLocation: () => void;
  onToggleGeoSpawn: () => void;
  onOpenHangar: () => void;
  onOpenMuseum: () => void;
  onOpenCodex: () => void;
  onOpenPassport: () => void;
  onOpenLeaderboard?: () => void;
  platformUser?: PlatformUser | null;
  onToggleMapStyle: () => void;
  mapStyleOpen: boolean;
  onOpenSettings: () => void;
  onToggleMute: () => void;
}

const MODE_ICON = {
  zap: <Zap size={15} color="var(--gold-bright)" />,
  gem: <Gem size={15} color="#C985FF" />,
  package: <Package size={15} color="#FF9A4A" />,
  compass: <Compass size={15} color="var(--sky-cyan)" />,
  paintbrush: <Paintbrush size={15} color="#F5C445" />,
} as const;

export function TitleOverlay({
  selectedAircraft,
  dailySeed,
  progress,
  spawnLocation,
  useGeoSpawn,
  onLaunchMode,
  onRequestLocation,
  onToggleGeoSpawn,
  onOpenHangar,
  onOpenMuseum,
  onOpenCodex,
  onOpenPassport,
  onOpenLeaderboard,
  platformUser,
  onToggleMapStyle,
  mapStyleOpen,
  onOpenSettings,
  onToggleMute,
}: TitleOverlayProps) {
  const { economy } = progress;
  const craft = AIRCRAFT_BY_ID[selectedAircraft];
  const craftSkill = getSkillSpec(craft.skillId);
  const craftUnlocked = isAircraftUnlocked(economy, selectedAircraft);
  const craftLevel = getAircraftCompositeLevel(economy, selectedAircraft);
  const museumProgress = getMuseumProgress(progress.expeditionStash);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const { isTouchDevice, isMobileLandscape } = useMobileViewport();
  const isMobileUi = isTouchDevice || isMobileLandscape;

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuOpen]);

  const runMenuAction = (fn: () => void) => {
    soundEngine.playSfx('ui_click');
    setMenuOpen(false);
    fn();
  };

  const isGeoActive = spawnLocation.status === 'in_beijing' && Boolean(spawnLocation.match) && useGeoSpawn;
  const spawnLabel = (() => {
    if (spawnLocation.status === 'locating') return '正在定位…';
    if (spawnLocation.status === 'in_beijing' && spawnLocation.match) {
      return useGeoSpawn
        ? `起飞点 · ${spawnLocation.match.district}（近${spawnLocation.match.nearestLandmarkNameZh}）`
        : '随机空域起飞（切回定位）';
    }
    if (spawnLocation.status === 'outside_beijing') return '未开启定位 · 随机空域起飞';
    if (spawnLocation.status === 'denied') return '未授权定位 · 随机空域起飞';
    if (spawnLocation.status === 'unsupported') return '随机空域起飞';
    return '随机空域起飞（点击定位）';
  })();

  const handleSpawnPillClick = () => {
    if (spawnLocation.status === 'locating' || spawnLocation.status === 'unsupported') return;
    soundEngine.playSfx('ui_click');
    if (spawnLocation.status === 'in_beijing' && spawnLocation.match) {
      onToggleGeoSpawn();
    } else {
      onRequestLocation();
    }
  };

  const handleModeClick = (mode: GameMode) => {
    soundEngine.playSfx('ui_click');
    if (!craftUnlocked && mode !== 'free-flight' && mode !== 'skywriting') {
      onOpenHangar();
      return;
    }
    onLaunchMode(mode);
  };

  return (
    <div className="title-overlay">
      {/* Top Bar: Current Aircraft + Takeoff Location | 航券 + Utility Buttons */}
      <header className="title-top-bar">
        <div className="title-top-left">
          <button
            type="button"
            className="title-pilot-badge lacquer-panel"
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onOpenHangar();
            }}
          >
            <div className="title-pilot-sprite">
              <AircraftSpritePreview
                aircraftId={selectedAircraft}
                skinId={progress.selectedSkins?.[selectedAircraft]}
                size={48}
                animate
              />
            </div>
            <div className="title-pilot-meta">
              <div className="title-pilot-head">
                <span className="title-pilot-craft">{craft.nameZh}</span>
                {craftUnlocked ? (
                  <span className="econ-lv-pill mono-num">Lv.{craftLevel}</span>
                ) : (
                  <span className="title-trial-chip">
                    <Lock size={10} /> 仅试飞
                  </span>
                )}
                <span
                  className="title-pilot-skill-chip"
                  style={{ borderColor: craftSkill.color, color: craftSkill.color }}
                >
                  {isMobileUi ? craftSkill.nameZh : `[E] ${craftSkill.nameZh}`}
                </span>
              </div>
              <span className="title-pilot-stats mono-num">
                <span>最高 {progress.bestScore.toLocaleString()}</span>
                <span>·</span>
                <span>凯旋 {progress.expressVictories ?? 0}次</span>
                <span>·</span>
                <span>
                  印章 {progress.discoveredLandmarks.length + progress.discoveredEnclaves.length}/
                  {LANDMARKS.length + BEIJING_ENCLAVES.length}
                </span>
              </span>
            </div>
            <span className="title-pilot-switch">换机 ▸</span>
          </button>

          {platform.capabilities.geolocation ? (
            <button
              type="button"
              className={`title-spawn-pill lacquer-pill ${isGeoActive ? 'title-spawn-pill--active' : ''}`}
              disabled={spawnLocation.status === 'locating' || spawnLocation.status === 'unsupported'}
              title={
                spawnLocation.status === 'in_beijing'
                  ? useGeoSpawn
                    ? '点击切换回随机空域起飞'
                    : '点击切换为当前定位起飞'
                  : '申请浏览器定位权限，在空域范围内将从当前位置起飞'
              }
              onClick={handleSpawnPillClick}
            >
              {isGeoActive ? <LocateFixed size={13} /> : <MapPin size={13} />}
              <span>{spawnLabel}</span>
            </button>
          ) : null}
        </div>

        <nav className="title-top-actions" aria-label="主菜单导航">
          {platform.capabilities.auth && platformUser?.name ? (
            <span
              className="lacquer-pill"
              title={platformUser.name}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                height: 36,
                padding: '0 10px',
                fontSize: 12,
                fontWeight: 700,
                color: 'var(--text-ivory)',
                maxWidth: 136,
              }}
            >
              <User size={13} color="var(--gold-bright)" style={{ flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {platformUser.name}
              </span>
            </span>
          ) : null}

          <button
            type="button"
            className="sky-coin-pill sky-coin-pill--clickable mono-num"
            aria-label={`航券余额 ${economy.skyCoins}`}
            title="前往机库解锁战机与强化"
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onOpenHangar();
            }}
          >
            <Ticket size={15} color="var(--gold-bright)" />
            <span className="sky-coin-pill__label">航券</span>
            <span>{economy.skyCoins.toLocaleString('zh-CN')}</span>
          </button>

          {platform.capabilities.leaderboard && onOpenLeaderboard ? (
            <button
              type="button"
              className="title-nav-btn"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onOpenLeaderboard();
              }}
            >
              <Trophy size={15} color="var(--gold-bright)" />
              <span>排行榜</span>
            </button>
          ) : null}

          <div className="title-menu-wrap" ref={menuRef}>
            <button
              type="button"
              className={`title-nav-btn ${menuOpen || mapStyleOpen ? 'title-nav-btn--active' : ''}`}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                setMenuOpen((v) => !v);
              }}
            >
              <LayoutGrid size={15} />
              <span>菜单</span>
              <ChevronDown
                size={13}
                className={`title-menu-caret ${menuOpen ? 'title-menu-caret--open' : ''}`}
              />
            </button>

            {menuOpen ? (
              <div className="title-menu-popover lacquer-panel" role="menu" aria-label="快捷入口">
                <div className="title-menu-grid">
                  <button type="button" role="menuitem" className="title-menu-item" onClick={() => runMenuAction(onOpenHangar)}>
                    <Plane size={15} />
                    <span>机库</span>
                  </button>
                  <button type="button" role="menuitem" className="title-menu-item" onClick={() => runMenuAction(onOpenMuseum)}>
                    <Gem size={15} color="var(--gold-bright)" />
                    <span>珍宝馆</span>
                    <span className="title-menu-count mono-num">
                      {museumProgress.unlockedCount}/{museumProgress.totalCount}
                    </span>
                  </button>
                  <button type="button" role="menuitem" className="title-menu-item" onClick={() => runMenuAction(onOpenCodex)}>
                    <BookMarked size={15} />
                    <span>技能</span>
                  </button>
                  <button type="button" role="menuitem" className="title-menu-item" onClick={() => runMenuAction(onOpenPassport)}>
                    <Trophy size={15} />
                    <span>成就</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`title-menu-item ${mapStyleOpen ? 'title-menu-item--active' : ''}`}
                    onClick={() => runMenuAction(onToggleMapStyle)}
                  >
                    <Palette size={15} />
                    <span>画风</span>
                  </button>
                  <button type="button" role="menuitem" className="title-menu-item" onClick={() => runMenuAction(onOpenSettings)}>
                    <SlidersHorizontal size={15} />
                    <span>设置</span>
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className={`title-nav-btn title-nav-btn--icon ${progress.audio.muted ? 'title-nav-btn--muted' : ''}`}
            title={progress.audio.muted ? '取消静音' : '静音'}
            aria-label={progress.audio.muted ? '取消静音' : '静音'}
            onClick={onToggleMute}
          >
            {progress.audio.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </nav>
      </header>

      {/* Center Stage: Bilingual Emblem + 2x2 Direct-Launch Mode Cards */}
      <main className="title-center-stage">
        <div className="title-emblem">
          <h1 className="title-emblem__zh">云端飞翼</h1>
          <div className="title-emblem__en">
            <span>CLOUD WINGS</span>
          </div>
        </div>

        {(() => {
          const visibleModes = MODE_REGISTRY.filter(
            (m) => platform.capabilities.freeDrawingModes || m.id !== 'skywriting'
          );
          const modeCardCount = visibleModes.length + (platform.capabilities.mapViewer ? 1 : 0);
          return (
            <div
              className="mode-grid"
              data-count={modeCardCount}
              role="group"
              aria-label="选择游戏模式"
            >
              {visibleModes.map((m) => {
            const badge = m.formatTitleBadge(progress, dailySeed);
            const isFreeFlight = m.id === 'free-flight';
            const isSandbox = isFreeFlight || m.id === 'skywriting';
            const isLockedMode = !craftUnlocked && !isSandbox;
            const badgeText = isLockedMode
              ? '需解锁机型'
              : isFreeFlight
                ? '自由试飞'
                : badge.text;
            const badgeClass = isLockedMode
              ? 'mode-card__badge mode-card__badge--warn'
              : isFreeFlight || badge.tone === 'jade'
                ? 'mode-card__badge mode-card__badge--jade'
                : badge.tone === 'gold'
                  ? 'mode-card__badge mode-card__badge--gold'
                  : 'mode-card__badge';

            return (
              <button
                key={m.id}
                type="button"
                className={`mode-card ${isLockedMode ? 'mode-card--locked' : ''}`}
                onMouseEnter={() => soundEngine.playSfx('ui_hover')}
                onClick={() => handleModeClick(m.id)}
              >
                <div className="mode-card__head">
                  <span className="mode-card__title">
                    {MODE_ICON[m.iconKind]}
                    {m.titleZh}
                  </span>
                  <span className={badgeClass}>
                    {isLockedMode ? <Lock size={10} /> : null}
                    {!isLockedMode && !isFreeFlight && badge.tone === 'gold' ? <Trophy size={10} /> : null}
                    {!isLockedMode && (isFreeFlight || badge.tone === 'jade') ? <CheckCircle2 size={10} /> : null}
                    {badgeText}
                  </span>
                </div>
                <span className="mode-card__desc">{m.descZh}</span>
              </button>
            );
          })}

          {platform.capabilities.mapViewer ? (
            <button
              type="button"
              className="mode-card"
              onMouseEnter={() => soundEngine.playSfx('ui_hover')}
              onClick={() => {
                soundEngine.playSfx('ui_click');
                window.location.assign(getMapViewerUrl());
              }}
            >
              <div className="mode-card__head">
                <span className="mode-card__title">
                  <MapIcon size={15} color="#7CE0B8" />
                  地图浏览
                </span>
                <span className="mode-card__badge mode-card__badge--jade">
                  <CheckCircle2 size={10} />
                  纯净漫游
                </span>
              </div>
              <span className="mode-card__desc">自由缩放或驾沙燕漫游全城</span>
            </button>
          ) : null}
            </div>
          );
        })()}
      </main>

      {/* Bottom 1-line Control Strip */}
      <footer className="title-control-strip lacquer-pill">
        <span className="title-control-item">
          <kbd className="keycap">A</kbd>
          <kbd className="keycap">D</kbd> 转向
        </span>
        <span className="title-control-item">
          <kbd className="keycap">W</kbd>
          <kbd className="keycap">S</kbd> 连续升降
        </span>
        <span className="title-control-item" style={{ color: 'var(--sky-cyan)', fontWeight: 700 }}>
          <kbd className="keycap">F</kbd> 高空俯冲
        </span>
        <span className="title-control-item">
          <kbd className="keycap">Space</kbd> 喷射
        </span>
        <span className="title-control-item" style={{ color: 'var(--gold-bright)', fontWeight: 700 }}>
          <kbd className="keycap">E</kbd> / 右键 主动技
        </span>
        <span className="title-control-item">
          <kbd className="keycap">Esc</kbd> 暂停
        </span>
      </footer>
    </div>
  );
}
