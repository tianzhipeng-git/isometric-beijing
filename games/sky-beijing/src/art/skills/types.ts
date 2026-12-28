/**
 * Shared types & skin-motif resolver for Sky Beijing active skill VFX.
 * Keeps assault/field skill renderers decoupled from skin data tables while
 * letting every Epic & Legendary skin tint and accent its active skill.
 */

export type SkillSkinMotif =
  | 'default'
  | 'sakura'
  | 'phoenix'
  | 'steam'
  | 'thunder'
  | 'cyber'
  | 'astral'
  | 'ink'
  | 'lotus'
  | 'mecha'
  | 'dragon'
  | 'crimson'
  | 'sword'
  | 'frost'
  | 'solar'
  | 'stealth'
  | 'porcelain'
  | 'armillary';

export interface SkillVfxTheme {
  /** Primary skill hue (saturated). */
  color?: string;
  /** Secondary accent hue (highlights / outer rings). */
  accentColor?: string;
  /** High-luminance core color for contrast over dark skies & Epic/Legendary skins. */
  coreColor?: string;
  /** Optional 3-stop palette from `SkinVfxSpec.burstColors`. */
  burstColors?: readonly [string, string, string];
  /** Skin visual motif driving subtle themed accents (petals, arcs, crystals, etc.). */
  motif?: SkillSkinMotif;
  /** True when equipped skin is Epic or Legendary (enables extra contrast separation). */
  isEpicOrLegendary?: boolean;
}

/**
 * Under-craft skill VFX renderer signature.
 * `progress01` is elapsed progress in `[0, 1]` (`0` at activation ignition, `1` at skill end).
 */
export type SkillUnderDrawer = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  time: number,
  theme?: SkillVfxTheme,
  progress01?: number
) => void;

/**
 * Over-craft skill VFX renderer signature.
 * `rot` rotates local `-Y` to aircraft nose heading.
 * `progress01` is elapsed progress in `[0, 1]` (`0` at activation ignition, `1` at skill end).
 */
export type SkillOverDrawer = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rot: number,
  s: number,
  time: number,
  theme?: SkillVfxTheme,
  progress01?: number
) => void;

const AURA_TO_MOTIF: Record<string, SkillSkinMotif> = {
  petal_orbit: 'sakura',
  sacred_halo_feathers: 'phoenix',
  gear_sparks: 'steam',
  thunder_drums_orbit: 'thunder',
  holo_grid_pulse: 'cyber',
  astral_constellation: 'astral',
  ink_brush_ring: 'ink',
  immortal_lotus_halo: 'lotus',
  tactical_hud_ring: 'mecha',
  dragon_water_rings: 'dragon',
  racing_slipstream: 'crimson',
  flying_sword_array: 'sword',
  solar_corona_halo: 'solar',
  apex_stealth_telemetry: 'stealth',
  porcelain_cloud_ring: 'porcelain',
  armillary_orrery: 'armillary',
};

/** Maps a `SkinAuraPreset` name to its corresponding `SkillSkinMotif`. */
export function resolveSkillMotif(aura?: string): SkillSkinMotif {
  if (!aura) return 'default';
  return AURA_TO_MOTIF[aura] ?? 'default';
}
