import {
  Camera,
  CheckCircle2,
  FastForward,
  Gamepad2,
  Pause,
  Play,
} from 'lucide-react';
import type {
  SkywritingCameraMode,
  SkywritingHudState,
  SkywritingSpeedPreset,
} from '../types';
import type { ModeAction } from '../game/modes/types';
import { useMobileViewport } from './useMobileViewport';
import '../styles/skywriting.css';

export interface SkywritingHudProps {
  state: SkywritingHudState;
  onModeAction: (action: ModeAction) => void;
  onFinishNow: () => void;
}

const SPEEDS: readonly SkywritingSpeedPreset[] = [1, 2, 4, 8];

const CAMERA_LABELS: Record<SkywritingCameraMode, string> = {
  smart: '智能运镜',
  panoramic: '全景机位',
  follow: '跟随战机',
};

const CAMERA_CYCLE: readonly SkywritingCameraMode[] = ['smart', 'panoramic', 'follow'];

function formatRecTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function SkywritingHud({ state, onModeAction, onFinishNow }: SkywritingHudProps) {
  const { isTouchDevice, isMobileLandscape } = useMobileViewport();
  const isMobileUi = isTouchDevice || isMobileLandscape;
  const pct = Math.round(state.progress01 * 100);
  const nextCamera =
    CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(state.cameraMode) + 1) % CAMERA_CYCLE.length];

  if (state.phase === 'manual_takeover') {
    return (
      <div className="sw-hud-bar lacquer-panel" style={{ width: 'auto', minWidth: 320 }}>
        <div className="sw-hud-controls">
          <span style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--jade-bright)' }}>
            {isMobileUi ? '手飞补画中' : '手飞补画中 · 按 P 开关画笔'}
          </span>
          {state.recording ? (
            <span className="sw-rec-pill mono-num">
              <span className="sw-rec-dot" /> REC {formatRecTime(state.recordingSec)}
            </span>
          ) : null}
          <button type="button" className="sw-hud-btn sw-hud-btn--jade" onClick={onFinishNow}>
            <CheckCircle2 size={13} /> 成片结算
          </button>
        </div>
      </div>
    );
  }

  const statusText =
    state.phase === 'holding_panoramic'
      ? `定格全景 ${state.holdRemainingSec.toFixed(1)}s`
      : `第 ${Math.min(state.strokeIndex + 1, state.totalStrokes)}/${state.totalStrokes} 笔 · ${pct}%`;

  return (
    <section className="sw-hud-bar lacquer-panel" aria-label="天际彩绘执飞控制条">
      <div className="sw-hud-top">
        {state.recording ? (
          <span className="sw-rec-pill mono-num" title="后台纯净航拍录制中">
            <span className="sw-rec-dot" /> REC {formatRecTime(state.recordingSec)}
          </span>
        ) : null}

        <progress
          className="sw-hud-progress"
          max={100}
          value={pct}
          aria-label="彩绘进度"
        />

        <span className="mono-num" style={{ fontSize: 12, fontWeight: 800, color: 'var(--gold-bright)', whiteSpace: 'nowrap' }}>
          {statusText}
        </span>
      </div>

      <div className="sw-hud-controls">
        <div className="sw-hud-group">
          <button
            type="button"
            className="sw-hud-btn"
            onClick={() => onModeAction({ type: 'skywriting_toggle_pause' })}
          >
            {state.paused ? <Play size={12} /> : <Pause size={12} />}
            {state.paused ? '继续' : '暂停'}
          </button>

          {SPEEDS.map((sp) => (
            <button
              key={sp}
              type="button"
              className={`sw-hud-btn mono-num ${state.speedMultiplier === sp ? 'sw-hud-btn--active' : ''}`}
              onClick={() => onModeAction({ type: 'skywriting_set_speed', speed: sp })}
            >
              {sp}×
            </button>
          ))}

          <button
            type="button"
            className={`sw-hud-btn ${state.fastPenUp ? 'sw-hud-btn--active' : ''}`}
            title="落笔按选定倍速绘制，抬笔转弯自动提速"
            onClick={() => onModeAction({ type: 'skywriting_toggle_fast_pen_up' })}
          >
            <FastForward size={12} /> 空飞加速
          </button>

          <button
            type="button"
            className="sw-hud-btn"
            onClick={() => onModeAction({ type: 'skywriting_set_camera', cameraMode: nextCamera })}
          >
            <Camera size={12} /> {CAMERA_LABELS[state.cameraMode]}
          </button>
        </div>

        <div className="sw-hud-group">
          <button
            type="button"
            className="sw-hud-btn"
            onClick={() => onModeAction({ type: 'skywriting_takeover' })}
          >
            <Gamepad2 size={12} /> 接管手飞
          </button>
          <button type="button" className="sw-hud-btn sw-hud-btn--jade" onClick={onFinishNow}>
            <CheckCircle2 size={12} /> 提前成片
          </button>
        </div>
      </div>
    </section>
  );
}
