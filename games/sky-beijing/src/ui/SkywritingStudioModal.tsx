import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileImage, HelpCircle, Paintbrush, Play, Type, Upload } from 'lucide-react';
import { AIRCRAFT_ROSTER } from '../data/aircraft';
import { LANDMARKS } from '../data/landmarks';
import { soundEngine } from '../audio/soundEngine';
import { SKY_PAINT_WIDTH_PRESETS } from '../game/skyCanvas';
import { createDefaultSkywritingConfig } from '../game/modes/skywritingSession';
import {
  evaluateTurnRadiusSafety, importSkywritingFile, parseSvgToNormalizedStrokes,
  projectNormalizedStrokes, recommendSpanKmForText, textToNormalizedStrokes,
} from '../game/skywritingPath';
import {
  SKY_PAINT_PALETTE, WEATHER_META, WEATHER_ORDER,
  type NormalizedStroke, type SkywritingAltitudePreset, type SkywritingCameraMode,
  type SkywritingConfig, type SkywritingSpeedPreset, type WorldCoord,
} from '../types';
import { ArcadeDialog } from './ArcadeDialog';
import { ModeGuideModal } from './ModeGuideModal';
import { AircraftSpritePreview } from './PixelSpriteCanvas';
import { SkywritingPreviewCanvas } from './SkywritingPreviewCanvas';
import '../styles/skywriting.css';

export interface SkywritingStudioModalProps {
  open: boolean;
  initialConfig?: SkywritingConfig | null;
  onLaunch: (config: SkywritingConfig) => void;
  onClose: () => void;
}

const FEATURED_LANDMARK_IDS = [
  'forbidden-city', 'birds-nest', 'summer-palace', 'cbd-china-zun',
  'temple-of-heaven', 'badaling-great-wall', 'tiananmen', 'olympic-tower',
] as const;

const TEXT_PRESETS = ['CLOUD', '云端飞翼', '♥ 2026', '大吉大利'] as const;

const SAMPLE_HEART_SVG = `<svg viewBox="0 0 200 180" xmlns="http://www.w3.org/2000/svg"><path d="M100 162 L24 88 C6 66 12 30 42 22 C66 16 88 30 100 50 C112 30 134 16 158 22 C188 30 194 66 176 88 Z" stroke="#FF5E9C" fill="none"/><path d="M100 54 L112 86 L146 86 L118 106 L128 138 L100 118 L72 138 L82 106 L54 86 L88 86 Z" stroke="#F5C445" fill="none"/></svg>`;

const ALT_OPTIONS: readonly { id: SkywritingAltitudePreset; labelZh: string }[] = [
  { id: 'mid', labelZh: '云端 2.5km' }, { id: 'high', labelZh: '高空 6km' }, { id: 'stratosphere', labelZh: '九霄 12km' },
];
const CAMERA_OPTIONS: readonly { id: SkywritingCameraMode; labelZh: string }[] = [
  { id: 'smart', labelZh: '智能运镜' }, { id: 'panoramic', labelZh: '全景定机位' }, { id: 'follow', labelZh: '跟随战机' },
];
const SPEED_OPTIONS: readonly SkywritingSpeedPreset[] = [1, 2, 4, 8];

type StudioFormState = Omit<SkywritingConfig, 'sourceTitle' | 'strokes' | 'bounds' | 'importedStrokes'> & {
  importedStrokes: NormalizedStroke[];
  importLabel: string;
};

function buildInitialForm(initialConfig?: SkywritingConfig | null): StudioFormState {
  const { sourceTitle, strokes: _s, bounds: _b, importedStrokes, ...rest } =
    initialConfig ?? createDefaultSkywritingConfig();
  return {
    ...rest,
    importedStrokes: importedStrokes ?? [],
    importLabel: rest.sourceKind === 'text' ? '' : sourceTitle,
  };
}

export function SkywritingStudioModal({
  open,
  initialConfig,
  onLaunch,
  onClose,
}: SkywritingStudioModalProps) {
  const [form, setForm] = useState<StudioFormState>(() => buildInitialForm(initialConfig));
  const [spanManual, setSpanManual] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prevInitialRef = useRef<SkywritingConfig | null | undefined>(initialConfig);
  const manualBaseRecRef = useRef<number>(recommendSpanKmForText(form.text));
  const pendingAutoFitRef = useRef(false);

  const patch = (next: Partial<StudioFormState>) => setForm((prev) => ({ ...prev, ...next }));

  useEffect(() => {
    if (prevInitialRef.current === initialConfig) return;
    prevInitialRef.current = initialConfig;
    const nextForm = buildInitialForm(initialConfig);
    setForm(nextForm);
    setSpanManual(false);
    setImportError(null);
    setImportNotice(null);
    manualBaseRecRef.current = recommendSpanKmForText(nextForm.text);
    pendingAutoFitRef.current = false;
  }, [initialConfig]);

  const featuredLandmarks = useMemo(
    () =>
      FEATURED_LANDMARK_IDS.map((id) => LANDMARKS.find((l) => l.id === id)).filter(
        (l): l is (typeof LANDMARKS)[number] => Boolean(l)
      ),
    []
  );

  const normalizedStrokes = useMemo(() => {
    if (form.sourceKind === 'text') return textToNormalizedStrokes(form.text);
    return form.importedStrokes;
  }, [form.sourceKind, form.text, form.importedStrokes]);

  const projected = useMemo(
    () =>
      projectNormalizedStrokes(normalizedStrokes, {
        centerCoord: form.centerCoord,
        spanKm: form.spanKm,
        colorMode: form.colorMode,
        primaryColor: form.primaryColor,
        brushWidth: form.brushWidth,
      }),
    [normalizedStrokes, form.centerCoord, form.spanKm, form.colorMode, form.primaryColor, form.brushWidth]
  );

  const turnSafety = useMemo(
    () => evaluateTurnRadiusSafety(projected.strokes, form.aircraftId, form.altitude, form.spanKm),
    [projected.strokes, form.aircraftId, form.altitude, form.spanKm]
  );

  useEffect(() => {
    if (!pendingAutoFitRef.current) return;
    pendingAutoFitRef.current = false;
    if (!spanManual && turnSafety.warning && turnSafety.recommendedSpanKm > form.spanKm) {
      setForm((prev) => ({ ...prev, spanKm: turnSafety.recommendedSpanKm }));
    }
  }, [normalizedStrokes, turnSafety, spanManual, form.spanKm]);

  const maxSpanKm = Math.max(24, Math.ceil(turnSafety.recommendedSpanKm), Math.ceil(form.spanKm));

  const handleTextChange = (nextText: string) => {
    const nextRec = recommendSpanKmForText(nextText);
    const grewMuchLonger = spanManual && nextRec >= manualBaseRecRef.current + 3 && nextRec > form.spanKm;
    if (!spanManual || grewMuchLonger) {
      if (grewMuchLonger) setSpanManual(false);
      pendingAutoFitRef.current = true;
      patch({ text: nextText, spanKm: nextRec });
    } else {
      patch({ text: nextText });
    }
  };

  const handleSelectPreset = (preset: string) => {
    const nextRec = recommendSpanKmForText(preset);
    manualBaseRecRef.current = nextRec;
    setSpanManual(false);
    pendingAutoFitRef.current = true;
    patch({ text: preset, spanKm: nextRec });
  };

  const applyImportedGraphic = (
    kind: 'svg' | 'image',
    strokes: NormalizedStroke[],
    label: string,
    preferSourceColors: boolean
  ) => {
    const next: Partial<StudioFormState> = {
      sourceKind: kind,
      importedStrokes: strokes,
      importLabel: label,
    };
    if (preferSourceColors) next.colorMode = 'source_colors';
    if (!spanManual) {
      if (form.spanKm < 6) next.spanKm = 8;
      pendingAutoFitRef.current = true;
    }
    patch(next);
  };

  const handleSelectCoord = (coord: WorldCoord) => {
    patch({ centerCoord: coord, landmarkId: null });
    soundEngine.playSfx('ui_click');
  };

  const processImportedFile = async (file: File) => {
    setImportError(null);
    setImportNotice(null);
    const result = await importSkywritingFile(file);
    if (!result.ok) {
      setImportError(result.error);
      return;
    }
    applyImportedGraphic(result.kind, result.strokes, result.label, result.preferSourceColors);
    if (result.notice) setImportNotice(result.notice);
    soundEngine.playSfx('ui_click');
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processImportedFile(file);
  };

  const handleLaunch = () => {
    if (projected.strokes.length === 0) return;
    soundEngine.playSfx('ui_click');
    const { importLabel, importedStrokes, ...rest } = form;
    const sourceTitle =
      rest.sourceKind === 'text'
        ? rest.text.replace(/\s+/g, ' ').trim().slice(0, 22) || '天际彩绘'
        : importLabel || '自定义图形';
    onLaunch({
      ...rest,
      sourceTitle,
      importedStrokes: rest.sourceKind === 'text' ? undefined : importedStrokes,
      strokes: projected.strokes,
      bounds: projected.bounds,
    });
  };

  return (
    <>
    <ArcadeDialog
      open={open}
      onClose={onClose}
      titleZh="天际彩绘"
      icon={<Paintbrush size={20} color="var(--gold-bright)" />}
      headerExtra={
        <button type="button" className="arcade-btn arcade-btn--ghost arcade-btn--sm" onClick={() => { soundEngine.playSfx('ui_click'); setGuideOpen(true); }}>
          <HelpCircle size={14} color="var(--gold-bright)" />
          <span>玩法说明</span>
        </button>
      }
      maxWidth={1020}
      footer={
        <>
          <button type="button" className="arcade-btn arcade-btn--ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="arcade-btn arcade-btn--primary"
            disabled={projected.strokes.length === 0}
            onClick={handleLaunch}
          >
            <Play size={15} /> 起飞执飞（{projected.strokes.length} 笔）
          </button>
        </>
      }
    >
      <div className="sw-studio-layout">
        {/* Left: Interactive Airspace Layout Preview */}
        <div className="sw-preview-col">
          <SkywritingPreviewCanvas
            open={open}
            strokes={projected.strokes}
            bounds={projected.bounds}
            centerCoord={form.centerCoord}
            spanKm={form.spanKm}
            turnRadiusMeters={turnSafety.turnRadiusMeters}
            featuredLandmarks={featuredLandmarks}
            selectedLandmarkId={form.landmarkId}
            onSelectCoord={handleSelectCoord}
          />

          <div className={`sw-turn-alert ${turnSafety.warning ? '' : 'sw-turn-alert--ok'}`}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {turnSafety.warning ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
              {turnSafety.warning
                ? `部分拐角小于转弯半径（建议画幅 ≥ ${turnSafety.recommendedSpanKm} km）`
                : '航路曲率匹配当前机型，可顺滑执飞'}
            </span>
            {turnSafety.warning ? (
              <span className="sw-turn-alert__actions">
                <button
                  type="button"
                  className="sw-chip"
                  onClick={() => {
                    setSpanManual(false);
                    patch({ spanKm: turnSafety.recommendedSpanKm });
                  }}
                >
                  放大画幅
                </button>
                {form.aircraftId !== 'swallow-kite' ? (
                  <button
                    type="button"
                    className="sw-chip"
                    onClick={() => patch({ aircraftId: 'swallow-kite' })}
                  >
                    换沙燕
                  </button>
                ) : null}
              </span>
            ) : null}
          </div>

          {/* Flight & Atmosphere */}
          <div className="sw-section">
            <div className="sw-section__head">
              <span>执飞机型与空域环境</span>
              <span className="mono-num" style={{ color: 'var(--text-stone)', fontWeight: 600 }}>
                全机型免费试飞
              </span>
            </div>
            <div className="sw-craft-grid" role="radiogroup" aria-label="选择执飞机型">
              {AIRCRAFT_ROSTER.map((c) => {
                const active = form.aircraftId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`sw-craft-item ${active ? 'sw-craft-item--active' : ''}`}
                    onClick={() => {
                      soundEngine.playSfx('ui_click');
                      patch({ aircraftId: c.id });
                    }}
                  >
                    <AircraftSpritePreview aircraftId={c.id} size={28} animate={false} />
                    <span>{c.nameZh}</span>
                  </button>
                );
              })}
            </div>
            <div className="sw-row">
              {ALT_OPTIONS.map((opt) => (
                <button
                  key={opt.id} type="button"
                  className={`sw-chip ${form.altitude === opt.id ? 'sw-chip--active' : ''}`}
                  onClick={() => patch({ altitude: opt.id })}
                >{opt.labelZh}</button>
              ))}
            </div>
            <div className="sw-chip-row" role="group" aria-label="选择天色">
              {WEATHER_ORDER.map((w) => (
                <button
                  key={w} type="button"
                  className={`sw-chip ${form.weather === w ? 'sw-chip--active' : ''}`}
                  onClick={() => patch({ weather: w })}
                >
                  {WEATHER_META[w].labelZh.slice(0, 2)}{w === 'night' || w === 'snow' ? '★' : ''}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Content, Brush, Airspace, Filming Controls */}
        <div className="sw-config-col">
          <div className="sw-section">
            <div className="sw-section__head">
              <span>绘制内容</span>
              <div className="sw-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={form.sourceKind === 'text'}
                  className={`sw-tab ${form.sourceKind === 'text' ? 'sw-tab--active' : ''}`}
                  onClick={() => patch({ sourceKind: 'text' })}
                >
                  <Type size={12} /> 文字
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={form.sourceKind !== 'text'}
                  className={`sw-tab ${form.sourceKind !== 'text' ? 'sw-tab--active' : ''}`}
                  onClick={() => {
                    if (form.sourceKind === 'text') patch({ sourceKind: 'svg' });
                  }}
                >
                  <FileImage size={12} /> 导入图形
                </button>
              </div>
            </div>

            {form.sourceKind === 'text' ? (
              <>
                <textarea
                  className="sw-textarea"
                  value={form.text}
                  maxLength={48}
                  placeholder="输入中英文或符号（支持多行）"
                  onChange={(e) => handleTextChange(e.target.value)}
                />
                <div className="sw-chip-row">
                  {TEXT_PRESETS.map((preset) => (
                    <button key={preset} type="button" className="sw-chip" onClick={() => handleSelectPreset(preset)}>
                      {preset}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div
                  className={`sw-dropzone ${isDraggingFile ? 'sw-dropzone--drag' : ''}`}
                  onDragOver={(e) => { e.preventDefault(); setIsDraggingFile(true); }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={18} color="var(--gold-bright)" />
                  <span>
                    {form.importLabel
                      ? `已载入：${form.importLabel}（${form.importedStrokes.length} 笔）`
                      : '拖拽或点击上传 .svg / .png / .jpg 线稿'}
                  </span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".svg,image/svg+xml,image/png,image/jpeg,image/webp"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void processImportedFile(f);
                    }}
                  />
                </div>
                <div className="sw-chip-row">
                  <button
                    type="button"
                    className="sw-chip"
                    onClick={() => {
                      const parsed = parseSvgToNormalizedStrokes(SAMPLE_HEART_SVG);
                      applyImportedGraphic('svg', parsed, '爱心星芒', true);
                      setImportError(null);
                      setImportNotice(null);
                    }}
                  >
                    载入示例矢量（爱心星芒）
                  </button>
                </div>
                {importError ? (
                  <div style={{ fontSize: 11.5, color: '#ff8a75' }}>{importError}</div>
                ) : importNotice ? (
                  <div style={{ fontSize: 11.5, color: 'var(--jade-bright)' }}>{importNotice}</div>
                ) : null}
              </>
            )}
          </div>

          <div className="sw-section">
            <div className="sw-section__head">
              <span>画笔配色与粗细</span>
            </div>
            <div className="sw-chip-row">
              {(
                [
                  ['single', '单色'],
                  ['per_line', '按行'],
                  ['per_stroke', '逐笔多彩'],
                  ...(form.sourceKind !== 'text' ? ([['source_colors', '保留原色']] as const) : []),
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`sw-chip ${form.colorMode === id ? 'sw-chip--active' : ''}`}
                  onClick={() => patch({ colorMode: id })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="sw-swatch-row">
              {SKY_PAINT_PALETTE.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  title={sw.nameZh}
                  aria-label={sw.nameZh}
                  style={{ '--swatch-c': sw.color, '--swatch-glow': sw.glowColor } as CSSProperties}
                  className={`sw-swatch ${form.primaryColor.toLowerCase() === sw.color.toLowerCase() ? 'sw-swatch--active' : ''}`}
                  onClick={() => patch({ primaryColor: sw.color })}
                />
              ))}
              <input
                type="color"
                className="sw-color-input"
                aria-label="自定义颜色"
                value={form.primaryColor}
                onChange={(e) => patch({ primaryColor: e.target.value, colorMode: 'single' })}
              />
            </div>
            <div className="sw-chip-row">
              {SKY_PAINT_WIDTH_PRESETS.map((w, idx) => (
                <button
                  key={w} type="button"
                  className={`sw-chip ${form.brushWidth === w ? 'sw-chip--active' : ''}`}
                  onClick={() => patch({ brushWidth: w })}
                >{['细', '中', '粗', '豪'][idx]} ({w})</button>
              ))}
            </div>
          </div>

          <div className="sw-section">
            <div className="sw-section__head">
              <span>空域落点与画幅</span>
              <span className="mono-num" style={{ color: 'var(--jade-bright)' }}>
                {form.spanKm.toFixed(1)} km
              </span>
            </div>
            <div className="sw-row">
              <select
                className="sw-select"
                aria-label="选择地标落点"
                value={form.landmarkId ?? 'custom'}
                onChange={(e) => {
                  const lm = LANDMARKS.find((l) => l.id === e.target.value);
                  if (lm) patch({ landmarkId: lm.id, centerCoord: { ...lm.coord } });
                }}
              >
                {featuredLandmarks.map((lm) => (
                  <option key={lm.id} value={lm.id}>
                    {lm.nameZh}（{lm.district}）
                  </option>
                ))}
                {form.landmarkId === null ? <option value="custom">地图自定义落点</option> : null}
              </select>
            </div>
            <div className="sw-row">
              <input
                type="range"
                className="sw-range"
                aria-label="画幅跨度（公里）"
                min={2}
                max={maxSpanKm}
                step={0.5}
                value={form.spanKm}
                onChange={(e) => {
                  setSpanManual(true);
                  manualBaseRecRef.current = recommendSpanKmForText(form.text);
                  pendingAutoFitRef.current = false;
                  patch({ spanKm: Number(e.target.value) });
                }}
              />
              <button
                type="button"
                className="sw-chip"
                onClick={() => {
                  setSpanManual(false);
                  pendingAutoFitRef.current = true;
                  const nextSpan =
                    form.sourceKind === 'text'
                      ? recommendSpanKmForText(form.text)
                      : Math.max(8, turnSafety.recommendedSpanKm);
                  patch({ spanKm: nextSpan });
                }}
              >
                自动推荐
              </button>
            </div>
          </div>

          <div className="sw-section">
            <div className="sw-section__head">
              <span>运镜与录屏</span>
            </div>
            <div className="sw-chip-row">
              {CAMERA_OPTIONS.map((opt) => (
                <button
                  key={opt.id} type="button"
                  className={`sw-chip ${form.cameraMode === opt.id ? 'sw-chip--active' : ''}`}
                  onClick={() => patch({ cameraMode: opt.id })}
                >{opt.labelZh}</button>
              ))}
            </div>
            <div className="sw-row">
              {SPEED_OPTIONS.map((sp) => (
                <button
                  key={sp} type="button"
                  className={`sw-chip mono-num ${form.speedMultiplier === sp ? 'sw-chip--active' : ''}`}
                  onClick={() => patch({ speedMultiplier: sp })}
                >{sp}×</button>
              ))}
              <label className="sw-check-label">
                <input type="checkbox" checked={form.fastPenUp} onChange={(e) => patch({ fastPenUp: e.target.checked })} />
                <span>空飞加速</span>
              </label>
              <label className="sw-check-label">
                <input type="checkbox" checked={form.autoRecord} onChange={(e) => patch({ autoRecord: e.target.checked })} />
                <span>自动录屏</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </ArcadeDialog>
    <ModeGuideModal open={guideOpen} mode="skywriting" onClose={() => setGuideOpen(false)} />
    </>
  );
}
