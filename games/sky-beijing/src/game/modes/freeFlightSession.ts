/**
 * Mode 3 Plugin: 自由巡游 · 天际画布 (`free-flight`).
 * Owns `SkyCanvas` contrail painting, manual weather switching, landmark teleport,
 * and instant aircraft hot-swap actions.
 */

import { soundEngine } from '../../audio/soundEngine';
import type { TelegraphScheduleEntry } from '../../data/entities';
import { BEIJING_ENCLAVES } from '../../data/landmarks';
import type {
  FlightPostcardData,
  PaintStroke,
  RunStageInfo,
  SkyPaintState,
  UpgradeEffects,
  WorldCoord,
} from '../../types';
import { teleportFlightToLandmark } from '../controllerHelpers';
import type { FlightState, FlightStepEvents } from '../physics';
import { SkyCanvas } from '../skyCanvas';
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

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

export class FreeFlightSession implements ModeSession {
  readonly mode = 'free-flight' as const;
  readonly rules: ModeRules;
  readonly dailySeed = null;

  readonly skyCanvas = new SkyCanvas();

  constructor(rules: ModeRules) {
    this.rules = rules;
  }

  init(host: ModeSimulationHost, _startCoord: WorldCoord, _mods: UpgradeEffects): void {
    this.skyCanvas.clear();
    this.skyCanvas.setEnabled(false);
    host.stage = this.getStageInfo(host);
  }

  update(
    _dt: number,
    _host: ModeSimulationHost,
    flight: FlightState,
    _flightEvents: FlightStepEvents,
    _mods: UpgradeEffects,
    _collectedStacks: ReadonlyMap<string, number>,
    _events: WorldEvent[]
  ): void {
    if (this.rules.allowPaint) {
      this.skyCanvas.sample(flight.x, flight.y, flight.speedRatio, flight.boosting);
    }
  }

  getStageInfo(host: ModeSimulationHost): RunStageInfo {
    return {
      act: 1,
      titleZh: '自由巡游',
      titleEn: 'Free Flight · Sky Canvas',
      subtitleZh: '全境无伤自由飞翔：随时切换战机与瑞雪天气，开启画笔在云端天际作画',
      mechanicTagZh: '零冷却 · 机队热切换 · 天际作画',
      stageStopsDone: host.deliveries,
      stageStopsTarget: 0,
      totalStopsDone: host.deliveries,
      victoryTargetStops: null,
      endlessOverdrive: false,
      threatLevel: 0.55,
      accentColor: '#18E0C0',
    };
  }

  getTelegraphSchedule(): readonly TelegraphScheduleEntry[] {
    return this.rules.spawnProfile.telegraphs;
  }

  getPrimaryNavTarget(): WorldCoord | null { return null; }
  getMarkers(): ModeMarker[] { return []; }

  onFinishEarly(host: ModeSimulationHost): void {
    this.skyCanvas.breakStroke();
    host.outcome = 'free_flight_complete';
  }

  onClockExpired(): void {
    // Free flight has no countdown clock.
  }

  onAction(action: ModeAction, ctx: ModeActionContext): boolean {
    switch (action.type) {
      case 'switch_aircraft':
        if (!this.rules.allowHotSwap) return false;
        ctx.switchAircraft(action.aircraftId);
        return true;
      case 'set_weather':
        if (!this.rules.allowManualWeather) return false;
        ctx.unlockAudio();
        ctx.host.setWeatherManual(action.phase);
        soundEngine.setWeather(action.phase);
        soundEngine.playSfx('ui_click');
        ctx.recordDiagnostic('setWeather', action.phase);
        return true;
      case 'teleport_landmark':
        if (!this.rules.allowTeleport) return false;
        this.skyCanvas.breakStroke();
        if (!teleportFlightToLandmark(action.landmarkId, ctx.flight, ctx.camera, ctx.vfx)) return false;
        ctx.recordDiagnostic('teleport', action.landmarkId);
        return true;
      case 'toggle_brake': {
        if (!this.rules.allowBrake) return false;
        const next = action.enabled ?? !ctx.flight.airbrakeActive;
        if (ctx.flight.airbrakeActive === next) return true;
        ctx.flight.airbrakeActive = next;
        soundEngine.playSfx('ui_click');
        ctx.recordDiagnostic('toggleBrake', next ? 'on' : 'off');
        return true;
      }
      case 'paint_toggle': {
        if (!this.rules.allowPaint) return false;
        const enabled = this.skyCanvas.toggle();
        soundEngine.playPaintToggle(enabled);
        return true;
      }
      case 'paint_set_enabled': {
        if (!this.rules.allowPaint) return false;
        const prev = this.skyCanvas.isEnabled();
        this.skyCanvas.setEnabled(action.enabled);
        if (prev !== action.enabled) soundEngine.playPaintToggle(action.enabled);
        return true;
      }
      case 'paint_set_color':
        if (!this.rules.allowPaint) return false;
        this.skyCanvas.setColor(action.color, action.glowColor);
        soundEngine.playSfx('ui_click');
        return true;
      case 'paint_set_width':
        if (!this.rules.allowPaint) return false;
        this.skyCanvas.setWidth(action.width);
        soundEngine.playSfx('ui_click');
        return true;
      case 'paint_undo': {
        if (!this.rules.allowPaint) return false;
        const ok = this.skyCanvas.undo();
        if (ok) soundEngine.playSfx('ui_click');
        return ok;
      }
      case 'paint_clear':
        if (!this.rules.allowPaint) return false;
        this.skyCanvas.clear();
        soundEngine.playSfx('ui_click');
        return true;
      default:
        return false;
    }
  }

  getPaintState(): SkyPaintState { return this.skyCanvas.getState(); }
  getPaintStrokes(): readonly PaintStroke[] { return this.skyCanvas.getStrokes(); }
  exportPaintStrokes(): PaintStroke[] { return this.skyCanvas.exportStrokes(); }
  breakPaintStroke(): void { this.skyCanvas.breakStroke(); }

  buildSummaryModel(data: FlightPostcardData): ModeSummaryModel {
    const strokes = (data.paintStrokes ?? []).filter((s) => s.points.length >= 2);
    const hasPainting = strokes.length > 0;
    const uniqueColors = Array.from(new Set(strokes.map((s) => s.color)));
    const totalPts = strokes.reduce((acc, s) => acc + s.points.length, 0);
    const durStr = formatDuration(data.durationSec);

    return {
      titleZh: hasPainting ? '云端航迹画卷' : '自由巡游结算',
      ribbonText: hasPainting ? '云端航迹画卷 · 珍藏落款' : '自由巡游 · 航程留念',
      ribbonBg: hasPainting ? '#B86BFF' : '#2EC4F1',
      ribbonFg: hasPainting ? '#140822' : '#061A24',
      heroVariant: 'daily',
      crestKind: 'seal',
      crestText: hasPainting ? '画卷' : '巡游',
      crestAccent: hasPainting ? 'gold' : 'jade',
      headlineLabelZh: hasPainting ? '云端天际彩绘 · 自由画卷' : '大饼城全境 · 自由巡游志',
      headlineLabelEn: hasPainting ? 'SKY ARTWORK · 天际笔墨' : 'FREE CRUISE · 自由航程',
      headlineValue: hasPainting ? `${strokes.length} 笔` : `${data.distanceKm.toFixed(1)} km · ${durStr}`,
      headlineSubtext: hasPainting
        ? `${totalPts.toLocaleString()} INK PTS · ${data.distanceKm.toFixed(1)} KM`
        : `地标 ${data.stampsEarned.length} · 飞地 ${data.enclavesFound.length}/${BEIJING_ENCLAVES.length}`,
      badgeText: hasPainting ? `${strokes.length} 笔 · ${uniqueColors.length} 色` : '自由模式',
      badgeRarity: hasPainting ? 'legendary' : 'rare',
      isArtEdition: hasPainting,
      metrics: hasPainting
        ? [
            { labelZh: '天际画笔', labelEn: '画卷笔触 STROKES', value: `${strokes.length} 笔`, color: '#F5B82E' },
            { labelZh: '使用色彩', labelEn: '颜料色数 COLORS', value: `${uniqueColors.length} 色`, color: '#C075FF', swatches: uniqueColors.slice(0, 6) },
            { labelZh: '解锁地标 / 隐藏飞地', labelEn: '隐藏飞地 ENCLAVES', value: `${data.stampsEarned.length} 印 · ${data.enclavesFound.length}/${BEIJING_ENCLAVES.length} 飞地`, color: '#FFB88C' },
            { labelZh: '巡游里程 / 时长', labelEn: '飞行里程 DISTANCE', value: `${data.distanceKm.toFixed(1)}km · ${durStr}`, color: '#68E4CD' },
          ]
        : [
            { labelZh: '本局印章', labelEn: '解锁地标 LANDMARKS', value: `${data.stampsEarned.length} 座`, color: '#F5B82E' },
            { labelZh: '巡游得分', labelEn: '隐藏飞地 ENCLAVES', value: `${data.enclavesFound.length}/${BEIJING_ENCLAVES.length}`, color: '#68E4CD' },
            { labelZh: '飞行里程', labelEn: '飞行里程 DISTANCE', value: `${data.distanceKm.toFixed(1)} km`, color: '#38D6FF' },
            { labelZh: '巡游时长', labelEn: '巡游时长 DURATION', value: durStr, color: '#D6CCBA' },
          ],
    };
  }
}
