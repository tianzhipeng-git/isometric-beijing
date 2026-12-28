import { useEffect, useRef, useState } from 'react';
import OpenSeadragon from 'openseadragon';
import type { MapSource } from '../lib/types';
import { parseView, serializeView } from '../lib/view';
import { createMapLayers, type MapLayers } from '../lib/map-layers';

interface Props {
  source: MapSource;
}

export default function MapViewer({ source }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const layers = useRef<MapLayers | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!host.current) return;
    setError('');
    const map = OpenSeadragon({
      element: host.current,
      showNavigationControl: false,
      showNavigator: false,
      animationTime: 0.4,
      blendTime: 0.08,
      maxZoomPixelRatio: source.maxZoom,
      minZoomImageRatio: 0.8,
      visibilityRatio: 0.5,
      constrainDuringPan: true,
      gestureSettingsMouse: { clickToZoom: false, dblClickToZoom: true },
      gestureSettingsTouch: { pinchToZoom: true, flickEnabled: true },
      imageSmoothingEnabled: false,
      maxImageCacheCount: 128
    });

    const syncView = () => {
      const center = map.viewport.getCenter();
      const currentZoom = map.viewport.getZoom();
      const x = Math.max(0, Math.min(1, center.x));
      const y = Math.max(0, Math.min(source.height / source.width, center.y));
      if (!layers.current?.isRestoring()) {
        history.replaceState(null, '', serializeView({ x, y, zoom: currentZoom }));
      }
      const image = layers.current?.imageAtCenter();
      host.current?.classList.toggle('native-pixels', !!image && image.viewportToImageZoom(currentZoom) >= 1);
    };

    layers.current = createMapLayers(map, source, {
      initialView: parseView(window.location.hash, source),
      onError: setError,
      onChange: syncView
    });
    map.addHandler('animation-finish', syncView);

    const restore = () => {
      const value = parseView(location.hash, source);
      if (value && map.isOpen()) layers.current?.restore(value);
    };
    window.addEventListener('hashchange', restore);

    return () => {
      window.removeEventListener('hashchange', restore);
      layers.current?.destroy();
      layers.current = null;
      map.destroy();
    };
  }, [source]);

  return (
    <div className="map-shell">
      <div ref={host} className="map-canvas" aria-label="北京像素地图" />
      {error && (
        <div className="map-error" role="status">
          {error}
        </div>
      )}
    </div>
  );
}
