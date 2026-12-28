import type { DetailRegion, MapSource, Place, PreviewManifest, Scene } from './types';
export const CORE_SCENE_ID = 'beijing-core-v1';
export interface SceneEntry {
  id: string;
  name: string;
  category: string;
  status: 'ready' | 'preparing';
  sceneUrl: string;
  placesUrl: string;
  referenceDziUrl: string;
  referenceFallbackUrl?: string;
  publishedManifestUrl?: string;
  previewManifestUrl?: string;
}
export interface SceneCatalog {
  defaultSceneId: string;
  scenes: SceneEntry[];
}
export interface SceneFrame extends Scene {
  id: string;
  width: number;
  height: number;
  metersPerPixel: number;
}
interface ReleaseManifest {
  id?: string;
  version?: string;
  status?: string;
  sceneId?: string;
  scene?: Scene;
  dzi_url?: string;
  dzi?: string;
  maxZoom?: number;
  detailRegions?: DetailRegion[];
  regions?: { maxZoom?: number }[];
}
export interface SceneData {
  id: string;
  scene: SceneFrame;
  places: Place[];
  reference: MapSource;
  published: MapSource | null;
  preview: MapSource | null;
}
export function resolveScene(catalog: SceneCatalog, requested: string | null): SceneEntry {
  const entry =
    catalog.scenes.find((item) => item.id === requested && item.status === 'ready') ||
    catalog.scenes.find((item) => item.id === catalog.defaultSceneId && item.status === 'ready');
  if (!entry) throw new Error('没有准备就绪的默认样区。');
  return entry;
}
export function sceneUrl(href: string, id: string): URL {
  const url = new URL(href);
  if (id === CORE_SCENE_ID) url.searchParams.delete('scene');
  else url.searchParams.set('scene', id);
  url.hash = '';
  return url;
}
export function buildSceneData(
  entry: SceneEntry,
  scene: Scene,
  places: { sceneId?: string; places: Place[] } | Place[],
  manifest: ReleaseManifest | null,
  preview: PreviewManifest | null
): SceneData {
  const assertScene = (id: string | undefined) => {
    if (id && id !== entry.id) throw new Error('样区资料不匹配，已停止加载以避免混用坐标。');
  };
  assertScene(scene.id);
  assertScene(Array.isArray(places) ? undefined : places.sceneId);
  assertScene(manifest?.sceneId);
  assertScene(manifest?.scene?.id);
  assertScene(preview?.sceneId);
  if (
    scene.id !== entry.id ||
    !Number.isFinite(scene.width) ||
    !Number.isFinite(scene.height) ||
    Number(scene.width) <= 0 ||
    Number(scene.height) <= 0 ||
    !Number.isFinite(scene.metersPerPixel) ||
    Number(scene.metersPerPixel) <= 0
  )
    throw new Error('样区缺少有效的标识、图像尺寸或像素尺度。');
  const frame = scene as SceneFrame;
  const reference: MapSource = {
    url: entry.referenceDziUrl,
    referenceUrl: entry.referenceDziUrl,
    fallback: entry.referenceFallbackUrl,
    width: frame.width,
    height: frame.height,
    status: 'reference',
    name: `${entry.name}结构参考`,
    version: String(scene.version || ''),
    maxZoom: 2,
    detailRegions: scene.referenceDetailRegions
  };
  const published =
    manifest?.status === 'approved' && (manifest.dzi_url || manifest.dzi)
      ? {
          ...reference,
          url: String(manifest.dzi_url || manifest.dzi),
          status: 'published' as const,
          name: '已审核美术',
          version: String(manifest.version || manifest.id || ''),
          detailRegions: manifest.detailRegions,
          maxZoom: Number(manifest.maxZoom || manifest.regions?.[0]?.maxZoom || 2)
        }
      : null;
  const candidate =
    preview && (preview.dzi_url || preview.image_url)
      ? {
          ...reference,
          url: String(preview.dzi_url || preview.image_url),
          status: 'preview' as const,
          name: preview.name || `${entry.name}像素样张`,
          version: String(preview.version || ''),
          bounds: preview.bounds,
          sourceWidth: preview.sourceWidth,
          sourceHeight: preview.sourceHeight,
          maxZoom: preview.maxZoom || 4,
          detailRegions: preview.detailRegions
        }
      : null;
  return {
    id: entry.id,
    scene: frame,
    places: Array.isArray(places) ? places : places.places,
    reference,
    published,
    preview: candidate
  };
}
export async function readJson<T>(url: string | undefined, signal?: AbortSignal): Promise<T | null> {
  if (!url) return null;
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) return null;
  return response.json();
}
