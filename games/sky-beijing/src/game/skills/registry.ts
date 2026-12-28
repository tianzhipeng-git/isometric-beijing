/**
 * Unified Active Skill Registry for Cloud Wings.
 * Consolidates skill metadata, declarative physics/collision/mode capabilities,
 * and minimal visual/activation hooks in one place so adding a new skill never
 * requires scattering `if (skillId === ...)` across 9 files.
 */

import {
  drawBarrelRamOver,
  drawBarrelRamUnder,
  drawCelestialPhaseOver,
  drawCelestialPhaseUnder,
  drawChronoTalonOver,
  drawChronoTalonUnder,
  drawGaleSnapOver,
  drawGaleSnapUnder,
  drawMachBurstOver,
  drawMachBurstUnder,
  drawRailWarpOver,
  drawRailWarpUnder,
  drawRotorPulseOver,
  drawRotorPulseUnder,
  drawSolarNovaOver,
  drawSolarNovaUnder,
  type SkillVfxTheme,
} from '../../art/aircraftExhaust';
import type { VfxSystem } from '../../art/vfx';
import { MAP_CONSTANTS, type ActiveSkillDef, type ActiveSkillId, type AircraftDef } from '../../types';
import type { FlightState } from '../physics';

export interface SkillChainZapSpec {
  radius: number;
  cooldownSec: number;
  points: number;
  color: string;
  includeStormCell?: boolean;
}

export interface SkillHazardShatterSpec {
  mode: 'radial_types' | 'forward_cone' | 'ram';
  radius: number;
  types?: readonly string[];
  points: number;
  clockDelta?: number;
  addsCombo?: boolean;
  triggerStunt?: boolean;
  labelZh: string;
  color: string;
  hitstopSec?: number;
  trauma?: number;
  intensity?: number;
}

export interface SkillSpec extends ActiveSkillDef {
  // Declarative physics capabilities
  timeScale: number;
  turnMult: number;
  autoBoost: boolean;
  speedFloorCruiseMult?: number;
  speedFloorBoostMult?: number;
  gripRateOverride?: number;
  windImmune: boolean;
  hazardImmune: boolean;
  /** Allows instant precision delivery / vault claim on contact regardless of altitude. */
  autoDeliverOnContact: boolean;

  // Declarative collision / aura capabilities
  magnetRadius?: number;
  magnetTetherColor?: string;
  sonicAfterimage?: boolean;
  chainZap?: SkillChainZapSpec;
  hazardShatter?: SkillHazardShatterSpec;

  // Declarative VFX / camera / render capabilities
  rimColor: string;
  isMachVisual?: boolean;
  exhaustThrottle?: number;
  exhaustFiery?: boolean;
  cameraTrauma: number;
  cameraZoomPunch: number;
  barrelSpinVisual?: boolean;
  phaseAlphaVisual?: boolean;

  // Minimal optional hooks for bespoke activation & visuals
  onActivate?: (state: FlightState, craft: AircraftDef, power: number) => void;
  onTriggerVfx?: (vfx: VfxSystem, x: number, y: number, radius: number, theme?: SkillVfxTheme) => void;
  drawUnder?: (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    scale: number,
    time: number,
    theme?: SkillVfxTheme,
    progress01?: number
  ) => void;
  drawOver?: (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rot: number,
    scale: number,
    time: number,
    theme?: SkillVfxTheme,
    progress01?: number
  ) => void;
}

export const SKILL_REGISTRY: Record<ActiveSkillId, SkillSpec> = {
  gale_snap: {
    id: 'gale_snap',
    nameZh: '疾风旋涡',
    nameEn: 'Gale Snap',
    shortDescZh: '瞬时折向疾冲并卷起玉风旋涡，强吸风环灯笼并吹飞风筝鸽群',
    shortDescEn: 'Instant directional snap-dash with a jade vortex pulling collectibles & deflecting kites.',
    detailZh: '立刻向前疾冲并展开大范围旋风：将周围风环、气流币与金灯笼吸入机身，同时弹飞风筝与鸽群并回复 +30 气流槽。',
    detailEn: 'Snaps forward in a wind burst, vacuuming nearby rings & lanterns while deflecting kites/flocks and refilling +30 boost.',
    tacticalTagZh: '瞬移吸环 · 控场清障',
    cooldownSec: 7.5,
    durationSec: 1.5,
    comboRefundSec: 1.0,
    color: '#18C4B0',
    accentColor: '#A8FFF4',
    sfxId: 'skill_gale',
    timeScale: 1.0,
    turnMult: 1.0,
    autoBoost: false,
    speedFloorBoostMult: 1.18,
    gripRateOverride: 22,
    windImmune: false,
    hazardImmune: false,
    autoDeliverOnContact: false,
    magnetRadius: 175,
    magnetTetherColor: '#18C4B0',
    hazardShatter: {
      mode: 'radial_types',
      radius: 135,
      types: ['kite', 'pigeon_flock'],
      points: 220,
      labelZh: '+220 旋风吹散',
      color: '#18C4B0',
      intensity: 0.85,
    },
    rimColor: '#18C4B0',
    cameraTrauma: 0.28,
    cameraZoomPunch: -0.07,
    onActivate(state, craft, power) {
      const dashSpeed = Math.max(
        state.speed * 1.48,
        craft.handling.stats.boostSpeed * 1.24 * Math.sqrt(power)
      );
      state.speed = dashSpeed;
      state.vx = Math.cos(state.heading) * dashSpeed;
      state.vy = Math.sin(state.heading) * dashSpeed;
      state.boost = Math.min(state.boostMax, state.boost + 30 * power);
      state.invulnTimer = Math.max(state.invulnTimer, 0.55);
    },
    onTriggerVfx(vfx, x, y, radius, theme) {
      vfx.spawnShockwave(x, y, Math.max(58, radius), theme?.color ?? '#18C4B0', 4, 0.52, 'ring', 112);
      vfx.spawnShockwave(x, y, Math.max(36, radius * 0.6), theme?.accentColor ?? '#A8FFF4', 2.5, 0.36, 'ring', 76);
      vfx.spawnBurst(x, y, 'jade', 24, 48);
    },
    drawUnder: drawGaleSnapUnder,
    drawOver: drawGaleSnapOver,
  },

  barrel_ram: {
    id: 'barrel_ram',
    nameZh: '铁翼滚筒',
    nameEn: 'Barrel Ram',
    shortDescZh: '2.2秒无敌烈焰滚筒冲锋，撞碎一切障碍与雷云并爆出得分/加时',
    shortDescEn: '2.2s invulnerable flaming barrel-roll smashing hazards/storms for bonus score & time.',
    detailZh: '开启烈焰护壳无敌突进 2.2 秒：撞碎沿途风筝、热气球甚至雷暴云团，每次撞击 +400 分、+1.5s 航时并续连击；撞入目标圈直接触发精准投递！',
    detailEn: 'Invulnerable kinetic spin for 2.2s: smash kites, balloons, and storm cells for +400 pts, +1.5s clock & combo, plus instant precision delivery on contact.',
    tacticalTagZh: '无敌破障 · 撞击加时',
    cooldownSec: 9.0,
    durationSec: 2.2,
    comboRefundSec: 1.2,
    color: '#FF5A36',
    accentColor: '#FFE08A',
    sfxId: 'skill_ram',
    timeScale: 1.0,
    turnMult: 1.0,
    autoBoost: true,
    speedFloorBoostMult: 1.28,
    windImmune: true,
    hazardImmune: true,
    autoDeliverOnContact: true,
    hazardShatter: {
      mode: 'ram',
      radius: 30,
      points: 400,
      clockDelta: 1.5,
      addsCombo: true,
      triggerStunt: true,
      labelZh: '+400 铁翼撞碎 · +1.5s',
      color: '#FF5A36',
      hitstopSec: 0.03,
      trauma: 0.34,
      intensity: 1.3,
    },
    rimColor: '#FF5A36',
    exhaustFiery: true,
    cameraTrauma: 0.36,
    cameraZoomPunch: -0.07,
    barrelSpinVisual: true,
    onActivate(state, craft) {
      const ramSpeed = Math.max(state.speed * 1.3, craft.handling.stats.boostSpeed * 1.28);
      state.speed = ramSpeed;
      state.invulnTimer = Math.max(state.invulnTimer, state.skill.activeDuration);
    },
    onTriggerVfx(vfx, x, y, radius, theme) {
      vfx.spawnShockwave(x, y, Math.max(48, radius), theme?.color ?? '#FF5A36', 4.5, 0.44, 'ring', 108);
      vfx.spawnShockwave(x, y, Math.max(30, radius * 0.62), theme?.accentColor ?? '#FFE08A', 2.8, 0.32, 'ring', 72);
      vfx.spawnBurst(x, y, 'flame', 26, 46);
    },
    drawUnder: drawBarrelRamUnder,
    drawOver: drawBarrelRamOver,
  },

  mach_burst: {
    id: 'mach_burst',
    nameZh: '音爆穿云',
    nameEn: 'Mach Burst',
    shortDescZh: '2.0秒超音速音爆隧道，极速暴冲并震碎前方一切障碍',
    shortDescEn: '2.0s Mach shockwave tunnel—blistering speed burst that shatters hazards ahead.',
    detailZh: '引爆三重音爆环突入超音速隧道 2.0 秒：速度飙升至 2.1 倍、穿透并轰碎前方航路所有障碍，留下音爆尾迹持续震伤追击障碍。',
    detailEn: 'Ignites a triple Mach shock-cone for 2.0s: 2.1× surge velocity, clears all hazards ahead, and leaves a blazing sonic wake.',
    tacticalTagZh: '超音速冲刺 · 破云清道',
    cooldownSec: 8.5,
    durationSec: 2.0,
    comboRefundSec: 1.1,
    color: '#38E8D8',
    accentColor: '#FFE47A',
    sfxId: 'skill_mach',
    timeScale: 1.0,
    turnMult: 0.65,
    autoBoost: true,
    speedFloorCruiseMult: 2.2,
    speedFloorBoostMult: 1.4,
    windImmune: false,
    hazardImmune: false,
    autoDeliverOnContact: false,
    sonicAfterimage: true,
    hazardShatter: {
      mode: 'forward_cone',
      radius: 155,
      points: 350,
      labelZh: '+350 音爆粉碎',
      color: '#38E8D8',
      trauma: 0.2,
      intensity: 1.1,
    },
    rimColor: '#38E8D8',
    isMachVisual: true,
    exhaustThrottle: 1.55,
    cameraTrauma: 0.44,
    cameraZoomPunch: -0.12,
    onActivate(state, craft) {
      const machSpeed = Math.max(state.speed * 1.55, craft.handling.stats.boostSpeed * 1.38);
      state.speed = machSpeed;
      state.vx = Math.cos(state.heading) * machSpeed;
      state.vy = Math.sin(state.heading) * machSpeed;
      state.invulnTimer = Math.max(state.invulnTimer, 0.6);
    },
    onTriggerVfx(vfx, x, y, radius, theme) {
      vfx.spawnShockwave(x, y, Math.max(66, radius), theme?.color ?? '#38E8D8', 4.5, 0.48, 'mach', 124);
      vfx.spawnShockwave(x, y, Math.max(42, radius * 0.65), theme?.accentColor ?? '#FFE47A', 3, 0.35, 'mach', 86);
      vfx.spawnShockwave(x, y, Math.max(24, radius * 0.35), '#FFFFFF', 2, 0.24, 'ring', 58);
      vfx.spawnBurst(x, y, 'cyan', 26, 56);
    },
    drawUnder: drawMachBurstUnder,
    drawOver: drawMachBurstOver,
  },

  celestial_phase: {
    id: 'celestial_phase',
    nameZh: '九霄灵域',
    nameEn: 'Celestial Phase',
    shortDescZh: '2.6秒灵域虚化：无视雷击与侧风、轻微缓时、全屏金印磁吸与雷链清障',
    shortDescEn: '2.6s spirit phase—hazard & crosswind immunity, subtle time dilation, wide magnet & chain lightning.',
    detailZh: '化作金玉灵影持续 2.6 秒：免疫所有障碍、侧风与雷击，展开超大范围金印磁吸牵引风环与灯笼，并释放金色雷链击碎附近风筝与雷云！',
    detailEn: 'Phase into luminous spirit form for 2.6s: immune to hazards, crosswinds & lightning, slight bullet-time slowdown, huge golden magnet field, and chain-lightning clear.',
    tacticalTagZh: '无敌相位 · 金印雷链',
    cooldownSec: 10.0,
    durationSec: 2.6,
    comboRefundSec: 1.2,
    color: '#F5B82E',
    accentColor: '#FFF7D6',
    sfxId: 'skill_crane',
    timeScale: 0.72,
    turnMult: 1.0,
    autoBoost: false,
    windImmune: true,
    hazardImmune: true,
    autoDeliverOnContact: false,
    magnetRadius: 230,
    magnetTetherColor: '#F5B82E',
    chainZap: {
      radius: 155,
      cooldownSec: 0.34,
      points: 320,
      color: '#F5B82E',
      includeStormCell: true,
    },
    rimColor: '#F2C14E',
    cameraTrauma: 0.28,
    cameraZoomPunch: -0.07,
    phaseAlphaVisual: true,
    onActivate(state, _craft, power) {
      state.boost = Math.min(state.boostMax, state.boost + 25 * power);
      state.invulnTimer = Math.max(state.invulnTimer, state.skill.activeDuration);
      state.timeScale = 0.72;
    },
    onTriggerVfx(vfx, x, y, radius, theme) {
      vfx.spawnShockwave(x, y, Math.max(76, radius), theme?.color ?? '#F2C14E', 4.5, 0.65, 'seal', 128);
      vfx.spawnShockwave(x, y, Math.max(46, radius * 0.6), theme?.accentColor ?? '#FFF7D6', 2.5, 0.45, 'ring', 84);
      vfx.spawnBurst(x, y, 'imperial', 28, 44);
    },
    drawUnder: drawCelestialPhaseUnder,
    drawOver: drawCelestialPhaseOver,
  },

  rotor_pulse: {
    id: 'rotor_pulse',
    nameZh: '旋翼震荡',
    nameEn: 'Rotor Pulse',
    shortDescZh: '360°高压下洗震波震碎障碍雷云、强吸收集物并触发即触投递',
    shortDescEn: '360-degree downdraft shockwave shattering hazards, pulling pickups, and enabling contact delivery.',
    detailZh: '引爆共轴高压旋翼震波持续 1.8 秒：全方位震碎周边风筝、气球与雷云，大范围磁吸收集中物，触碰目标圈即完成精准投递。',
    detailEn: 'Unleashes a 360-degree downdraft pulse for 1.8s: shatters nearby hazards/storms, magnetizes collectibles, and auto-delivers on contact.',
    tacticalTagZh: '下洗清障 · 触圈快投',
    cooldownSec: 8.0,
    durationSec: 1.8,
    comboRefundSec: 1.1,
    color: '#18E0C0',
    accentColor: '#A8FFF4',
    sfxId: 'skill_rotor',
    timeScale: 1.0,
    turnMult: 1.2,
    autoBoost: false,
    windImmune: true,
    hazardImmune: true,
    autoDeliverOnContact: true,
    magnetRadius: 210,
    magnetTetherColor: '#18E0C0',
    hazardShatter: {
      mode: 'radial_types',
      radius: 175,
      types: ['kite', 'pigeon_flock', 'balloon', 'storm_cell'],
      points: 320,
      addsCombo: true,
      labelZh: '+320 旋翼震碎',
      color: '#18E0C0',
      trauma: 0.25,
      intensity: 1.15,
    },
    rimColor: '#18E0C0',
    cameraTrauma: 0.34,
    cameraZoomPunch: -0.08,
    onActivate(state, _craft, power) {
      state.boost = Math.min(state.boostMax, state.boost + 25 * power);
      state.invulnTimer = Math.max(state.invulnTimer, state.skill.activeDuration);
      state.modelRuntime.downwashPulseTimer = Math.max(state.modelRuntime.downwashPulseTimer, 1.8);
    },
    onTriggerVfx(vfx, x, y, radius, theme) {
      vfx.spawnShockwave(x, y, Math.max(82, radius * 1.25), theme?.color ?? '#18E0C0', 4.5, 0.56, 'ring', 132);
      vfx.spawnShockwave(x, y, Math.max(48, radius * 0.72), theme?.accentColor ?? '#A8FFF4', 2.8, 0.38, 'ring', 86);
      vfx.spawnBurst(x, y, 'jade', 28, 52);
    },
    drawUnder: drawRotorPulseUnder,
    drawOver: drawRotorPulseOver,
  },

  rail_warp: {
    id: 'rail_warp',
    nameZh: '磁轨折跃',
    nameEn: 'Rail Warp',
    shortDescZh: '沿机头电磁瞬移约220px，贯穿粉碎路径障碍并收割沿途风环',
    shortDescEn: 'Instant forward electromagnetic blink shattering hazards and collecting rings along the path.',
    detailZh: '瞬间向前电磁折跃约 220 像素：沿路径贯穿粉碎所有障碍与雷暴云，自动收割沿途风环与气流币，落点保留高速磁轨惯性。',
    detailEn: 'Blinks ~220 coarse px forward along heading: shatters every hazard and collects every ring/token along the corridor.',
    tacticalTagZh: '电磁瞬移 · 贯通收割',
    cooldownSec: 8.5,
    durationSec: 0.9,
    comboRefundSec: 1.1,
    color: '#38E8F5',
    accentColor: '#C05CFF',
    sfxId: 'skill_warp',
    timeScale: 1.0,
    turnMult: 0.75,
    autoBoost: false,
    speedFloorBoostMult: 1.32,
    gripRateOverride: 26,
    windImmune: true,
    hazardImmune: true,
    autoDeliverOnContact: false,
    sonicAfterimage: true,
    hazardShatter: {
      mode: 'forward_cone',
      radius: 135,
      points: 360,
      addsCombo: true,
      labelZh: '+360 磁轨贯穿',
      color: '#38E8F5',
      trauma: 0.22,
      intensity: 1.15,
    },
    rimColor: '#38E8F5',
    isMachVisual: true,
    cameraTrauma: 0.38,
    cameraZoomPunch: -0.11,
    onActivate(state, craft, power) {
      const fromX = state.x;
      const fromY = state.y;
      const blinkDist = 220 * Math.min(1.4, Math.sqrt(power));
      const b = MAP_CONSTANTS.HARD_WORLD_BOUNDS;
      const toX = Math.max(b.minX + 12, Math.min(b.maxX - 12, fromX + Math.cos(state.heading) * blinkDist));
      const toY = Math.max(b.minY + 12, Math.min(b.maxY - 12, fromY + Math.sin(state.heading) * blinkDist));
      state.x = toX;
      state.y = toY;
      state.distancePx += Math.hypot(toX - fromX, toY - fromY);
      const exitSpeed = Math.max(state.speed * 1.25, craft.handling.stats.boostSpeed * 1.25);
      state.speed = exitSpeed;
      state.vx = Math.cos(state.heading) * exitSpeed;
      state.vy = Math.sin(state.heading) * exitSpeed;
      state.boost = Math.min(state.boostMax, state.boost + 20 * power);
      state.invulnTimer = Math.max(state.invulnTimer, 0.95);
      state.modelRuntime.railWarpSegment = { fromX, fromY, toX, toY };
    },
    onTriggerVfx(vfx, x, y, radius, theme) {
      vfx.spawnShockwave(x, y, Math.max(70, radius * 1.1), theme?.color ?? '#38E8F5', 4.2, 0.45, 'mach', 118);
      vfx.spawnShockwave(x, y, Math.max(42, radius * 0.65), theme?.accentColor ?? '#C05CFF', 2.8, 0.36, 'ring', 78);
      vfx.spawnBurst(x, y, 'cyan', 26, 58);
    },
    drawUnder: drawRailWarpUnder,
    drawOver: drawRailWarpOver,
  },

  solar_nova: {
    id: 'solar_nova',
    nameZh: '炎龙冲霄',
    nameEn: 'Solar Nova',
    shortDescZh: '2.2秒无敌双级火龙彗星爆发，撞碎一切障碍雷云并留火焰尾迹',
    shortDescEn: '2.2s invulnerable twin-stage rocket comet burst smashing all hazards with firestorm wake.',
    detailZh: '双级火箭全功率点燃 2.2 秒：化身无敌炎龙彗星高速突进，正面撞碎沿途一切障碍与雷云并触发加时与连击。',
    detailEn: 'Twin-stage rocket comet for 2.2s: invulnerable blistering burst smashing hazards and storm cells with firestorm wake.',
    tacticalTagZh: '无敌彗星 · 炎尾破障',
    cooldownSec: 9.5,
    durationSec: 2.2,
    comboRefundSec: 1.2,
    color: '#FF5A26',
    accentColor: '#FFE066',
    sfxId: 'skill_nova',
    timeScale: 1.0,
    turnMult: 0.82,
    autoBoost: true,
    speedFloorBoostMult: 1.42,
    windImmune: true,
    hazardImmune: true,
    autoDeliverOnContact: true,
    sonicAfterimage: true,
    hazardShatter: {
      mode: 'ram',
      radius: 52,
      points: 420,
      clockDelta: 1.2,
      addsCombo: true,
      triggerStunt: true,
      labelZh: '+420 炎龙焚毁',
      color: '#FF6B2B',
      hitstopSec: 0.028,
      trauma: 0.32,
      intensity: 1.35,
    },
    rimColor: '#FF6B2B',
    isMachVisual: true,
    exhaustThrottle: 1.65,
    exhaustFiery: true,
    cameraTrauma: 0.42,
    cameraZoomPunch: -0.12,
    onActivate(state, craft, power) {
      const novaSpeed = Math.max(state.speed * 1.4, craft.handling.stats.boostSpeed * 1.42);
      state.speed = novaSpeed;
      state.vx = Math.cos(state.heading) * novaSpeed;
      state.vy = Math.sin(state.heading) * novaSpeed;
      state.boost = Math.min(state.boostMax, state.boost + 35 * power);
      state.invulnTimer = Math.max(state.invulnTimer, state.skill.activeDuration);
    },
    onTriggerVfx(vfx, x, y, radius, theme) {
      vfx.spawnShockwave(x, y, Math.max(78, radius * 1.2), theme?.color ?? '#FF5A26', 4.8, 0.52, 'ring', 135);
      vfx.spawnShockwave(x, y, Math.max(46, radius * 0.7), theme?.accentColor ?? '#FFE066', 3.0, 0.38, 'ring', 88);
      vfx.spawnBurst(x, y, 'flame', 32, 60);
    },
    drawUnder: drawSolarNovaUnder,
    drawOver: drawSolarNovaOver,
  },

  chrono_talon: {
    id: 'chrono_talon',
    nameZh: '墨影时停',
    nameEn: 'Chrono Talon',
    shortDescZh: '2.4秒机关子弹时间，超敏转向、大范围磁吸并连斩清除障碍',
    shortDescEn: '2.4s clockwork bullet-time with razor agility, wide magnet, and chain-slash hazard clearing.',
    detailZh: '开启墨家机关时域 2.4 秒：世界缓速至 0.38 倍，转向极度灵敏、展开广域磁吸并以金影连斩切碎周边障碍与雷云。',
    detailEn: 'Activates 2.4s bullet-time (0.38x): razor-sharp agility, wide collectible magnet, and rapid chain-slash hazard clearing.',
    tacticalTagZh: '机关缓时 · 链斩磁吸',
    cooldownSec: 9.5,
    durationSec: 2.4,
    comboRefundSec: 1.2,
    color: '#F5B82E',
    accentColor: '#24D8B8',
    sfxId: 'skill_talon',
    timeScale: 0.38,
    turnMult: 1.42,
    autoBoost: false,
    gripRateOverride: 20,
    windImmune: true,
    hazardImmune: true,
    autoDeliverOnContact: false,
    magnetRadius: 240,
    magnetTetherColor: '#24D8B8',
    chainZap: {
      radius: 175,
      cooldownSec: 0.24,
      points: 360,
      color: '#F5B82E',
      includeStormCell: true,
    },
    rimColor: '#F5B82E',
    cameraTrauma: 0.26,
    cameraZoomPunch: -0.07,
    phaseAlphaVisual: true,
    onActivate(state, _craft, power) {
      state.boost = Math.min(state.boostMax, state.boost + 30 * power);
      state.invulnTimer = Math.max(state.invulnTimer, state.skill.activeDuration);
      state.timeScale = 0.38;
      state.modelRuntime.flapCharges = 3;
    },
    onTriggerVfx(vfx, x, y, radius, theme) {
      vfx.spawnShockwave(x, y, Math.max(82, radius * 1.25), theme?.color ?? '#F5B82E', 4.2, 0.62, 'seal', 130);
      vfx.spawnShockwave(x, y, Math.max(52, radius * 0.75), theme?.accentColor ?? '#24D8B8', 2.8, 0.45, 'ring', 84);
      vfx.spawnBurst(x, y, 'imperial', 28, 46);
    },
    drawUnder: drawChronoTalonUnder,
    drawOver: drawChronoTalonOver,
  },
};

export function getSkillSpec(id: ActiveSkillId): SkillSpec {
  return SKILL_REGISTRY[id] ?? SKILL_REGISTRY.gale_snap;
}

export function getActiveSkillSpec(flight: Pick<FlightState, 'skill'>): SkillSpec | null {
  return flight.skill.isActive ? getSkillSpec(flight.skill.id) : null;
}
