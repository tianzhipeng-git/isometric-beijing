import { useId, useRef, useState, type CSSProperties } from 'react';
import {
  BookMarked,
  Flag,
  HelpCircle,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { PersistedAudioSettings } from '../game/types';
import {
  isDevBackdoorUnlocked,
  setDevBackdoorUnlocked,
  type DevBackdoorActions,
} from '../game/devBackdoor';
import {
  loadMobileControlsConfig,
  saveMobileControlsConfig,
  type MobileControlsConfig,
  type TouchControlScheme,
} from '../game/mobileControlsConfig';
import {
  readQualityOverride,
  writeQualityOverride,
  type QualityOverride,
} from '../engine/mobileProfile';
import type { GameMode } from '../types';
import { soundEngine } from '../audio/soundEngine';
import { ArcadeDialog } from './ArcadeDialog';
import { DevSettingsPanel } from './DevSettingsPanel';
import { useMobileViewport } from './useMobileViewport';
import '../styles/codex.css';

const SCHEME_OPTIONS: readonly { id: TouchControlScheme; label: string }[] = [
  { id: 'heading', label: '360°摇杆' },
  { id: 'rudder', label: '左右舵' },
  { id: 'drag', label: '拖拽跟手' },
];

const QUALITY_OPTIONS: readonly { id: QualityOverride; label: string }[] = [
  { id: 'auto', label: '自动' },
  { id: 'high', label: '高' },
  { id: 'mid', label: '中' },
  { id: 'low', label: '低' },
];

export interface PauseControlsModalProps {
  open: boolean;
  isInRun: boolean;
  mode?: GameMode;
  audio: PersistedAudioSettings;
  pointerSteerEnabled: boolean;
  onClose: () => void;
  onRestart?: () => void;
  onEndRun?: () => void;
  onOpenCodex?: () => void;
  onOpenGuide?: () => void;
  onAudioChange: (partial: Partial<PersistedAudioSettings>) => void;
  onTogglePointerSteer: (enabled: boolean) => void;
  devBackdoor?: DevBackdoorActions;
}

function VolumeSlider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
}) {
  const id = useId();
  const pct = Math.round(value * 100);
  const sliderStyle = {
    '--attr-min': 0,
    '--attr-max': 100,
    '--control-value': pct,
  } as CSSProperties;

  return (
    <div className="slider-row">
      <div className="slider-row__head">
        <label htmlFor={id}>{label}</label>
        <span className="mono-num" style={{ color: 'var(--gold-bright)', fontWeight: 700 }}>
          {pct}%
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={1}
        value={pct}
        aria-valuetext={`${pct}%`}
        className="arcade-slider"
        style={sliderStyle}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
      />
    </div>
  );
}

function PauseBody({
  isInRun,
  mode,
  audio,
  pointerSteerEnabled,
  onAudioChange,
  onTogglePointerSteer,
  onCloseModal,
  devUnlocked,
  devBackdoor,
  onHideDev,
}: {
  isInRun: boolean;
  mode?: GameMode;
  audio: PersistedAudioSettings;
  pointerSteerEnabled: boolean;
  onAudioChange: (partial: Partial<PersistedAudioSettings>) => void;
  onTogglePointerSteer: (enabled: boolean) => void;
  onCloseModal: () => void;
  devUnlocked: boolean;
  devBackdoor?: DevBackdoorActions;
  onHideDev: () => void;
}) {
  const { isTouchDevice, isMobileLandscape } = useMobileViewport();
  const isMobileUi = isTouchDevice || isMobileLandscape;
  const [mobilePrefs, setMobilePrefs] = useState<MobileControlsConfig>(loadMobileControlsConfig);
  const [qualityTier, setQualityTier] = useState<QualityOverride>(readQualityOverride);

  const updateMobilePrefs = (patch: Partial<MobileControlsConfig>) => {
    soundEngine.playSfx('ui_click');
    setMobilePrefs(saveMobileControlsConfig(patch));
  };

  const updateQualityTier = (next: QualityOverride) => {
    soundEngine.playSfx('ui_click');
    setQualityTier(next);
    writeQualityOverride(next);
  };

  return (
    <div className="pause-sections">
      <section className="pause-card">
        <h2 className="pause-card__heading">{isMobileUi ? '音频' : '音频与操控'}</h2>

        <VolumeSlider
          label="主音量"
          value={audio.masterVolume}
          onChange={(masterVolume) => onAudioChange({ masterVolume })}
        />
        <VolumeSlider
          label="音效"
          value={audio.sfxVolume}
          onChange={(sfxVolume) => onAudioChange({ sfxVolume })}
        />
        <VolumeSlider
          label="背景音乐"
          value={audio.musicVolume}
          onChange={(musicVolume) => onAudioChange({ musicVolume })}
        />

        <div className="toggle-row">
          <span>全局静音</span>
          <button
            type="button"
            className={`arcade-btn arcade-btn--sm ${audio.muted ? 'arcade-btn--primary' : 'arcade-btn--ghost'}`}
            onClick={() => {
              onAudioChange({ muted: !audio.muted });
              if (audio.muted) soundEngine.playSfx('ui_click');
            }}
          >
            {audio.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            {audio.muted ? '已静音' : '开启'}
          </button>
        </div>

        {!isMobileUi ? (
          <div className="toggle-row">
            <span>鼠标跟随转向</span>
            <button
              type="button"
              className={`arcade-btn arcade-btn--sm ${pointerSteerEnabled ? 'arcade-btn--jade' : 'arcade-btn--ghost'}`}
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onTogglePointerSteer(!pointerSteerEnabled);
              }}
            >
              {pointerSteerEnabled ? '开启' : '关闭'}
            </button>
          </div>
        ) : null}
      </section>

      {isMobileUi ? (
        <section className="pause-card">
          <h2 className="pause-card__heading">触控与画面</h2>

          <div className="mobile-pref-group">
            <span className="mobile-pref-label">触控操控</span>
            <div className="mobile-pref-pills" role="radiogroup" aria-label="触控操控模式">
              {SCHEME_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={mobilePrefs.scheme === opt.id}
                  className={`arcade-btn arcade-btn--sm ${
                    mobilePrefs.scheme === opt.id ? 'arcade-btn--gold' : 'arcade-btn--ghost'
                  }`}
                  onClick={() => updateMobilePrefs({ scheme: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mobile-pref-group">
            <span className="mobile-pref-label">画质档位</span>
            <div className="mobile-pref-pills" role="radiogroup" aria-label="画质档位">
              {QUALITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={qualityTier === opt.id}
                  className={`arcade-btn arcade-btn--sm ${
                    qualityTier === opt.id ? 'arcade-btn--jade' : 'arcade-btn--ghost'
                  }`}
                  onClick={() => updateQualityTier(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="toggle-row">
            <span>震动反馈</span>
            <button
              type="button"
              className={`arcade-btn arcade-btn--sm ${
                mobilePrefs.hapticsEnabled ? 'arcade-btn--jade' : 'arcade-btn--ghost'
              }`}
              onClick={() => updateMobilePrefs({ hapticsEnabled: !mobilePrefs.hapticsEnabled })}
            >
              {mobilePrefs.hapticsEnabled ? '开启' : '关闭'}
            </button>
          </div>
        </section>
      ) : (
        <section className="pause-card">
          <h2 className="pause-card__heading">飞行操控</h2>
          <ul className="controls-list">
            <li>
              <span>转向压坡</span>
              <span className="controls-keys">
                <kbd className="keycap">A</kbd>
                <kbd className="keycap">D</kbd>
                <kbd className="keycap">←</kbd>
                <kbd className="keycap">→</kbd>
              </span>
            </li>
            <li>
              <span>连续爬升 / 下降</span>
              <span className="controls-keys">
                <kbd className="keycap">W</kbd>
                <kbd className="keycap">S</kbd>
                <kbd className="keycap">↑</kbd>
                <kbd className="keycap">↓</kbd>
              </span>
            </li>
            <li>
              <span style={{ color: 'var(--sky-cyan)', fontWeight: 700 }}>高空俯冲</span>
              <span className="controls-keys">
                <kbd className="keycap">F</kbd>
                <kbd className="keycap">C</kbd>
              </span>
            </li>
            <li>
              <span>气流喷射</span>
              <span className="controls-keys">
                <kbd className="keycap">Space</kbd>
                <kbd className="keycap">Shift</kbd>
              </span>
            </li>
            <li>
              <span style={{ color: 'var(--gold-bright)', fontWeight: 700 }}>主动技能</span>
              <span className="controls-keys">
                <kbd className="keycap">E</kbd>
                <kbd className="keycap">Q</kbd>
                <kbd className="keycap">右键</kbd>
              </span>
            </li>
            {mode === 'expedition' ? (
              <>
                <li>
                  <span style={{ color: '#FF8A54', fontWeight: 700 }}>战术武器开火</span>
                  <span className="controls-keys">
                    <kbd className="keycap">J</kbd>
                    <kbd className="keycap">左键</kbd>
                  </span>
                </li>
                <li>
                  <span style={{ color: '#38E8F5', fontWeight: 700 }}>反制干扰弹</span>
                  <span className="controls-keys">
                    <kbd className="keycap">R</kbd>
                    <kbd className="keycap">K</kbd>
                  </span>
                </li>
                <li>
                  <span>战术消耗品 / 货舱</span>
                  <span className="controls-keys">
                    <kbd className="keycap">1</kbd>
                    <kbd className="keycap">2</kbd>
                    <kbd className="keycap">Tab</kbd>
                  </span>
                </li>
              </>
            ) : null}
            <li>
              <span>自由模式：换机 / 画笔 / 刹车</span>
              <span className="controls-keys">
                <kbd className="keycap">1-8</kbd>
                <kbd className="keycap">P</kbd>
                <kbd className="keycap">B</kbd>
              </span>
            </li>
          </ul>
        </section>
      )}

      {devUnlocked && devBackdoor ? (
        <DevSettingsPanel
          actions={devBackdoor}
          isInRun={isInRun}
          mode={mode}
          onCloseModal={onCloseModal}
          onHide={onHideDev}
        />
      ) : null}
    </div>
  );
}

const DEV_UNLOCK_TAPS = 5;
const DEV_UNLOCK_WINDOW_MS = 1200;

export function PauseControlsModal({
  open,
  isInRun,
  mode,
  audio,
  pointerSteerEnabled,
  onClose,
  onRestart,
  onEndRun,
  onOpenCodex,
  onOpenGuide,
  onAudioChange,
  onTogglePointerSteer,
  devBackdoor,
}: PauseControlsModalProps) {
  const titleId = useId();
  const [devUnlocked, setDevUnlocked] = useState<boolean>(isDevBackdoorUnlocked);
  const tapCountRef = useRef(0);
  const lastTapAtRef = useRef(0);

  const handleSecretTitleTap = () => {
    const now = performance.now();
    if (now - lastTapAtRef.current > DEV_UNLOCK_WINDOW_MS) {
      tapCountRef.current = 1;
    } else {
      tapCountRef.current += 1;
    }
    lastTapAtRef.current = now;
    if (tapCountRef.current >= DEV_UNLOCK_TAPS) {
      tapCountRef.current = 0;
      const next = !devUnlocked;
      setDevUnlocked(next);
      setDevBackdoorUnlocked(next);
      soundEngine.playSfx(next ? 'vault_claim' : 'ui_click');
    }
  };

  const handleHideDev = () => {
    setDevUnlocked(false);
    setDevBackdoorUnlocked(false);
  };

  // Title-screen Settings uses standard modal dialog
  if (!isInRun) {
    return (
      <ArcadeDialog
        open={open}
        onClose={onClose}
        titleZh="设置与操控"
        onTitleClick={handleSecretTitleTap}
        icon={<SlidersHorizontal size={20} color="var(--gold-bright)" />}
        maxWidth={760}
        footer={
          <button
            type="button"
            className="arcade-btn arcade-btn--primary"
            autoFocus
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onClose();
            }}
          >
            <Play size={15} /> 完成
          </button>
        }
      >
        <PauseBody
          isInRun={false}
          mode={mode}
          audio={audio}
          pointerSteerEnabled={pointerSteerEnabled}
          onAudioChange={onAudioChange}
          onTogglePointerSteer={onTogglePointerSteer}
          onCloseModal={onClose}
          devUnlocked={devUnlocked}
          devBackdoor={devBackdoor}
          onHideDev={handleHideDev}
        />
      </ArcadeDialog>
    );
  }

  // In-Run Pause: Non-hiding compact translucent floating panel so FlightHud stays 100% legible around it!
  if (!open) return null;

  return (
    <div
      className="pause-hud-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className="pause-floating-panel">
        <header className="pause-floating-panel__head">
          <div className="arcade-dialog__title-group">
            <SlidersHorizontal size={18} color="var(--gold-bright)" />
            <div>
              <h1
                id={titleId}
                className="arcade-dialog__title"
                style={{ fontSize: 17 }}
                onClick={handleSecretTitleTap}
              >
                航行暂停
              </h1>
            </div>
          </div>

          <div className="pause-head-actions">
            {onOpenGuide ? (
              <button
                type="button"
                className="arcade-btn arcade-btn--ghost arcade-btn--sm"
                onClick={() => {
                  soundEngine.playSfx('ui_click');
                  onOpenGuide();
                }}
              >
                <HelpCircle size={14} /> 玩法说明
              </button>
            ) : null}
            {onOpenCodex ? (
              <button
                type="button"
                className="arcade-btn arcade-btn--ghost arcade-btn--sm"
                onClick={() => {
                  soundEngine.playSfx('ui_click');
                  onOpenCodex();
                }}
              >
                <BookMarked size={14} /> 技能图鉴
              </button>
            ) : null}
            <button
              type="button"
              className="icon-btn"
              aria-label="继续飞行 Resume"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onClose();
              }}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="pause-floating-panel__body lacquer-scroll">
          <PauseBody
            isInRun
            mode={mode}
            audio={audio}
            pointerSteerEnabled={pointerSteerEnabled}
            onAudioChange={onAudioChange}
            onTogglePointerSteer={onTogglePointerSteer}
            onCloseModal={onClose}
            devUnlocked={devUnlocked}
            devBackdoor={devBackdoor}
            onHideDev={handleHideDev}
          />
        </div>

        <footer className="pause-floating-panel__foot">
          <div className="pause-foot-actions">
            {onEndRun ? (
              <button
                type="button"
                className="arcade-btn arcade-btn--ghost arcade-btn--sm pause-btn--end"
                onClick={() => {
                  soundEngine.playSfx('ui_click');
                  onEndRun();
                }}
              >
                <Flag size={14} /> 结束并结算
              </button>
            ) : null}
            {onRestart ? (
              <button
                type="button"
                className="arcade-btn arcade-btn--sm"
                onClick={() => {
                  soundEngine.playSfx('ui_click');
                  onRestart();
                }}
              >
                <RotateCcw size={14} /> 重新起飞
              </button>
            ) : null}
          </div>

          <button
            type="button"
            className="arcade-btn arcade-btn--primary arcade-btn--sm"
            autoFocus
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onClose();
            }}
          >
            <Play size={14} /> 继续飞行
          </button>
        </footer>
      </div>
    </div>
  );
}
