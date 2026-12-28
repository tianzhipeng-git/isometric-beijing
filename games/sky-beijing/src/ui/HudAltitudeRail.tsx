import { useRef, type CSSProperties, type PointerEvent } from 'react';
import { ArrowDownToLine, Lock, Sparkles } from 'lucide-react';
import { UPGRADE_BY_ID } from '../data/upgrades';
import { getRelicIconUrl } from '../art/imageSprites';
import {
  ALTITUDE_TIER_META,
  RARITY_META,
  type ActiveSkillState,
  type AircraftId,
  type AltitudeTier,
} from '../types';
import type { CollectedUpgradeItem } from '../game/types';
import type { ModeRules } from '../game/modes/types';
import { HudSkillDock } from './HudSkillDock';
import '../styles/freeflight.css';

export interface HudAltitudeRailProps {
  rules: ModeRules;
  aircraftId: AircraftId;
  skill: ActiveSkillState;
  altitudeTier: AltitudeTier;
  altitude01: number;
  altitudeMeters: number;
  minAltitude01: number;
  maxAltitude01: number;
  altVelocity: number;
  canUltraLow: boolean;
  canStratosphere: boolean;
  canPowerDive: boolean;
  powerDiveCooldown: number;
  collectedUpgrades: CollectedUpgradeItem[];
  onSelectTier: (tier: AltitudeTier) => void;
  onSelectAltitude01: (targetAltitude01: number) => void;
  onTriggerSkill: () => void;
  onTriggerPowerDive: () => void;
}

const LADDER_TIERS: readonly AltitudeTier[] = [
  'stratosphere',
  'high',
  'mid',
  'low',
  'ultra_low',
];

const GAUGE_MIN_ALT = 0.04;
const GAUGE_MAX_ALT = 1.35;
const GAUGE_SPAN = GAUGE_MAX_ALT - GAUGE_MIN_ALT;
const LOWER_UNLOCK_ALT = 0.15;
const UPPER_UNLOCK_ALT = 0.92;

const RULER_TICKS = [0.04, 0.15, 0.325, 0.5, 0.71, 0.92, 1.135, 1.35] as const;

function altToPct(alt: number): number {
  return Math.max(0, Math.min(100, ((alt - GAUGE_MIN_ALT) / GAUGE_SPAN) * 100));
}

const LOWER_UNLOCK_PCT = altToPct(LOWER_UNLOCK_ALT);
const UPPER_UNLOCK_PCT = altToPct(UPPER_UNLOCK_ALT);

export function HudAltitudeRail({
  rules,
  aircraftId,
  skill,
  altitudeTier,
  altitude01,
  altitudeMeters,
  minAltitude01,
  maxAltitude01,
  altVelocity,
  canUltraLow,
  canStratosphere,
  canPowerDive,
  powerDiveCooldown,
  collectedUpgrades,
  onSelectTier,
  onSelectAltitude01,
  onTriggerSkill,
  onTriggerPowerDive,
}: HudAltitudeRailProps) {
  const draggingRef = useRef(false);
  const isStratosphere = altitudeTier === 'stratosphere';
  const diveReady = canPowerDive && (altitudeTier === 'high' || altitudeTier === 'stratosphere');

  const isTierUnlocked = (tier: AltitudeTier): boolean => {
    if (rules.unlockAllAltitudes) return true;
    if (tier === 'ultra_low') return canUltraLow;
    if (tier === 'stratosphere') return canStratosphere;
    return true;
  };

  const activeMeta = ALTITUDE_TIER_META[altitudeTier];
  const lowerUnlocked = rules.unlockAllAltitudes || canUltraLow;
  const upperUnlocked = rules.unlockAllAltitudes || canStratosphere;
  const markerPct = altToPct(altitude01);
  const unlockedBottomPct = altToPct(rules.unlockAllAltitudes ? GAUGE_MIN_ALT : minAltitude01);
  const unlockedTopPct = altToPct(rules.unlockAllAltitudes ? GAUGE_MAX_ALT : maxAltitude01);
  const fillBottomPct = Math.min(markerPct, unlockedBottomPct);
  const fillHeightPct = Math.max(0, markerPct - fillBottomPct);

  const climbState = altVelocity > 0.03 ? 'up' : altVelocity < -0.03 ? 'down' : 'level';
  const metersRounded = Math.max(0, Math.round(altitudeMeters));
  const metersText = `${metersRounded.toLocaleString()}m`;
  const miniMetersText =
    metersRounded >= 10000 ? `${(metersRounded / 1000).toFixed(1)}k` : metersText;

  const scrubFromClientY = (el: HTMLDivElement, clientY: number) => {
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratioFromBottom = Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height));
    const rawAlt = GAUGE_MIN_ALT + ratioFromBottom * GAUGE_SPAN;
    const lo = rules.unlockAllAltitudes ? GAUGE_MIN_ALT : minAltitude01;
    const hi = rules.unlockAllAltitudes ? GAUGE_MAX_ALT : maxAltitude01;
    onSelectAltitude01(Math.max(lo, Math.min(hi, rawAlt)));
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubFromClientY(e.currentTarget, e.clientY);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    scrubFromClientY(e.currentTarget, e.clientY);
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <aside className="hud-right-rail" aria-label="高度操控与技能区">
      {/* Mobile Landscape Minimal Readonly Altitude Strip + Meter Badge */}
      <div className="hud-alt-mini lacquer-pill" aria-label={`当前高度 ${metersText}`}>
        <div className="hud-alt-mini__track" aria-hidden="true">
          <div
            className="hud-alt-mini__unlocked"
            style={{
              bottom: `${unlockedBottomPct}%`,
              height: `${Math.max(4, unlockedTopPct - unlockedBottomPct)}%`,
            }}
          />
          {!lowerUnlocked ? (
            <div
              className="hud-alt-mini__locked hud-alt-mini__locked--lower"
              style={{ bottom: 0, height: `${LOWER_UNLOCK_PCT}%` }}
            />
          ) : null}
          {!upperUnlocked ? (
            <div
              className="hud-alt-mini__locked hud-alt-mini__locked--upper"
              style={{ top: 0, height: `${100 - UPPER_UNLOCK_PCT}%` }}
            />
          ) : null}
          <div
            className="hud-alt-mini__fill"
            style={{
              bottom: `${fillBottomPct}%`,
              height: `${fillHeightPct}%`,
              background: `linear-gradient(0deg, #18E0C0, ${activeMeta.accentColor})`,
            }}
          />
          <span
            className={`hud-alt-mini__tick hud-alt-mini__tick--lower ${lowerUnlocked ? 'hud-alt-mini__tick--unlocked' : 'hud-alt-mini__tick--locked'}`}
            data-alt-tick="lower"
            data-unlocked={lowerUnlocked ? 'true' : 'false'}
            style={{ bottom: `${LOWER_UNLOCK_PCT}%` }}
          />
          <span
            className={`hud-alt-mini__tick hud-alt-mini__tick--upper ${upperUnlocked ? 'hud-alt-mini__tick--unlocked' : 'hud-alt-mini__tick--locked'}`}
            data-alt-tick="upper"
            data-unlocked={upperUnlocked ? 'true' : 'false'}
            style={{ bottom: `${UPPER_UNLOCK_PCT}%` }}
          />
          <span
            className="hud-alt-mini__dot"
            style={{
              bottom: `${markerPct}%`,
              background: activeMeta.accentColor,
            }}
          />
        </div>
        <span className="hud-alt-mini__val mono-num" style={{ color: activeMeta.accentColor }}>
          {miniMetersText}
        </span>
      </div>

      {/* Smooth Analog Continuous Vertical Altimeter */}
      <div className="altitude-ladder altitude-ladder--continuous lacquer-panel">
        <div className="alt-readout-head">
          <span className="alt-readout-label">ALT</span>
          <span
            className="alt-readout-meters mono-num"
            style={{ color: activeMeta.accentColor }}
            aria-live="off"
          >
            {climbState === 'up' ? '▲' : climbState === 'down' ? '▼' : ''}
            {metersText}
          </span>
        </div>

        <div className="alt-gauge-body">
          {/* Draggable Continuous Vertical Ruler Track */}
          <div
            className="alt-vtrack"
            role="slider"
            aria-label="连续飞行高度标尺"
            aria-valuemin={Math.round(minAltitude01 * 100)}
            aria-valuemax={Math.round(maxAltitude01 * 100)}
            aria-valuenow={Math.round(altitude01 * 100)}
            aria-valuetext={`${metersText} ${activeMeta.labelZh}`}
            title="拖动高度标尺或按住 W/S 无级线性升降"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            {/* Unlocked continuous flight corridor */}
            <div
              className="alt-vtrack__unlocked"
              style={{
                bottom: `${unlockedBottomPct}%`,
                height: `${Math.max(4, unlockedTopPct - unlockedBottomPct)}%`,
              }}
            />
            {/* Smooth continuous altitude fill */}
            <div
              className="alt-vtrack__fill"
              style={{
                bottom: `${fillBottomPct}%`,
                height: `${fillHeightPct}%`,
                background: `linear-gradient(0deg, #18E0C0, ${activeMeta.accentColor})`,
              }}
            />
            {/* Fine graduated ruler tick marks */}
            {RULER_TICKS.map((t) => (
              <span
                key={t}
                className="alt-vtrack__tick"
                style={{ bottom: `${altToPct(t)}%` }}
                aria-hidden="true"
              />
            ))}
            {/* Smooth analog needle marker */}
            <div
              className={`alt-vtrack__marker ${climbState !== 'level' ? `alt-vtrack__marker--${climbState}` : ''}`}
              style={{
                bottom: `${markerPct}%`,
                '--marker-color': activeMeta.accentColor,
              } as CSSProperties}
            />
          </div>

          {/* Soft Elevation Band Indicators along the Continuous Ruler */}
          <div className="alt-bands-col">
            {LADDER_TIERS.map((tier) => {
              const meta = ALTITUDE_TIER_META[tier];
              const unlocked = isTierUnlocked(tier);
              const active = altitudeTier === tier;
              const isBreakthrough = meta.requiresUnlock && unlocked;
              const style = { '--tier-accent': meta.accentColor } as CSSProperties;

              return (
                <button
                  key={tier}
                  type="button"
                  disabled={!unlocked}
                  style={style}
                  title={
                    unlocked
                      ? `${meta.labelZh}（${meta.roleZh}）· 点击平滑滑翔至此高度带`
                      : `未解锁：${meta.minRequirement ?? '需要空域突破'}`
                  }
                  className={[
                    'alt-band-label',
                    active ? 'alt-band-label--active' : '',
                    !unlocked ? 'alt-band-label--locked' : '',
                    isBreakthrough ? 'alt-band-label--breakthrough' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => {
                    if (unlocked) onSelectTier(tier);
                  }}
                >
                  <span className="alt-band-dot" aria-hidden="true" />
                  <span className="alt-band-name">{meta.labelZh.slice(0, 2)}</span>
                  {!unlocked ? (
                    <Lock size={9.5} aria-label="未解锁" />
                  ) : isBreakthrough ? (
                    <Sparkles size={9.5} aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Unified Skills Zone: Active Skill [E] + Power Dive [F] + Passive Relics */}
      <div className="hud-skills-zone" aria-label="战机技能与秘宝">
        <HudSkillDock
          aircraftId={aircraftId}
          zeroCooldown={rules.zeroSkillCooldown}
          skill={skill}
          onTriggerSkill={onTriggerSkill}
        />

        {/* Explicit [F] Power Dive Button */}
        <button
          type="button"
          disabled={!diveReady}
          className={[
            'power-dive-btn lacquer-panel',
            diveReady ? (isStratosphere ? 'power-dive-btn--meteor' : 'power-dive-btn--ready') : '',
          ]
            .filter(Boolean)
            .join(' ')}
          title={
            diveReady
              ? isStratosphere
                ? '按 [F] 从九霄平流层发动天降陨星俯冲！'
                : '按 [F] 从高空发动高空俯冲冲刺！'
              : powerDiveCooldown > 0
                ? `俯冲冷却中 (${powerDiveCooldown.toFixed(1)}s)`
                : '攀升至高空或九霄平流层后可按 [F] 发动高空俯冲'
          }
          onClick={onTriggerPowerDive}
        >
          <div className="power-dive-btn__label">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <ArrowDownToLine size={12} />
              {diveReady && isStratosphere ? '天降俯冲!' : '高空俯冲'}
            </span>
            <span className="power-dive-btn__sub">
              {powerDiveCooldown > 0.05
                ? `${powerDiveCooldown.toFixed(1)}s`
                : diveReady
                  ? isStratosphere
                    ? '天降陨星'
                    : '可俯冲'
                  : '需高空'}
            </span>
          </div>
          <kbd className="keycap">F</kbd>
        </button>

        {/* Equipped Relics Strip (strictly color-matched to RARITY_META) */}
        {collectedUpgrades.length > 0 ? (
          <div className="relic-strip" aria-label="已装备秘宝">
            {collectedUpgrades.map((item) => {
              const def = UPGRADE_BY_ID[item.id];
              const rarity = def ? RARITY_META[def.rarity] : RARITY_META.common;
              const style = {
                '--rarity-border': rarity.borderColor,
                '--rarity-glow': rarity.glowColor,
                '--rarity-badge-bg': rarity.badgeBg,
                '--rarity-text': rarity.textColor,
                '--rarity-accent': rarity.accentColor,
              } as CSSProperties;

              return (
                <div
                  key={item.id}
                  style={style}
                  className="relic-badge relic-badge--rarity"
                  title={
                    def
                      ? `[${rarity.labelZh}] ${def.nameZh}（${def.visualTagZh}）：${def.effectSummary}`
                      : item.id
                  }
                >
                  <img
                    src={getRelicIconUrl(item.id)}
                    alt=""
                    width={26}
                    height={26}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 3 }}
                  />
                  {item.stacks > 1 ? <span className="relic-badge__stack">×{item.stacks}</span> : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
