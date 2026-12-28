import { FlightCamera } from './camera';
import {
  COARSE_LAYER, DESKTOP_TILE_BUDGET, type DziLayerSpec, FINE_5TH_RING_LAYER,
  FINE_PRELOAD_ZOOM, OVERVIEW_BASE_LEVEL, type Rect, type TileBudgetProfile,
  chooseDziLevel, detailCrossfadeOpacity, getAncestorSlice, getTileMetrics,
  getVisibleTileRange, rectsIntersect,
} from './dzi';
import {
  ATMOSPHERE_PRESETS, drawAtmospherePass, drawCloudShadows,
  type AtmospherePreset, type AtmosphereStyle,
} from './mapAtmosphere';
import { fetchMapManifest, isLayerOpaqueOverRect, isTilePresent } from './mapManifest';
import { MapPostProcessor } from './mapPostProcessor';
import { getMapStyleConfig, type MapStyleConfig } from './mapStyleConfig';
import { type QualityProfile, toTileBudgetProfile } from './mobileProfile';
import { PixelTileBakery } from './pixelTileBakery';
import { StorybookTileBakery } from './storybookTileBakery';
import { TileCache, type TileDrawable } from './tileCache';

export { ATMOSPHERE_PRESETS, type AtmospherePreset, type AtmosphereStyle };

export interface MapRenderState {
  altitude: number;
  elapsedTime: number;
  atmosphere?: AtmospherePreset;
  atmosphereOverride?: Partial<AtmosphereStyle>;
  pixelSampling?: 'auto' | 'crisp' | 'smooth';
  dpr?: number;
}

export interface MapRenderMetrics {
  coarseLevel: number;
  fineLevel: number | null;
  fineOpacity: number;
  tilesDrawn: number;
  ancestorFallbacks: number;
}

interface TileDrawItem {
  col: number;
  row: number;
  distSq: number;
}

interface ActiveDetailLayer {
  layer: DziLayerSpec;
  level: number;
}

export class MapRenderer {
  readonly cache: TileCache;
  private coarse: DziLayerSpec;
  private detailLayers: DziLayerSpec[];
  private budgetProfile: TileBudgetProfile = DESKTOP_TILE_BUDGET;
  private backdropColor = '#14181B';
  private awaitingManifest = false;
  private allowWebGLStyle = true;
  private prewarmOverviewL8Only = false;
  private readonly postProcessor = new MapPostProcessor();
  private readonly pixelBakery = new PixelTileBakery();
  private readonly storybookBakery = new StorybookTileBakery();

  constructor(
    cache = new TileCache(),
    coarse: DziLayerSpec = COARSE_LAYER,
    fine: DziLayerSpec | DziLayerSpec[] = FINE_5TH_RING_LAYER,
    budgetProfile?: TileBudgetProfile,
    deferPrewarm = false
  ) {
    this.cache = cache;
    this.coarse = coarse;
    this.detailLayers = Array.isArray(fine) ? [...fine] : [fine];
    this.awaitingManifest = deferPrewarm;
    if (budgetProfile) this.setBudgetProfile(budgetProfile);
    if (!deferPrewarm) this.prewarmAllLayers();
  }

  private prewarmAllLayers(): void {
    if (this.prewarmOverviewL8Only) {
      this.cache.prewarmOverview(this.coarse, OVERVIEW_BASE_LEVEL);
      return;
    }
    this.cache.prewarmOverview(this.coarse);
    for (const detail of this.detailLayers) this.cache.prewarmOverview(detail);
  }

  /** Loads `map-manifest.json` from `baseUrl` (or `VITE_TILES_BASE_URL` / default scene path). */
  async loadManifest(baseUrl?: string): Promise<boolean> {
    const manifest = await fetchMapManifest(baseUrl);
    if (!manifest) {
      if (this.awaitingManifest) { this.awaitingManifest = false; this.prewarmAllLayers(); }
      return false;
    }

    const prevUrls = new Map<string, string>([
      [this.coarse.id, this.coarse.tilesBaseUrl],
      ...this.detailLayers.map((l): [string, string] => [l.id, l.tilesBaseUrl]),
    ]);
    const nextLayers = [manifest.baseLayer, ...manifest.detailLayers];
    const nextIds = new Set(nextLayers.map((l) => l.id));
    for (const oldId of prevUrls.keys()) {
      if (!nextIds.has(oldId)) this.cache.invalidateLayer(oldId);
    }
    for (const nextLayer of nextLayers) {
      if (prevUrls.get(nextLayer.id) !== nextLayer.tilesBaseUrl) this.cache.invalidateLayer(nextLayer.id);
    }

    this.coarse = manifest.baseLayer;
    this.detailLayers = [...manifest.detailLayers];
    this.backdropColor = manifest.backdropColor;
    this.awaitingManifest = false;
    this.prewarmAllLayers();
    return true;
  }

  isOverviewReady(): boolean {
    return !this.awaitingManifest && this.cache.isOverviewReady(this.coarse);
  }

  setBudgetProfile(profile: TileBudgetProfile): void {
    this.budgetProfile = profile;
    this.cache.setBudgetProfile(profile);
  }

  setQualityProfile(profile: QualityProfile): void {
    this.allowWebGLStyle = profile.allowWebGLStyle;
    this.prewarmOverviewL8Only = profile.prewarmOverviewL8Only;
    this.setBudgetProfile(toTileBudgetProfile(profile));
    this.pixelBakery.setMaxEntries(profile.bakeryMaxEntries);
    this.storybookBakery.setMaxEntries(profile.bakeryMaxEntries);
  }

  render(
    ctx: CanvasRenderingContext2D,
    camera: FlightCamera,
    state: MapRenderState
  ): MapRenderMetrics {
    const dpr = Math.max(1, Math.min(this.budgetProfile.dprCap, state.dpr ?? 1));
    const style = this.resolveAtmosphere(state.atmosphere, state.atmosphereOverride);
    const widthPx = camera.viewportWidth * dpr;
    const heightPx = camera.viewportHeight * dpr;
    const rawStyle = getMapStyleConfig();
    const styleConfig: MapStyleConfig =
      !this.allowWebGLStyle && (rawStyle.preset === 'diorama' || rawStyle.preset === 'storybook')
        ? { ...rawStyle, preset: 'none' }
        : rawStyle;
    const isTileBaked = styleConfig.preset === 'pixel16' || styleConfig.preset === 'storybook';
    const tileBakeConfig = isTileBaked ? styleConfig : null;
    const staged = this.postProcessor.acquireStageContext(
      camera.viewportWidth, camera.viewportHeight, dpr, styleConfig
    );
    const drawCtx = staged ? staged.ctx : ctx;
    const drawDpr = staged ? staged.stageDpr : dpr;
    const drawW = staged ? staged.widthPx : widthPx;
    const drawH = staged ? staged.heightPx : heightPx;
    const levelDpr = isTileBaked ? 1 : drawDpr;

    this.cache.beginFrame();
    this.storybookBakery.beginFrame();

    // 1. Solid atmospheric backdrop so out-of-bounds areas blend seamlessly.
    drawCtx.save();
    drawCtx.setTransform(1, 0, 0, 1, 0, 0);
    drawCtx.fillStyle = style.backdropColor;
    drawCtx.fillRect(0, 0, drawW, drawH);

    if (this.awaitingManifest) {
      drawCtx.restore();
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawAtmospherePass(ctx, widthPx, heightPx, style, state.altitude);
      ctx.restore();
      return { coarseLevel: OVERVIEW_BASE_LEVEL, fineLevel: null, fineOpacity: 0, tilesDrawn: 0, ancestorFallbacks: 0 };
    }

    const viewBounds = camera.getVisibleWorldBounds();
    const coarseLevel = chooseDziLevel(this.coarse, camera.zoom, levelDpr);
    const fineOpacity = detailCrossfadeOpacity(camera.zoom);
    const activeDetails: ActiveDetailLayer[] = [];
    let fineLevel: number | null = null;
    if (camera.zoom >= FINE_PRELOAD_ZOOM) {
      for (const detail of this.detailLayers) {
        if (!rectsIntersect(detail.bounds, viewBounds)) continue;
        const level = chooseDziLevel(
          detail,
          camera.zoom,
          levelDpr,
          this.budgetProfile.detailMaxLevelOffset
        );
        activeDetails.push({ layer: detail, level });
        fineLevel = fineLevel === null ? level : Math.max(fineLevel, level);
      }
    }

    const skipCoarse =
      fineOpacity >= 0.99 && activeDetails.some((d) => isLayerOpaqueOverRect(d.layer, d.level, viewBounds));

    let tilesDrawn = 0;
    let ancestorFallbacks = 0;

    const renderWorldPass = (targetCtx: CanvasRenderingContext2D, bakeCfg: MapStyleConfig | null) => {
      const sampling = bakeCfg?.preset === 'pixel16' ? 'crisp' : (state.pixelSampling ?? 'auto');
      targetCtx.save();
      camera.applyWorldTransform(targetCtx, drawDpr);
      if (!skipCoarse) {
        const coarseRes = this.drawLayer(
          targetCtx, this.coarse, coarseLevel, viewBounds, camera, 1.0, drawDpr, sampling, 0, bakeCfg
        );
        tilesDrawn += coarseRes.drawn;
        ancestorFallbacks += coarseRes.fallbacks;
      }

      for (let i = 0; i < activeDetails.length; i += 1) {
        const { layer, level } = activeDetails[i];
        if (fineOpacity > 0.005) {
          const fineRes = this.drawLayer(
            targetCtx, layer, level, viewBounds, camera, fineOpacity, drawDpr, sampling, 100 + i * 50, bakeCfg
          );
          tilesDrawn += fineRes.drawn;
          ancestorFallbacks += fineRes.fallbacks;
        } else {
          this.prefetchLayer(layer, level, viewBounds, camera, 250 + i * 50);
        }
      }

      if (style.cloudShadowAlpha > 0.005) {
        drawCloudShadows(targetCtx, viewBounds, style, state.elapsedTime);
      }
      targetCtx.restore();
    };

    if (tileBakeConfig && styleConfig.split > 0.002) {
      const splitX = Math.round(drawW * styleConfig.split);
      const drawSplitHalf = (x: number, w: number, cfg: MapStyleConfig | null) => {
        if (w <= 0) return;
        drawCtx.save();
        drawCtx.beginPath();
        drawCtx.rect(x, 0, w, drawH);
        drawCtx.clip();
        renderWorldPass(drawCtx, cfg);
        drawCtx.restore();
      };
      drawSplitHalf(0, splitX, null);
      drawSplitHalf(splitX, drawW - splitX, tileBakeConfig);
      if (styleConfig.split < 0.998) {
        drawCtx.fillStyle = 'rgba(255, 250, 240, 0.92)';
        drawCtx.fillRect(splitX - 1, 0, 2, drawH);
      }
    } else {
      renderWorldPass(drawCtx, tileBakeConfig);
    }

    // 4. Directional velocity prefetch so supersonic flight stays ahead of tile streaming.
    if (!skipCoarse) this.prefetchAhead(this.coarse, coarseLevel, viewBounds, camera, 500);
    for (let i = 0; i < activeDetails.length; i += 1) {
      this.prefetchAhead(activeDetails[i].layer, activeDetails[i].level, viewBounds, camera, 600 + i * 50);
    }
    drawCtx.restore();

    // 5. Optional WebGL stylization pass + screen-space atmosphere on the main canvas.
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (staged) {
      const source = this.postProcessor.process(styleConfig) ?? this.postProcessor.getStageCanvas();
      if (source) {
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(source, 0, 0, widthPx, heightPx);
      }
    }
    drawAtmospherePass(ctx, widthPx, heightPx, style, state.altitude);

    ctx.restore();
    this.cache.flushQueue();

    return { coarseLevel, fineLevel, fineOpacity, tilesDrawn, ancestorFallbacks };
  }

  /**
   * Renders a clean, HUD/VFX-free Beijing tile map covering `worldRect` into the
   * target canvas rectangle, applying the active map style with a seamless void backdrop.
   */
  renderCleanWorldRect(
    ctx: CanvasRenderingContext2D,
    destX: number,
    destY: number,
    destW: number,
    destH: number,
    worldRect: Rect,
    styleConfig?: MapStyleConfig
  ): { pendingTiles: number } {
    const [, , worldW, worldH] = worldRect;
    if (destW <= 0 || destH <= 0 || worldW <= 0 || worldH <= 0) return { pendingTiles: 0 };

    const rawStyle = styleConfig ?? getMapStyleConfig();
    const exportStyle: MapStyleConfig = rawStyle.split > 0 ? { ...rawStyle, split: 0 } : rawStyle;
    const isTileBaked = exportStyle.preset === 'pixel16' || exportStyle.preset === 'storybook';
    const tileBakeConfig = isTileBaked ? exportStyle : null;
    const staged = this.postProcessor.acquireStageContext(destW, destH, 1, exportStyle);

    const drawCtx = staged ? staged.ctx : ctx;
    const tx = staged ? 0 : destX;
    const ty = staged ? 0 : destY;
    const tw = staged ? staged.widthPx : destW;
    const th = staged ? staged.heightPx : destH;

    const scaleX = tw / worldW;
    const scaleY = th / worldH;
    const scale = Math.min(scaleX, scaleY);
    let pendingTiles = 0;

    drawCtx.save();
    drawCtx.beginPath();
    drawCtx.rect(tx, ty, tw, th);
    drawCtx.clip();

    drawCtx.fillStyle = this.backdropColor;
    drawCtx.fillRect(tx, ty, tw, th);
    if (tileBakeConfig) {
      const ovLevel = this.coarse.minLevel ?? OVERVIEW_BASE_LEVEL;
      const ovImg = this.cache.get(this.coarse, ovLevel, 0, 0);
      if (ovImg) {
        const ovMetrics = getTileMetrics(this.coarse, ovLevel, 0, 0);
        const bakedOv = this.getBakedTile(this.coarse, ovMetrics, ovImg, tileBakeConfig, true, true);
        if (bakedOv) {
          drawCtx.imageSmoothingEnabled = false;
          drawCtx.drawImage(bakedOv, 0, 0, 1, 1, tx, ty, tw, th);
        }
      }
    }

    drawCtx.translate(tx - worldRect[0] * scaleX, ty - worldRect[1] * scaleY);
    drawCtx.scale(scaleX, scaleY);

    const fineOpacity = detailCrossfadeOpacity(scale);
    const layers: DziLayerSpec[] = [this.coarse];
    if (fineOpacity > 0.005) {
      for (const detail of this.detailLayers) {
        if (rectsIntersect(detail.bounds, worldRect)) layers.push(detail);
      }
    }
    const sampling = tileBakeConfig?.preset === 'pixel16' ? 'crisp' : 'auto';

    for (let li = 0; li < layers.length; li += 1) {
      const layer = layers[li];
      const levelOffset = li === 0 ? 0 : this.budgetProfile.detailMaxLevelOffset;
      const level = chooseDziLevel(layer, scale, 1, levelOffset);
      const range = getVisibleTileRange(layer, level, worldRect, 0);
      if (!range) continue;

      drawCtx.globalAlpha = li === 0 ? 1 : fineOpacity;
      const smooth = this.shouldSmooth(layer, scale, 1, sampling);
      drawCtx.imageSmoothingEnabled = smooth;
      if (smooth) drawCtx.imageSmoothingQuality = 'medium';
      const seamBleed = 0.35 / Math.max(0.05, scale);

      for (let row = range.minRow; row <= range.maxRow; row += 1) {
        for (let col = range.minCol; col <= range.maxCol; col += 1) {
          if (!isTilePresent(layer.presence, level, col, row)) continue;
          const m = getTileMetrics(layer, level, col, row);
          const tile = this.cache.request(layer, level, col, row, -500 + li * 100, true);
          if (tile) {
            const baked = this.getBakedTile(layer, m, tile, tileBakeConfig, true, true);
            if (baked) {
              drawCtx.drawImage(baked, m.worldX, m.worldY, m.worldW + seamBleed, m.worldH + seamBleed);
            } else {
              this.drawRawTile(drawCtx, layer, m, tile, seamBleed);
            }
          } else {
            pendingTiles += 1;
            const fb = this.findCachedAncestor(layer, m, tileBakeConfig, false, true);
            if (fb) this.drawCroppedTile(drawCtx, fb, m, seamBleed);
          }
        }
      }
    }

    drawCtx.restore();
    if (staged) {
      const source = this.postProcessor.process(exportStyle) ?? this.postProcessor.getStageCanvas();
      if (source) {
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(source, destX, destY, destW, destH);
        ctx.restore();
      }
    }
    this.cache.flushQueue();
    return { pendingTiles };
  }

  dispose(): void {
    this.postProcessor.dispose();
    this.pixelBakery.dispose();
    this.storybookBakery.dispose();
    this.cache.dispose();
  }

  private drawCroppedTile(
    ctx: CanvasRenderingContext2D,
    crop: { image: TileDrawable; sx: number; sy: number; sw: number; sh: number },
    m: ReturnType<typeof getTileMetrics>,
    seamBleed: number
  ): void {
    ctx.drawImage(
      crop.image as CanvasImageSource, crop.sx, crop.sy, crop.sw, crop.sh,
      m.worldX, m.worldY, m.worldW + seamBleed, m.worldH + seamBleed
    );
  }

  private drawRawTile(
    ctx: CanvasRenderingContext2D,
    layer: DziLayerSpec,
    m: ReturnType<typeof getTileMetrics>,
    tile: TileDrawable,
    seamBleed: number
  ): void {
    if (!layer.hasAlphaFeather) {
      ctx.drawImage(tile as CanvasImageSource, m.paddedWorldX, m.paddedWorldY, m.paddedWorldW, m.paddedWorldH);
    } else {
      this.drawCroppedTile(ctx, { image: tile, sx: m.padLeft, sy: m.padTop, sw: m.coreW, sh: m.coreH }, m, seamBleed);
    }
  }

  private getBakedTile(
    layer: DziLayerSpec,
    metrics: ReturnType<typeof getTileMetrics>,
    rawTile: TileDrawable,
    bakeCfg: MapStyleConfig | null,
    allowBake = true,
    ignoreBudget = false
  ): HTMLCanvasElement | null {
    if (!bakeCfg) return null;
    if (bakeCfg.preset === 'pixel16') {
      return allowBake ? this.pixelBakery.getBakedTile(layer, metrics, rawTile, bakeCfg.pixel16) : null;
    }
    if (bakeCfg.preset === 'storybook') {
      return allowBake
        ? this.storybookBakery.getBakedTile(layer, metrics, rawTile, bakeCfg.storybook, this.cache, ignoreBudget)
        : this.storybookBakery.peekBakedTile(layer, metrics, bakeCfg.storybook);
    }
    return null;
  }

  private resolveAtmosphere(preset: AtmospherePreset = 'noon', override?: Partial<AtmosphereStyle>): AtmosphereStyle {
    const base = ATMOSPHERE_PRESETS[preset] ?? ATMOSPHERE_PRESETS.noon;
    return override ? { ...base, ...override } : base;
  }

  private shouldSmooth(layer: DziLayerSpec, cameraZoom: number, dpr: number, mode: 'auto' | 'crisp' | 'smooth'): boolean {
    if (mode !== 'auto') return mode === 'smooth';
    return (cameraZoom * dpr) / (layer.width / layer.bounds[2]) < 0.95;
  }

  private drawLayer(
    ctx: CanvasRenderingContext2D,
    layer: DziLayerSpec,
    level: number,
    viewBounds: Rect,
    camera: FlightCamera,
    opacity: number,
    dpr: number,
    pixelSampling: 'auto' | 'crisp' | 'smooth',
    priorityOffset: number,
    bakeCfg: MapStyleConfig | null = null
  ): { drawn: number; fallbacks: number } {
    const range = getVisibleTileRange(layer, level, viewBounds, 0);
    if (!range) return { drawn: 0, fallbacks: 0 };

    const items: TileDrawItem[] = [];
    for (let row = range.minRow; row <= range.maxRow; row += 1) {
      for (let col = range.minCol; col <= range.maxCol; col += 1) {
        const m = getTileMetrics(layer, level, col, row);
        const dx = m.worldX + m.worldW * 0.5 - camera.x;
        const dy = m.worldY + m.worldH * 0.5 - camera.y;
        items.push({ col, row, distSq: dx * dx + dy * dy });
      }
    }
    items.sort((a, b) => a.distSq - b.distSq);

    ctx.save();
    ctx.globalAlpha = opacity;
    const smooth = this.shouldSmooth(layer, camera.zoom, dpr, pixelSampling);
    ctx.imageSmoothingEnabled = smooth;
    if (smooth) ctx.imageSmoothingQuality = 'medium';

    let drawn = 0;
    let fallbacks = 0;
    const seamBleedWorld = 0.35 / Math.max(0.1, camera.zoom * dpr);

    for (let i = 0; i < items.length; i += 1) {
      const { col, row } = items[i];
      const metrics = getTileMetrics(layer, level, col, row);
      if (!isTilePresent(layer.presence, level, col, row)) {
        if (!layer.hasAlphaFeather) {
          const bakedVoid = bakeCfg ? this.findCachedAncestor(layer, metrics, bakeCfg, false) : null;
          if (bakedVoid) {
            this.drawCroppedTile(ctx, bakedVoid, metrics, seamBleedWorld);
          } else {
            ctx.fillStyle = this.backdropColor;
            ctx.fillRect(metrics.worldX, metrics.worldY, metrics.worldW + seamBleedWorld, metrics.worldH + seamBleedWorld);
          }
        }
        continue;
      }

      const tile = this.cache.request(layer, level, col, row, priorityOffset + i);
      if (tile) {
        const baked = this.getBakedTile(layer, metrics, tile, bakeCfg);
        if (baked) {
          ctx.drawImage(baked, metrics.worldX, metrics.worldY, metrics.worldW + seamBleedWorld, metrics.worldH + seamBleedWorld);
        } else if (bakeCfg) {
          const bakedFallback = this.findCachedAncestor(layer, metrics, bakeCfg, true);
          if (bakedFallback) {
            this.drawCroppedTile(ctx, bakedFallback, metrics, seamBleedWorld);
            fallbacks += 1;
          } else {
            this.drawRawTile(ctx, layer, metrics, tile, seamBleedWorld);
          }
        } else {
          this.drawRawTile(ctx, layer, metrics, tile, seamBleedWorld);
        }
        drawn += 1;
        continue;
      }

      const fallback = this.findCachedAncestor(layer, metrics, bakeCfg);
      if (fallback) {
        this.drawCroppedTile(ctx, fallback, metrics, seamBleedWorld);
        drawn += 1;
        fallbacks += 1;
      }
    }

    ctx.restore();
    return { drawn, fallbacks };
  }

  private findCachedAncestor(
    layer: DziLayerSpec,
    metrics: ReturnType<typeof getTileMetrics>,
    bakeCfg: MapStyleConfig | null = null,
    bakedOnly = false,
    ignoreBudget = false
  ): { image: TileDrawable; sx: number; sy: number; sw: number; sh: number } | null {
    const minLevel = layer.minLevel ?? OVERVIEW_BASE_LEVEL;
    for (let ancLevel = metrics.level - 1; ancLevel >= minLevel; ancLevel -= 1) {
      const slice = getAncestorSlice(layer, metrics, ancLevel);
      if (!slice) continue;
      const image = this.cache.get(layer, slice.level, slice.col, slice.row);
      if (image) {
        if (bakeCfg) {
          const ancMetrics = getTileMetrics(layer, slice.level, slice.col, slice.row);
          const baked = this.getBakedTile(layer, ancMetrics, image, bakeCfg, !bakedOnly, ignoreBudget);
          if (baked) {
            const scaleX = baked.width / Math.max(1, ancMetrics.coreW);
            const scaleY = baked.height / Math.max(1, ancMetrics.coreH);
            const sx = Math.max(0, (slice.sx - ancMetrics.padLeft) * scaleX);
            const sy = Math.max(0, (slice.sy - ancMetrics.padTop) * scaleY);
            const sw = Math.min(baked.width - sx, Math.max(0.01, slice.sw * scaleX));
            const sh = Math.min(baked.height - sy, Math.max(0.01, slice.sh * scaleY));
            return { image: baked, sx, sy, sw, sh };
          }
          if (bakedOnly) continue;
        }
        return { image, sx: slice.sx, sy: slice.sy, sw: slice.sw, sh: slice.sh };
      }
    }
    return null;
  }

  private prefetchLayer(
    layer: DziLayerSpec, level: number, viewBounds: Rect, camera: FlightCamera, priorityOffset: number
  ): void {
    const range = getVisibleTileRange(layer, level, viewBounds, 0);
    if (!range) return;
    let idx = 0;
    for (let row = range.minRow; row <= range.maxRow; row += 1) {
      for (let col = range.minCol; col <= range.maxCol; col += 1) {
        if (!isTilePresent(layer.presence, level, col, row)) continue;
        const m = getTileMetrics(layer, level, col, row);
        const dist = Math.hypot(m.worldX + m.worldW * 0.5 - camera.x, m.worldY + m.worldH * 0.5 - camera.y);
        this.cache.request(layer, level, col, row, priorityOffset + dist * 0.05 + idx * 0.01);
        idx += 1;
      }
    }
  }

  private prefetchAhead(
    layer: DziLayerSpec, level: number, viewBounds: Rect, camera: FlightCamera, priorityOffset: number
  ): void {
    const { vx, vy } = camera.getVelocity();
    if (Math.hypot(vx, vy) < 5) return;
    const leadSec = 0.85;
    this.prefetchLayer(
      layer, level,
      [viewBounds[0] + vx * leadSec, viewBounds[1] + vy * leadSec, viewBounds[2], viewBounds[3]],
      camera, priorityOffset
    );
  }
}
