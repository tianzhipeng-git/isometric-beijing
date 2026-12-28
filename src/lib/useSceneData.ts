import { useEffect, useState } from 'react';
import { buildSceneData, readJson, type SceneEntry, type SceneData } from './scenes';
import type { Place, PreviewManifest, Scene } from './types';
export function useSceneData(entry: SceneEntry | null) {
  const [data, setData] = useState<SceneData | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  useEffect(() => {
    if (!entry) return;
    const controller = new AbortController();
    setData(null);
    setError(null);
    void Promise.all([
      readJson<Scene>(entry.sceneUrl, controller.signal),
      readJson<{ sceneId?: string; places: Place[] } | Place[]>(entry.placesUrl, controller.signal),
      readJson<Parameters<typeof buildSceneData>[3]>(entry.publishedManifestUrl, controller.signal),
      readJson<PreviewManifest>(entry.previewManifestUrl, controller.signal)
    ])
      .then(([scene, places, manifest, preview]) => {
        if (controller.signal.aborted) return;
        if (!scene || !places) throw new Error('样区资料尚未就绪，请选择其他样区。');
        setData(buildSceneData(entry, scene, places, manifest, preview));
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError({
            id: entry.id,
            message: reason instanceof Error ? reason.message : String(reason)
          });
      });
    return () => controller.abort();
  }, [entry]);
  return {
    data: data && data.id === entry?.id ? data : null,
    error: error && error.id === entry?.id ? error.message : ''
  };
}
