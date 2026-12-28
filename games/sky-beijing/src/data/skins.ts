import type { AircraftId, SkinId, SkinSpec } from '../types';
import { AIRCRAFT_BY_ID } from './aircraft';

/**
 * 24-skin visual, bespoke-art, VFX & stage-theme roster (3 skins × 8 aircraft):
 * - 8 handcrafted `-default` base skins (`common`)
 * - 8 bespoke Epic skins (`public/assets/sprites/skins/<id>.webp`)
 * - 8 bespoke Legendary skins with Overdrive VFX & audio signatures
 */
export const SKIN_ROSTER: readonly SkinSpec[] = [
  // 1. 沙燕风筝 (swallow-kite)
  {
    id: 'swallow-kite-default', aircraftId: 'swallow-kite',
    nameZh: '朱砂原彩', nameEn: 'Vermilion Classic', rarity: 'common', seriesZh: '非遗原色',
    spriteFile: 'swallow-kite.webp', primaryColor: '#C93B2B', accentColor: '#18C4B0', wingtipSpan: 4.6,
    livery: { finish: 'matte' },
    exhaust: { coreColor: '#FFEBA8', outerColor: '#E04632', sparkColor: '#18E0C0', trailColor: '#5AF0DC', style: 'ribbon_kite' },
    boostBurstPreset: 'jade', afterimageColor: '#E04632',
    stageTheme: { bgTop: '#1E2530', bgBottom: '#10151C', spotlightColor: 'rgba(201, 59, 43, 0.24)', ringColor: '#C93B2B', particleColor: '#5AF0DC' },
  },
  {
    id: 'swallow-kite-sakura', aircraftId: 'swallow-kite',
    nameZh: '落樱折扇', nameEn: 'Sakura Folding Fan', rarity: 'epic', seriesZh: '春日花见',
    spriteFile: 'skins/swallow-kite-sakura.webp', primaryColor: '#F472B6', accentColor: '#FFF0F5', wingtipSpan: 4.6,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FFF5FA', outerColor: '#F472B6', sparkColor: '#FF7EB6', trailColor: '#FBCFE8', style: 'ribbon_kite' },
    boostBurstPreset: 'feathers', afterimageColor: '#F472B6',
    vfx: {
      aura: 'petal_orbit', auraColor: '#F472B6', auraSecondaryColor: '#FFF0F5',
      trailStyle: 'sakura_ribbon', skillColor: '#FF7EB6', skillAccentColor: '#FFE4F1',
      burstColors: ['#FF7EB6', '#F472B6', '#FFF0F5'],
    },
    stageTheme: { bgTop: '#331A2B', bgBottom: '#160C14', spotlightColor: 'rgba(244, 114, 182, 0.32)', ringColor: '#F472B6', particleColor: '#FFE4F1' },
  },
  {
    id: 'swallow-kite-fenghuang', aircraftId: 'swallow-kite',
    nameZh: '霓裳凤鸣', nameEn: 'Celestial Phoenix', rarity: 'legendary', seriesZh: '山海神羽',
    spriteFile: 'skins/swallow-kite-fenghuang.webp', primaryColor: '#FF4D2E', accentColor: '#FFD166', wingtipSpan: 4.6,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FFF6D6', outerColor: '#FF4D2E', sparkColor: '#FFD166', trailColor: '#FF8A4C', style: 'spirit_feather' },
    boostBurstPreset: 'imperial', afterimageColor: '#FF5E2B', audioSignature: 'phoenix',
    vfx: {
      aura: 'sacred_halo_feathers', auraColor: '#FF4D2E', auraSecondaryColor: '#FFD166',
      overdrive: 'phoenix_wings_unfold', trailStyle: 'phoenix_flame_ribbon',
      skillColor: '#FF5E2B', skillAccentColor: '#FFD166', burstColors: ['#FF4D2E', '#FF9F1C', '#FFD166'],
    },
    stageTheme: { bgTop: '#3B1410', bgBottom: '#170806', spotlightColor: 'rgba(255, 77, 46, 0.36)', ringColor: '#FFD166', particleColor: '#FF8A4C' },
  },

  // 2. 红星双翼 (red-biplane)
  {
    id: 'red-biplane-default', aircraftId: 'red-biplane',
    nameZh: '赤焰双翼', nameEn: 'Crimson Biplane', rarity: 'common', seriesZh: '航空纪念',
    spriteFile: 'red-biplane.webp', primaryColor: '#B8292F', accentColor: '#F5C451', wingtipSpan: 4.6, hasPropBlur: true,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FFF0B8', outerColor: '#FF5A26', sparkColor: '#FFC947', trailColor: '#FFD08A', style: 'radial_flame' },
    boostBurstPreset: 'flame', afterimageColor: '#FF5A26',
    stageTheme: { bgTop: '#291A1C', bgBottom: '#130D0E', spotlightColor: 'rgba(184, 41, 47, 0.24)', ringColor: '#F5C451', particleColor: '#FFD08A' },
  },
  {
    id: 'red-biplane-diesel', aircraftId: 'red-biplane',
    nameZh: '赤铜蒸汽', nameEn: 'Copper Steam', rarity: 'epic', seriesZh: '机械纪元',
    spriteFile: 'skins/red-biplane-diesel.webp', primaryColor: '#C87A32', accentColor: '#38E8D8', wingtipSpan: 4.6, hasPropBlur: true,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FFF1D0', outerColor: '#FF8C32', sparkColor: '#38E8D8', trailColor: '#E5A96A', style: 'radial_flame' },
    boostBurstPreset: 'vermilion', afterimageColor: '#FF8C32',
    vfx: {
      aura: 'gear_sparks', auraColor: '#C87A32', auraSecondaryColor: '#38E8D8',
      trailStyle: 'steam_ember', skillColor: '#FF8C32', skillAccentColor: '#38E8D8',
      burstColors: ['#FF8C32', '#F5B82E', '#38E8D8'],
    },
    stageTheme: { bgTop: '#2E2014', bgBottom: '#130E09', spotlightColor: 'rgba(200, 122, 50, 0.32)', ringColor: '#C87A32', particleColor: '#38E8D8' },
  },
  {
    id: 'red-biplane-valkyrie', aircraftId: 'red-biplane',
    nameZh: '苍穹雷神', nameEn: 'Sky Thunder', rarity: 'legendary', seriesZh: '天罚战神',
    spriteFile: 'skins/red-biplane-valkyrie.webp', primaryColor: '#2563EB', accentColor: '#60F5FF', wingtipSpan: 4.6, hasPropBlur: true,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#E6FCFF', outerColor: '#38D8FF', sparkColor: '#F5C451', trailColor: '#60F5FF', style: 'maglev_arc' },
    boostBurstPreset: 'storm', afterimageColor: '#38D8FF', audioSignature: 'thunder',
    vfx: {
      aura: 'thunder_drums_orbit', auraColor: '#38D8FF', auraSecondaryColor: '#F5C451',
      overdrive: 'storm_valkyrie_charge', trailStyle: 'lightning_dual_arc',
      skillColor: '#38D8FF', skillAccentColor: '#60F5FF', burstColors: ['#2563EB', '#38D8FF', '#FDE047'],
    },
    stageTheme: { bgTop: '#102042', bgBottom: '#070E1F', spotlightColor: 'rgba(37, 99, 235, 0.36)', ringColor: '#60F5FF', particleColor: '#F5C451' },
  },

  // 3. 云鸽喷气 (pigeon-jet)
  {
    id: 'pigeon-jet-default', aircraftId: 'pigeon-jet',
    nameZh: '青空音爆', nameEn: 'Azure Mach', rarity: 'common', seriesZh: '蓝天卫士',
    spriteFile: 'pigeon-jet.webp', primaryColor: '#2B5EA7', accentColor: '#38E8D8', wingtipSpan: 4.6,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#F2FDFF', outerColor: '#38E8F5', sparkColor: '#FFE066', trailColor: '#66F0FF', style: 'mach_diamond' },
    boostBurstPreset: 'cyan', afterimageColor: '#38E8F5',
    stageTheme: { bgTop: '#15243A', bgBottom: '#0B121E', spotlightColor: 'rgba(43, 94, 167, 0.26)', ringColor: '#38E8D8', particleColor: '#66F0FF' },
  },
  {
    id: 'pigeon-jet-cyber', aircraftId: 'pigeon-jet',
    nameZh: '赛博幻鸽', nameEn: 'Cyber Phantom', rarity: 'epic', seriesZh: '霓虹摩天',
    spriteFile: 'skins/pigeon-jet-cyber.webp', primaryColor: '#A855F7', accentColor: '#22D3EE', wingtipSpan: 4.6,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FFF0FA', outerColor: '#FF3EA5', sparkColor: '#22D3EE', trailColor: '#C084FC', style: 'mach_diamond' },
    boostBurstPreset: 'storm', afterimageColor: '#FF3EA5',
    vfx: {
      aura: 'holo_grid_pulse', auraColor: '#FF3EA5', auraSecondaryColor: '#22D3EE',
      trailStyle: 'cyber_glitch_ribbon', skillColor: '#FF3EA5', skillAccentColor: '#22D3EE',
      burstColors: ['#A855F7', '#FF3EA5', '#22D3EE'],
    },
    stageTheme: { bgTop: '#24123D', bgBottom: '#0D0719', spotlightColor: 'rgba(168, 85, 247, 0.34)', ringColor: '#22D3EE', particleColor: '#FF3EA5' },
  },
  {
    id: 'pigeon-jet-starlight', aircraftId: 'pigeon-jet',
    nameZh: '星穹流光', nameEn: 'Astral Stream', rarity: 'legendary', seriesZh: '寰宇星辰',
    spriteFile: 'skins/pigeon-jet-starlight.webp', primaryColor: '#6366F1', accentColor: '#F5C451', wingtipSpan: 4.6,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FFFFFF', outerColor: '#818CF8', sparkColor: '#F5C451', trailColor: '#C7D2FE', style: 'maglev_arc' },
    boostBurstPreset: 'imperial', afterimageColor: '#818CF8', audioSignature: 'astral',
    vfx: {
      aura: 'astral_constellation', auraColor: '#818CF8', auraSecondaryColor: '#F5C451',
      overdrive: 'starlight_warp_wings', trailStyle: 'starlight_comet',
      skillColor: '#818CF8', skillAccentColor: '#F5C451', burstColors: ['#6366F1', '#A5B4FC', '#F5C451'],
    },
    stageTheme: { bgTop: '#161742', bgBottom: '#08091C', spotlightColor: 'rgba(99, 102, 241, 0.36)', ringColor: '#F5C451', particleColor: '#A5B4FC' },
  },

  // 4. 乘风仙鹤 (imperial-crane)
  {
    id: 'imperial-crane-default', aircraftId: 'imperial-crane',
    nameZh: '玉羽金翎', nameEn: 'Ivory & Gold', rarity: 'common', seriesZh: '云端祥瑞',
    spriteFile: 'imperial-crane.webp', primaryColor: '#FAF5E8', accentColor: '#E8A838', wingtipSpan: 4.6,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FFFDF0', outerColor: '#F5C451', sparkColor: '#5CF2D0', trailColor: '#FFE89E', style: 'spirit_feather' },
    boostBurstPreset: 'imperial', afterimageColor: '#F5C451',
    stageTheme: { bgTop: '#26231C', bgBottom: '#12100C', spotlightColor: 'rgba(232, 168, 56, 0.24)', ringColor: '#E8A838', particleColor: '#FFE89E' },
  },
  {
    id: 'imperial-crane-ink', aircraftId: 'imperial-crane',
    nameZh: '水墨丹青', nameEn: 'Sumi-e Crane', rarity: 'epic', seriesZh: '宣纸山河',
    spriteFile: 'skins/imperial-crane-ink.webp', primaryColor: '#1F2937', accentColor: '#E11D48', wingtipSpan: 4.6,
    livery: { finish: 'matte' },
    exhaust: { coreColor: '#F8FAFC', outerColor: '#374151', sparkColor: '#E11D48', trailColor: '#CBD5E1', style: 'spirit_feather' },
    boostBurstPreset: 'feathers', afterimageColor: '#EF4444',
    vfx: {
      aura: 'ink_brush_ring', auraColor: '#374151', auraSecondaryColor: '#E11D48',
      trailStyle: 'calligraphy_ink', skillColor: '#EF4444', skillAccentColor: '#F8FAFC',
      burstColors: ['#1F2937', '#EF4444', '#F5E6C8'],
    },
    stageTheme: { bgTop: '#22262E', bgBottom: '#0E1014', spotlightColor: 'rgba(225, 29, 72, 0.26)', ringColor: '#E11D48', particleColor: '#F5E6C8' },
  },
  {
    id: 'imperial-crane-celestial', aircraftId: 'imperial-crane',
    nameZh: '九天瑶池', nameEn: 'Jade Lotus', rarity: 'legendary', seriesZh: '蓬莱仙尊',
    spriteFile: 'skins/imperial-crane-celestial.webp', primaryColor: '#14B8A6', accentColor: '#FDE68A', wingtipSpan: 4.6,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#F0FDFA', outerColor: '#2DD4BF', sparkColor: '#FDE68A', trailColor: '#99F6E4', style: 'spirit_feather' },
    boostBurstPreset: 'jade', afterimageColor: '#2DD4BF', audioSignature: 'celestial',
    vfx: {
      aura: 'immortal_lotus_halo', auraColor: '#2DD4BF', auraSecondaryColor: '#FDE68A',
      overdrive: 'celestial_ribbons_ascend', trailStyle: 'jade_lotus_stream',
      skillColor: '#2DD4BF', skillAccentColor: '#FDE68A', burstColors: ['#14B8A6', '#5EEAD4', '#FDE68A'],
    },
    stageTheme: { bgTop: '#0E2E2D', bgBottom: '#061515', spotlightColor: 'rgba(20, 184, 166, 0.36)', ringColor: '#FDE68A', particleColor: '#5EEAD4' },
  },

  // 5. 玄玉蜻蜓 (dragonfly-heli)
  {
    id: 'dragonfly-heli-default', aircraftId: 'dragonfly-heli',
    nameZh: '玄玉蜻蜓', nameEn: 'Obsidian Jade', rarity: 'common', seriesZh: '墨玉玄甲',
    spriteFile: 'dragonfly-heli.webp', primaryColor: '#1E2A2B', accentColor: '#18E0C0', wingtipSpan: 4.4, hasRotorBlur: true,
    livery: { finish: 'matte' },
    exhaust: { coreColor: '#D8FFF8', outerColor: '#18E0C0', sparkColor: '#F5C451', trailColor: '#5AF0DC', style: 'rotor_wash' },
    boostBurstPreset: 'jade', afterimageColor: '#18E0C0',
    stageTheme: { bgTop: '#162426', bgBottom: '#0B1214', spotlightColor: 'rgba(24, 224, 192, 0.24)', ringColor: '#18E0C0', particleColor: '#5AF0DC' },
  },
  {
    id: 'dragonfly-heli-mecha', aircraftId: 'dragonfly-heli',
    nameZh: '机动白虎', nameEn: 'Mecha White Tiger', rarity: 'epic', seriesZh: '星际机甲',
    spriteFile: 'skins/dragonfly-heli-mecha.webp', primaryColor: '#E2E8F0', accentColor: '#F97316', wingtipSpan: 4.4, hasRotorBlur: true,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FFF7ED', outerColor: '#F97316', sparkColor: '#FDBA74', trailColor: '#FED7AA', style: 'rotor_wash' },
    boostBurstPreset: 'flame', afterimageColor: '#F97316',
    vfx: {
      aura: 'tactical_hud_ring', auraColor: '#F97316', auraSecondaryColor: '#E2E8F0',
      trailStyle: 'plasma_rotor_wake', skillColor: '#F97316', skillAccentColor: '#FDBA74',
      burstColors: ['#F97316', '#FDBA74', '#E2E8F0'],
    },
    stageTheme: { bgTop: '#242933', bgBottom: '#0E1117', spotlightColor: 'rgba(249, 115, 22, 0.32)', ringColor: '#F97316', particleColor: '#E2E8F0' },
  },
  {
    id: 'dragonfly-heli-qinglong', aircraftId: 'dragonfly-heli',
    nameZh: '苍龙破浪', nameEn: 'Azure Dragon', rarity: 'legendary', seriesZh: '四象神兽',
    spriteFile: 'skins/dragonfly-heli-qinglong.webp', primaryColor: '#059669', accentColor: '#F5C451', wingtipSpan: 4.4, hasRotorBlur: true,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#ECFDF5', outerColor: '#10B981', sparkColor: '#F5C451', trailColor: '#6EE7B7', style: 'rotor_wash' },
    boostBurstPreset: 'jade', afterimageColor: '#10B981', audioSignature: 'dragon',
    vfx: {
      aura: 'dragon_water_rings', auraColor: '#10B981', auraSecondaryColor: '#F5C451',
      overdrive: 'azure_dragon_surge', trailStyle: 'dragon_mist_ribbon',
      skillColor: '#10B981', skillAccentColor: '#F5C451', burstColors: ['#059669', '#34D399', '#F5C451'],
    },
    stageTheme: { bgTop: '#0B2E24', bgBottom: '#051510', spotlightColor: 'rgba(5, 150, 105, 0.36)', ringColor: '#F5C451', particleColor: '#34D399' },
  },

  // 6. 磁浮飞梭 (maglev-dart)
  {
    id: 'maglev-dart-default', aircraftId: 'maglev-dart',
    nameZh: '磁轨钴蓝', nameEn: 'Cobalt Rail', rarity: 'common', seriesZh: '磁浮原型',
    spriteFile: 'maglev-dart.webp', primaryColor: '#1E4E8C', accentColor: '#38E8F5', wingtipSpan: 4.3,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#F2FDFF', outerColor: '#38E8F5', sparkColor: '#7AE8FF', trailColor: '#66F0FF', style: 'maglev_arc' },
    boostBurstPreset: 'cyan', afterimageColor: '#38E8F5',
    stageTheme: { bgTop: '#132238', bgBottom: '#09101C', spotlightColor: 'rgba(56, 232, 245, 0.24)', ringColor: '#38E8F5', particleColor: '#7AE8FF' },
  },
  {
    id: 'maglev-dart-crimson', aircraftId: 'maglev-dart',
    nameZh: '绯红疾风', nameEn: 'Crimson Formula', rarity: 'epic', seriesZh: '极速方程式',
    spriteFile: 'skins/maglev-dart-crimson.webp', primaryColor: '#DC2626', accentColor: '#FACC15', wingtipSpan: 4.3,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FEF9C3', outerColor: '#EF4444', sparkColor: '#FACC15', trailColor: '#FCA5A5', style: 'mach_diamond' },
    boostBurstPreset: 'vermilion', afterimageColor: '#EF4444',
    vfx: {
      aura: 'racing_slipstream', auraColor: '#EF4444', auraSecondaryColor: '#FACC15',
      trailStyle: 'crimson_plasma_rail', skillColor: '#EF4444', skillAccentColor: '#FACC15',
      burstColors: ['#DC2626', '#EF4444', '#FACC15'],
    },
    stageTheme: { bgTop: '#331214', bgBottom: '#140708', spotlightColor: 'rgba(220, 38, 38, 0.34)', ringColor: '#FACC15', particleColor: '#FCA5A5' },
  },
  {
    id: 'maglev-dart-quantum', aircraftId: 'maglev-dart',
    nameZh: '量子剑仙', nameEn: 'Quantum Sword', rarity: 'legendary', seriesZh: '赛博仙侠',
    spriteFile: 'skins/maglev-dart-quantum.webp', primaryColor: '#06B6D4', accentColor: '#A855F7', wingtipSpan: 4.3,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#ECFEFF', outerColor: '#22D3EE', sparkColor: '#C084FC', trailColor: '#67E8F9', style: 'maglev_arc' },
    boostBurstPreset: 'storm', afterimageColor: '#22D3EE', audioSignature: 'sword',
    vfx: {
      aura: 'flying_sword_array', auraColor: '#22D3EE', auraSecondaryColor: '#A855F7',
      overdrive: 'sword_formation_unleash', trailStyle: 'sword_qi_stream',
      skillColor: '#22D3EE', skillAccentColor: '#C084FC', burstColors: ['#06B6D4', '#22D3EE', '#A855F7'],
    },
    stageTheme: { bgTop: '#0E2438', bgBottom: '#080C1C', spotlightColor: 'rgba(6, 182, 212, 0.36)', ringColor: '#22D3EE', particleColor: '#C084FC' },
  },

  // 7. 神机火龙 (rocket-pulse)
  {
    id: 'rocket-pulse-default', aircraftId: 'rocket-pulse',
    nameZh: '神机朱焰', nameEn: 'Shenji Vermilion', rarity: 'common', seriesZh: '火龙神机',
    spriteFile: 'rocket-pulse.webp', primaryColor: '#C83228', accentColor: '#FFB838', wingtipSpan: 4.1,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FFF8D6', outerColor: '#FF5A26', sparkColor: '#FFCA45', trailColor: '#FF9454', style: 'rocket_pulse' },
    boostBurstPreset: 'flame', afterimageColor: '#FF5A26',
    stageTheme: { bgTop: '#2E1714', bgBottom: '#140A08', spotlightColor: 'rgba(200, 50, 40, 0.26)', ringColor: '#FFB838', particleColor: '#FF9454' },
  },
  {
    id: 'rocket-pulse-sun', aircraftId: 'rocket-pulse',
    nameZh: '东皇太一', nameEn: 'Solar Sovereign', rarity: 'epic', seriesZh: '洪荒帝尊',
    spriteFile: 'skins/rocket-pulse-sun.webp', primaryColor: '#EA580C', accentColor: '#FDE047', wingtipSpan: 4.1,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FEFCE8', outerColor: '#F97316', sparkColor: '#FDE047', trailColor: '#FDBA74', style: 'rocket_pulse' },
    boostBurstPreset: 'imperial', afterimageColor: '#F97316',
    vfx: {
      aura: 'solar_corona_halo', auraColor: '#F97316', auraSecondaryColor: '#FDE047',
      trailStyle: 'solar_flare_wake',
      skillColor: '#F97316', skillAccentColor: '#FDE047', burstColors: ['#EA580C', '#F97316', '#FDE047'],
    },
    stageTheme: { bgTop: '#3B1B0A', bgBottom: '#170904', spotlightColor: 'rgba(234, 88, 12, 0.36)', ringColor: '#FDE047', particleColor: '#FDBA74' },
  },
  {
    id: 'rocket-pulse-apex', aircraftId: 'rocket-pulse',
    nameZh: '玄影天穹', nameEn: 'Shadow Apex', rarity: 'legendary', seriesZh: '空天隐刃',
    spriteFile: 'skins/rocket-pulse-apex.webp', primaryColor: '#38BDF8', accentColor: '#F5C451', wingtipSpan: 4.5,
    livery: { finish: 'metallic' },
    exhaust: { coreColor: '#F0F9FF', outerColor: '#38BDF8', sparkColor: '#F5C451', trailColor: '#7DD3FC', style: 'rocket_pulse' },
    boostBurstPreset: 'storm', afterimageColor: '#38BDF8', audioSignature: 'apex_sonic',
    vfx: {
      aura: 'apex_stealth_telemetry', auraColor: '#38BDF8', auraSecondaryColor: '#F5C451',
      overdrive: 'apex_mach_cone', trailStyle: 'apex_mach_diamond_wake',
      skillColor: '#38BDF8', skillAccentColor: '#F5C451', burstColors: ['#38BDF8', '#7DD3FC', '#F5C451'],
    },
    stageTheme: { bgTop: '#0B1628', bgBottom: '#040812', spotlightColor: '#38BDF8', ringColor: '#F5C451', particleColor: '#BAE6FD' },
  },

  // 8. 墨家机关鹏 (mech-ornithopter)
  {
    id: 'mech-ornithopter-default', aircraftId: 'mech-ornithopter',
    nameZh: '青铜墨鹏', nameEn: 'Mohist Bronze', rarity: 'common', seriesZh: '墨家机关',
    spriteFile: 'mech-ornithopter.webp', primaryColor: '#9E7338', accentColor: '#24D8B8', wingtipSpan: 5.0, hasFlapWings: true,
    livery: { finish: 'matte' },
    exhaust: { coreColor: '#FFF4C8', outerColor: '#E8A838', sparkColor: '#24D8B8', trailColor: '#F2C96B', style: 'clockwork_wing' },
    boostBurstPreset: 'gold', afterimageColor: '#E8A838',
    stageTheme: { bgTop: '#262015', bgBottom: '#110E09', spotlightColor: 'rgba(158, 115, 56, 0.26)', ringColor: '#E8A838', particleColor: '#24D8B8' },
  },
  {
    id: 'mech-ornithopter-porcelain', aircraftId: 'mech-ornithopter',
    nameZh: '青花瓷鹏', nameEn: 'Blue Porcelain', rarity: 'epic', seriesZh: '青花瓷窑',
    spriteFile: 'skins/mech-ornithopter-porcelain.webp', primaryColor: '#1D4ED8', accentColor: '#F8FAFC', wingtipSpan: 5.0, hasFlapWings: true,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#F8FAFC', outerColor: '#2563EB', sparkColor: '#93C5FD', trailColor: '#DBEAFE', style: 'clockwork_wing' },
    boostBurstPreset: 'cyan', afterimageColor: '#2563EB',
    vfx: {
      aura: 'porcelain_cloud_ring', auraColor: '#2563EB', auraSecondaryColor: '#F8FAFC',
      trailStyle: 'cobalt_silk_feather', skillColor: '#2563EB', skillAccentColor: '#DBEAFE',
      burstColors: ['#1D4ED8', '#60A5FA', '#F8FAFC'],
    },
    stageTheme: { bgTop: '#132447', bgBottom: '#081020', spotlightColor: 'rgba(29, 78, 216, 0.34)', ringColor: '#93C5FD', particleColor: '#F8FAFC' },
  },
  {
    id: 'mech-ornithopter-galaxy', aircraftId: 'mech-ornithopter',
    nameZh: '浑天星鹏', nameEn: 'Armillary Star-Roc', rarity: 'legendary', seriesZh: '太虚星象',
    spriteFile: 'skins/mech-ornithopter-galaxy.webp', primaryColor: '#7C3AED', accentColor: '#F5C451', wingtipSpan: 5.0, hasFlapWings: true,
    livery: { finish: 'gloss' },
    exhaust: { coreColor: '#FFFDF0', outerColor: '#A855F7', sparkColor: '#F5C451', trailColor: '#DDD6FE', style: 'spirit_feather' },
    boostBurstPreset: 'imperial', afterimageColor: '#A855F7', audioSignature: 'armillary',
    vfx: {
      aura: 'armillary_orrery', auraColor: '#A855F7', auraSecondaryColor: '#F5C451',
      overdrive: 'cosmic_roc_wings', trailStyle: 'nebula_feather_stream',
      skillColor: '#A855F7', skillAccentColor: '#F5C451', burstColors: ['#7C3AED', '#A855F7', '#F5C451'],
    },
    stageTheme: { bgTop: '#2D1A58', bgBottom: '#120A28', spotlightColor: '#A855F7', ringColor: '#F5C451', particleColor: '#E9D5FF' },
  },
];

export const SKIN_BY_ID: Record<SkinId, SkinSpec> = Object.fromEntries(
  SKIN_ROSTER.map((s) => [s.id, s])
);

export function getSkinsForAircraft(aircraftId: AircraftId): SkinSpec[] {
  return SKIN_ROSTER.filter(
    (s) => s.aircraftId === aircraftId || s.aircraftId === 'universal'
  );
}

/** Resolves a valid SkinSpec for an aircraft, falling back to its default skin. */
export function resolveSkin(aircraftId: AircraftId, skinId?: SkinId | null): SkinSpec {
  if (skinId) {
    const candidate = SKIN_BY_ID[skinId];
    if (candidate && (candidate.aircraftId === aircraftId || candidate.aircraftId === 'universal')) {
      return candidate;
    }
  }
  const craft = AIRCRAFT_BY_ID[aircraftId];
  if (craft && SKIN_BY_ID[craft.defaultSkinId]) {
    return SKIN_BY_ID[craft.defaultSkinId];
  }
  return SKIN_ROSTER[0];
}
