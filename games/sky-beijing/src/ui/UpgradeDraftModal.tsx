import type { CSSProperties } from 'react';
import { Sparkles, TrendingUp } from 'lucide-react';
import { UPGRADE_BY_ID } from '../data/upgrades';
import { getRelicIconUrl } from '../art/imageSprites';
import {
  AIRCRAFT_RANK_META,
  RARITY_META,
  UPGRADE_CATEGORY_META,
  type AircraftRank,
  type UpgradeDef,
} from '../types';
import type { CollectedUpgradeItem } from '../game/types';
import { soundEngine } from '../audio/soundEngine';
import { ArcadeDialog } from './ArcadeDialog';
import { useMobileViewport } from './useMobileViewport';
import '../styles/codex.css';

export interface UpgradeDraftModalProps {
  open: boolean;
  choices: UpgradeDef[];
  collectedUpgrades: CollectedUpgradeItem[];
  aircraftRank: AircraftRank;
  nextRankUpgradesNeeded: number;
  onPick: (upgradeId: string) => void;
}

export function UpgradeDraftModal({
  open,
  choices,
  collectedUpgrades,
  aircraftRank,
  nextRankUpgradesNeeded,
  onPick,
}: UpgradeDraftModalProps) {
  const stackMap = new Map(collectedUpgrades.map((u) => [u.id, u.stacks]));
  const { isTouchDevice, isMobileLandscape } = useMobileViewport();
  const isMobileUi = isTouchDevice || isMobileLandscape;
  const rankMeta = AIRCRAFT_RANK_META[aircraftRank - 1] ?? AIRCRAFT_RANK_META[0];
  const nextRankMeta = AIRCRAFT_RANK_META[aircraftRank] ?? null;

  const getSynergyCallout = (upgrade: UpgradeDef): string | null => {
    const existingStacks = stackMap.get(upgrade.id) ?? 0;
    if (existingStacks > 0) {
      return `叠加至 Lv.${existingStacks + 1}（上限 ${upgrade.maxStacks}）`;
    }
    const matchingPeers = collectedUpgrades
      .map((c) => UPGRADE_BY_ID[c.id])
      .filter((u): u is UpgradeDef => Boolean(u && u.category === upgrade.category));
    if (matchingPeers.length > 0) {
      return `与「${matchingPeers[0].nameZh}」协同`;
    }
    return null;
  };

  return (
    <ArcadeDialog
      open={open}
      dismissible={false}
      titleZh="飞行秘宝 · 三选一"
      icon={<Sparkles size={20} color="var(--gold-bright)" />}
      maxWidth={920}
    >
      <div className="draft-rank-banner">
        <div className="draft-rank-pill" style={{ borderColor: rankMeta.auraColor, color: rankMeta.auraColor }}>
          <TrendingUp size={14} />
          <span>Lv.{rankMeta.rank} {rankMeta.titleZh}</span>
        </div>

        <div className="draft-rank-steps">
          {AIRCRAFT_RANK_META.map((meta) => (
            <span
              key={meta.rank}
              className={`draft-rank-dot ${aircraftRank >= meta.rank ? 'draft-rank-dot--active' : ''}`}
              style={aircraftRank >= meta.rank ? { borderColor: meta.auraColor, color: meta.auraColor } : undefined}
            >
              Lv.{meta.rank} {meta.titleZh}
            </span>
          ))}
        </div>

        <span className="draft-rank-hint">
          {nextRankMeta
            ? nextRankUpgradesNeeded <= 1
              ? `本次晋升 Lv.${nextRankMeta.rank} ${nextRankMeta.titleZh}`
              : `再选 ${nextRankUpgradesNeeded} 件晋升 Lv.${nextRankMeta.rank}`
            : '已满阶'}
        </span>
      </div>

      <div className="draft-grid">
        {choices.map((choice, idx) => {
          const rarity = RARITY_META[choice.rarity];
          const catMeta = UPGRADE_CATEGORY_META[choice.category];
          const stacks = stackMap.get(choice.id) ?? 0;
          const synergy = getSynergyCallout(choice);
          const style = {
            '--rarity-border': rarity.borderColor,
            '--rarity-glow': rarity.glowColor,
            '--rarity-badge-bg': rarity.badgeBg,
            '--rarity-text': rarity.textColor,
            '--rarity-accent': rarity.accentColor,
          } as CSSProperties;

          return (
            <button
              key={choice.id}
              type="button"
              className="draft-card draft-card--unified"
              style={style}
              autoFocus={idx === 0}
              onMouseEnter={() => soundEngine.playSfx('ui_hover')}
              onClick={() => onPick(choice.id)}
            >
              <div className="draft-card__top">
                <img
                  src={getRelicIconUrl(choice.id)}
                  alt=""
                  width={54}
                  height={54}
                  className="draft-card__icon"
                />
                <div className="draft-card__badges">
                  <span className="rarity-badge">{rarity.labelZh}</span>
                  <span className="draft-card__archetype">{catMeta.labelZh}</span>
                </div>
              </div>

              <h2 className="draft-card__name">{choice.nameZh}</h2>

              <div className="draft-card__summary">{choice.effectSummary}</div>

              {synergy ? (
                <div
                  className="draft-card__synergy"
                  style={{
                    borderLeftColor: rarity.borderColor,
                    color: rarity.textColor,
                    background: rarity.badgeBg,
                  }}
                >
                  {synergy}
                </div>
              ) : null}

              <div className="draft-card__foot">
                <span className="mono-num">
                  Lv.{stacks}/{choice.maxStacks}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: rarity.textColor }}>
                  {isMobileUi ? '点击选择' : (<>按 <kbd className="keycap">{idx + 1}</kbd> 选择</>)}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </ArcadeDialog>
  );
}
