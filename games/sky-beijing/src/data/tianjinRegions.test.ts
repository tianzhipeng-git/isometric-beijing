import { describe, expect, it } from 'vitest';
import { WEATHER_META, MAP_CONSTANTS } from '../types';
import { createEmptyModifiers, createFlightState, stepFlightPhysics } from '../game/physics';
import { BEIJING_ENCLAVES, LANDMARKS } from './landmarks';
import { TIANJIN_REGIONS, findTianjinRegionAt } from './tianjinRegions';

const FORBIDDEN_REAL_NAMES = [
  '天津',
  '武清',
  '蓟州',
  '宝坻',
  '宁河',
  '北辰',
  '东丽',
  '西青',
  '和平',
  '河西',
  '河东',
  '南开',
  '河北',
  '红桥',
  '滨海',
  '静海',
] as const;

describe('tianjinRegions', () => {
  it('uses playful aliases with zero real place names in all player-facing labels', () => {
    expect(TIANJIN_REGIONS.length).toBeGreaterThanOrEqual(10);
    for (const region of TIANJIN_REGIONS) {
      expect(region.districtName.length).toBeGreaterThan(0);
      expect(region.regionLabel.length).toBeGreaterThan(0);
      const combined = `${region.districtName} ${region.regionLabel}`;
      for (const forbidden of FORBIDDEN_REAL_NAMES) {
        expect(combined).not.toContain(forbidden);
      }
    }
  });

  it('resolves Tianjin downtown and surrounding districts to playful aliases', () => {
    const downtown = findTianjinRegionAt(12867, 17335);
    expect(downtown).not.toBeNull();
    expect(downtown?.isUrbanCore).toBe(true);
    expect(downtown?.regionLabel).toBe('哏儿都主城');
    expect(downtown?.districtName).toBe('煎饼东湾');

    expect(findTianjinRegionAt(12867, 17350)?.districtName).toBe('煎饼东湾');
    expect(findTianjinRegionAt(12800, 17200)?.districtName).toBe('摩天轮湾');
    expect(findTianjinRegionAt(12534, 17032)?.districtName).toBe('飞虹桥区');
    expect(findTianjinRegionAt(11804, 15242)?.districtName).toBe('运河清湾');
    expect(findTianjinRegionAt(13518, 12219)?.districtName).toBe('聚宝坪区');
    expect(findTianjinRegionAt(14184, 9302)?.districtName).toBe('盘翠山谷');
    expect(findTianjinRegionAt(12336, 16585)?.districtName).toBe('星斗北区');
    expect(findTianjinRegionAt(14000, 16800)?.districtName).toBe('东鹂湖区');
    expect(findTianjinRegionAt(16500, 15600)?.districtName).toBe('稻香苇湾');
    expect(findTianjinRegionAt(11491, 17348)?.districtName).toBe('柳画西区');
  });

  it('does not match any Beijing landmark or Beijing SE enclave', () => {
    for (const lm of LANDMARKS) {
      expect(findTianjinRegionAt(lm.coord.x, lm.coord.y), lm.id).toBeNull();
    }
    for (const enclave of BEIJING_ENCLAVES) {
      expect(findTianjinRegionAt(enclave.coord.x, enclave.coord.y), enclave.id).toBeNull();
    }
  });

  it('keeps Tianjin downtown reachable inside playable bounds without wind turnback', () => {
    const soft = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
    const hard = MAP_CONSTANTS.HARD_WORLD_BOUNDS;
    const target = { x: 12867, y: 17335 };

    expect(target.x).toBeGreaterThanOrEqual(soft.minX);
    expect(target.x).toBeLessThanOrEqual(soft.maxX);
    expect(target.y).toBeGreaterThanOrEqual(soft.minY);
    expect(target.y).toBeLessThanOrEqual(soft.maxY);
    expect(17350).toBeLessThanOrEqual(soft.maxY);
    expect(soft.maxY).toBeLessThan(hard.maxY);
    expect(hard.maxY).toBeLessThan(MAP_CONSTANTS.COARSE_SIZE);

    const flight = createFlightState('swallow-kite', target, 0);
    const noon = WEATHER_META.noon;
    const weather = {
      phase: 'noon' as const,
      nextPhase: 'sunset' as const,
      blend: 0,
      windX: noon.windX,
      windY: noon.windY,
      gustStrength: noon.gustStrength,
      lightningFlash: 0,
      cycleLoop: 0,
    };
    const events = stepFlightPhysics(
      flight,
      { steer: 0, boost: false, climbEdge: false, diveEdge: false },
      weather,
      createEmptyModifiers(),
      1 / 60
    );
    expect(events.boundaryPush).toBe(false);
  });
});
