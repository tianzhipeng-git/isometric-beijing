import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Coins, Crown, Gem, Grid2x2, MapPin, Scale, Sparkles, Trophy } from 'lucide-react';
import { LOOT_BY_ID, LOOT_TABLE, RELIC_SETS } from '../data/expeditionLoot';
import { getMuseumProgress } from '../game/expeditionStash';
import {
  LOOT_RARITY_META,
  LOOT_RARITY_ORDER_DESC,
  type ExpeditionStashState,
  type LootRarity,
  type LootZoneTier,
} from '../types/expedition';
import { soundEngine } from '../audio/soundEngine';
import { ArcadeDialog } from './ArcadeDialog';
import { ExpeditionItemIcon } from './ExpeditionItemIcon';
import '../styles/expedition-modals.css';
import '../styles/expedition-meta.css';

export interface MuseumVaultModalProps {
  open: boolean;
  stash: ExpeditionStashState;
  onClose: () => void;
}

type RarityFilter = 'all' | LootRarity;
type VaultViewMode = 'items' | 'sets';

const ORIGIN_REGION_ZH: Record<LootZoneTier, string> = {
  core: '饼心城区',
  mid_ring: '中环城区',
  outer: '远郊旷野',
  enclave: '东南孤岛',
};

const ITEM_KIND_ZH = {
  collectible: '珍宝',
  contraband: '高危违禁',
  keycard: '密钥卡',
  salvage: '改装零件',
} as const;

function formatJingchao(amount: number): string {
  return `¥${Math.max(0, Math.round(amount)).toLocaleString('zh-CN')}`;
}

export function MuseumVaultModal({ open, stash, onClose }: MuseumVaultModalProps) {
  const [viewMode, setViewMode] = useState<VaultViewMode>('items');
  const [filter, setFilter] = useState<RarityFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const progress = useMemo(() => getMuseumProgress(stash), [stash]);
  const unlockedSetCount = useMemo(
    () => RELIC_SETS.filter((s) => s.itemIds.every((id) => (stash.museum[id]?.extractedCount ?? 0) > 0)).length,
    [stash.museum]
  );

  const visibleItems = useMemo(
    () => (filter === 'all' ? LOOT_TABLE : LOOT_TABLE.filter((item) => item.rarity === filter)),
    [filter]
  );

  const unlockedVisibleIds = useMemo(
    () => visibleItems.filter((item) => (stash.museum[item.id]?.extractedCount ?? 0) > 0).map((item) => item.id),
    [visibleItems, stash.museum]
  );

  useEffect(() => {
    if (!open) { setSelectedId(null); return; }
    if (selectedId && !stash.museum[selectedId]) setSelectedId(null);
  }, [open, selectedId, stash.museum]);

  const selectedItem = selectedId ? LOOT_BY_ID[selectedId] ?? null : null;
  const selectedEntry = selectedId ? stash.museum[selectedId] ?? null : null;
  const selectedRarity = selectedItem ? LOOT_RARITY_META[selectedItem.rarity] : null;
  const selectedIdx = selectedId ? unlockedVisibleIds.indexOf(selectedId) : -1;
  const canNavigate = unlockedVisibleIds.length > 1 && selectedIdx >= 0;

  const stepSelection = (delta: -1 | 1) => {
    if (!canNavigate) return;
    soundEngine.playSfx('ui_click');
    setSelectedId(unlockedVisibleIds[(selectedIdx + delta + unlockedVisibleIds.length) % unlockedVisibleIds.length]);
  };

  useEffect(() => {
    if (!open || !selectedId || !canNavigate) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepSelection(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepSelection(1); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <>
      <ArcadeDialog
        open={open}
        onClose={onClose}
        titleZh="云端珍宝馆"
        icon={<Gem size={20} color="var(--gold-bright)" />}
        maxWidth={960}
        footer={
          <div className="exp-museum-footer">
            <div className="exp-museum-detail-hint">
              {viewMode === 'items' ? '点击已收录藏品查看鉴赏详情' : `已激活共鸣 ${unlockedSetCount} / ${RELIC_SETS.length}`}
            </div>
            <button type="button" className="arcade-btn arcade-btn--gold" onClick={() => { soundEngine.playSfx('ui_click'); onClose(); }}>
              关闭
            </button>
          </div>
        }
      >
        <div className="exp-museum-root">
          <div className="exp-museum-stats">
            <div className="exp-museum-stat">
              <span className="exp-museum-stat__label"><Coins size={13} color="var(--gold-bright)" /> 云钞余额</span>
              <strong className="exp-museum-stat__val mono-num">{formatJingchao(stash.jingchao)}</strong>
            </div>
            <div className="exp-museum-stat">
              <span className="exp-museum-stat__label"><Gem size={13} color="var(--jade-bright)" /> 馆藏收录</span>
              <strong className="exp-museum-stat__val mono-num">{progress.unlockedCount} / {progress.totalCount}</strong>
            </div>
            <div className="exp-museum-stat">
              <span className="exp-museum-stat__label"><Sparkles size={13} color="#C985FF" /> 套装共鸣</span>
              <strong className="exp-museum-stat__val mono-num">{unlockedSetCount} / {RELIC_SETS.length}</strong>
            </div>
            <div className="exp-museum-stat">
              <span className="exp-museum-stat__label"><Trophy size={13} color="var(--gold-bright)" /> 单局最高</span>
              <strong className="exp-museum-stat__val mono-num">{formatJingchao(stash.bestRaidValue)}</strong>
            </div>
          </div>

          <div className="exp-museum-toolbar">
            <div className="exp-prep-tabs" role="tablist" aria-label="珍宝馆视图">
              <button type="button" role="tab" aria-selected={viewMode === 'items'} className={`exp-prep-tab ${viewMode === 'items' ? 'exp-prep-tab--active' : ''}`} onClick={() => { soundEngine.playSfx('ui_click'); setViewMode('items'); }}>
                <Gem size={13} /> 藏品展柜
              </button>
              <button type="button" role="tab" aria-selected={viewMode === 'sets'} className={`exp-prep-tab ${viewMode === 'sets' ? 'exp-prep-tab--active' : ''}`} onClick={() => { soundEngine.playSfx('ui_click'); setViewMode('sets'); }}>
                <Crown size={13} /> 套装共鸣 ({unlockedSetCount}/{RELIC_SETS.length})
              </button>
            </div>

            {viewMode === 'items' ? (
              <div className="exp-museum-filters" role="tablist" aria-label="品阶筛选">
                <button type="button" role="tab" aria-selected={filter === 'all'} className={`exp-museum-pill ${filter === 'all' ? 'exp-museum-pill--active' : ''}`} onClick={() => { soundEngine.playSfx('ui_click'); setFilter('all'); }}>
                  全部 <span className="mono-num">{progress.unlockedCount}/{progress.totalCount}</span>
                </button>
                {LOOT_RARITY_ORDER_DESC.map((rarity) => {
                  const meta = LOOT_RARITY_META[rarity];
                  const counts = progress.byRarity[rarity];
                  return (
                    <button
                      key={rarity}
                      type="button"
                      role="tab"
                      aria-selected={filter === rarity}
                      style={{ '--loot-color': meta.color, '--loot-glow': meta.glowColor, '--loot-bg': meta.badgeBg, '--loot-text': meta.textColor } as CSSProperties}
                      className={`exp-museum-pill ${filter === rarity ? 'exp-museum-pill--active' : ''}`}
                      onClick={() => { soundEngine.playSfx('ui_click'); setFilter(rarity); }}
                    >
                      {meta.labelZh} <span className="mono-num">{counts.unlocked}/{counts.total}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {viewMode === 'sets' ? (
            <div className="exp-sets-grid">
              {RELIC_SETS.map((setDef) => {
                const ownedCount = setDef.itemIds.filter((id) => (stash.museum[id]?.extractedCount ?? 0) > 0).length;
                const active = ownedCount >= setDef.itemIds.length;
                return (
                  <div
                    key={setDef.id}
                    className={`exp-set-card ${active ? 'exp-set-card--active' : ''}`}
                    style={{ '--exp-accent': setDef.accentColor } as CSSProperties}
                  >
                    <div className="exp-set-card__head">
                      <span className="exp-set-card__name">{setDef.nameZh}</span>
                      <span className={`exp-set-card__status mono-num ${active ? 'exp-set-card__status--on' : ''}`}>
                        {active ? <CheckCircle2 size={13} /> : null} {ownedCount}/{setDef.itemIds.length}
                      </span>
                    </div>
                    <div className="exp-set-card__bonus">{setDef.bonusLabelZh}</div>
                    <div className="exp-set-card__items">
                      {setDef.itemIds.map((id) => {
                        const def = LOOT_BY_ID[id];
                        const owned = (stash.museum[id]?.extractedCount ?? 0) > 0;
                        return (
                          <div key={id} className={`exp-set-chip ${owned ? 'exp-set-chip--owned' : ''}`} title={def?.nameZh ?? id}>
                            <ExpeditionItemIcon itemId={id} size={32} className="exp-set-chip__icon" />
                            <span className="exp-set-chip__name">{def?.nameZh ?? id}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="exp-museum-grid">
              {visibleItems.map((item) => {
                const entry = stash.museum[item.id];
                const unlocked = Boolean(entry && entry.extractedCount > 0);
                const meta = LOOT_RARITY_META[item.rarity];
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!unlocked}
                    style={{ '--loot-color': meta.color, '--loot-glow': meta.glowColor, '--loot-bg': meta.badgeBg, '--loot-text': meta.textColor } as CSSProperties}
                    className={`exp-museum-card ${unlocked ? 'exp-museum-card--unlocked' : 'exp-museum-card--locked'} ${unlocked && selectedId === item.id ? 'exp-museum-card--selected' : ''}`}
                    onClick={() => { if (!unlocked) return; soundEngine.playSfx('ui_click'); setSelectedId(item.id); }}
                  >
                    {unlocked && entry ? <span className="exp-museum-card__count mono-num">×{entry.extractedCount}</span> : null}
                    <div className="exp-museum-card__visual">
                      <ExpeditionItemIcon itemId={item.id} alt={item.nameZh} className="exp-museum-card__img" />
                    </div>
                    <div className="exp-museum-card__name">{item.nameZh}</div>
                    <div className="exp-museum-card__val mono-num">
                      {unlocked && entry ? formatJingchao(entry.highestValue) : '未收录'}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </ArcadeDialog>

      <ArcadeDialog
        open={Boolean(open && selectedItem && selectedEntry && selectedRarity)}
        onClose={() => setSelectedId(null)}
        titleZh={selectedItem?.nameZh ?? '珍宝鉴赏'}
        icon={<Gem size={18} color={selectedRarity?.color ?? 'var(--gold-bright)'} />}
        maxWidth={500}
        footer={
          <div className="exp-museum-lightbox-foot">
            <div className="exp-museum-lightbox-nav">
              {canNavigate ? (
                <>
                  <button type="button" className="arcade-btn arcade-btn--ghost arcade-btn--sm" onClick={() => stepSelection(-1)}>
                    <ChevronLeft size={15} /> 上一件
                  </button>
                  <button type="button" className="arcade-btn arcade-btn--ghost arcade-btn--sm" onClick={() => stepSelection(1)}>
                    下一件 <ChevronRight size={15} />
                  </button>
                </>
              ) : null}
            </div>
            <button type="button" className="arcade-btn arcade-btn--gold" autoFocus onClick={() => { soundEngine.playSfx('ui_click'); setSelectedId(null); }}>
              关闭
            </button>
          </div>
        }
      >
        {selectedItem && selectedEntry && selectedRarity ? (
          <div className="exp-museum-lightbox" style={{ '--loot-color': selectedRarity.color, '--loot-glow': selectedRarity.glowColor, '--loot-bg': selectedRarity.badgeBg, '--loot-text': selectedRarity.textColor } as CSSProperties}>
            <div className="exp-museum-lightbox__stage">
              <span className="exp-museum-detail__rarity exp-museum-lightbox__rarity">
                {selectedRarity.labelZh} · {ITEM_KIND_ZH[selectedItem.itemKind]}
              </span>
              <span className="exp-museum-card__count mono-num">×{selectedEntry.extractedCount}</span>
              <ExpeditionItemIcon itemId={selectedItem.id} alt={selectedItem.nameZh} className="exp-museum-lightbox__img" />
            </div>
            <div className="exp-museum-lightbox__stats mono-num">
              <strong className="exp-museum-lightbox__val">最高估值 {formatJingchao(selectedEntry.highestValue)}</strong>
              <span className="exp-museum-detail__meta">
                <Grid2x2 size={13} /> {selectedItem.gridW}×{selectedItem.gridH}
                <Scale size={13} /> {selectedItem.weight}kg
                <MapPin size={13} /> {ORIGIN_REGION_ZH[selectedItem.originRegion]}
              </span>
            </div>
            <p className="exp-museum-lightbox__lore">{selectedItem.loreZh}</p>
          </div>
        ) : null}
      </ArcadeDialog>
    </>
  );
}
