import { useSyncExternalStore } from 'react';
import { Palette, RotateCcw, X } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import {
  MAP_STYLE_PRESETS,
  getMapStyleConfig,
  resetMapStylePreset,
  setMapStylePreset,
  setMapStyleSplit,
  subscribeMapStyleConfig,
  updateMapStyleParam,
  type MapStylePresetId,
} from '../engine/mapStyleConfig';
import '../styles/map-style.css';

export interface MapStyleDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function MapStyleDrawer({ open, onClose }: MapStyleDrawerProps) {
  const config = useSyncExternalStore(subscribeMapStyleConfig, getMapStyleConfig);

  if (!open) return null;

  const activePreset =
    MAP_STYLE_PRESETS.find((p) => p.id === config.preset) ?? MAP_STYLE_PRESETS[0];
  const activeValues: Record<string, number> =
    config.preset === 'none'
      ? {}
      : (config[config.preset] as unknown as Record<string, number>);

  const handleSelectPreset = (id: MapStylePresetId) => {
    soundEngine.playSfx('ui_click');
    setMapStylePreset(id);
  };

  return (
    <aside
      className="map-style-drawer"
      aria-label="地图画风设置"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header className="map-style-drawer__head">
        <div className="map-style-drawer__title">
          <Palette size={15} />
          <span>地图画风</span>
        </div>
        <div className="map-style-drawer__actions">
          {config.preset !== 'none' ? (
            <button
              type="button"
              className="map-style-drawer__icon-btn"
              title="恢复默认参数"
              aria-label="恢复默认参数"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                resetMapStylePreset(config.preset);
              }}
            >
              <RotateCcw size={13} />
            </button>
          ) : null}
          <button
            type="button"
            className="map-style-drawer__icon-btn"
            title="收起"
            aria-label="收起地图画风面板"
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onClose();
            }}
          >
            <X size={14} />
          </button>
        </div>
      </header>

      <div className="map-style-presets" role="radiogroup" aria-label="选择地图画风">
        {MAP_STYLE_PRESETS.map((preset) => {
          const active = preset.id === config.preset;
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`map-style-preset-btn ${active ? 'map-style-preset-btn--active' : ''}`}
              onClick={() => handleSelectPreset(preset.id)}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {config.preset !== 'none' ? (
        <div className="map-style-sliders">
          {activePreset.sliders.map((slider) => {
            const val = activeValues[slider.key] ?? slider.min;
            return (
              <label key={slider.key} className="map-style-slider-row">
                <span className="map-style-slider-head">
                  <span>{slider.label}</span>
                  <span className="map-style-slider-val mono-num">{slider.format(val)}</span>
                </span>
                <input
                  type="range"
                  className="map-style-range"
                  min={slider.min}
                  max={slider.max}
                  step={slider.step}
                  value={val}
                  onChange={(e) =>
                    updateMapStyleParam(
                      config.preset as Exclude<MapStylePresetId, 'none'>,
                      slider.key,
                      Number(e.target.value)
                    )
                  }
                />
              </label>
            );
          })}

          <label className="map-style-slider-row map-style-split-row">
            <span className="map-style-slider-head">
              <span>原图对比线</span>
              <span className="map-style-slider-val mono-num">
                {Math.round(config.split * 100)}%
              </span>
            </span>
            <input
              type="range"
              className="map-style-range"
              min={0}
              max={1}
              step={0.02}
              value={config.split}
              onChange={(e) => setMapStyleSplit(Number(e.target.value))}
            />
          </label>
        </div>
      ) : (
        <div className="map-style-empty">当前为原始瓦片，选择上方风格即可实时调参</div>
      )}
    </aside>
  );
}
