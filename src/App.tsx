import { useEffect, useMemo, useState } from 'react';
import MapViewer from './components/MapViewer';
import { readJson, resolveScene, type SceneCatalog } from './lib/scenes';
import { useSceneData } from './lib/useSceneData';
import { parseLayer, resolveLayer } from './lib/view';

const root = import.meta.env.BASE_URL;

export default function App() {
  const [catalog, setCatalog] = useState<SceneCatalog | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const sceneId = useMemo(() => new URLSearchParams(location.search).get('scene'), []);
  const entry = useMemo(() => (catalog ? resolveScene(catalog, sceneId) : null), [catalog, sceneId]);
  const { data, error } = useSceneData(entry);

  useEffect(() => {
    const controller = new AbortController();
    void readJson<SceneCatalog>(`${root}data/scenes.json`, controller.signal)
      .then((value) => {
        if (!value) throw new Error('场景配置暂不可用');
        resolveScene(value, null);
        if (!controller.signal.aborted) setCatalog(value);
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setCatalogError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => controller.abort();
  }, []);

  const source = useMemo(() => {
    if (!data) return null;
    const layer = resolveLayer(parseLayer(location.search), {
      preview: !!data.preview,
      published: !!data.published
    });
    if (layer === 'published' && data.published) return data.published;
    if (layer === 'preview' && data.preview) return data.preview;
    return data.reference;
  }, [data]);

  if (!source || !entry) {
    return <div className="map-status">{error || catalogError || '加载中…'}</div>;
  }
  return <MapViewer key={entry.id} source={source} />;
}
