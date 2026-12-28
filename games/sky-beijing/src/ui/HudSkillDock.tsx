import type { CSSProperties } from 'react';
import {
  CheckCircle2,
  Circle,
  Compass,
  Gem,
  Trophy,
  XCircle,
} from 'lucide-react';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { getSkillSpec } from '../game/skills/registry';
import { BEIJING_ENCLAVES } from '../data/landmarks';
import { getSkillIconUrl } from '../art/imageSprites';
import {
  EXPEDITION_TIER_META,
  EXPRESS_ACTS,
  type ActiveSkillState,
  type AircraftId,
  type DailyObjective,
  type EnclaveDiscovery,
  type ExpeditionBeacon,
  type RunStageInfo,
} from '../types';
import type { ModeRules } from '../game/modes/types';
import { useMobileViewport } from './useMobileViewport';
import '../styles/freeflight.css';

export interface HudStageTrackerProps {
  rules: ModeRules;
  stage: RunStageInfo;
  dailyObjectives: DailyObjective[];
  expeditionBeacons: ExpeditionBeacon[];
  vaultsClaimed: number;
  vaultStreak: number;
  enclavesFound: EnclaveDiscovery[];
}

export function HudStageTracker({
  rules,
  stage,
  dailyObjectives,
  expeditionBeacons,
  vaultsClaimed,
  vaultStreak,
  enclavesFound,
}: HudStageTrackerProps) {
  const { isMobileLandscape } = useMobileViewport();

  if (rules.invulnerable && expeditionBeacons.length === 0 && stage.victoryTargetStops === null && !stage.endlessOverdrive) {
    return null;
  }

  // Expedition / Multi-Beacon Treasure Hunt Tracker
  if (expeditionBeacons.length > 0 || dailyObjectives.length > 0) {
    const doneObjCount = dailyObjectives.filter((o) => o.completed).length;
    const totalEnclaves = BEIJING_ENCLAVES.length;
    const activeVaults = expeditionBeacons.filter((b) => !b.claimed).slice(0, 5);

    return (
      <div className="hud-stage-panel hud-stage-panel--expedition lacquer-pill">
        <div className="hud-expedition-meta-row">
          <span className="hud-stage-title" style={{ color: '#E2BAFF' }}>
            <Gem size={12} />
            <span>全境寻珍 · 已开 {vaultsClaimed} 宝匣</span>
            {vaultStreak >= 2 ? (
              <span className="hud-outer-bonus-pill mono-num">连寻 ×{vaultStreak}</span>
            ) : null}
          </span>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              className={`hud-enclave-pill mono-num ${enclavesFound.length >= totalEnclaves ? 'hud-enclave-pill--complete' : ''}`}
              title="飞抵东南隐藏孤岛可触发 5× 神话宝藏与印章"
            >
              <Compass size={11} /> {enclavesFound.length}/{totalEnclaves} 隐藏孤岛
            </span>
            <span className="hud-stage-meta mono-num">
              委托 {doneObjCount}/{dailyObjectives.length}
            </span>
          </div>
        </div>

        {/* Live Multi-Tier Sky Vault Tracker */}
        {activeVaults.length > 0 ? (
          <div className="hud-vault-strip" aria-label="当前开放天际宝匣">
            {activeVaults.map((v) => {
              const tierMeta = EXPEDITION_TIER_META[v.tier];
              return (
                <span
                  key={v.id}
                  className="hud-vault-chip"
                  style={{ '--vault-color': tierMeta.color } as CSSProperties}
                >
                  <span>{v.nameZh}</span>
                  <span className="hud-vault-mult">{v.multiplier.toFixed(1)}×</span>
                  {typeof v.distanceKm === 'number' ? (
                    <span className="mono-num" style={{ fontSize: 9.5, color: 'var(--text-stone)' }}>
                      {v.distanceKm.toFixed(1)}km
                    </span>
                  ) : null}
                </span>
              );
            })}
          </div>
        ) : null}

        {/* Active Daily Objectives */}
        {dailyObjectives.length > 0 ? (
          <div className="hud-daily-objectives" aria-label="今日寻珍委托目标">
            {dailyObjectives.map((obj) => (
              <div
                key={obj.id}
                className={`hud-daily-obj ${obj.completed ? 'hud-daily-obj--done' : ''} ${obj.failed ? 'hud-daily-obj--fail' : ''}`}
              >
                {obj.completed ? (
                  <CheckCircle2 size={12} className="hud-daily-obj__icon" />
                ) : obj.failed ? (
                  <XCircle size={12} className="hud-daily-obj__icon" />
                ) : (
                  <Circle size={12} className="hud-daily-obj__icon" />
                )}
                <span className="hud-daily-obj__text">{obj.titleZh}</span>
                <span className="hud-daily-obj__val mono-num">
                  {obj.completed ? '达成' : obj.failed ? '失败' : `${Math.round(obj.current)}/${obj.target}`}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  // Skip Mode 1 Express 3-Act bar when current mode has no act stop target (e.g. Mode 2 Extraction)
  if (stage.victoryTargetStops === null && !stage.endlessOverdrive) {
    return null;
  }

  // Mode 1: Express 3-Act Milestone Bar (+ Endless Overdrive)
  const targetTotal = stage.victoryTargetStops ?? 10;
  const totalPct = stage.endlessOverdrive
    ? 100
    : Math.max(0, Math.min(100, (stage.totalStopsDone / Math.max(1, targetTotal)) * 100));

  return (
    <div
      className="hud-stage-panel lacquer-pill"
      style={{ '--stage-accent': stage.accentColor } as CSSProperties}
    >
      <div className="hud-stage-row">
        <span className="hud-stage-title">
          {stage.endlessOverdrive ? <Trophy size={12} /> : null}
          <span>{isMobileLandscape ? (stage.endlessOverdrive ? '无尽超频' : `第${stage.act}幕`) : stage.titleZh}</span>
          {!isMobileLandscape && stage.mechanicTagZh ? (
            <span
              className="mono-num"
              style={{
                fontSize: 9.5,
                padding: '1px 5px',
                borderRadius: 2,
                background: 'rgba(10, 14, 24, 0.72)',
                border: `1px solid ${stage.accentColor}`,
                color: stage.accentColor,
              }}
            >
              {stage.mechanicTagZh}
            </span>
          ) : null}
        </span>
        <span className="hud-stage-meta mono-num">
          {stage.endlessOverdrive
            ? isMobileLandscape
              ? `${stage.totalStopsDone}站`
              : `无尽超频 · 已送 ${stage.totalStopsDone} 站`
            : isMobileLandscape
              ? `${stage.totalStopsDone}/${targetTotal}`
              : `${stage.totalStopsDone}/${targetTotal} 站 · 本幕 ${stage.stageStopsDone}/${stage.stageStopsTarget}`}
        </span>
      </div>

      {!stage.endlessOverdrive ? (
        <div className="hud-act-segments" aria-label={`三幕冲关进度 ${stage.totalStopsDone}/${targetTotal}`}>
          {EXPRESS_ACTS.map((actDef) => {
            const actStart = actDef.cumulativeTarget - actDef.stopsRequired;
            const actFilled = Math.max(
              0,
              Math.min(actDef.stopsRequired, stage.totalStopsDone - actStart)
            );
            const segPct = (actFilled / actDef.stopsRequired) * 100;
            const isCurrent = stage.act === actDef.act;
            return (
              <div
                key={actDef.act}
                className={`hud-act-seg ${isCurrent ? 'hud-act-seg--current' : ''}`}
                style={{ flex: actDef.stopsRequired }}
                title={`${actDef.titleZh}（${actDef.mechanicTagZh}）`}
              >
                <div
                  className="hud-act-seg__fill"
                  style={{ width: `${segPct}%`, background: actDef.accentColor }}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <div className="hud-act-segments">
          <div className="hud-act-seg hud-act-seg--current" style={{ flex: 1 }}>
            <div className="hud-act-seg__fill" style={{ width: `${totalPct}%`, background: stage.accentColor }} />
          </div>
        </div>
      )}
    </div>
  );
}

export interface HudSkillDockProps {
  aircraftId: AircraftId;
  zeroCooldown: boolean;
  skill: ActiveSkillState;
  onTriggerSkill: () => void;
}

export function HudSkillDock({ aircraftId, zeroCooldown, skill, onTriggerSkill }: HudSkillDockProps) {
  const craft = AIRCRAFT_BY_ID[aircraftId];
  const skillDef = getSkillSpec(craft.skillId);

  const activePct =
    skill.activeDuration > 0
      ? Math.max(0, Math.min(100, (skill.activeRemaining / skill.activeDuration) * 100))
      : 0;
  const readyPct = zeroCooldown ? 100 : Math.max(0, Math.min(100, Math.round(skill.ready01 * 100)));

  // Never show cooldown grey-out when zero-cooldown rule is active!
  const stateClass = skill.isActive
    ? 'hud-skill-btn--active'
    : zeroCooldown || skill.isReady
      ? 'hud-skill-btn--ready'
      : 'hud-skill-btn--cooling';

  const statusText = skill.isActive
    ? `生效中 ${skill.activeRemaining.toFixed(1)}s`
    : zeroCooldown
      ? '零冷却'
      : skill.isReady
        ? '就绪'
        : `${skill.cooldownRemaining.toFixed(1)}s`;

  const style = {
    '--skill-color': skillDef.color,
    '--skill-accent': skillDef.accentColor,
  } as CSSProperties;

  return (
    <div className="hud-skill-dock">
      <button
        type="button"
        className={`hud-skill-btn lacquer-panel ${stateClass}`}
        style={style}
        onClick={onTriggerSkill}
        aria-label={`释放主动技能 ${skillDef.nameZh} (${statusText})`}
      >
        <div className="hud-skill-icon-wrap" style={{ overflow: 'hidden', padding: 0 }}>
          <img
            src={getSkillIconUrl(skill.id)}
            alt=""
            width={36}
            height={36}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        </div>

        <div className="hud-skill-body">
          <div className="hud-skill-head">
            <span className="hud-skill-name">{skillDef.nameZh}</span>
            {!zeroCooldown && skill.maxCharges > 1 ? (
              <span className="hud-skill-charges mono-num">
                {skill.charges}/{skill.maxCharges}
              </span>
            ) : null}
            <kbd className="keycap">E</kbd>
          </div>

          <div className="hud-skill-bar">
            <div
              className="hud-skill-bar__fill"
              style={{ width: `${skill.isActive ? activePct : readyPct}%` }}
            />
          </div>

          <div className="hud-skill-sub">
            <span className="hud-skill-state mono-num">{statusText}</span>
            <span className="hud-skill-keys">右键</span>
          </div>
        </div>
      </button>
    </div>
  );
}
