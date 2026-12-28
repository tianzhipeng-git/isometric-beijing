import type { CSSProperties } from 'react';
import {
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Navigation,
  Route,
  Wind,
  X,
} from 'lucide-react';
import { getCourierIconUrl } from '../art/imageSprites';
import { soundEngine } from '../audio/soundEngine';
import type { ModeAction } from '../game/modes/types';
import {
  CARGO_TRAIT_META,
  type CourierOrder,
  type CourierWaypoint,
} from '../types';

export interface CourierOrderBoardProps {
  availableOrders: readonly CourierOrder[];
  waypoints: readonly CourierWaypoint[];
  activeOrderCount: number;
  maxConcurrentOrders: number;
  onDispatchAction: (action: ModeAction) => void;
}

const fmtYuan = (n: number) => `¥${Math.max(0, Math.round(n)).toLocaleString('zh-CN')}`;

function canMoveWaypointUp(waypoints: readonly CourierWaypoint[], idx: number): boolean {
  if (idx <= 0) return false;
  const cur = waypoints[idx];
  const prev = waypoints[idx - 1];
  if (cur.kind === 'dropoff' && prev.kind === 'pickup' && prev.orderId === cur.orderId) {
    return false;
  }
  return true;
}

function canMoveWaypointDown(waypoints: readonly CourierWaypoint[], idx: number): boolean {
  if (idx < 0 || idx >= waypoints.length - 1) return false;
  const cur = waypoints[idx];
  const next = waypoints[idx + 1];
  if (cur.kind === 'pickup' && next.kind === 'dropoff' && next.orderId === cur.orderId) {
    return false;
  }
  return true;
}

function canPinWaypointTop(waypoints: readonly CourierWaypoint[], idx: number): boolean {
  if (idx <= 0) return false;
  const cur = waypoints[idx];
  if (cur.kind === 'dropoff') {
    for (let i = 0; i < idx; i++) {
      if (waypoints[i].orderId === cur.orderId && waypoints[i].kind === 'pickup') {
        return false;
      }
    }
  }
  return true;
}

export function CourierOrderBoard({
  availableOrders,
  waypoints,
  activeOrderCount,
  maxConcurrentOrders,
  onDispatchAction,
}: CourierOrderBoardProps) {
  const capacityFull = activeOrderCount >= maxConcurrentOrders;

  return (
    <div className="cr-dispatch-col">
      {/* Live Order Board */}
      <section className="cr-panel-box" aria-label="实时派单台">
        <div className="cr-col-head">
          <span className="cr-col-title">
            <ClipboardList size={15} color="var(--gold-bright)" />
            <span>实时派单台</span>
          </span>
          <span className="cr-col-sub mono-num">
            在途 {activeOrderCount}/{maxConcurrentOrders} 单
          </span>
        </div>

        {availableOrders.length > 0 ? (
          <div className="cr-order-list">
            {availableOrders.map((order) => {
              const traitMeta = CARGO_TRAIT_META[order.trait];
              return (
                <div
                  key={order.id}
                  className={`cr-order-card ${order.isRecommended ? 'cr-order-card--rec' : ''}`}
                  style={
                    {
                      '--trait-color': traitMeta.color,
                      '--trait-bg': traitMeta.badgeBg,
                    } as CSSProperties
                  }
                >
                  <div className="cr-order-card__thumb">
                    <img src={getCourierIconUrl(order.iconId)} alt={order.cargoNameZh} />
                  </div>

                  <div className="cr-order-card__body">
                    <div className="cr-order-card__head">
                      <span className="cr-order-card__route">
                        {order.pickupNameZh} → {order.dropoffNameZh}
                      </span>
                      <span className="cr-trait-pill">{traitMeta.labelZh}</span>
                      {order.corridorNameZh ? (
                        <span className="cr-hud-corridor-tag">
                          <Wind size={9} style={{ verticalAlign: '-1px', marginRight: 2 }} />
                          {order.corridorNameZh}
                        </span>
                      ) : order.isRecommended ? (
                        <span className="cr-hud-corridor-tag">顺路</span>
                      ) : null}
                    </div>
                    <div className="cr-order-card__stats mono-num">
                      <span>{order.distanceKm.toFixed(1)} km</span>
                      <span>{order.weightKg.toFixed(1)} kg</span>
                      <span>
                        {order.gridW}×{order.gridH}
                      </span>
                      <span>{Math.round(order.slaTotalSec)}s</span>
                    </div>
                  </div>

                  <div className="cr-order-card__right">
                    <span className="cr-order-card__pay mono-num">
                      {fmtYuan(order.estimatedPayout)}
                    </span>
                    <button
                      type="button"
                      className={`arcade-btn arcade-btn--sm ${
                        order.isRecommended ? 'arcade-btn--gold' : ''
                      }`}
                      disabled={capacityFull}
                      onClick={() => {
                        soundEngine.playSfx('ui_click');
                        onDispatchAction({ type: 'courier_accept_order', orderId: order.id });
                      }}
                    >
                      {capacityFull ? '已满' : '接单'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="cr-empty">暂无新派单，即将刷新</div>
        )}
      </section>

      {/* Active Route Waypoint Queue */}
      <section className="cr-panel-box" aria-label="航线队列">
        <div className="cr-col-head">
          <span className="cr-col-title">
            <Navigation size={15} color="var(--jade-bright)" />
            <span>航线队列</span>
            <span className="cr-col-sub mono-num">{waypoints.length} 站</span>
          </span>
          <button
            type="button"
            className="arcade-btn arcade-btn--jade arcade-btn--sm"
            disabled={waypoints.length < 2}
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onDispatchAction({ type: 'courier_auto_route' });
            }}
          >
            <Route size={13} /> 智能排线
          </button>
        </div>

        {waypoints.length > 0 ? (
          <div className="cr-route-list">
            {waypoints.map((wp, idx) => {
              const upOk = canMoveWaypointUp(waypoints, idx);
              const downOk = canMoveWaypointDown(waypoints, idx);
              const topOk = canPinWaypointTop(waypoints, idx);
              return (
                <div
                  key={wp.id}
                  className={`cr-route-row ${wp.urgent ? 'cr-route-row--urgent' : ''}`}
                >
                  <span className={`cr-route-idx cr-route-idx--${wp.kind} mono-num`}>
                    {idx + 1}
                  </span>
                  <img
                    src={getCourierIconUrl(wp.iconId)}
                    alt={wp.cargoNameZh}
                    className="cr-route-img"
                  />
                  <div className="cr-route-info">
                    <div className="cr-route-name">
                      <span className={`cr-route-kind cr-route-kind--${wp.kind}`}>
                        {wp.kind === 'pickup' ? '取' : '送'}
                      </span>
                      <span>{wp.nameZh}</span>
                    </div>
                    <div className="cr-route-meta mono-num">
                      <span>{wp.distanceKm.toFixed(1)} km</span>
                      <span className={wp.urgent ? 'cr-route-meta__urgent' : ''}>
                        {Math.max(0, Math.ceil(wp.slaRemainingSec))}s
                      </span>
                    </div>
                  </div>
                  <div className="cr-route-controls">
                    <button
                      type="button"
                      className="cr-mini-btn"
                      disabled={!topOk}
                      title="置顶优先"
                      aria-label="置顶优先"
                      onClick={() => {
                        soundEngine.playSfx('ui_click');
                        onDispatchAction({
                          type: 'courier_reorder_waypoint',
                          waypointId: wp.id,
                          direction: 'top',
                        });
                      }}
                    >
                      <ArrowUpToLine size={12} />
                    </button>
                    <button
                      type="button"
                      className="cr-mini-btn"
                      disabled={!upOk}
                      title="上移"
                      aria-label="上移"
                      onClick={() => {
                        soundEngine.playSfx('ui_click');
                        onDispatchAction({
                          type: 'courier_reorder_waypoint',
                          waypointId: wp.id,
                          direction: 'up',
                        });
                      }}
                    >
                      <ChevronUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="cr-mini-btn"
                      disabled={!downOk}
                      title="下移"
                      aria-label="下移"
                      onClick={() => {
                        soundEngine.playSfx('ui_click');
                        onDispatchAction({
                          type: 'courier_reorder_waypoint',
                          waypointId: wp.id,
                          direction: 'down',
                        });
                      }}
                    >
                      <ChevronDown size={13} />
                    </button>
                    {wp.kind === 'pickup' ? (
                      <button
                        type="button"
                        className="cr-mini-btn cr-mini-btn--danger"
                        title="取消未取订单 (-0.45★)"
                        aria-label="取消订单"
                        onClick={() => {
                          soundEngine.playSfx('ui_click');
                          onDispatchAction({ type: 'courier_cancel_order', orderId: wp.orderId });
                        }}
                      >
                        <X size={12} />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="cr-empty">接单后在此排定取送航线</div>
        )}
      </section>
    </div>
  );
}
