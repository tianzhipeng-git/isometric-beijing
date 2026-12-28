import { useState, type CSSProperties } from 'react';
import {
  Anchor,
  ChevronDown,
  CloudLightning,
  CloudSnow,
  Lock,
  Moon,
  Paintbrush,
  Palette,
  Play,
  RotateCcw,
  Sun,
  Sunrise,
  Sunset,
  Trash2,
  Wrench,
} from 'lucide-react';
import { isAircraftUnlocked } from '../balance';
import { AIRCRAFT_ROSTER } from '../data/aircraft';
import { getSkinsForAircraft, resolveSkin } from '../data/skins';
import { getSkillSpec } from '../game/skills/registry';
import {
  RARITY_META,
  SKY_PAINT_PALETTE,
  WEATHER_META,
  WEATHER_ORDER,
  type AircraftId,
  type EconomyState,
  type SkinId,
  type SkyPaintState,
  type WeatherType,
} from '../types';
import type { ModeAction } from '../game/modes/types';
import { AircraftSpritePreview } from './PixelSpriteCanvas';
import { useMobileViewport } from './useMobileViewport';
import '../styles/freeflight.css';

export interface FreeFlightDockProps {
  activeAircraftId: AircraftId;
  activeSkinId?: SkinId;
  selectedSkins?: Record<AircraftId, SkinId>;
  economy?: EconomyState;
  weatherPhase: WeatherType;
  paintState: SkyPaintState;
  allowBrake?: boolean;
  airbrakeActive?: boolean;
  onModeAction: (action: ModeAction) => void;
  onSelectSkin?: (aircraftId: AircraftId, skinId: SkinId) => void;
}

const WEATHER_ICONS: Record<WeatherType, typeof Sun> = {
  dawn: Sunrise,
  noon: Sun,
  sunset: Sunset,
  night: Moon,
  storm: CloudLightning,
  snow: CloudSnow,
};

const BRUSH_WIDTHS: readonly { labelZh: string; width: number }[] = [
  { labelZh: '细', width: 4 },
  { labelZh: '中', width: 8 },
  { labelZh: '粗', width: 14 },
  { labelZh: '豪', width: 22 },
];

export function FreeFlightDock({
  activeAircraftId,
  activeSkinId,
  selectedSkins,
  economy,
  weatherPhase,
  paintState,
  allowBrake = false,
  airbrakeActive = false,
  onModeAction,
  onSelectSkin,
}: FreeFlightDockProps) {
  const { isMobileLandscape } = useMobileViewport();
  const [mobileOpen, setMobileOpen] = useState(false);
  const activeSkins = getSkinsForAircraft(activeAircraftId);
  const resolvedActiveSkin = resolveSkin(
    activeAircraftId,
    activeSkinId ?? selectedSkins?.[activeAircraftId]
  );

  if (isMobileLandscape && !mobileOpen) {
    return (
      <section className="freeflight-dock freeflight-dock--collapsed" aria-label="自由巡游工具箱">
        <button
          type="button"
          className="arcade-btn arcade-btn--ghost ff-mobile-toggle"
          onClick={() => setMobileOpen(true)}
          aria-expanded={false}
        >
          <Wrench size={15} color="var(--gold-bright)" />
          <span>工具箱</span>
        </button>
      </section>
    );
  }

  return (
    <section className="freeflight-dock" aria-label="自由巡游控制台">
      {isMobileLandscape ? (
        <button
          type="button"
          className="arcade-btn arcade-btn--ghost arcade-btn--sm ff-mobile-close"
          onClick={() => setMobileOpen(false)}
          aria-expanded={true}
        >
          <ChevronDown size={14} />
          <span>收起工具箱</span>
        </button>
      ) : null}
      {/* 1. Sky-Canvas Contrail Painting Toolbar */}
      <div className="ff-card lacquer-panel">
        <div className="ff-paint-bar">
          <div className="ff-paint-top">
            <button
              type="button"
              className={`ff-paint-toggle ${paintState.enabled ? 'ff-paint-toggle--on' : ''}`}
              onClick={() => onModeAction({ type: 'paint_toggle' })}
              aria-pressed={paintState.enabled}
            >
              <Paintbrush size={13} />
              <span>{paintState.enabled ? '天际画笔 · 绘制中' : '天际画笔 · 关闭'}</span>
              <kbd className="keycap">P</kbd>
            </button>

            <div className="ff-paint-actions">
              <span className="mono-num" style={{ fontSize: 10, color: 'var(--text-muted)', marginRight: 3 }}>
                {paintState.strokeCount} 笔
              </span>
              <button
                type="button"
                className="ff-mini-btn"
                disabled={!paintState.canUndo}
                title="撤销上一笔"
                onClick={() => onModeAction({ type: 'paint_undo' })}
              >
                <RotateCcw size={11} /> 撤销
              </button>
              <button
                type="button"
                className="ff-mini-btn"
                disabled={paintState.strokeCount === 0}
                title="清空画布"
                onClick={() => onModeAction({ type: 'paint_clear' })}
              >
                <Trash2 size={11} /> 清空
              </button>
            </div>
          </div>

          <div className="ff-paint-swatches" role="group" aria-label="天际画笔颜色">
            {SKY_PAINT_PALETTE.map((swatch) => {
              const active = paintState.color.toLowerCase() === swatch.color.toLowerCase();
              const style = {
                '--swatch-c': swatch.color,
                '--swatch-glow': swatch.glowColor,
              } as CSSProperties;
              return (
                <button
                  key={swatch.id}
                  type="button"
                  style={style}
                  title={swatch.nameZh}
                  aria-label={`画笔颜色：${swatch.nameZh}`}
                  aria-pressed={active}
                  className={`ff-swatch-btn ${active ? 'ff-swatch-btn--active' : ''}`}
                  onClick={() =>
                    onModeAction({
                      type: 'paint_set_color',
                      color: swatch.color,
                      glowColor: swatch.glowColor,
                    })
                  }
                />
              );
            })}

            <div className="ff-width-group" role="group" aria-label="画笔粗细">
              {BRUSH_WIDTHS.map((bw) => {
                const active = Math.abs(paintState.width - bw.width) < 1.5;
                return (
                  <button
                    key={bw.width}
                    type="button"
                    className={`ff-width-btn ${active ? 'ff-width-btn--active' : ''}`}
                    onClick={() => onModeAction({ type: 'paint_set_width', width: bw.width })}
                  >
                    {bw.labelZh}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Instant 1-8 Aircraft Hot-Swap + Airbrake Stop + Live Skin Switcher + Weather */}
      <div className="ff-card lacquer-panel">
        <div className="ff-card__head">
          <span>{isMobileLandscape ? '空中换机' : `空中换机 · 1–${AIRCRAFT_ROSTER.length}`}</span>
          {allowBrake ? (
            <button
              type="button"
              className={`ff-paint-toggle ff-brake-btn ${airbrakeActive ? 'ff-brake-btn--on' : ''}`}
              aria-pressed={airbrakeActive}
              onClick={() => onModeAction({ type: 'toggle_brake' })}
            >
              {airbrakeActive ? <Play size={11} /> : <Anchor size={11} />}
              <span>{airbrakeActive ? '已刹停 · 恢复' : '刹车停住'}</span>
              <kbd className="keycap">B</kbd>
            </button>
          ) : (
            <span className="mono-num" style={{ color: 'var(--jade-bright)' }}>
              全高度 · 零冷却
            </span>
          )}
        </div>

        <div className="ff-craft-row" role="group" aria-label="快速切换战机">
          {AIRCRAFT_ROSTER.map((craft, idx) => {
            const active = activeAircraftId === craft.id;
            const isTrial = economy ? !isAircraftUnlocked(economy, craft.id) : false;
            const craftSkin = resolveSkin(
              craft.id,
              active ? resolvedActiveSkin.id : selectedSkins?.[craft.id]
            );
            const style = { '--craft-c': getSkillSpec(craft.skillId).color } as CSSProperties;
            return (
              <button
                key={craft.id}
                type="button"
                style={style}
                className={`ff-craft-btn ${active ? 'ff-craft-btn--active' : ''}`}
                aria-pressed={active}
                onClick={() => onModeAction({ type: 'switch_aircraft', aircraftId: craft.id })}
              >
                <span className="ff-craft-key">{idx + 1}</span>
                <AircraftSpritePreview aircraftId={craft.id} skinId={craftSkin.id} size={24} animate={false} />
                <span>{craft.nameZh}</span>
                {isTrial ? (
                  <span
                    style={{
                      fontSize: 9,
                      fontWeight: 800,
                      padding: '0 4px',
                      borderRadius: 2,
                      color: '#06211d',
                      background: 'var(--jade-bright)',
                    }}
                  >
                    试飞
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Live 3-Skin Switcher for Active Aircraft */}
        {activeSkins.length > 1 && onSelectSkin ? (
          <div className="ff-skin-row" role="group" aria-label="切换当前战机涂装">
            <span className="ff-skin-label">
              <Palette size={11} /> 涂装
            </span>
            {activeSkins.map((skin) => {
              const owned = economy ? economy.unlockedSkins.includes(skin.id) : true;
              const active = owned && skin.id === resolvedActiveSkin.id;
              const rarity = RARITY_META[skin.rarity];
              return (
                <button
                  key={skin.id}
                  type="button"
                  aria-pressed={active}
                  disabled={!owned}
                  className={`ff-skin-pill ${active ? 'ff-skin-pill--active' : ''}`}
                  style={
                    {
                      '--skin-border': rarity.borderColor,
                      '--skin-glow': rarity.glowColor,
                      opacity: owned ? undefined : 0.45,
                      cursor: owned ? undefined : 'not-allowed',
                    } as CSSProperties
                  }
                  onClick={() => owned && onSelectSkin(activeAircraftId, skin.id)}
                >
                  <span className="ff-skin-dot" aria-hidden="true">
                    <span style={{ background: skin.primaryColor }} />
                    <span style={{ background: skin.accentColor }} />
                  </span>
                  <span>{skin.nameZh}</span>
                  {!owned ? <Lock size={9} /> : null}
                </button>
              );
            })}
          </div>
        ) : null}

        {/* 3. Manual Weather Switcher */}
        <div className="hud-weather-switcher" role="group" aria-label="切换天色">
          {WEATHER_ORDER.map((phase) => {
            const meta = WEATHER_META[phase];
            const Icon = WEATHER_ICONS[phase];
            const active = weatherPhase === phase;
            return (
              <button
                key={phase}
                type="button"
                className={`weather-chip ${active ? 'weather-chip--active' : ''}`}
                style={active ? { color: meta.accentColor, borderColor: meta.accentColor } : undefined}
                onClick={() => onModeAction({ type: 'set_weather', phase })}
              >
                <Icon size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                {meta.labelZh.slice(0, 2)}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
