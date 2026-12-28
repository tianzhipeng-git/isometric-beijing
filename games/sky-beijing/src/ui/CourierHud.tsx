import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Package,
  Scale,
  Sparkles,
  Star,
  Wind,
} from 'lucide-react';
import { getCourierIconUrl } from '../art/imageSprites';
import { soundEngine } from '../audio/soundEngine';
import type { ModeAction } from '../game/modes/types';
import {
  CARGO_TRAIT_META,
  type CourierDeliveryToast,
  type CourierHudState,
} from '../types';
import '../styles/courier-hud.css';

export interface CourierHudProps {
  state: CourierHudState;
  clockSec?: number | null;
  clockUrgent?: boolean;
  onDispatchAction: (action: ModeAction) => void;
}

const fmtYuan = (n: number) => `¥${Math.max(0, Math.round(n)).toLocaleString('zh-CN')}`;
const fmtClock = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
};

export function CourierHud({
  state,
  clockSec = null,
  clockUrgent = false,
  onDispatchAction,
}: CourierHudProps) {
  const [visibleToast, setVisibleToast] = useState<CourierDeliveryToast | null>(null);
  const shownKeyRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastDeliveryRef = useRef(state.lastDelivery);
  lastDeliveryRef.current = state.lastDelivery;

  const deliveryKey = state.lastDelivery
    ? `${state.lastDelivery.orderId}:${state.lastDelivery.atSec}`
    : null;

  useEffect(() => {
    const toast = lastDeliveryRef.current;
    if (!deliveryKey || !toast || deliveryKey === shownKeyRef.current) return;
    shownKeyRef.current = deliveryKey;
    setVisibleToast(toast);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setVisibleToast(null);
    }, 3200);
  }, [deliveryKey]);

  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
  }, []);

  const { pack, activeCapture, recommendedOrder } = state;
  const nextWaypoint = state.waypoints[0] ?? null;
  const earningsPct =
    state.targetEarnings > 0
      ? Math.max(0, Math.min(100, Math.round((state.earnings / state.targetEarnings) * 100)))
      : 100;
  const weightPct = Math.max(0, Math.min(100, Math.round(pack.loadRatio * 100)));
  const weightClass = pack.isOverloaded
    ? 'cr-hud-weight cr-hud-weight--over'
    : pack.isHeavy
      ? 'cr-hud-weight cr-hud-weight--heavy'
      : 'cr-hud-weight';

  const canQuickAccept =
    !state.drawerOpen &&
    Boolean(recommendedOrder) &&
    state.activeOrderCount < state.maxConcurrentOrders;

  return (
    <div className="cr-hud" aria-label="云端专送仪表">
      {/* Bottom-Left Stack: Delivery Toast / Notices docked cleanly above Instrument Panel */}
      <div className="cr-hud-left-stack">
        {state.skillSynergyActiveNameZh || state.feedbackNotice || visibleToast ? (
          <div className="cr-hud-feed-stack">
            {state.skillSynergyActiveNameZh ? (
              <div className="cr-hud-synergy" role="status">
                <Sparkles size={13} />
                <span>{state.skillSynergyActiveNameZh} 生效中</span>
              </div>
            ) : null}

            {state.feedbackNotice ? (
              <div className="cr-hud-notice" role="status">
                {state.feedbackNotice}
              </div>
            ) : null}

            {visibleToast ? (
              <div
                key={`${visibleToast.orderId}:${visibleToast.atSec}`}
                className="cr-hud-toast lacquer-panel"
                role="status"
                aria-live="polite"
              >
                <CheckCircle2 size={16} color="var(--jade-bright)" />
                <div className="cr-hud-toast__body">
                  <div className="cr-hud-toast__name">{visibleToast.cargoNameZh} 已送达</div>
                  <div className="cr-hud-toast__meta mono-num">
                    <span className="cr-hud-toast__pay">+{fmtYuan(visibleToast.payout)}</span>
                    {visibleToast.onTime ? <span className="cr-hud-toast__tag">准时</span> : null}
                    {visibleToast.perfectCondition ? (
                      <span className="cr-hud-toast__tag">完好</span>
                    ) : null}
                    <span
                      className={
                        visibleToast.ratingDelta < 0
                          ? 'cr-hud-toast__star cr-hud-toast__star--neg'
                          : 'cr-hud-toast__star'
                      }
                    >
                      {visibleToast.ratingDelta >= 0 ? '+' : ''}
                      {visibleToast.ratingDelta.toFixed(2)}★
                    </span>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <section className="cr-hud-panel lacquer-panel" aria-label="班次与载重">
        <div className="cr-hud-head">
          <div className="cr-hud-head__left">
            <span className="cr-hud-badge">{state.shiftBadgeZh}</span>
            <span
              className={`cr-hud-surge mono-num ${state.rushActive ? 'cr-hud-surge--rush' : ''}`}
            >
              {state.rushActive
                ? `${state.surgeMult.toFixed(1)}× 高峰`
                : state.rushStartsInSec > 0 && state.rushStartsInSec <= 30
                  ? `${Math.ceil(state.rushStartsInSec)}s 爆单`
                  : `${state.surgeMult.toFixed(1)}×`}
            </span>
            {clockSec !== null ? (
              <span
                className={`cr-hud-clock mono-num ${clockUrgent ? 'cr-hud-clock--urgent' : ''}`}
              >
                <Clock size={10} />
                {fmtClock(clockSec)}
              </span>
            ) : null}
          </div>
          <span
            className={`cr-hud-rating mono-num ${
              state.shiftRating < 3.4 ? 'cr-hud-rating--low' : ''
            }`}
          >
            <Star size={12} fill="currentColor" />
            {state.shiftRating.toFixed(2)}
          </span>
        </div>

        <div className="cr-hud-progress">
          <div className="cr-hud-progress__row">
            <span className="cr-hud-earnings mono-num">{fmtYuan(state.earnings)}</span>
            <span className="cr-hud-orders mono-num">
              {state.deliveredCount}/{state.targetOrders} 单
              {state.chainCount >= 2 ? (
                <span className="cr-hud-chain">×{state.chainCount}</span>
              ) : null}
            </span>
          </div>
          <div className="cr-hud-track" title={`目标营收 ${fmtYuan(state.targetEarnings)}`}>
            <div className="cr-hud-track__fill" style={{ width: `${earningsPct}%` }} />
          </div>
        </div>

        <div className={weightClass}>
          <div className="cr-hud-weight__row">
            <span className="cr-hud-weight__label">
              <Scale size={11} /> 载重
              {pack.isOverloaded ? (
                <span className="cr-hud-weight__penalty mono-num">
                  超载 -{pack.speedPenaltyPct}%速
                </span>
              ) : pack.isHeavy ? (
                <span className="cr-hud-weight__penalty mono-num">
                  -{pack.speedPenaltyPct}%速 -{pack.climbPenaltyPct}%爬
                </span>
              ) : null}
            </span>
            <span className="mono-num">
              {pack.carriedWeightKg.toFixed(1)}/{pack.maxWeightKg} kg
            </span>
          </div>
          <div className="cr-hud-track">
            <div className="cr-hud-weight__fill" style={{ width: `${weightPct}%` }} />
          </div>
        </div>

        {nextWaypoint ? (
          <div className="cr-hud-next-stop" aria-label="下一航点">
            <span className={`cr-route-kind cr-route-kind--${nextWaypoint.kind}`}>
              {nextWaypoint.kind === 'pickup' ? '取' : '送'}
            </span>
            <span className="cr-hud-next-stop__name">{nextWaypoint.nameZh}</span>
            <span className="cr-hud-next-stop__meta mono-num">
              {nextWaypoint.distanceKm.toFixed(1)}km · {Math.max(0, Math.ceil(nextWaypoint.slaRemainingSec))}s
            </span>
          </div>
        ) : null}

        {pack.parcels.length > 0 ? (
          <div className="cr-hud-parcels" aria-label="在途货品状态">
            {pack.parcels.map((parcel) => {
              const traitMeta = CARGO_TRAIT_META[parcel.trait];
              const condPct = Math.max(0, Math.min(100, Math.round(parcel.condition01 * 100)));
              const isWarn = Boolean(parcel.alertHintZh) || parcel.condition01 < 0.35 || parcel.slaRemainingSec < 12;
              return (
                <div
                  key={parcel.orderId}
                  className={`cr-hud-parcel-chip ${isWarn ? 'cr-hud-parcel-chip--warn' : ''}`}
                  style={{ '--trait-color': traitMeta.color } as CSSProperties}
                  title={`${parcel.cargoNameZh} · 品相 ${condPct}%`}
                >
                  <img
                    src={getCourierIconUrl(parcel.iconId)}
                    alt={parcel.cargoNameZh}
                    className="cr-hud-parcel-chip__img"
                  />
                  <div className="cr-hud-parcel-chip__info">
                    <div className="cr-hud-parcel-chip__top mono-num">
                      <span className="cr-hud-parcel-chip__cue">
                        {parcel.alertHintZh ?? `${condPct}%`}
                      </span>
                      <span>{Math.max(0, Math.ceil(parcel.slaRemainingSec))}s</span>
                    </div>
                    <div className="cr-hud-parcel-chip__bar">
                      <div
                        className="cr-hud-parcel-chip__bar-fill"
                        style={{ width: `${condPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        <button
          type="button"
          className={`cr-hud-drawer-btn ${state.drawerOpen ? 'cr-hud-drawer-btn--open' : ''}`}
          onClick={() => {
            soundEngine.playSfx('ui_click');
            onDispatchAction({ type: 'courier_toggle_drawer' });
          }}
        >
          <span className="cr-hud-drawer-btn__left">
            <Package size={13} />
            <span className="mono-num">
              货箱 {pack.usedCells}/{pack.totalCells}
            </span>
            <span className="cr-hud-drawer-btn__sep">·</span>
            <span className="mono-num">待接 {state.availableOrders.length}</span>
          </span>
          <kbd className="keycap">Tab</kbd>
        </button>
        </section>
      </div>

      {/* Blocked Capture Warning Banner (world renderer owns the normal capture progress arc) */}
      {activeCapture?.blockedReason ? (
        <div className="cr-hud-capture-blocked lacquer-panel" role="alert">
          <AlertTriangle size={16} color="#ff6b78" />
          <span className="cr-hud-capture-blocked__name">{activeCapture.nameZh}</span>
          <span className="cr-hud-capture-blocked__reason">{activeCapture.blockedReason}</span>
        </div>
      ) : null}

      {/* Bottom-Center [G] Quick-Accept Recommended Order Toast */}
      {canQuickAccept && recommendedOrder ? (
        <div
          className="cr-hud-quick-order lacquer-panel"
          style={
            {
              '--trait-color': CARGO_TRAIT_META[recommendedOrder.trait].color,
              '--trait-bg': CARGO_TRAIT_META[recommendedOrder.trait].badgeBg,
            } as CSSProperties
          }
          role="region"
          aria-label="顺路推荐订单"
        >
          <div className="cr-hud-quick-order__thumb">
            <img
              src={getCourierIconUrl(recommendedOrder.iconId)}
              alt={recommendedOrder.cargoNameZh}
            />
          </div>
          <div className="cr-hud-quick-order__body">
            <div className="cr-hud-quick-order__route">
              <span className="cr-hud-quick-order__route-text">
                {recommendedOrder.pickupNameZh} → {recommendedOrder.dropoffNameZh}
              </span>
              <span className="cr-trait-pill">
                {CARGO_TRAIT_META[recommendedOrder.trait].labelZh}
              </span>
              {recommendedOrder.corridorNameZh ? (
                <span className="cr-hud-corridor-tag">
                  <Wind size={9} style={{ verticalAlign: '-1px', marginRight: 2 }} />
                  {recommendedOrder.corridorNameZh}
                </span>
              ) : null}
            </div>
            <div className="cr-hud-quick-order__meta mono-num">
              <span className="cr-hud-quick-order__pay">
                {fmtYuan(recommendedOrder.estimatedPayout)}
              </span>
              <span>{recommendedOrder.distanceKm.toFixed(1)} km</span>
              <span>{recommendedOrder.weightKg.toFixed(1)} kg</span>
              <span>
                {recommendedOrder.gridW}×{recommendedOrder.gridH}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="arcade-btn arcade-btn--gold arcade-btn--sm"
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onDispatchAction({ type: 'courier_accept_order', orderId: recommendedOrder.id });
            }}
          >
            <kbd className="keycap">G</kbd> 接单
          </button>
        </div>
      ) : null}
    </div>
  );
}
