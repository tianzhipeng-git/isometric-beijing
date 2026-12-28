/**
 * Mode 5 Plugin: 天际彩绘工坊 (`skywriting`).
 * Combines `SkyCanvas` contrail painting with `SkywritingAutopilot` so the aircraft
 * autonomously flies text / SVG / line-art strokes over Beijing using authentic flight physics,
 * then holds a 2-second panoramic finale before settling into Postcard + Video export.
 */

import { soundEngine } from '../../audio/soundEngine';
import type { TelegraphScheduleEntry } from '../../data/entities';
import { pickRandomTakeoffCoord } from '../../engine/geo';
import {
  ALTITUDE_TIER_VALUES,
  SKY_PAINT_PALETTE,
  type FlightPostcardData,
  type PaintStroke,
  type RunStageInfo,
  type SkyPaintState,
  type SkywritingBounds,
  type SkywritingCameraMode,
  type SkywritingConfig,
  type SkywritingHudState,
  type SkywritingRunPhase,
  type SkywritingSpeedPreset,
  type UpgradeEffects,
  type WorldCoord,
} from '../../types';
import type { FlightInput, FlightState, FlightStepEvents } from '../physics';
import { SkyCanvas } from '../skyCanvas';
import { SkywritingAutopilot } from '../skywritingAutopilot';
import { projectNormalizedStrokes, textToNormalizedStrokes } from '../skywritingPath';
import type { WorldEvent } from '../worldSpawner';
import type {
  ModeAction,
  ModeActionContext,
  ModeMarker,
  ModeRules,
  ModeSession,
  ModeSimulationHost,
  ModeSummaryModel,
} from './types';

const PANORAMIC_HOLD_SEC = 2.0;

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

export function createDefaultSkywritingConfig(centerCoordOverride?: WorldCoord): SkywritingConfig {
  const text = 'CLOUD';
  const normalized = textToNormalizedStrokes(text);
  const centerCoord = centerCoordOverride ? { ...centerCoordOverride } : pickRandomTakeoffCoord();
  const primaryColor = SKY_PAINT_PALETTE[1].color; // Imperial Gold
  const primaryGlowColor = SKY_PAINT_PALETTE[1].glowColor;
  const spanKm = 11;
  const projected = projectNormalizedStrokes(normalized, {
    centerCoord,
    spanKm,
    colorMode: 'per_stroke',
    primaryColor,
    primaryGlowColor,
    brushWidth: 14,
  });

  return {
    sourceKind: 'text',
    text,
    sourceTitle: text,
    colorMode: 'per_stroke',
    primaryColor,
    primaryGlowColor,
    brushWidth: 14,
    centerCoord,
    landmarkId: null,
    spanKm,
    aircraftId: 'swallow-kite',
    altitude: 'high',
    weather: 'night',
    cameraMode: 'smart',
    speedMultiplier: 4,
    fastPenUp: true,
    autoRecord: true,
    strokes: projected.strokes,
    bounds: projected.bounds,
  };
}

export class SkywritingSession implements ModeSession {
  readonly mode = 'skywriting' as const;
  readonly rules: ModeRules;
  readonly dailySeed = null;

  readonly skyCanvas = new SkyCanvas();
  readonly config: SkywritingConfig;
  private autopilot: SkywritingAutopilot;

  private phase: SkywritingRunPhase = 'flying';
  private speedMultiplier: SkywritingSpeedPreset;
  private fastPenUp: boolean;
  private cameraMode: SkywritingCameraMode;
  private paused = false;
  private holdRemainingSec = PANORAMIC_HOLD_SEC;
  private recording = false;
  private recordingSupported = true;
  private recordingSec = 0;

  constructor(rules: ModeRules, config?: SkywritingConfig) {
    this.rules = rules;
    this.config = config ?? createDefaultSkywritingConfig();
    this.speedMultiplier = this.config.speedMultiplier;
    this.fastPenUp = this.config.fastPenUp;
    this.cameraMode = this.config.cameraMode;
    this.autopilot = this.createAutopilot();
  }

  private createAutopilot(): SkywritingAutopilot {
    return new SkywritingAutopilot(
      {
        setPaintEnabled: (enabled) => this.skyCanvas.setEnabled(enabled),
        setPaintColor: (color, glow) => this.skyCanvas.setColor(color, glow),
        setPaintWidth: (width) => this.skyCanvas.setWidth(width),
        breakPaintStroke: () => this.skyCanvas.breakStroke(),
        samplePaintPoint: (x, y, speedRatio, boosting) => {
          this.skyCanvas.sample(x, y, speedRatio, boosting, true);
        },
        finishPaintStroke: (x, y, speedRatio, boosting) => {
          this.skyCanvas.finishStroke(x, y, speedRatio, boosting);
        },
      },
      {
        strokes: this.config.strokes,
        bounds: this.config.bounds,
        altitude: this.config.altitude,
      }
    );
  }

  init(host: ModeSimulationHost, _startCoord: WorldCoord, _mods: UpgradeEffects): void {
    this.skyCanvas.clear();
    this.skyCanvas.setEnabled(false);
    this.skyCanvas.setColor(this.config.primaryColor, this.config.primaryGlowColor);
    this.skyCanvas.setWidth(this.config.brushWidth);
    this.autopilot = this.createAutopilot();
    this.phase = this.autopilot.isComplete() ? 'holding_panoramic' : 'flying';
    this.holdRemainingSec = PANORAMIC_HOLD_SEC;
    this.paused = false;

    host.setWeatherManual(this.config.weather);
    host.stage = this.getStageInfo(host);
  }

  consumeAutopilotInput(dt: number, flight: FlightState): FlightInput | null {
    if (this.phase === 'manual_takeover' || this.paused) return null;
    const levelCruise: FlightInput = {
      steer: 0,
      boost: false,
      climbAxis: 0,
      climbEdge: false,
      diveEdge: false,
      targetAltitude01: ALTITUDE_TIER_VALUES[this.config.altitude],
      pointerTargetHeading: flight.heading,
      autopilotPrecision: true,
    };
    if (this.phase === 'holding_panoramic' || this.phase === 'completed') {
      return levelCruise;
    }
    return this.autopilot.consumeInput(dt, flight) ?? levelCruise;
  }

  getSimulationSubSteps(): number {
    if (this.paused) return 0;
    if (this.phase === 'manual_takeover' || this.phase === 'holding_panoramic' || this.phase === 'completed') {
      return 1;
    }
    return this.autopilot.getEffectiveSubSteps(this.speedMultiplier, this.fastPenUp);
  }

  getTimeScaleOverride(): number {
    return this.paused ? 0 : 1;
  }

  private computePaintedBounds(): SkywritingBounds | null {
    const strokes = this.skyCanvas.getStrokes();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const s of strokes) {
      if (s.points.length < 2) continue;
      for (const p of s.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
    if (!Number.isFinite(minX)) return null;
    return {
      minX,
      maxX,
      minY,
      maxY,
      centerX: (minX + maxX) * 0.5,
      centerY: (minY + maxY) * 0.5,
      width: Math.max(40, maxX - minX),
      height: Math.max(40, maxY - minY),
    };
  }

  getCameraOverride(
    flight: FlightState,
    viewportW: number,
    viewportH: number
  ): { x: number; y: number; zoom: number; roll?: number; fastConverge?: boolean } | null {
    if (this.phase === 'manual_takeover') return null;
    const isFinale = this.phase === 'holding_panoramic' || this.phase === 'completed';
    const finaleBounds = isFinale ? this.computePaintedBounds() : null;
    return this.autopilot.computeCameraOverride(
      this.cameraMode,
      isFinale,
      flight,
      viewportW,
      viewportH,
      finaleBounds
    );
  }

  setRecordingMetrics(recording: boolean, supported: boolean, recordingSec: number): void {
    this.recording = recording;
    this.recordingSupported = supported;
    this.recordingSec = recordingSec;
  }

  getSkywritingTitle(): string {
    return this.config.sourceTitle;
  }

  update(
    dt: number,
    host: ModeSimulationHost,
    flight: FlightState,
    _flightEvents: FlightStepEvents,
    _mods: UpgradeEffects,
    _collectedStacks: ReadonlyMap<string, number>,
    events: WorldEvent[]
  ): void {
    this.skyCanvas.sample(flight.x, flight.y, flight.speedRatio, flight.boosting);

    if (this.phase === 'flying' && this.autopilot.isComplete()) {
      this.phase = 'holding_panoramic';
      this.holdRemainingSec = PANORAMIC_HOLD_SEC;
      this.skyCanvas.setEnabled(false);
      this.skyCanvas.breakStroke();
      soundEngine.playSfx('stage_clear');
      host.pushBanner(
        'stage_clear',
        '彩绘完稿 · 定格全景',
        'SKYWRITING COMPLETE',
        this.config.sourceTitle || '云端航迹画卷',
        'Holding panoramic shot',
        '#F5C445'
      );
    } else if (this.phase === 'holding_panoramic') {
      this.holdRemainingSec = Math.max(0, this.holdRemainingSec - dt);
      if (this.holdRemainingSec <= 0) {
        this.phase = 'completed';
        host.outcome = 'skywriting_complete';
        events.push({
          kind: 'victory',
          x: flight.x,
          y: flight.y,
          text: '天际彩绘完成',
        });
      }
    }
  }

  getStageInfo(_host: ModeSimulationHost): RunStageInfo {
    return {
      act: 1,
      titleZh: '天际彩绘',
      titleEn: 'Skywriting Studio',
      subtitleZh: this.config.sourceTitle || '自动执飞拉烟绘制',
      mechanicTagZh: '自动执飞 · 航拍录屏',
      stageStopsDone: this.autopilot.getStrokeIndex(),
      stageStopsTarget: this.autopilot.getTotalStrokes(),
      totalStopsDone: this.autopilot.getStrokeIndex(),
      victoryTargetStops: null,
      endlessOverdrive: false,
      threatLevel: 0,
      accentColor: '#F5C445',
    };
  }

  getTelegraphSchedule(): readonly TelegraphScheduleEntry[] {
    return [];
  }

  getPrimaryNavTarget(): WorldCoord | null {
    return null;
  }

  getMarkers(): ModeMarker[] {
    return [];
  }

  onFinishEarly(host: ModeSimulationHost): void {
    this.autopilot.cancel();
    this.skyCanvas.setEnabled(false);
    this.skyCanvas.breakStroke();
    this.phase = 'completed';
    host.outcome = 'skywriting_complete';
  }

  onClockExpired(): void {
    // Casual studio mode has no countdown clock.
  }

  onAction(action: ModeAction, ctx: ModeActionContext): boolean {
    switch (action.type) {
      case 'skywriting_set_speed':
        this.speedMultiplier = action.speed;
        soundEngine.playSfx('ui_click');
        return true;
      case 'skywriting_toggle_fast_pen_up':
        this.fastPenUp = !this.fastPenUp;
        soundEngine.playSfx('ui_click');
        return true;
      case 'skywriting_set_camera':
        this.cameraMode = action.cameraMode;
        soundEngine.playSfx('ui_click');
        return true;
      case 'skywriting_toggle_pause':
        this.paused = !this.paused;
        soundEngine.playSfx('ui_click');
        return true;
      case 'skywriting_takeover':
        if (this.phase === 'manual_takeover') return false;
        this.autopilot.cancel();
        this.paused = false;
        this.phase = 'manual_takeover';
        this.skyCanvas.setEnabled(false);
        this.skyCanvas.breakStroke();
        soundEngine.playSfx('ui_click');
        ctx.host.pushBanner(
          'phase',
          '已接管手飞',
          'MANUAL CONTROL',
          '按 [P] 开关画笔继续补画，完成后点击结算成片',
          'Press [P] to paint freely',
          '#18E0C0'
        );
        return true;
      case 'set_weather':
        ctx.unlockAudio();
        ctx.host.setWeatherManual(action.phase);
        soundEngine.setWeather(action.phase);
        soundEngine.playSfx('ui_click');
        return true;
      case 'paint_toggle': {
        if (this.phase !== 'manual_takeover') return false;
        const on = this.skyCanvas.toggle();
        soundEngine.playPaintToggle(on);
        return true;
      }
      case 'paint_set_enabled': {
        if (this.phase !== 'manual_takeover') return false;
        const prev = this.skyCanvas.isEnabled();
        this.skyCanvas.setEnabled(action.enabled);
        if (prev !== action.enabled) soundEngine.playPaintToggle(action.enabled);
        return true;
      }
      case 'paint_set_color':
        this.skyCanvas.setColor(action.color, action.glowColor);
        soundEngine.playSfx('ui_click');
        return true;
      case 'paint_set_width':
        this.skyCanvas.setWidth(action.width);
        soundEngine.playSfx('ui_click');
        return true;
      case 'paint_undo': {
        if (this.phase !== 'manual_takeover') return false;
        const ok = this.skyCanvas.undo();
        if (ok) soundEngine.playSfx('ui_click');
        return ok;
      }
      case 'paint_clear':
        if (this.phase !== 'manual_takeover') return false;
        this.skyCanvas.clear();
        soundEngine.playSfx('ui_click');
        return true;
      default:
        return false;
    }
  }

  getSkywritingState(): SkywritingHudState {
    return {
      phase: this.phase,
      autopilotPhase: this.autopilot.getPhase(),
      strokeIndex: this.autopilot.getStrokeIndex(),
      totalStrokes: this.autopilot.getTotalStrokes(),
      progress01: this.phase === 'holding_panoramic' || this.phase === 'completed' ? 1 : this.autopilot.getProgress01(),
      speedMultiplier: this.speedMultiplier,
      fastPenUp: this.fastPenUp,
      cameraMode: this.cameraMode,
      paused: this.paused,
      recording: this.recording,
      recordingSupported: this.recordingSupported,
      recordingSec: this.recordingSec,
      holdRemainingSec: this.phase === 'holding_panoramic' ? this.holdRemainingSec : 0,
      sourceTitle: this.config.sourceTitle,
      bounds: this.config.bounds,
    };
  }

  getPaintState(): SkyPaintState {
    return this.skyCanvas.getState();
  }

  getPaintStrokes(): readonly PaintStroke[] {
    return this.skyCanvas.getStrokes();
  }

  exportPaintStrokes(): PaintStroke[] {
    return this.skyCanvas.exportStrokes();
  }

  breakPaintStroke(): void {
    this.skyCanvas.breakStroke();
  }

  buildSummaryModel(data: FlightPostcardData): ModeSummaryModel {
    const strokes = (data.paintStrokes ?? []).filter((s) => s.points.length >= 2);
    const uniqueColors = Array.from(new Set(strokes.map((s) => s.color)));
    const totalPts = strokes.reduce((acc, s) => acc + s.points.length, 0);
    const durStr = formatDuration(data.durationSec);
    const title = data.skywritingTitle || this.config.sourceTitle || '云端航迹画卷';

    return {
      titleZh: '天际彩绘成片',
      subtitleZh: title,
      ribbonText: '天际彩绘 · 航拍珍藏',
      ribbonBg: '#F5C445',
      ribbonFg: '#1A1103',
      heroVariant: 'victory',
      crestKind: 'seal',
      crestText: '彩绘',
      crestAccent: 'gold',
      headlineLabelZh: '云端天际彩绘作品',
      headlineLabelEn: 'SKYWRITING STUDIO',
      headlineValue: `${strokes.length} 笔`,
      headlineSubtext: `${totalPts.toLocaleString()} PTS · ${data.distanceKm.toFixed(1)} KM`,
      badgeText: `${uniqueColors.length} 色 · ${durStr}`,
      badgeRarity: 'legendary',
      isArtEdition: true,
      metrics: [
        { labelZh: '成片笔触', labelEn: '笔触 STROKES', value: `${strokes.length} 笔`, color: '#F5B82E' },
        {
          labelZh: '航迹配色',
          labelEn: '配色 COLORS',
          value: `${uniqueColors.length} 色`,
          color: '#C075FF',
          swatches: uniqueColors.slice(0, 6),
        },
        { labelZh: '执飞里程', labelEn: '里程 DISTANCE', value: `${data.distanceKm.toFixed(1)} km`, color: '#68E4CD' },
        { labelZh: '执飞时长', labelEn: '时长 DURATION', value: durStr, color: '#D6CCBA' },
      ],
    };
  }
}
