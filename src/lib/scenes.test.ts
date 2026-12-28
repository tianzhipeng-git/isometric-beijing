import { describe, expect, it } from 'vitest';
import {
  buildSceneData,
  CORE_SCENE_ID,
  resolveScene,
  sceneUrl,
  type SceneEntry
} from './scenes';

const core: SceneEntry = {
  id: CORE_SCENE_ID,
  name: '核心样区',
  category: 'historic',
  status: 'ready',
  sceneUrl: '/data/scene.json',
  placesUrl: '/data/places.json',
  referenceDziUrl: '/data/reference.dzi',
  referenceFallbackUrl: '/data/reference.png',
  publishedManifestUrl: '/data/manifest.json'
};
const residential: SceneEntry = {
  id: 'wangjing-residential-v1',
  name: '望京住宅',
  category: 'residential',
  status: 'ready',
  sceneUrl: '/scenes/wangjing-residential-v1/scene.json',
  placesUrl: '/scenes/wangjing-residential-v1/places.json',
  referenceDziUrl: '/scenes/wangjing-residential-v1/reference.dzi',
  referenceFallbackUrl: '/scenes/wangjing-residential-v1/reference.png'
};
const frame = {
  id: residential.id,
  width: 1024,
  height: 2048,
  metersPerPixel: 4
};

describe('independent scene assets', () => {
  it('uses only the chosen scene dimensions, scale and reference paths', () => {
    const result = buildSceneData(residential, frame, { sceneId: residential.id, places: [] }, null, null);
    expect(result.scene).toEqual(frame);
    expect(result.reference).toMatchObject({
      width: 1024,
      height: 2048,
      url: residential.referenceDziUrl,
      referenceUrl: residential.referenceDziUrl,
      fallback: residential.referenceFallbackUrl
    });
    expect(result.published).toBeNull();
    expect(result.preview).toBeNull();
    expect(JSON.stringify(result)).not.toContain('/data/');
  });
  it('keeps the local reference underneath its candidate and release', () => {
    const result = buildSceneData(
      residential,
      frame,
      [],
      {
        sceneId: residential.id,
        status: 'approved',
        dzi_url: '/scenes/wangjing-residential-v1/released.dzi'
      },
      {
        sceneId: residential.id,
        dzi_url: '/scenes/wangjing-residential-v1/preview.dzi',
        bounds: [0, 1024, 1024, 1024]
      }
    );
    expect(result.preview).toMatchObject({
      referenceUrl: residential.referenceDziUrl,
      width: 1024,
      height: 2048,
      bounds: [0, 1024, 1024, 1024]
    });
    expect(result.published?.referenceUrl).toBe(residential.referenceDziUrl);
    expect(
      buildSceneData(residential, frame, [], { status: 'pending', dzi_url: '/candidate.dzi' }, null).published
    ).toBeNull();
  });
  it('rejects assets explicitly identified as a different scene', () => {
    expect(() => buildSceneData(residential, { ...frame, id: CORE_SCENE_ID }, [], null, null)).toThrow(
      '不匹配'
    );
    expect(() =>
      buildSceneData(residential, frame, { sceneId: CORE_SCENE_ID, places: [] }, null, null)
    ).toThrow('不匹配');
    expect(() => buildSceneData(residential, frame, [], { scene: { id: CORE_SCENE_ID } }, null)).toThrow(
      '不匹配'
    );
    expect(() => buildSceneData(residential, frame, [], null, { sceneId: CORE_SCENE_ID })).toThrow('不匹配');
  });
  it('requires dimensions and scale rather than silently using core defaults', () => {
    expect(() => buildSceneData(residential, { id: residential.id }, [], null, null)).toThrow(
      '尺寸或像素尺度'
    );
  });
  it('keeps detail-region contracts attached only to their selected preview or release', () => {
    const region = { id: 'detail', bounds: [0, 0, 128, 128] as [number, number, number, number],
      sourceWidth: 2048, sourceHeight: 2048, dzi_url: '/detail/map.dzi', maxZoom: 2 };
    const result = buildSceneData(residential, frame, [],
      { status: 'approved', dzi_url: '/released.dzi', detailRegions: [{ ...region, id: 'released' }] },
      { dzi_url: '/candidate.dzi', maxZoom: 3, detailRegions: [region] });
    expect(result.reference.detailRegions).toBeUndefined();
    expect(result.preview?.detailRegions).toEqual([region]);
    expect(result.preview?.maxZoom).toBe(3);
    expect(result.published?.detailRegions?.[0].id).toBe('released');
  });
});

describe('scene navigation and production isolation', () => {
  it('makes only ready scenes selectable and keeps old URLs on core', () => {
    const catalog = {
      defaultSceneId: CORE_SCENE_ID,
      scenes: [core, { ...residential, status: 'preparing' as const }]
    };
    expect(resolveScene(catalog, null)).toBe(core);
    expect(resolveScene(catalog, residential.id)).toBe(core);
    expect(resolveScene(catalog, 'unknown')).toBe(core);
    expect(resolveScene({ ...catalog, scenes: [core, residential] }, residential.id)).toBe(residential);
  });
  it('preserves layer choice while clearing the old scene viewport and landmark', () => {
    const url = sceneUrl(
      'https://example.test/?layer=preview#x=.5&y=.5&z=2&place=taihe',
      residential.id
    );
    expect(url.searchParams.get('scene')).toBe(residential.id);
    expect(url.searchParams.get('layer')).toBe('preview');
    expect(url.hash).toBe('');
    const back = sceneUrl(url.href, CORE_SCENE_ID);
    expect(back.searchParams.has('scene')).toBe(false);
  });
});
