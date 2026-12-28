import { useState, type CSSProperties } from 'react';
import { Clock, HelpCircle, Play, Plane, Ticket, Zap } from 'lucide-react';
import { EXPRESS_DIFFICULTIES, getAircraftCompositeLevel } from '../balance';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { soundEngine } from '../audio/soundEngine';
import type { AircraftId, EconomyState, ExpressDifficultyId, SkinId } from '../types';
import { ArcadeDialog } from './ArcadeDialog';
import { ModeGuideModal } from './ModeGuideModal';
import { AircraftSpritePreview } from './PixelSpriteCanvas';

export interface ExpressPrepModalProps {
  open: boolean;
  economy: EconomyState;
  selectedAircraftId: AircraftId;
  selectedSkins?: Record<AircraftId, SkinId>;
  difficultyId: ExpressDifficultyId;
  onSelectDifficulty: (id: ExpressDifficultyId) => void;
  onOpenHangar: () => void;
  onLaunch: (difficultyId: ExpressDifficultyId) => void;
  onClose: () => void;
}

const fmtRecLevel = (lv: number) => (lv >= 5 ? '推荐 Lv.5' : `推荐 Lv.${lv}+`);

export function ExpressPrepModal({
  open,
  economy,
  selectedAircraftId,
  selectedSkins,
  difficultyId,
  onSelectDifficulty,
  onOpenHangar,
  onLaunch,
  onClose,
}: ExpressPrepModalProps) {
  const craft = AIRCRAFT_BY_ID[selectedAircraftId];
  const craftLevel = getAircraftCompositeLevel(economy, selectedAircraftId);
  const [guideOpen, setGuideOpen] = useState(false);

  return (
    <>
    <ArcadeDialog
      open={open}
      onClose={onClose}
      titleZh="极速冲关"
      icon={<Zap size={20} color="var(--gold-bright)" />}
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
      maxWidth={660}
      footer={
        <>
          <button type="button" className="arcade-btn arcade-btn--ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="arcade-btn arcade-btn--primary"
            autoFocus
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onLaunch(difficultyId);
            }}
          >
            <Play size={15} /> 开始冲关
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          className="lacquer-panel"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '10px 12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AircraftSpritePreview
              aircraftId={selectedAircraftId}
              skinId={selectedSkins?.[selectedAircraftId]}
              size={40}
              animate={false}
            />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 900, color: 'var(--gold-bright)' }}>
                  {craft.nameZh}
                </span>
                <span className="econ-lv-pill mono-num">Lv.{craftLevel}</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-stone)', marginTop: 2 }}>
                {craft.roleZh}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="arcade-btn arcade-btn--ghost"
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onOpenHangar();
            }}
          >
            <Plane size={14} /> 机库换机
          </button>
        </div>

        <div
          role="radiogroup"
          aria-label="选择冲关难度"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}
        >
          {EXPRESS_DIFFICULTIES.map((diff) => {
            const active = difficultyId === diff.id;
            const levelMet = craftLevel >= diff.recommendedLevel;
            return (
              <button
                key={diff.id}
                type="button"
                role="radio"
                aria-checked={active}
                style={
                  {
                    '--tier-accent': diff.accentColor,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: 8,
                    padding: '12px',
                    textAlign: 'left',
                    color: 'var(--text-ivory)',
                    background: active
                      ? `color-mix(in srgb, ${diff.accentColor} 18%, rgba(16, 21, 35, 0.96))`
                      : 'rgba(14, 18, 30, 0.88)',
                    border: `2px solid ${active ? diff.accentColor : 'rgba(243, 199, 94, 0.22)'}`,
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                  } as CSSProperties
                }
                onClick={() => {
                  soundEngine.playSfx('ui_click');
                  onSelectDifficulty(diff.id);
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                    gap: 6,
                  }}
                >
                  <span style={{ fontSize: 15, fontWeight: 900, color: diff.accentColor }}>
                    {diff.nameZh}
                  </span>
                  <span
                    className="mono-num"
                    style={{
                      fontSize: 11,
                      fontWeight: 800,
                      color: levelMet ? 'var(--jade-bright)' : '#ffb86c',
                    }}
                  >
                    {fmtRecLevel(diff.recommendedLevel)}
                  </span>
                </div>
                <div
                  className="mono-num"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    fontSize: 12,
                    color: 'var(--text-stone)',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Clock size={12} color="var(--sky-cyan)" /> 初始航时 {diff.startingClockSec}s
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Ticket size={12} color="var(--gold-bright)" /> 航券收益 {diff.rewardMult}×
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </ArcadeDialog>
    <ModeGuideModal open={guideOpen} mode="express" onClose={() => setGuideOpen(false)} />
    </>
  );
}
