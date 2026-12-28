import { useEffect, useRef, useState } from 'react';
import { Map as MapIcon, Plane, Wind } from 'lucide-react';
import {
  MAP_STYLE_PRESETS,
  getMapStyleConfig,
  setMapStylePreset,
  subscribeMapStyleConfig,
  type MapStylePresetId,
} from '../engine/mapStyleConfig';
import { MapViewerController, type MapViewerMode } from './mapViewerController';
import { getGameHomeUrl } from './route';
import './map-viewer.css';

export function MapViewerApp() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<MapViewerController | null>(null);
  const [mode, setMode] = useState<MapViewerMode>('pan');
  const [dragging, setDragging] = useState(false);
  const [stylePreset, setStylePreset] = useState<MapStylePresetId>(() => getMapStyleConfig().preset);

  useEffect(() => {
    return subscribeMapStyleConfig(() => {
      setStylePreset(getMapStyleConfig().preset);
    });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const controller = new MapViewerController(canvas, {
      onModeChange: setMode,
      onDraggingChange: setDragging,
    });
    controllerRef.current = controller;
    controller.start();

    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, []);

  const handleSelectMode = (next: MapViewerMode) => {
    controllerRef.current?.setMode(next);
  };

  const canvasClass =
    mode === 'pan'
      ? dragging
        ? 'mv-canvas mv-canvas--grabbing'
        : 'mv-canvas mv-canvas--grab'
      : 'mv-canvas';

  return (
    <div className="mv-root">
      <canvas ref={canvasRef} className={canvasClass} />

      <div className="mv-toolbar">
        <div className="mv-pill-group" role="tablist" aria-label="浏览方式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'pan'}
            className={`mv-mode-btn${mode === 'pan' ? ' is-active' : ''}`}
            onClick={(e) => {
              handleSelectMode('pan');
              e.currentTarget.blur();
            }}
          >
            <MapIcon size={15} strokeWidth={2} />
            <span>地图浏览</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'kite'}
            className={`mv-mode-btn${mode === 'kite' ? ' is-active' : ''}`}
            onClick={(e) => {
              handleSelectMode('kite');
              e.currentTarget.blur();
            }}
          >
            <Wind size={15} strokeWidth={2} />
            <span>沙燕飞行</span>
          </button>
        </div>

        <div className="mv-pill-group" role="tablist" aria-label="地图画风">
          {MAP_STYLE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="tab"
              aria-selected={stylePreset === preset.id}
              className={`mv-style-btn${stylePreset === preset.id ? ' is-active' : ''}`}
              onClick={(e) => {
                setMapStylePreset(preset.id);
                e.currentTarget.blur();
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <a className="mv-game-link" href={getGameHomeUrl()}>
          <Plane size={14} strokeWidth={2} />
          <span>进入小游戏</span>
        </a>
      </div>

      <div className="mv-hints" aria-label="操作提示">
        {mode === 'pan' ? (
          <>
            <span className="mv-hint"><kbd>拖拽</kbd>移动</span>
            <span className="mv-sep" />
            <span className="mv-hint"><kbd>滚轮</kbd>/<kbd>+</kbd><kbd>-</kbd>缩放</span>
            <span className="mv-sep" />
            <span className="mv-hint"><kbd>WASD</kbd>平移</span>
            <span className="mv-sep" />
            <span className="mv-hint"><kbd>Tab</kbd>切换</span>
          </>
        ) : (
          <>
            <span className="mv-hint"><kbd>A</kbd><kbd>D</kbd>转向</span>
            <span className="mv-sep" />
            <span className="mv-hint"><kbd>W</kbd><kbd>S</kbd>升降</span>
            <span className="mv-sep" />
            <span className="mv-hint"><kbd>空格</kbd>加速</span>
            <span className="mv-sep" />
            <span className="mv-hint"><kbd>B</kbd>悬停</span>
            <span className="mv-sep" />
            <span className="mv-hint"><kbd>Tab</kbd>切换</span>
          </>
        )}
      </div>
    </div>
  );
}
