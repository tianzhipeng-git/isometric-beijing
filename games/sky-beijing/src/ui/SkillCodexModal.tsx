import { useState, type CSSProperties } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  BookMarked,
  Check,
  Clock,
  Layers,
  Sparkles,
  Zap,
} from 'lucide-react';
import { AIRCRAFT_ROSTER } from '../data/aircraft';
import { getSkillSpec } from '../game/skills/registry';
import { UPGRADES } from '../data/upgrades';
import { getRelicIconUrl, getSkillIconUrl } from '../art/imageSprites';
import {
  FLIGHT_MODEL_META,
  RARITY_META,
  RARITY_ORDER_DESC,
  UPGRADE_CATEGORY_META,
  type AircraftId,
  type UpgradeRarity,
} from '../types';
import type { CollectedUpgradeItem } from '../game/types';
import { soundEngine } from '../audio/soundEngine';
import { ArcadeDialog } from './ArcadeDialog';
import '../styles/codex.css';

export interface SkillCodexModalProps {
  open: boolean;
  onClose: () => void;
  activeAircraftId?: AircraftId;
  collectedUpgrades?: CollectedUpgradeItem[];
}

type CodexTab = 'relics' | 'skills';
type RarityFilter = 'all' | UpgradeRarity;

export function SkillCodexModal({
  open,
  onClose,
  activeAircraftId,
  collectedUpgrades = [],
}: SkillCodexModalProps) {
  const [tab, setTab] = useState<CodexTab>('relics');
  const [rarityFilter, setRarityFilter] = useState<RarityFilter>('all');

  const equippedMap = new Map(collectedUpgrades.map((u) => [u.id, u.stacks]));

  const sortedRelics = [...UPGRADES]
    .filter((u) => rarityFilter === 'all' || u.rarity === rarityFilter)
    .sort((a, b) => RARITY_META[b.rarity].sortOrder - RARITY_META[a.rarity].sortOrder);

  return (
    <ArcadeDialog
      open={open}
      onClose={onClose}
      titleZh="技能与遗物图鉴"
      icon={<BookMarked size={20} color="var(--gold-bright)" />}
      maxWidth={980}
      footer={
        <button
          type="button"
          className="arcade-btn arcade-btn--gold"
          onClick={() => {
            soundEngine.playSfx('ui_click');
            onClose();
          }}
        >
          返回
        </button>
      }
    >
      <div className="codex-tabs">
        <div className="codex-tab-group" role="tablist" aria-label="图鉴分类">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'relics'}
            className={`codex-tab-btn ${tab === 'relics' ? 'codex-tab-btn--active' : ''}`}
            onClick={() => {
              soundEngine.playSfx('ui_click');
              setTab('relics');
            }}
          >
            <Sparkles size={14} /> 飞行遗物 ({UPGRADES.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'skills'}
            className={`codex-tab-btn ${tab === 'skills' ? 'codex-tab-btn--active' : ''}`}
            onClick={() => {
              soundEngine.playSfx('ui_click');
              setTab('skills');
            }}
          >
            <Zap size={14} /> 战机主动技 ({AIRCRAFT_ROSTER.length})
          </button>
        </div>

        {tab === 'relics' ? (
          <div className="codex-rarity-filters" role="group" aria-label="按稀有度筛选遗物">
            <button
              type="button"
              className={`codex-rarity-chip ${rarityFilter === 'all' ? 'codex-rarity-chip--active' : ''}`}
              onClick={() => {
                soundEngine.playSfx('ui_click');
                setRarityFilter('all');
              }}
            >
              全部 ({UPGRADES.length})
            </button>
            {RARITY_ORDER_DESC.map((rarity) => {
              const meta = RARITY_META[rarity];
              const count = UPGRADES.filter((u) => u.rarity === rarity).length;
              const style = {
                '--chip-border': meta.borderColor,
                '--chip-text': meta.textColor,
                '--chip-bg': meta.badgeBg,
                '--chip-glow': meta.glowColor,
              } as CSSProperties;
              return (
                <button
                  key={rarity}
                  type="button"
                  style={style}
                  className={`codex-rarity-chip ${rarityFilter === rarity ? 'codex-rarity-chip--active' : ''}`}
                  onClick={() => {
                    soundEngine.playSfx('ui_click');
                    setRarityFilter(rarity);
                  }}
                >
                  {meta.labelZh} ({count})
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {tab === 'skills' ? (
        <div className="codex-skills-grid">
          {AIRCRAFT_ROSTER.map((craft) => {
            const isCurrent = activeAircraftId === craft.id;
            const skill = getSkillSpec(craft.skillId);
            const modelMeta = FLIGHT_MODEL_META[craft.flightModel];
            const style = { '--skill-c': skill.color } as CSSProperties;

            return (
              <article
                key={craft.id}
                className={`codex-skill-card ${isCurrent ? 'codex-skill-card--current' : ''}`}
                style={style}
              >
                <div className="codex-skill-head">
                  <img
                    src={getSkillIconUrl(skill.id)}
                    alt=""
                    width={52}
                    height={52}
                    className="codex-skill-icon"
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="codex-skill-title-row">
                      <span className="codex-skill-name">{skill.nameZh}</span>
                      <span style={{ fontSize: 12, color: 'var(--text-stone)' }}>{craft.nameZh}</span>
                      <span
                        className="codex-stat-pill"
                        style={{ color: modelMeta.accentColor, borderColor: modelMeta.accentColor }}
                      >
                        {craft.flightModelTagZh}
                      </span>
                      {isCurrent ? (
                        <span className="codex-equipped-pill">
                          <Check size={11} /> 当前座驾
                        </span>
                      ) : null}
                    </div>
                    <div className="codex-skill-stats" style={{ marginTop: 6 }}>
                      <span className="codex-stat-pill">
                        <Clock size={11} /> CD {skill.cooldownSec}s
                      </span>
                      <span className="codex-stat-pill">持续 {skill.durationSec}s</span>
                      <span className="codex-stat-pill">穿环 -{skill.comboRefundSec}s</span>
                    </div>
                  </div>
                </div>

                <p className="codex-relic-desc" style={{ color: 'var(--text-ivory)' }}>
                  {skill.shortDescZh}
                </p>

                <div className="hangar-passive">
                  <strong>被动 · {craft.passiveNameZh}：</strong>
                  {craft.passiveDescZh}
                </div>

                {craft.handling.innateUltraLow ? (
                  <span className="codex-trait-pill" style={{ color: '#18E0C0' }}>
                    <ArrowDownToLine size={12} /> 天生解锁「穿巷贴地」超低空
                  </span>
                ) : null}
                {craft.handling.innateStratosphere ? (
                  <span className="codex-trait-pill" style={{ color: '#B86BFF' }}>
                    <ArrowUpToLine size={12} /> 天生解锁「九霄平流」超高空
                  </span>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="codex-relics-grid">
          {sortedRelics.map((relic) => {
            const rarity = RARITY_META[relic.rarity];
            const catMeta = UPGRADE_CATEGORY_META[relic.category];
            const stacks = equippedMap.get(relic.id) ?? 0;
            const style = {
              '--rarity-border': rarity.borderColor,
              '--rarity-glow': rarity.glowColor,
              '--rarity-badge-bg': rarity.badgeBg,
              '--rarity-text': rarity.textColor,
              '--rarity-accent': rarity.accentColor,
            } as CSSProperties;

            return (
              <article key={relic.id} className="codex-relic-card rarity-card-surface" style={style}>
                <div className="codex-relic-head">
                  <div className="codex-relic-id">
                    <img
                      src={getRelicIconUrl(relic.id)}
                      alt=""
                      width={44}
                      height={44}
                      loading="lazy"
                      className="codex-relic-icon"
                    />
                    <div className="codex-relic-name">{relic.nameZh}</div>
                  </div>
                  <span className="rarity-badge">{rarity.labelZh}</span>
                </div>

                <div className="codex-relic-effect">{relic.effectSummary}</div>

                <div className="codex-relic-foot">
                  <span style={{ color: catMeta.accentColor, fontWeight: 700 }}>{catMeta.labelZh}</span>
                  <span className="mono-num" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {stacks > 0 ? (
                      <span className="codex-equipped-pill">
                        <Check size={10} /> Lv.{stacks}
                      </span>
                    ) : null}
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <Layers size={11} /> 上限 {relic.maxStacks}
                    </span>
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </ArcadeDialog>
  );
}
