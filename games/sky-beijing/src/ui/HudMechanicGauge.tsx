import type { CSSProperties } from 'react';
import type { FlightMechanicHud } from '../game/types';

export interface HudMechanicGaugeProps {
  mechanic?: FlightMechanicHud;
}

const DRIFT_STAGE_COLORS = ['#38E8F5', '#F5C451', '#C96BFF'] as const;
const FEATHER_CHARGE_COLORS = ['#E8B43C', '#F7CE55', '#FFE885'] as const;

const ROCKET_LABELS = new Set(['蓄压中', '满压就绪', '火龙爆射', '蓄压待发']);
const ORNITHOPTER_LABELS = new Set(['鲲鹏扶摇', '强力振翼', '展翼滑翔']);

export function HudMechanicGauge({ mechanic }: HudMechanicGaugeProps) {
  if (!mechanic) return null;

  const pct = Math.max(0, Math.min(100, Math.round(mechanic.value01 * 100)));
  const isRocket = ROCKET_LABELS.has(mechanic.labelZh);
  const isRocketReady = mechanic.labelZh === '满压就绪';
  const isRocketBlast = mechanic.labelZh === '火龙爆射';
  const isOrnithopter = ORNITHOPTER_LABELS.has(mechanic.labelZh);
  const isKunpeng = mechanic.labelZh === '鲲鹏扶摇';
  const isSegmented = mechanic.maxStages >= 3;

  const cardClasses = [
    'hud-mechanic-card lacquer-panel',
    mechanic.active ? 'hud-mechanic-card--active' : '',
    isRocketReady ? 'hud-mechanic-card--ready' : '',
    isRocketBlast ? 'hud-mechanic-card--blast' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const style = { '--mech-color': mechanic.color } as CSSProperties;

  return (
    <div
      className={cardClasses}
      style={style}
      aria-label={`${mechanic.labelZh} ${pct}%`}
    >
      <div className="hud-mechanic-head">
        <span className="hud-mechanic-label">{mechanic.labelZh}</span>
        <span className="hud-mechanic-hint mono-num">{mechanic.hintZh}</span>
      </div>

      {isSegmented ? (
        <div
          className="hud-mechanic-stages"
          style={{ gridTemplateColumns: `repeat(${mechanic.maxStages}, 1fr)` }}
          role="presentation"
        >
          {Array.from({ length: mechanic.maxStages }).map((_, idx) => {
            const stageNum = idx + 1;
            const segFloor = idx / mechanic.maxStages;
            const segSpan = 1 / mechanic.maxStages;
            const isFull = mechanic.stage >= stageNum;
            const segFill = isFull
              ? 100
              : Math.max(0, Math.min(100, ((mechanic.value01 - segFloor) / segSpan) * 100));
            const color = isOrnithopter
              ? (isKunpeng ? '#FFE885' : isFull ? (mechanic.active ? '#24D8B8' : FEATHER_CHARGE_COLORS[idx] ?? '#F5C451') : '#C89232')
              : (DRIFT_STAGE_COLORS[idx] ?? mechanic.color);
            return (
              <div
                key={stageNum}
                className={`hud-mechanic-seg ${isFull ? 'hud-mechanic-seg--full' : ''}`}
              >
                <div
                  className="hud-mechanic-seg__fill"
                  style={{ width: `${segFill}%`, background: color }}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <div className={`hud-mechanic-track ${isRocket ? 'hud-mechanic-track--rocket' : ''}`}>
          <div
            className={`hud-mechanic-fill ${isRocketBlast ? 'hud-mechanic-fill--blast' : isRocket ? 'hud-mechanic-fill--rocket' : ''}`}
            style={{ width: `${pct}%` }}
          />
          {isRocket ? <span className="hud-mechanic-notch" aria-hidden="true" /> : null}
        </div>
      )}
    </div>
  );
}
