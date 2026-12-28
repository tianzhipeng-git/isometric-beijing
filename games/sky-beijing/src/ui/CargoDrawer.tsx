import { useEffect, useState, type CSSProperties } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Flame,
  KeyRound,
  Package,
  Scale,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { LOOT_BY_ID } from '../data/expeditionLoot';
import type { ModeAction } from '../game/modes/types';
import type { ExpeditionHudState } from '../game/types';
import { LOOT_RARITY_META, type CargoPlacement } from '../types/expedition';
import { ExpeditionItemIcon } from './ExpeditionItemIcon';
import { useMobileViewport } from './useMobileViewport';

export interface CargoDrawerProps {
  state: ExpeditionHudState;
  onDispatchAction: (action: ModeAction) => void;
}

const fmtYuan = (v: number): string => `¥${Math.max(0, Math.round(v)).toLocaleString()}`;
const fmtYuanShort = (v: number): string => {
  const n = Math.max(0, Math.round(v));
  if (n >= 10_000) {
    const w = n / 10_000;
    return `¥${w >= 100 || n % 10_000 === 0 ? Math.round(w) : w.toFixed(1)}万`;
  }
  return `¥${n.toLocaleString()}`;
};

const fitsIn = (w: number, h: number, cols: number, rows: number): boolean =>
  (w <= cols && h <= rows) || (h <= cols && w <= rows);

interface ContainerGridProps {
  cols: number;
  rows: number;
  placements: readonly CargoPlacement[];
  selectedId: string | null;
  variant: 'cargo' | 'safe';
  onSelect: (instanceId: string) => void;
  onHover: (instanceId: string | null) => void;
  onDoubleClickItem: (placement: CargoPlacement) => void;
}

function buildItemHoverTitle(
  def: (typeof LOOT_BY_ID)[string] | undefined,
  p: CargoPlacement,
  variant: 'cargo' | 'safe'
): string {
  const base = `${def?.nameZh ?? p.itemId} · ${fmtYuan(p.value)}`;
  if (def?.volatility) {
    const stabPct = Math.round((p.stability01 ?? 1) * 100);
    const explodeNote = def.volatility.explodeDamage > 0 ? `，归零损毁并爆炸 -${def.volatility.explodeDamage} 耐久` : '，归零损毁';
    return `${base}｜稳定度 ${stabPct}%（受击下降${explodeNote}）｜热度 +${def.volatility.heatPerSec}/s｜禁入安全箱`;
  }
  return `${base}（双击${variant === 'cargo' ? '移入安全箱' : '移出至货舱'}）`;
}

function ContainerGrid({ cols, rows, placements, selectedId, variant, onSelect, onHover, onDoubleClickItem }: ContainerGridProps) {
  return (
    <div
      className={`exp-cargo-grid exp-cargo-grid--${variant}`}
      style={{ '--grid-cols': cols, '--grid-rows': rows } as CSSProperties}
    >
      <div className="exp-cargo-grid__cells" aria-hidden="true">
        {Array.from({ length: cols * rows }).map((_, i) => (
          <div key={i} className="exp-cargo-cell" />
        ))}
      </div>

      <div className="exp-cargo-grid__items">
        {placements.map((p) => {
          const def = LOOT_BY_ID[p.itemId];
          const rarity = def?.rarity ?? 'green';
          const meta = LOOT_RARITY_META[rarity];
          const isSelected = selectedId === p.instanceId;
          const isContraband = def?.itemKind === 'contraband';
          return (
            <button
              key={p.instanceId}
              type="button"
              className={`exp-cargo-item exp-cargo-item--${rarity} ${isSelected ? 'exp-cargo-item--selected' : ''} ${
                isContraband ? 'exp-cargo-item--contraband' : ''
              }`}
              style={{
                gridColumn: `${p.col + 1} / span ${p.width}`,
                gridRow: `${p.row + 1} / span ${p.height}`,
                '--rarity-color': meta.color,
                '--rarity-glow': meta.glowColor,
                '--rarity-bg': meta.badgeBg,
              } as CSSProperties}
              onClick={() => onSelect(p.instanceId)}
              onMouseEnter={() => onHover(p.instanceId)}
              onMouseLeave={() => onHover(null)}
              onDoubleClick={() => onDoubleClickItem(p)}
              aria-pressed={isSelected}
              title={buildItemHoverTitle(def, p, variant)}
            >
              <ExpeditionItemIcon itemId={p.itemId} alt={def?.nameZh ?? ''} className="exp-cargo-item__img" />
              {variant === 'cargo' && (rarity === 'red' || isContraband) ? (
                <span className="exp-cargo-item__bounty-dot" title={isContraband ? '高危违禁品 · 禁入安全箱' : '货舱大红触发通缉'}>
                  {isContraband ? <Flame size={10} /> : <AlertTriangle size={10} />}
                </span>
              ) : null}
              {p.stability01 !== undefined ? (
                <span className="exp-cargo-item__stab" aria-label={`稳定度 ${Math.round(p.stability01 * 100)}%`}>
                  <span style={{ width: `${Math.round(p.stability01 * 100)}%` }} />
                </span>
              ) : null}
              <span className="exp-cargo-item__name">{def?.nameZh ?? p.itemId}</span>
              <span className="exp-cargo-item__val mono-num">{fmtYuanShort(p.value)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CargoDrawer({ state, onDispatchAction }: CargoDrawerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const { isTouchDevice, isMobileLandscape } = useMobileViewport();
  const isTouchUi = isTouchDevice || isMobileLandscape;
  const { cargo } = state;

  const selected = selectedId ? cargo.placements.find((p) => p.instanceId === selectedId) ?? null : null;
  const inspected = hoveredId
    ? cargo.placements.find((p) => p.instanceId === hoveredId) ?? selected
    : selected;
  const inspectedDef = inspected ? LOOT_BY_ID[inspected.itemId] ?? null : null;
  const actionTarget = selected ?? inspected;
  const actionTargetDef = actionTarget ? LOOT_BY_ID[actionTarget.itemId] ?? null : null;

  useEffect(() => {
    if (!state.drawerOpen) { setSelectedId(null); setHoveredId(null); return; }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onDispatchAction({ type: 'cargo_toggle_drawer', open: false });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [state.drawerOpen, onDispatchAction]);

  if (!state.drawerOpen) return null;

  const closeDrawer = () => onDispatchAction({ type: 'cargo_toggle_drawer', open: false });
  const handleDoubleClickTransfer = (placement: CargoPlacement) => {
    const def = LOOT_BY_ID[placement.itemId];
    if (!def) return;
    if (placement.container === 'cargo') {
      const allowed = def.safeBoxAllowed !== false;
      const fits = allowed && fitsIn(def.gridW, def.gridH, cargo.safeDims.cols, cargo.safeDims.rows);
      if (fits) {
        onDispatchAction({ type: 'cargo_move_to_safe', instanceId: placement.instanceId });
      }
      setSelectedId(placement.instanceId);
    } else if (fitsIn(def.gridW, def.gridH, cargo.cargoDims.cols, cargo.cargoDims.rows)) {
      onDispatchAction({ type: 'cargo_move_to_bay', instanceId: placement.instanceId });
      setSelectedId(placement.instanceId);
    }
  };
  const safeAllowed = actionTargetDef?.safeBoxAllowed !== false;
  const canFitSafe = Boolean(actionTargetDef && safeAllowed && fitsIn(actionTargetDef.gridW, actionTargetDef.gridH, cargo.safeDims.cols, cargo.safeDims.rows));
  const canFitBay = Boolean(actionTargetDef && fitsIn(actionTargetDef.gridW, actionTargetDef.gridH, cargo.cargoDims.cols, cargo.cargoDims.rows));
  const weightWarn = cargo.isOverloaded || cargo.weightRatio01 > 0.8;
  const keycards = Object.entries(state.keycards ?? {}).filter(([, c]) => c > 0);
  const consumables = state.consumables ?? [];

  return (
    <div
      className="exp-cargo-backdrop"
      role="dialog"
      aria-modal="false"
      aria-label="战术货舱与安全箱"
      onPointerDown={(e) => { if (e.target === e.currentTarget) closeDrawer(); }}
    >
      <div className="exp-cargo-drawer lacquer-panel">
        <div className="exp-cargo-header">
          <div className="exp-cargo-header__title-group">
            <Package size={18} className="exp-cargo-header__icon" />
            <h2 className="exp-cargo-header__title">战术货舱</h2>
            <span className="exp-cargo-slowmo mono-num">已暂停</span>
          </div>

          <div className="exp-cargo-header__stats mono-num">
            <span className="exp-cargo-stat-total">{fmtYuan(cargo.totalValue)}</span>
            <span className={`exp-cargo-stat-weight ${weightWarn ? 'exp-cargo-stat-weight--warn' : ''}`}>
              <Scale size={12} /> {cargo.totalWeight.toFixed(1)}/{cargo.maxWeight}kg
            </span>
            <button type="button" className="arcade-btn arcade-btn--jade arcade-btn--sm" onClick={closeDrawer}>
              <kbd className="keycap">Tab</kbd> 继续飞行
            </button>
          </div>
        </div>

        {(consumables.length > 0 || keycards.length > 0) ? (
          <div className="exp-cargo-belt">
            {consumables.map((slot) => {
              const ready = slot.remaining > 0 && slot.cooldownRemaining <= 0;
              return (
                <button
                  key={slot.slotIndex}
                  type="button"
                  disabled={!ready}
                  className="exp-cargo-belt-btn mono-num"
                  style={{ '--exp-accent': slot.accentColor } as CSSProperties}
                  onClick={() => onDispatchAction({ type: 'expedition_use_consumable', slotIndex: slot.slotIndex })}
                >
                  <kbd className="keycap">{slot.slotIndex + 1}</kbd> {slot.nameZh} ×{slot.remaining}
                </button>
              );
            })}
            {keycards.map(([id, cnt]) => (
              <span key={id} className="exp-cargo-key-chip mono-num">
                <KeyRound size={11} /> {LOOT_BY_ID[id]?.nameZh ?? id} ×{cnt}
              </span>
            ))}
          </div>
        ) : null}

        <div className="exp-cargo-body">
          <section className="exp-cargo-section">
            <div className="exp-cargo-section__head">
              <span className="exp-cargo-section__title">
                <Package size={14} /> 普通货舱
                <span className="exp-cargo-section__cells mono-num">{cargo.bayUsedCells}/{cargo.bayTotalCells} 格</span>
              </span>
              <span className="exp-cargo-section__val mono-num">{fmtYuan(cargo.bayValue)}</span>
            </div>
            <ContainerGrid
              cols={cargo.cargoDims.cols}
              rows={cargo.cargoDims.rows}
              placements={cargo.bayPlacements}
              selectedId={selected?.instanceId ?? null}
              variant="cargo"
              onSelect={(id) => setSelectedId((prev) => (prev === id ? null : id))}
              onHover={isTouchUi ? () => {} : setHoveredId}
              onDoubleClickItem={isTouchUi ? () => {} : handleDoubleClickTransfer}
            />
          </section>

          <section className="exp-cargo-section exp-cargo-section--safe">
            <div className="exp-cargo-section__head">
              <span className="exp-cargo-section__title exp-cargo-section__title--safe">
                <ShieldCheck size={14} /> 安全箱
                <span className="exp-cargo-section__cells mono-num">
                  {cargo.safeUsedCells}/{cargo.safeTotalCells} 格{isTouchUi ? '' : ' · 双击移入/移出'}
                </span>
              </span>
              <span className="exp-cargo-section__val exp-cargo-section__val--safe mono-num">{fmtYuan(cargo.safeValue)}</span>
            </div>
            <ContainerGrid
              cols={cargo.safeDims.cols}
              rows={cargo.safeDims.rows}
              placements={cargo.safePlacements}
              selectedId={selected?.instanceId ?? null}
              variant="safe"
              onSelect={(id) => setSelectedId((prev) => (prev === id ? null : id))}
              onHover={isTouchUi ? () => {} : setHoveredId}
              onDoubleClickItem={isTouchUi ? () => {} : handleDoubleClickTransfer}
            />
          </section>
        </div>

        <div className="exp-cargo-footer">
          {inspected && inspectedDef ? (
            <>
              <div className="exp-cargo-inspector">
                <div className="exp-cargo-inspector__thumb" style={{ '--rarity-color': LOOT_RARITY_META[inspectedDef.rarity].color } as CSSProperties}>
                  <ExpeditionItemIcon itemId={inspectedDef.id} alt={inspectedDef.nameZh} />
                </div>
                <div className="exp-cargo-inspector__meta">
                  <div className="exp-cargo-inspector__row">
                    <span className="exp-cargo-inspector__name">{inspectedDef.nameZh}</span>
                    <span
                      className="exp-cargo-inspector__rarity"
                      style={{
                        color: LOOT_RARITY_META[inspectedDef.rarity].textColor,
                        background: LOOT_RARITY_META[inspectedDef.rarity].badgeBg,
                        borderColor: LOOT_RARITY_META[inspectedDef.rarity].color,
                      }}
                    >
                      {LOOT_RARITY_META[inspectedDef.rarity].labelZh}
                    </span>
                    {inspectedDef.safeBoxAllowed === false ? <span className="exp-cargo-ban-tag">禁入安全箱</span> : null}
                  </div>
                  <div className="exp-cargo-inspector__nums mono-num">
                    <span className="exp-cargo-inspector__price">{fmtYuan(inspected.value)}</span>
                    <span>{inspectedDef.weight} kg</span>
                    <span>{inspectedDef.gridW}×{inspectedDef.gridH} 格</span>
                    {inspected.stability01 !== undefined ? (
                      <span className="exp-cargo-stab-text">稳定度 {Math.round(inspected.stability01 * 100)}%</span>
                    ) : null}
                  </div>
                  {inspectedDef.volatility ? (
                    <div className="exp-cargo-inspector__warn">
                      受击掉稳定度（归零损毁{inspectedDef.volatility.explodeDamage > 0 ? `并爆炸 -${inspectedDef.volatility.explodeDamage} 耐久` : ''}）· 携带持续升温 +{inspectedDef.volatility.heatPerSec}/s
                    </div>
                  ) : null}
                </div>
              </div>

              {selected && actionTarget && actionTargetDef ? (
                <div className="exp-cargo-actions">
                  {actionTarget.container === 'cargo' ? (
                    <button
                      type="button"
                      className="arcade-btn arcade-btn--gold arcade-btn--sm"
                      disabled={!canFitSafe}
                      title={!safeAllowed ? '高危违禁品禁止移入安全箱' : canFitSafe ? '移入安全箱' : '安全箱尺寸不足'}
                      onClick={() => onDispatchAction({ type: 'cargo_move_to_safe', instanceId: actionTarget.instanceId })}
                    >
                      <ArrowDownToLine size={14} /> {safeAllowed ? '移入安全箱' : '禁入安全箱'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="arcade-btn arcade-btn--sm"
                      disabled={!canFitBay}
                      onClick={() => onDispatchAction({ type: 'cargo_move_to_bay', instanceId: actionTarget.instanceId })}
                    >
                      <ArrowUpFromLine size={14} /> 移出至货舱
                    </button>
                  )}
                  <button
                    type="button"
                    className="arcade-btn arcade-btn--ghost arcade-btn--sm exp-cargo-drop-btn"
                    onClick={() => {
                      onDispatchAction({
                        type: actionTargetDef.itemKind === 'contraband' ? 'expedition_jettison_contraband' : 'cargo_drop_item',
                        instanceId: actionTarget.instanceId,
                      });
                      setSelectedId(null);
                    }}
                  >
                    <Trash2 size={14} /> {actionTargetDef.itemKind === 'contraband' ? '抛弃违禁' : '丢弃'}
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <div className="exp-cargo-hint">
              <span>{isTouchUi ? '点击物品后可移入安全箱或丢弃' : '悬停预览详情，点击操作，双击快速移入/移出安全箱'}</span>
              <button type="button" className="icon-btn" onClick={closeDrawer} aria-label="关闭货舱" style={{ width: 28, height: 28 }}>
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
