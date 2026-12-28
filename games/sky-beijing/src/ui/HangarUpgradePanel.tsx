import type { CSSProperties } from 'react';
import { ArrowUpCircle, Check, Ticket } from 'lucide-react';
import {
  COMPOSITE_LEVEL_THRESHOLDS,
  MAX_TRACK_LEVEL,
  UPGRADE_TRACK_META,
  UPGRADE_TRACK_ORDER,
  canUpgradeAircraftTrack,
  getAircraftCompositeLevel,
  getTotalUpgradeSteps,
  getTrackStepSpec,
} from '../balance';
import type {
  AircraftId,
  EconomyState,
  EconomyTransactionResult,
  UpgradeTrackId,
} from '../types';
import { soundEngine } from '../audio/soundEngine';
import '../styles/economy.css';

export interface HangarUpgradePanelProps {
  aircraftId: AircraftId;
  economy: EconomyState;
  onUpgradeTrack: (aircraftId: AircraftId, track: UpgradeTrackId) => EconomyTransactionResult;
}

export function HangarUpgradePanel({
  aircraftId,
  economy,
  onUpgradeTrack,
}: HangarUpgradePanelProps) {
  const upgrades = economy.aircraftUpgrades[aircraftId] ?? {
    propulsion: 0,
    airframe: 0,
    avionics: 0,
  };
  const compositeLevel = getAircraftCompositeLevel(economy, aircraftId);
  const totalSteps = getTotalUpgradeSteps(upgrades);
  const nextThreshold =
    compositeLevel === 5 ? undefined : COMPOSITE_LEVEL_THRESHOLDS[compositeLevel];
  const stepsToNextLv = nextThreshold !== undefined ? Math.max(0, nextThreshold - totalSteps) : 0;

  return (
    <div className="hangar-upgrade-panel" aria-label="战机三轨强化">
      <div className="hangar-upgrade-panel__head">
        <div className="hangar-upgrade-panel__title">
          <span>强化改装</span>
          <span className="econ-lv-pill mono-num">Lv.{compositeLevel}</span>
        </div>
        <span className="hangar-upgrade-panel__progress mono-num">
          {compositeLevel >= 5
            ? `满级 ${totalSteps}/9`
            : `${totalSteps}/9 · 再升 ${stepsToNextLv} 项 → Lv.${compositeLevel + 1}`}
        </span>
      </div>

      <div className="hangar-upgrade-tracks">
        {UPGRADE_TRACK_ORDER.map((trackId) => {
          const meta = UPGRADE_TRACK_META[trackId];
          const curLevel = upgrades[trackId] ?? 0;
          const isMax = curLevel >= MAX_TRACK_LEVEL;
          const nextLevel = (Math.min(MAX_TRACK_LEVEL, curLevel + 1) as 1 | 2 | 3);
          const stepSpec = getTrackStepSpec(aircraftId, trackId, isMax ? 3 : nextLevel);
          const check = canUpgradeAircraftTrack(economy, aircraftId, trackId);
          const trackStyle = { '--track-accent': meta.accentColor } as CSSProperties;

          return (
            <div key={trackId} className="hangar-track-row" style={trackStyle}>
              <div className="hangar-track-row__main">
                <div className="hangar-track-row__top">
                  <span className="hangar-track-row__label">{meta.shortLabelZh}</span>
                  <span className="hangar-track-pips" aria-label={`${meta.shortLabelZh} ${curLevel}/${MAX_TRACK_LEVEL}`}>
                    {[1, 2, 3].map((pip) => (
                      <span
                        key={pip}
                        className={`hangar-track-pip ${pip <= curLevel ? 'hangar-track-pip--filled' : ''}`}
                      />
                    ))}
                  </span>
                  <span className="hangar-track-row__count mono-num">
                    {curLevel}/{MAX_TRACK_LEVEL}
                  </span>
                </div>
                <div className="hangar-track-row__delta">{stepSpec.deltaSummaryZh}</div>
              </div>

              {isMax ? (
                <span className="hangar-track-btn hangar-track-btn--max">
                  <Check size={12} /> 满级
                </span>
              ) : (
                <button
                  type="button"
                  className="hangar-track-btn mono-num"
                  disabled={!check.ok}
                  title={check.ok ? `消耗 ${stepSpec.cost} 航券升级` : check.reasonZh}
                  onMouseEnter={() => check.ok && soundEngine.playSfx('ui_hover')}
                  onClick={() => {
                    const res = onUpgradeTrack(aircraftId, trackId);
                    if (res.ok) soundEngine.playSfx('ui_click');
                  }}
                >
                  <ArrowUpCircle size={12} />
                  <span>升级</span>
                  <span className="hangar-track-btn__cost">
                    <Ticket size={11} />
                    {stepSpec.cost.toLocaleString()}
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
