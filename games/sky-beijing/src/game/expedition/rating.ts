/**
 * Pure extraction-mode run rating calculator (Mode 2: 摸金撤离).
 * Evaluates extracted runs across 4 difficulty-normalized dimensions into SSS/SS/S/A/B.
 */

import { RAID_DIFFICULTY_BY_ID } from '../../data/expeditionLoadout';
import type { RaidDifficultyId } from '../../types/expedition';
import type { SettledLootItem } from './cargoGrid';

export type ExpeditionGrade = 'SSS' | 'SS' | 'S' | 'A' | 'B';

export interface ExpeditionRunRating {
  grade: ExpeditionGrade;
  titleZh: string;
  accentColor: string;
  glowColor: string;
  tags: string[];
}

export interface ExpeditionRatingInput {
  difficultyId: RaidDifficultyId;
  totalExtractedValue: number;
  netProfit: number;
  keptItems: readonly SettledLootItem[];
  redExtractedCount: number;
  contrabandExtractedCount: number;
  completedContractsCount: number;
  rivalsDowned: number;
  vaultsBreached: number;
  eventsCompleted: number;
  hullHitsTaken: number;
  clockRemainingSec: number;
}

const GRADE_TIERS: readonly {
  minScore: number;
  grade: ExpeditionGrade;
  titleZh: string;
  accentColor: string;
  glowColor: string;
}[] = [
  { minScore: 850, grade: 'SSS', titleZh: '传奇摸金', accentColor: '#FFE48F', glowColor: 'rgba(255, 70, 85, 0.74)' },
  { minScore: 680, grade: 'SS', titleZh: '满载而归', accentColor: '#F5B82E', glowColor: 'rgba(245, 184, 46, 0.6)' },
  { minScore: 500, grade: 'S', titleZh: '满舱凯旋', accentColor: '#38E8D8', glowColor: 'rgba(56, 232, 216, 0.5)' },
  { minScore: 320, grade: 'A', titleZh: '稳健撤离', accentColor: '#58B8FF', glowColor: 'rgba(88, 184, 255, 0.44)' },
  { minScore: 0, grade: 'B', titleZh: '险境脱身', accentColor: '#C8B898', glowColor: 'rgba(200, 184, 152, 0.34)' },
];

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function computeExpeditionRating(input: ExpeditionRatingInput): ExpeditionRunRating {
  const diff = RAID_DIFFICULTY_BY_ID[input.difficultyId] ?? RAID_DIFFICULTY_BY_ID.hutong_knife;
  const lootMult = Math.max(0.5, diff.lootMult);
  const durationSec = Math.max(60, diff.durationSec);

  const normValue = Math.max(0, input.totalExtractedValue) / lootMult;
  const valuePts = clamp(Math.round((normValue / 620_000) * 360), 0, 360);
  const profitPts = input.netProfit > 0
    ? clamp(Math.round((input.netProfit / (lootMult * 380_000)) * 90), 0, 90)
    : 0;

  const goldCount = input.keptItems.filter((i) => i.rarity === 'gold').length;
  const hotCount = input.keptItems.filter((i) => i.isHotDemand).length;
  const rarityPts = clamp(
    input.redExtractedCount * 95 +
      goldCount * 38 +
      input.contrabandExtractedCount * 60 +
      hotCount * 22,
    0,
    250
  );

  const tacticalPts = clamp(
    input.rivalsDowned * 45 +
      input.completedContractsCount * 50 +
      (input.vaultsBreached + input.eventsCompleted) * 35,
    0,
    200
  );

  const noHitPts = input.hullHitsTaken === 0 ? 60 : input.hullHitsTaken === 1 ? 25 : 0;
  const clockRatio = clamp(input.clockRemainingSec / durationSec, 0, 1);
  const survivalPts = clamp(noHitPts + Math.round(clockRatio * 40), 0, 100);

  const internalScore = clamp(valuePts + profitPts + rarityPts + tacticalPts + survivalPts, 0, 1000);
  const tier = GRADE_TIERS.find((t) => internalScore >= t.minScore) ?? GRADE_TIERS[GRADE_TIERS.length - 1];

  const tags: string[] = [];
  if (input.redExtractedCount > 0) tags.push(`大红 ×${input.redExtractedCount}`);
  if (input.contrabandExtractedCount > 0) tags.push(`违禁品 ×${input.contrabandExtractedCount}`);
  if (input.hullHitsTaken === 0) tags.push('无伤撤离');
  if (input.rivalsDowned > 0) tags.push(`击溃 ×${input.rivalsDowned}`);
  if (input.completedContractsCount > 0) tags.push(`委托 ×${input.completedContractsCount}`);
  if (goldCount > 0) tags.push(`大金 ×${goldCount}`);

  return {
    grade: tier.grade,
    titleZh: tier.titleZh,
    accentColor: tier.accentColor,
    glowColor: tier.glowColor,
    tags: tags.slice(0, 3),
  };
}
