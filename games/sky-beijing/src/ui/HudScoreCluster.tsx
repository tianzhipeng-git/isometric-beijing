import { Anchor, CheckCircle2, Clock, Compass, Flame, Heart, Shield, Target, Wind } from 'lucide-react';
import { AIRCRAFT_RANK_META } from '../types';
import type { HudSnapshot } from '../game/types';
import { HudMechanicGauge } from './HudMechanicGauge';
import { useMobileViewport } from './useMobileViewport';

export interface HudScoreClusterProps {
  snapshot: HudSnapshot;
  displayScore: number;
  isFreeFlight: boolean;
  isOuterBeijing: boolean;
}

export function HudScoreCluster({
  snapshot,
  displayScore,
  isFreeFlight,
  isOuterBeijing,
}: HudScoreClusterProps) {
  const comboPct =
    snapshot.comboTimerMax > 0
      ? Math.max(0, Math.min(100, (snapshot.comboTimer / snapshot.comboTimerMax) * 100))
      : 0;
  const speedPct =
    snapshot.airbrakeActive && snapshot.speedKmh <= 2
      ? 0
      : Math.max(8, Math.min(100, Math.round(snapshot.speed01 * 100)));
  const boostPct = snapshot.rules.infiniteBoost
    ? 100
    : snapshot.boostMax > 0
      ? Math.max(0, Math.min(100, (snapshot.boost / snapshot.boostMax) * 100))
      : 0;
  const isHyperSpeed = snapshot.machFactor >= 0.65 || snapshot.boosting || snapshot.diveSurgeTimer > 0;
  const isMach = snapshot.machFactor >= 0.85;
  const rankMeta = AIRCRAFT_RANK_META[snapshot.aircraftRank - 1] ?? AIRCRAFT_RANK_META[0];
  const lowHull = snapshot.hull <= 1 && !isFreeFlight;
  const showVitalsRow = !isFreeFlight || snapshot.clockSec !== null;
  const expeditionContracts = snapshot.expedition?.activeContracts ?? [];
  const { isTouchDevice, isMobileLandscape } = useMobileViewport();
  const isMobileUi = isTouchDevice || isMobileLandscape;

  return (
    <div className="hud-score-cluster" aria-label="机体状态与得分遥测">
      <div className="hud-score-box lacquer-panel">
        <span className="hud-score-value mono-num">{displayScore.toLocaleString()}</span>
        <span
          className="hud-rank-badge mono-num"
          style={{ borderColor: rankMeta.auraColor, color: rankMeta.auraColor }}
          title={`战机阶位：${rankMeta.titleZh}`}
        >
          Lv.{rankMeta.rank} {rankMeta.titleZh}
        </span>
      </div>

      {/* Unified Aircraft Status Card: Speed + Boost (Airflow) + Hull/Shield + Sky Clock */}
      <div
        className={[
          'hud-vitals-card lacquer-panel',
          isHyperSpeed ? 'hud-vitals-card--hyper' : '',
          lowHull || snapshot.clockUrgent ? 'hud-vitals-card--danger' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {/* Airspeed / Mach */}
        <div className="hud-vital-meter">
          <div className="hud-speed-bar__head mono-num">
            <span className="hud-speed-val">{Math.round(snapshot.speedKmh)} km/h</span>
            <span className={`hud-mach-tag ${isMach ? 'hud-mach-tag--lit' : ''}`}>
              {snapshot.airbrakeActive ? '驻停' : isMach ? 'MACH!' : `M${(0.35 + snapshot.machFactor * 0.85).toFixed(2)}`}
            </span>
          </div>
          <div className="hud-speed-track">
            <div
              className={`hud-speed-fill ${isMach ? 'hud-speed-fill--mach' : isHyperSpeed ? 'hud-speed-fill--hyper' : ''}`}
              style={{ width: `${speedPct}%` }}
            />
          </div>
        </div>

        {/* Airflow / Boost Gauge */}
        <div className="hud-vital-meter" aria-label={`气流能量 ${snapshot.rules.infiniteBoost ? '无限' : Math.round(snapshot.boost)}`}>
          <div className="hud-boost-head">
            <span className="hud-boost-label">
              <Wind size={11} /> 气流
            </span>
            <span className="mono-num hud-boost-val">
              {snapshot.rules.infiniteBoost ? '∞' : Math.round(snapshot.boost)}
            </span>
          </div>
          <div className="boost-track">
            <div
              className={`boost-fill ${snapshot.boosting ? 'boost-fill--active' : ''}`}
              style={{ width: `${boostPct}%` }}
            />
          </div>
        </div>

        {/* Hull/Shields + Remaining Sky Clock */}
        {showVitalsRow ? (
          <div className="hud-vitals-foot">
            {!isFreeFlight ? (
              <div className="hud-integrity-group">
                <div className="hud-hull-pips" aria-label={`机身耐久 ${snapshot.hull}/${snapshot.maxHull}`}>
                  <span className="hud-integrity-label">耐久</span>
                  {Array.from({ length: snapshot.maxHull }).map((_, i) => {
                    const filled = i < snapshot.hull;
                    return (
                      <Heart
                        key={i}
                        size={13}
                        color={filled ? (lowHull ? '#ff5747' : '#ff7961') : 'rgba(255,255,255,0.18)'}
                        fill={filled ? (lowHull ? '#ff5747' : '#e65540') : 'none'}
                      />
                    );
                  })}
                </div>

                {snapshot.maxShields > 0 ? (
                  <div className="hud-shield-pips" aria-label={`玉盾 ${snapshot.shields}/${snapshot.maxShields}`}>
                    {Array.from({ length: snapshot.maxShields }).map((_, i) => (
                      <Shield
                        key={i}
                        size={13}
                        color={i < snapshot.shields ? 'var(--jade-bright)' : 'rgba(255,255,255,0.2)'}
                        fill={i < snapshot.shields ? 'rgba(24,196,176,0.45)' : 'none'}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {snapshot.clockSec !== null ? (
              <div
                className={`hud-vital-clock mono-num ${snapshot.clockUrgent ? 'hud-clock-value--urgent' : ''}`}
                aria-label={`剩余时间 ${Math.max(0, snapshot.clockSec).toFixed(1)} 秒`}
              >
                <Clock size={12} />
                <span>{Math.max(0, snapshot.clockSec).toFixed(1)}s</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Special Flight Model Mechanic Gauge (only for VTOL / Drift / Pulse / Ornithopter) */}
      <HudMechanicGauge mechanic={snapshot.mechanicHud} />

      {/* Combo & Fever Gauge */}
      {snapshot.combo > 1 || snapshot.feverActive ? (
        <div className={`hud-combo-pill lacquer-pill ${snapshot.feverActive ? 'hud-combo-pill--fever' : ''}`}>
          <div className="hud-combo-row">
            <span className="hud-combo-mult mono-num">
              ×{snapshot.combo} {snapshot.feverActive ? '狂风时刻' : '连击'}
            </span>
            <span className="hud-combo-sec mono-num">{snapshot.comboTimer.toFixed(1)}s</span>
          </div>
          <div className="hud-combo-track">
            <div className="hud-combo-fill" style={{ width: `${comboPct}%` }} />
          </div>
          {!snapshot.feverActive && snapshot.feverProgress01 > 0.1 ? (
            <div className="hud-fever-sub mono-num">
              狂风充能 {Math.round(snapshot.feverProgress01 * 100)}% (×{snapshot.feverThreshold})
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="hud-flight-tags">
        {snapshot.airbrakeActive ? (
          <span className="hud-status-tag hud-status-tag--brake">
            <Anchor size={11} /> {isMobileUi ? '刹车驻停' : '刹车驻停 · B 恢复'}
          </span>
        ) : null}
        {snapshot.isTrialAircraft ? (
          <span className="hud-outer-bonus-pill" style={{ borderColor: 'var(--jade-bright)', color: 'var(--jade-bright)' }}>
            <Compass size={11} /> 自由试飞
          </span>
        ) : null}
        {isOuterBeijing ? (
          <span className="hud-outer-bonus-pill">
            <Compass size={11} /> 远郊空域加成
          </span>
        ) : null}
        {snapshot.diveSurgeTimer > 0 ? (
          <span className="hud-status-tag hud-status-tag--dive">
            <Flame size={12} /> 俯冲加速 {snapshot.diveSurgeTimer.toFixed(1)}s
          </span>
        ) : null}
        {snapshot.skimmingWater ? (
          <span className="hud-status-tag hud-status-tag--skim">掠水充能</span>
        ) : null}
        {snapshot.inThermal ? (
          <span className="hud-status-tag hud-status-tag--thermal">暖流爬升</span>
        ) : null}
        {snapshot.inWindCorridor ? (
          <span className="hud-status-tag hud-status-tag--corridor">
            <Wind size={12} /> {snapshot.corridorNameZh ?? '高空风道'}
          </span>
        ) : null}
      </div>

      {/* Expedition Active Contracts stacked in normal flow below aircraft status HUD */}
      {expeditionContracts.length > 0 ? (
        <aside className="exp-hud-contracts lacquer-panel" aria-label="局内委托">
          {expeditionContracts.slice(0, 3).map((c) => (
            <div key={c.contractId} className={`exp-hud-contract-row ${c.completed ? 'exp-hud-contract-row--done' : ''}`}>
              {c.completed ? <CheckCircle2 size={11} color="#4CD98A" /> : <Target size={11} color={c.accentColor} />}
              <span className="exp-hud-contract-row__title">{c.titleZh}</span>
              <span className="exp-hud-contract-row__num mono-num">
                {c.current >= 10_000 ? `${Math.round(c.current / 10_000)}万` : c.current}/{c.target >= 10_000 ? `${Math.round(c.target / 10_000)}万` : c.target}
              </span>
            </div>
          ))}
        </aside>
      ) : null}
    </div>
  );
}
