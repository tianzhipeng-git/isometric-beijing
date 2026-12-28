import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXHAUST_RENDERERS } from '../../art/aircraftExhaust';
import { isBespokeSkinSprite } from '../../art/skinBaker';
import { AUDIO_BED_PRESETS, resolveAudioBedSpec } from '../../audio/flightBed';
import { AIRCRAFT_BY_ID, AIRCRAFT_ROSTER, ALL_AIRCRAFT_IDS } from '../../data/aircraft';
import { SKIN_ROSTER, getSkinsForAircraft, resolveSkin } from '../../data/skins';
import { FLIGHT_MODEL_META, RARITY_META } from '../../types';
import { buildFlightMechanicHud } from '../flightModels';
import { DEFAULT_FLIGHT_RULES } from '../modes/types';
import { aggregateModifiers, createFlightState, swapFlightAircraft } from '../physics';
import { createDefaultProgress, loadProgress, saveProgress } from '../storage';
import { getActiveSkillSpec, getSkillSpec, SKILL_REGISTRY } from './registry';

const PUBLIC_ASSETS_DIR = resolve(process.cwd(), 'public/assets');

describe('Composable 8-Aircraft, 24-Skin/VFX, AudioBed, and Skill Registry', () => {
  it('defines all 8 aircraft across 5 flight models with valid audio beds and default skins', () => {
    expect(AIRCRAFT_ROSTER).toHaveLength(8);
    expect(ALL_AIRCRAFT_IDS).toEqual([
      'swallow-kite',
      'red-biplane',
      'pigeon-jet',
      'imperial-crane',
      'dragonfly-heli',
      'maglev-dart',
      'rocket-pulse',
      'mech-ornithopter',
    ]);

    expect(AIRCRAFT_BY_ID['swallow-kite'].flightModel).toBe('fixed_wing');
    expect(AIRCRAFT_BY_ID['red-biplane'].flightModel).toBe('fixed_wing');
    expect(AIRCRAFT_BY_ID['pigeon-jet'].flightModel).toBe('fixed_wing');
    expect(AIRCRAFT_BY_ID['imperial-crane'].flightModel).toBe('fixed_wing');
    expect(AIRCRAFT_BY_ID['dragonfly-heli'].flightModel).toBe('vtol');
    expect(AIRCRAFT_BY_ID['maglev-dart'].flightModel).toBe('drift_slingshot');
    expect(AIRCRAFT_BY_ID['rocket-pulse'].flightModel).toBe('pulse_ballistic');
    expect(AIRCRAFT_BY_ID['mech-ornithopter'].flightModel).toBe('ornithopter');

    expect(AIRCRAFT_BY_ID['rocket-pulse'].handling.innateStratosphere).toBe(true);
    expect(AIRCRAFT_BY_ID['mech-ornithopter'].handling.innateUltraLow).toBe(true);

    const distinctModels = new Set(AIRCRAFT_ROSTER.map((c) => c.flightModel));
    expect(distinctModels.size).toBe(5);
    for (const model of distinctModels) {
      expect(FLIGHT_MODEL_META[model]).toBeDefined();
    }

    for (const craft of AIRCRAFT_ROSTER) {
      const defSkin = resolveSkin(craft.id);
      expect(defSkin.id).toBe(craft.defaultSkinId);
      expect(EXHAUST_RENDERERS[defSkin.exhaust.style]).toBeTypeOf('function');
      expect(resolveAudioBedSpec(craft.audioProfileId)).toBe(AUDIO_BED_PRESETS[craft.audioProfileId]);
      expect(resolveAudioBedSpec(craft.id)).toBe(AUDIO_BED_PRESETS[craft.audioProfileId]);
    }
  });

  it('defines 24 distinct skins (3 per aircraft) with bespoke Epic/Legendary art, VFX, stage themes, and WebP assets on disk', () => {
    expect(SKIN_ROSTER).toHaveLength(24);
    expect(new Set(SKIN_ROSTER.map((s) => s.id)).size).toBe(24);

    for (const craft of AIRCRAFT_ROSTER) {
      const skins = getSkinsForAircraft(craft.id);
      expect(skins.length, `${craft.id} should have >= 3 skins`).toBeGreaterThanOrEqual(3);
      expect(new Set(skins.map((s) => s.nameZh)).size).toBe(skins.length);
      expect(new Set(skins.map((s) => `${s.primaryColor}|${s.accentColor}`)).size).toBe(skins.length);

      for (const skin of skins) {
        expect(RARITY_META[skin.rarity]).toBeDefined();
        expect(skin.seriesZh.length).toBeGreaterThan(0);
        expect(EXHAUST_RENDERERS[skin.exhaust.style]).toBeTypeOf('function');
        const spritePath = resolve(PUBLIC_ASSETS_DIR, 'sprites', skin.spriteFile);
        expect(existsSync(spritePath), `Missing sprite WebP: ${spritePath}`).toBe(true);

        if (skin.id === craft.defaultSkinId) {
          expect(skin.rarity).toBe('common');
        } else {
          expect(
            isBespokeSkinSprite(skin.spriteFile),
            `Variant skin ${skin.id} must use a bespoke sprite under skins/`
          ).toBe(true);
          expect(skin.vfx, `Variant skin ${skin.id} must define vfx`).toBeDefined();
          expect(skin.vfx?.aura).not.toBe('none');
          expect(skin.vfx?.trailStyle).not.toBe('standard');
          expect(skin.stageTheme, `Variant skin ${skin.id} must define stageTheme`).toBeDefined();
          expect(skin.livery?.hueShiftDeg).toBeUndefined();
          expect(skin.livery?.tintColor).toBeUndefined();
          if (skin.rarity === 'legendary') {
            expect(skin.vfx?.overdrive, `Legendary skin ${skin.id} must define overdrive`).toBeTruthy();
            expect(skin.vfx?.overdrive).not.toBe('none');
            expect(skin.audioSignature, `Legendary skin ${skin.id} must define audioSignature`).toBeTruthy();
          }
        }
        if (craft.id === 'dragonfly-heli') expect(skin.hasRotorBlur).toBe(true);
        if (craft.id === 'mech-ornithopter') expect(skin.hasFlapWings).toBe(true);
      }
    }

    const fenghuang = resolveSkin('swallow-kite', 'swallow-kite-fenghuang');
    expect(fenghuang.id).toBe('swallow-kite-fenghuang');
    expect(fenghuang.exhaust.style).toBe('spirit_feather');
    expect(fenghuang.audioSignature).toBe('phoenix');

    // Mismatched skin for another craft falls back cleanly to target craft's default skin
    const fallback = resolveSkin('dragonfly-heli', 'maglev-dart-crimson');
    expect(fallback.id).toBe('dragonfly-heli-default');
    expect(fallback.hasRotorBlur).toBe(true);
  });

  it('propagates skinId & flightModel through FlightState creation, hot-swap, mechanic HUD, and persistence', () => {
    const flight = createFlightState(
      'dragonfly-heli', undefined, -Math.PI * 0.5, DEFAULT_FLIGHT_RULES, 'dragonfly-heli-qinglong'
    );
    expect(flight.skinId).toBe('dragonfly-heli-qinglong');
    expect(flight.flightModel).toBe('vtol');
    expect(buildFlightMechanicHud(flight)).toBeDefined();

    swapFlightAircraft(flight, 'maglev-dart', aggregateModifiers('maglev-dart', new Map()), 'maglev-dart-crimson');
    expect(flight.aircraftId).toBe('maglev-dart');
    expect(flight.flightModel).toBe('drift_slingshot');
    expect(flight.skinId).toBe('maglev-dart-crimson');
    expect(buildFlightMechanicHud(flight)?.maxStages).toBe(3);

    swapFlightAircraft(flight, 'rocket-pulse', aggregateModifiers('rocket-pulse', new Map()));
    expect(flight.flightModel).toBe('pulse_ballistic');
    expect(buildFlightMechanicHud(flight)?.maxStages).toBe(2);

    swapFlightAircraft(flight, 'mech-ornithopter', aggregateModifiers('mech-ornithopter', new Map()));
    expect(flight.flightModel).toBe('ornithopter');
    const ornHud = buildFlightMechanicHud(flight);
    expect(ornHud?.maxStages).toBe(3);
    expect(ornHud?.stage).toBe(3);

    swapFlightAircraft(flight, 'swallow-kite', aggregateModifiers('swallow-kite', new Map()), 'swallow-kite-fenghuang');
    expect(flight.flightModel).toBe('fixed_wing');
    expect(buildFlightMechanicHud(flight)).toBeUndefined();

    const progress = createDefaultProgress();
    progress.economy.unlockedSkins.push('swallow-kite-sakura', 'dragonfly-heli-qinglong');
    progress.selectedSkins['swallow-kite'] = 'swallow-kite-sakura';
    progress.selectedSkins['dragonfly-heli'] = 'dragonfly-heli-qinglong';
    progress.selectedSkins['red-biplane'] = 'swallow-kite-sakura'; // invalid for red-biplane
    progress.selectedSkins['pigeon-jet'] = 'pigeon-jet-cyber'; // locked skin should be stripped
    saveProgress(progress);
    const reloaded = loadProgress();
    expect(reloaded.selectedSkins['swallow-kite']).toBe('swallow-kite-sakura');
    expect(reloaded.selectedSkins['dragonfly-heli']).toBe('dragonfly-heli-qinglong');
    expect(reloaded.selectedSkins['red-biplane']).toBeUndefined();
    expect(reloaded.selectedSkins['pigeon-jet']).toBeUndefined();
  });

  it('exposes declarative SkillSpec capabilities and WebP icons for all 8 aircraft skills', () => {
    expect(Object.keys(SKILL_REGISTRY)).toHaveLength(8);
    for (const id of ALL_AIRCRAFT_IDS) {
      const craft = AIRCRAFT_BY_ID[id];
      const spec = getSkillSpec(craft.skillId);
      expect(spec.id).toBe(craft.skillId);
      expect(spec.sfxId).toBeTruthy();
      expect(spec.rimColor).toBeTruthy();
      expect(Boolean(spec.drawUnder || spec.drawOver)).toBe(true);
      const iconPath = resolve(PUBLIC_ASSETS_DIR, 'icons/skills', `${craft.skillId}.webp`);
      expect(existsSync(iconPath), `Missing skill icon WebP: ${iconPath}`).toBe(true);
    }

    expect(SKILL_REGISTRY.barrel_ram.autoDeliverOnContact).toBe(true);
    expect(SKILL_REGISTRY.barrel_ram.hazardImmune).toBe(true);
    expect(SKILL_REGISTRY.celestial_phase.timeScale).toBeLessThan(1);
    expect(SKILL_REGISTRY.celestial_phase.chainZap?.includeStormCell).toBe(true);
    expect(SKILL_REGISTRY.mach_burst.isMachVisual).toBe(true);
    expect(SKILL_REGISTRY.rotor_pulse.autoDeliverOnContact).toBe(true);
    expect(SKILL_REGISTRY.rotor_pulse.hazardImmune).toBe(true);
    expect(SKILL_REGISTRY.rail_warp.hazardImmune).toBe(true);
    expect(SKILL_REGISTRY.solar_nova.hazardImmune).toBe(true);
    expect(SKILL_REGISTRY.chrono_talon.timeScale).toBeCloseTo(0.38, 2);

    const idleFlight = createFlightState('red-biplane');
    expect(getActiveSkillSpec(idleFlight)).toBeNull();
  });
});
