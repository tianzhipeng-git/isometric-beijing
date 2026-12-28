import { useState, type CSSProperties } from 'react';
import {
  Flame,
  Package,
  RotateCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { getCourierIconUrl } from '../art/imageSprites';
import { soundEngine } from '../audio/soundEngine';
import type { ModeAction } from '../game/modes/types';
import {
  CARGO_SLOT_META,
  CARGO_TRAIT_META,
  type CargoPackSummary,
  type PlacedParcel,
} from '../types';

export interface CourierPackGridProps {
  pack: CargoPackSummary;
  onDispatchAction: (action: ModeAction) => void;
}

export function CourierPackGrid({ pack, onDispatchAction }: CourierPackGridProps) {
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const selected: PlacedParcel | null = selectedOrderId
    ? pack.parcels.find((p) => p.orderId === selectedOrderId) ?? null
    : null;

  const handleCellClick = (col: number, row: number) => {
    if (!selected) return;
    soundEngine.playSfx('ui_click');
    onDispatchAction({
      type: 'courier_move_parcel',
      orderId: selected.orderId,
      col,
      row,
      rotated: selected.rotated,
    });
  };

  const handleRotate = () => {
    if (!selected) return;
    soundEngine.playSfx('ui_click');
    onDispatchAction({ type: 'courier_rotate_parcel', orderId: selected.orderId });
  };

  const handleAutoPack = () => {
    soundEngine.playSfx('ui_click');
    onDispatchAction({ type: 'courier_auto_pack' });
  };

  const handleAbandon = () => {
    if (!selected) return;
    soundEngine.playSfx('ui_click');
    onDispatchAction({ type: 'courier_cancel_order', orderId: selected.orderId });
    setSelectedOrderId(null);
  };

  return (
    <section className="cr-pack-col" aria-label="分区配送箱">
      <div className="cr-col-head">
        <span className="cr-col-title">
          <Package size={15} color="var(--gold-bright)" />
          <span>专业配送箱</span>
          <span className="cr-col-sub mono-num">
            {pack.usedCells}/{pack.totalCells} 格
          </span>
        </span>
        <button
          type="button"
          className="arcade-btn arcade-btn--gold arcade-btn--sm"
          disabled={pack.parcels.length === 0}
          onClick={handleAutoPack}
        >
          <Sparkles size={13} /> 智能理货
        </button>
      </div>

      <div className="cr-slot-legend">
        <span className="cr-slot-legend__item">
          <span className="cr-slot-dot cr-slot-dot--insulated" />
          <span>{CARGO_SLOT_META.insulated.labelZh}（热冷减衰）</span>
        </span>
        <span className="cr-slot-legend__item">
          <span className="cr-slot-dot cr-slot-dot--padded" />
          <span>{CARGO_SLOT_META.padded.labelZh}（易碎减震）</span>
        </span>
        <span className="cr-slot-legend__item">
          <span className="cr-slot-dot cr-slot-dot--standard" />
          <span>{CARGO_SLOT_META.standard.labelZh}</span>
        </span>
      </div>

      <div className="cr-pack-stage lacquer-scroll">
        <div
          className="cr-pack-grid"
          style={
            {
              '--grid-cols': pack.cols,
              '--grid-rows': pack.rows,
            } as CSSProperties
          }
        >
          <div className="cr-pack-grid__cells">
            {pack.cells.map((cell) => {
              const targetable = Boolean(selected);
              return (
                <button
                  key={`${cell.col}-${cell.row}`}
                  type="button"
                  className={`cr-pack-cell cr-pack-cell--${cell.kind} ${
                    targetable ? 'cr-pack-cell--targetable' : ''
                  }`}
                  aria-label={`${CARGO_SLOT_META[cell.kind].labelZh} (${cell.col + 1},${cell.row + 1})`}
                  onClick={() => handleCellClick(cell.col, cell.row)}
                >
                  {cell.kind === 'insulated' ? (
                    <Flame size={11} color="#ff9a4a" className="cr-pack-cell__glyph" aria-hidden="true" />
                  ) : cell.kind === 'padded' ? (
                    <Shield size={11} color="#c985ff" className="cr-pack-cell__glyph" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="cr-pack-grid__parcels">
            {pack.parcels.map((parcel) => {
              const traitMeta = CARGO_TRAIT_META[parcel.trait];
              const isSelected = selected?.orderId === parcel.orderId;
              const condPct = Math.max(0, Math.min(100, Math.round(parcel.condition01 * 100)));
              return (
                <button
                  key={parcel.orderId}
                  type="button"
                  className={`cr-parcel ${isSelected ? 'cr-parcel--selected' : ''}`}
                  style={
                    {
                      gridColumn: `${parcel.col + 1} / span ${parcel.width}`,
                      gridRow: `${parcel.row + 1} / span ${parcel.height}`,
                      '--trait-color': traitMeta.color,
                      '--trait-glow': traitMeta.glowColor,
                      '--trait-bg': traitMeta.badgeBg,
                    } as CSSProperties
                  }
                  aria-pressed={isSelected}
                  onClick={() => {
                    soundEngine.playSfx('ui_click');
                    setSelectedOrderId((prev) => (prev === parcel.orderId ? null : parcel.orderId));
                  }}
                >
                  <img
                    src={getCourierIconUrl(parcel.iconId)}
                    alt={parcel.cargoNameZh}
                    className="cr-parcel__img"
                  />
                  {parcel.slotProtectionActive ? (
                    <span className="cr-parcel__shield" title="专格防护生效">
                      <ShieldCheck size={10} />
                    </span>
                  ) : null}
                  <span className="cr-parcel__name">{parcel.cargoNameZh}</span>
                  <div className="cr-parcel__cond">
                    <div className="cr-parcel__cond-fill" style={{ width: `${condPct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="cr-pack-inspector">
        {selected ? (
          <>
            <div className="cr-pack-inspector__top">
              <div
                className="cr-pack-inspector__thumb"
                style={{ '--trait-color': CARGO_TRAIT_META[selected.trait].color } as CSSProperties}
              >
                <img src={getCourierIconUrl(selected.iconId)} alt={selected.cargoNameZh} />
              </div>
              <div className="cr-pack-inspector__meta">
                <div className="cr-pack-inspector__row">
                  <span className="cr-pack-inspector__name">{selected.cargoNameZh}</span>
                  <span
                    className="cr-trait-pill"
                    style={
                      {
                        '--trait-color': CARGO_TRAIT_META[selected.trait].color,
                        '--trait-bg': CARGO_TRAIT_META[selected.trait].badgeBg,
                      } as CSSProperties
                    }
                  >
                    {CARGO_TRAIT_META[selected.trait].labelZh}
                  </span>
                </div>
                <div className="cr-pack-inspector__nums mono-num">
                  <span>{selected.weightKg.toFixed(1)} kg</span>
                  <span>
                    {selected.width}×{selected.height}
                  </span>
                  <span>品相 {Math.round(selected.condition01 * 100)}%</span>
                  <span>专格 {Math.round(selected.slotCoverage01 * 100)}%</span>
                </div>
              </div>
            </div>

            <div className="cr-pack-inspector__actions">
              <button type="button" className="arcade-btn arcade-btn--sm" onClick={handleRotate}>
                <RotateCw size={13} /> 旋转 90°
              </button>
              <button
                type="button"
                className="arcade-btn arcade-btn--ghost arcade-btn--sm"
                style={{ borderColor: 'rgba(255, 107, 120, 0.55)', color: '#ffb3ba' }}
                onClick={handleAbandon}
              >
                <Trash2 size={13} /> 弃单 (-0.45★)
              </button>
              <span className="cr-col-sub" style={{ marginLeft: 'auto' }}>
                点击格子移位
              </span>
            </div>
          </>
        ) : (
          <div className="cr-pack-hint">
            {pack.parcels.length > 0
              ? '点击货物选中后，点击空格移位或旋转 90°'
              : '接单并低空取件后，货物将装入此箱'}
          </div>
        )}
      </div>
    </section>
  );
}
