import { useEffect } from 'react';
import { Package, Scale, Star } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import type { ModeAction } from '../game/modes/types';
import type { CourierHudState } from '../types';
import { CourierOrderBoard } from './CourierOrderBoard';
import { CourierPackGrid } from './CourierPackGrid';
import '../styles/courier-hud.css';

export interface CourierTacticalDrawerProps {
  state: CourierHudState;
  onDispatchAction: (action: ModeAction) => void;
}

const fmtYuan = (n: number) => `¥${Math.max(0, Math.round(n)).toLocaleString('zh-CN')}`;

export function CourierTacticalDrawer({ state, onDispatchAction }: CourierTacticalDrawerProps) {
  useEffect(() => {
    if (!state.drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        soundEngine.playSfx('ui_click');
        onDispatchAction({ type: 'courier_toggle_drawer', open: false });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [state.drawerOpen, onDispatchAction]);

  if (!state.drawerOpen) return null;

  const closeDrawer = () => {
    soundEngine.playSfx('ui_click');
    onDispatchAction({ type: 'courier_toggle_drawer', open: false });
  };

  return (
    <div
      className="cr-drawer-backdrop"
      role="dialog"
      aria-modal="false"
      aria-label="调度与理货台"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeDrawer();
      }}
    >
      <div className="cr-drawer lacquer-panel">
        <header className="cr-drawer-head">
          <div className="cr-drawer-head__left">
            <Package size={18} color="var(--gold-bright)" />
            <h2 className="cr-drawer-head__title">调度与理货台</h2>
            <span className="cr-drawer-slowmo">已暂停</span>
          </div>

          <div className="cr-drawer-head__right mono-num">
            <span className="cr-drawer-stat cr-drawer-stat--gold">{fmtYuan(state.earnings)}</span>
            <span className="cr-drawer-stat">
              <Star size={12} color="var(--gold-bright)" fill="var(--gold-bright)" />
              {state.shiftRating.toFixed(2)}
            </span>
            <span
              className={`cr-drawer-stat ${
                state.pack.isOverloaded ? 'cr-drawer-stat--warn' : ''
              }`}
            >
              <Scale size={12} />
              {state.pack.carriedWeightKg.toFixed(1)}/{state.pack.maxWeightKg} kg
            </span>
            <button
              type="button"
              className="arcade-btn arcade-btn--jade arcade-btn--sm"
              onClick={closeDrawer}
            >
              <kbd className="keycap">Tab</kbd> 继续飞行
            </button>
          </div>
        </header>

        <div className="cr-drawer-body lacquer-scroll">
          <CourierPackGrid pack={state.pack} onDispatchAction={onDispatchAction} />
          <CourierOrderBoard
            availableOrders={state.availableOrders}
            waypoints={state.waypoints}
            activeOrderCount={state.activeOrderCount}
            maxConcurrentOrders={state.maxConcurrentOrders}
            onDispatchAction={onDispatchAction}
          />
        </div>
      </div>
    </div>
  );
}
