/**
 * Registry for bespoke multi-layer 2.5D animated skin rigs.
 * Keeps `aircraftRenderer`, `SkinShowcaseCanvas`, and `imageSprites` completely
 * skin-agnostic: adding a new layered 2.5D skin only requires registering it here.
 */

import type { SkinId } from '../types';
import {
  drawArmillaryRocRig,
  preloadArmillaryRocLayers,
  setArmillaryRocReadyListener,
} from './armillaryRocRig';
import {
  drawStealthApexRig,
  preloadStealthApexLayers,
  setStealthApexReadyListener,
} from './stealthApexRig';

export interface SkinRigRenderParams {
  time: number;
  overdrive?: number;
  bank?: number;
  /** Optional in-flight single-stroke progress in [0, 1] (0 = gliding). */
  strokeProgress?: number;
}

export interface CustomSkinRig {
  preload: () => Promise<void>;
  setReadyListener: (cb: () => void) => void;
  draw: (ctx: CanvasRenderingContext2D, drawSize: number, params: SkinRigRenderParams) => boolean;
  /** True when the rig articulates wingbeats internally (skips whole-sprite flap squash). */
  handlesWingFlap?: boolean;
}

const SKIN_RIG_REGISTRY: Partial<Record<SkinId, CustomSkinRig>> = {
  'mech-ornithopter-galaxy': {
    preload: preloadArmillaryRocLayers,
    setReadyListener: setArmillaryRocReadyListener,
    draw: drawArmillaryRocRig,
    handlesWingFlap: true,
  },
  'rocket-pulse-apex': {
    preload: preloadStealthApexLayers,
    setReadyListener: setStealthApexReadyListener,
    draw: drawStealthApexRig,
  },
};

export function skinRigHandlesWingFlap(skinId: SkinId): boolean {
  return Boolean(SKIN_RIG_REGISTRY[skinId]?.handlesWingFlap);
}

/**
 * Draws the registered 2.5D layered rig for `skinId` if present and loaded.
 * Returns `false` for standard sprite skins or while layered assets are still decoding.
 */
export function drawCustomSkinRig(
  ctx: CanvasRenderingContext2D,
  skinId: SkinId,
  drawSize: number,
  params: SkinRigRenderParams
): boolean {
  const rig = SKIN_RIG_REGISTRY[skinId];
  return rig ? rig.draw(ctx, drawSize, params) : false;
}

export function preloadCustomSkinRig(skinId: SkinId): Promise<void> {
  const rig = SKIN_RIG_REGISTRY[skinId];
  return rig ? rig.preload() : Promise.resolve();
}

export function preloadAllCustomSkinRigs(): Promise<void> {
  const rigs = Object.values(SKIN_RIG_REGISTRY).filter((r): r is CustomSkinRig => Boolean(r));
  return Promise.all(rigs.map((r) => r.preload())).then(() => undefined);
}

export function setCustomSkinRigReadyListener(cb: () => void): void {
  for (const rig of Object.values(SKIN_RIG_REGISTRY)) {
    rig?.setReadyListener(cb);
  }
}
