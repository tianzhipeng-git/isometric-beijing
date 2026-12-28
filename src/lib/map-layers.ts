import OpenSeadragon from 'openseadragon';
import type { DetailRegion, MapSource, Rect } from './types';
import { layerPlacement, type SharedView } from './view';
import {
  contains, DETAIL_CACHE_LIMIT, detailOpacity, detailPlacement, detailSizeMatches,
  validateDetailRegions, visibleDetails
} from './detail-regions';

interface DetailEntry {
  region: DetailRegion;
  item?: OpenSeadragon.TiledImage;
  ready: boolean;
  used: number;
}
interface Options {
  initialView: SharedView | null;
  onError: (message: string) => void;
  onChange: () => void;
}

export function createMapLayers(map: OpenSeadragon.Viewer, source: MapSource, options: Options) {
  const validated = validateDetailRegions(source.detailRegions, source);
  const regions = validated.regions;
  const entries = new Map<string, DetailEntry>();
  const failed = new Set<string>();
  const viewport = map.viewport as OpenSeadragon.Viewport & { maxZoomLevel: number };
  let reference: OpenSeadragon.TiledImage | undefined;
  let coarse: OpenSeadragon.TiledImage | undefined;
  let coarsePending = source.status !== 'reference';
  let pending = options.initialView;
  let disposed = false;
  let updating = false;
  let fallback = false;
  let clock = 0;
  const fullBounds: Rect = [0, 0, source.width, source.height];
  const centerPixels = () => {
    const p = viewport.getCenter();
    return { x: p.x * source.width, y: p.y * source.width };
  };
  const coarseAtCenter = () => coarse && contains(source.bounds || fullBounds, centerPixels())
    ? { item: coarse, maxZoom: source.maxZoom }
    : { item: reference, maxZoom: 2 };
  const detailAtCenter = () => [...entries.values()].find((entry) =>
    entry.ready && contains(entry.region.bounds, centerPixels())
  );
  const remove = (entry: DetailEntry) => {
    entries.delete(entry.region.id);
    if (entry.item && map.world.getIndexOfItem(entry.item) >= 0) map.world.removeItem(entry.item);
  };
  const reportFailure = (entry: DetailEntry) => {
    if (disposed || entries.get(entry.region.id) !== entry) return;
    failed.add(entry.region.id);
    remove(entry);
    options.onError('局部精细图层暂不可用，已保留粗图。');
    refresh();
  };

  const load = (region: DetailRegion) => {
    const entry: DetailEntry = { region, ready: false, used: ++clock };
    entries.set(region.id, entry);
    map.addTiledImage({
      tileSource: region.dzi_url,
      ...detailPlacement(region, source.width),
      opacity: 0,
      preload: true,
      success: (event) => {
        const item = (event as unknown as { item: OpenSeadragon.TiledImage }).item;
        if (disposed) return;
        entry.item = item;
        const size = item.getContentSize();
        if (!detailSizeMatches(region, size.x, size.y)) {
          reportFailure(entry);
          return;
        }
        const reveal = () => {
          if (disposed || entries.get(region.id) !== entry || !item.getFullyLoaded()) return;
          entry.ready = true;
          item.setPreload(false);
          refresh();
          options.onChange();
        };
        item.addHandler('fully-loaded-change', reveal);
        reveal();
        refresh();
      },
      error: () => reportFailure(entry)
    });
  };

  function refresh() {
    if (disposed || !reference || updating) return;
    updating = true;
    try {
      const center = centerPixels();
      const bounds = viewport.getBounds();
      const coarseLayer = coarseAtCenter();
      const requestedZoom = pending?.zoom || viewport.getZoom();
      const currentCoarseZoom = coarseLayer.item?.viewportToImageZoom(viewport.getZoom()) || 0;
      const requestedCoarseZoom = coarseLayer.item?.viewportToImageZoom(requestedZoom) || 0;
      const view: Rect = [bounds.x * source.width, bounds.y * source.width,
        bounds.width * source.width, bounds.height * source.width];
      const available = regions.filter((r) => !failed.has(r.id));
      const wanted = visibleDetails(available, view, center, requestedCoarseZoom);
      // A shared high-zoom view may be restored while still displaying the coarse layer.
      const sharedRegion = pending && available.find((r) => contains(r.bounds, center));
      if (sharedRegion && !wanted.some((r) => r.id === sharedRegion.id)) wanted.unshift(sharedRegion);
      wanted.splice(DETAIL_CACHE_LIMIT);
      for (const region of wanted) {
        const existing = entries.get(region.id);
        if (existing) { existing.used = ++clock; continue; }
        if (entries.size >= DETAIL_CACHE_LIMIT) {
          const eviction = [...entries.values()].filter((entry) => entry.item &&
            !wanted.some((r) => r.id === entry.region.id)).sort((a, b) => a.used - b.used)[0];
          if (!eviction) continue;
          remove(eviction);
        }
        load(region);
      }
      const targetOpacity = detailOpacity(currentCoarseZoom);
      for (const entry of entries.values()) {
        if (entry.ready && entry.item) entry.item.setOpacity(targetOpacity);
      }
      const detail = detailAtCenter();
      const baseLimit = coarseLayer.item?.imageToViewportZoom(coarseLayer.maxZoom) || viewport.getHomeZoom();
      viewport.maxZoomLevel = Math.max(baseLimit,
        detail?.item?.imageToViewportZoom(detail.region.maxZoom) || 0);
      if (pending) {
        const waitFor = regions.find((r) => contains(r.bounds, center));
        const waiting = coarsePending ||
          (pending.zoom > baseLimit && waitFor && !failed.has(waitFor.id) && !detail);
        if (!waiting) {
          const requested = pending;
          pending = null;
          viewport.zoomTo(requested.zoom, undefined, true);
          viewport.applyConstraints(true);
          const restoredOpacity = detailOpacity(coarseLayer.item?.viewportToImageZoom(viewport.getZoom()) || 0);
          for (const entry of entries.values()) {
            if (entry.ready && entry.item) entry.item.setOpacity(restoredOpacity);
          }
          options.onChange();
        }
      }
      if (viewport.getZoom() > viewport.getMaxZoom()) viewport.applyConstraints();
    } finally {
      updating = false;
    }
  }

  const restore = (view: SharedView) => {
    pending = view;
    if (!reference) return;
    viewport.panTo(new OpenSeadragon.Point(view.x, view.y), true);
    // Keep a renderable coarse view until a matching detail source is ready.
    const base = coarseAtCenter();
    viewport.zoomTo(Math.min(view.zoom, base.item?.imageToViewportZoom(base.maxZoom) || view.zoom), undefined, true);
    refresh();
  };
  const open = (url: string) => map.open(url.endsWith('.dzi')
    ? url : { type: 'image', url, buildPyramid: false });
  const onOpen = () => {
    reference = map.world.getItemAt(0);
    if (pending) restore(pending);
    if (source.status !== 'reference') {
      map.addTiledImage({
        tileSource: source.url.endsWith('.dzi') ? source.url : { type: 'image', url: source.url, buildPyramid: false },
        ...layerPlacement(source),
        index: 1,
        success: (event) => {
          if (disposed) return;
          coarse = (event as unknown as { item: OpenSeadragon.TiledImage }).item;
          coarsePending = false;
          refresh();
        },
        error: () => {
          coarsePending = false;
          options.onError('粗图暂不可用，已保留结构参考。');
          refresh();
        }
      });
    }
    refresh();
  };
  const onOpenFailed = () => {
    if (source.fallback && !fallback) {
      fallback = true;
      open(source.fallback);
      options.onError('底图瓦片暂不可用，已保留结构参考。');
    } else options.onError('地图资产暂不可用。请先运行资料准备与瓦片导出。');
  };
  const onTileFailed = (event: OpenSeadragon.TileLoadFailedEvent) => {
    const detail = [...entries.values()].find((entry) => entry.item === event.tiledImage);
    if (detail) reportFailure(detail);
    else if (event.tiledImage === coarse) {
      map.world.removeItem(coarse);
      coarse = undefined;
      options.onError('粗图部分瓦片不可用，已保留结构参考。');
      refresh();
    } else if (event.tiledImage === reference) options.onError('部分参考瓦片未能加载。');
  };
  const cancelRestore = () => { pending = null; };
  map.addHandler('open', onOpen);
  map.addHandler('open-failed', onOpenFailed);
  map.addHandler('tile-load-failed', onTileFailed);
  map.addHandler('viewport-change', refresh);
  map.addHandler('resize', refresh);
  map.addHandler('canvas-drag', cancelRestore);
  map.addHandler('canvas-scroll', cancelRestore);
  map.addHandler('canvas-pinch', cancelRestore);
  if (validated.invalid) options.onError('局部精细图层配置无效，已保留粗图。');
  open(source.status === 'reference' ? source.url : source.referenceUrl);
  return {
    restore,
    cancelRestore,
    constrain: refresh,
    isRestoring: () => pending !== null,
    imageAtCenter: () => {
      const coarseLayer = coarseAtCenter();
      const currentCoarseZoom = coarseLayer.item?.viewportToImageZoom(viewport.getZoom()) || 0;
      return (detailOpacity(currentCoarseZoom) > 0.5 ? detailAtCenter()?.item : undefined) || coarseLayer.item;
    },
    destroy: () => {
      disposed = true;
      map.removeHandler('open', onOpen);
      map.removeHandler('open-failed', onOpenFailed);
      map.removeHandler('tile-load-failed', onTileFailed);
      map.removeHandler('viewport-change', refresh);
      map.removeHandler('resize', refresh);
      map.removeHandler('canvas-drag', cancelRestore);
      map.removeHandler('canvas-scroll', cancelRestore);
      map.removeHandler('canvas-pinch', cancelRestore);
    }
  };
}

export type MapLayers = ReturnType<typeof createMapLayers>;
