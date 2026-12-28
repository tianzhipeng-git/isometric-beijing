export const FPS = 60;
export const TOTAL_SECONDS = 27.3;
export const TOTAL_FRAMES = Math.round(TOTAL_SECONDS * FPS); // 1638

export const secToFrame = (sec: number) => Math.round(sec * FPS);

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
  highlight?: string;
}

export const SUBTITLES: readonly SubtitleCue[] = [
  { start: 0.16, end: 3.35, text: '在手绘像素都会上空，开沙燕风筝是什么体验？', highlight: '沙燕风筝' },
  { start: 3.72, end: 8.30, text: '36 处城市地标 · 从晨光红墙飞到雪夜霓虹', highlight: '36 处城市地标' },
  { start: 8.48, end: 12.82, text: '非遗风筝、金鹤到脉冲火箭，8 款飞行器随心切换', highlight: '8 款飞行器' },
  { start: 13.25, end: 15.15, text: '全境摸金，带宝撤离！', highlight: '全境摸金' },
  { start: 15.15, end: 17.00, text: '低空穿梭，空中专送！', highlight: '空中专送' },
  { start: 17.30, end: 21.65, text: '云端拉烟写字，把大作画在城市天际线上！', highlight: '云端拉烟写字' },
  { start: 22.05, end: 25.80, text: '云端飞翼 · 纯网页 60 帧，打开就能起飞！', highlight: '云端飞翼' },
];

export interface ClipSegment {
  id: string;
  src: string;
  startSec: number;
  endSec: number;
  trimBeforeSec?: number;
  scale?: number;
  flashOnEnter?: boolean;
  weatherLabel?: string;
  weatherAccent?: string;
  modeTag?: { label: string; sub: string; accent: string };
}

export const SEGMENTS: readonly ClipSegment[] = [
  // Scene 1: Hook — Swallow Kite over Forbidden City at Dawn
  {
    id: 'hook',
    src: 'clips/01-hook-kite.mp4',
    startSec: 0.0,
    endSec: 3.65,
    scale: 1.03,
  },
  // Scene 2: 4-Weather & Landmarks Rapid Montage
  {
    id: 'weather-noon',
    src: 'clips/02-weather-noon.mp4',
    startSec: 3.65,
    endSec: 4.90,
    flashOnEnter: true,
    weatherLabel: '晴日 · 蓝顶大圆亭',
    weatherAccent: '#48CAE4',
  },
  {
    id: 'weather-sunset',
    src: 'clips/03-weather-sunset.mp4',
    startSec: 4.90,
    endSec: 6.15,
    flashOnEnter: true,
    weatherLabel: '落日 · 白塔钟鼓',
    weatherAccent: '#FF9F43',
  },
  {
    id: 'weather-night',
    src: 'clips/04-weather-night.mp4',
    startSec: 6.15,
    endSec: 7.38,
    flashOnEnter: true,
    weatherLabel: '霓虹 · 都会夜色',
    weatherAccent: '#A29BFE',
  },
  {
    id: 'weather-snow',
    src: 'clips/05-weather-snow.mp4',
    startSec: 7.38,
    endSec: 8.58,
    flashOnEnter: true,
    weatherLabel: '初雪 · 红墙宫城',
    weatherAccent: '#DFE6E9',
  },
  // Scene 3: 8 Aircraft Showcase
  {
    id: 'fleet-crane',
    src: 'clips/06-fleet-crane.mp4',
    startSec: 8.58,
    endSec: 10.85,
    flashOnEnter: true,
  },
  {
    id: 'fleet-rocket',
    src: 'clips/07-fleet-rocket.mp4',
    startSec: 10.85,
    endSec: 13.05,
    flashOnEnter: true,
  },
  // Scene 4a: Expedition Extraction
  {
    id: 'mode-expedition',
    src: 'clips/08-mode-expedition.mp4',
    startSec: 13.05,
    endSec: 15.05,
    flashOnEnter: true,
    modeTag: { label: '全境摸金', sub: '高危寻珍 · 极限撤离', accent: '#FF6B6B' },
  },
  // Scene 4b: Aerial Courier
  {
    id: 'mode-courier',
    src: 'clips/09-mode-courier.mp4',
    startSec: 15.05,
    endSec: 17.02,
    flashOnEnter: true,
    modeTag: { label: '空中专送', sub: '低空穿梭 · 极速投递', accent: '#4ECDC4' },
  },
  // Scene 5: Skywriting Studio Climax
  {
    id: 'skywriting',
    src: 'clips/10-skywriting.mp4',
    startSec: 17.02,
    endSec: 21.95,
    modeTag: { label: '天书绘空', sub: '云端拉烟 · 天际写字', accent: '#FFD76A' },
  },
  // Scene 6: Outro Panoramic
  {
    id: 'outro',
    src: 'clips/11-outro-panoramic.mp4',
    startSec: 21.95,
    endSec: 27.30,
  },
];

export const FLEET_CARDS = [
  { id: 'swallow-kite', name: '沙燕风筝', sprite: 'sprites/swallow-kite.webp' },
  { id: 'imperial-crane', name: '御苑金鹤', sprite: 'sprites/imperial-crane.webp' },
  { id: 'mech-ornithopter', name: '机关扑翼', sprite: 'sprites/mech-ornithopter.webp' },
  { id: 'rocket-pulse', name: '脉冲火箭', sprite: 'sprites/rocket-pulse.webp' },
  { id: 'red-biplane', name: '红星双翼', sprite: 'sprites/red-biplane.webp' },
  { id: 'maglev-dart', name: '磁浮飞镖', sprite: 'sprites/maglev-dart.webp' },
] as const;
