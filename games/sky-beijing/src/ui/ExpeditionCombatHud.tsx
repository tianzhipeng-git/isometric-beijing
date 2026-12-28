import { useEffect, useRef, type CSSProperties } from 'react';
import {
  AlertTriangle,
  Crosshair,
  Flame,
  ShieldAlert,
  Target,
  Zap,
} from 'lucide-react';
import { getExpeditionWeaponSpec } from '../data/expeditionCombat';
import type { ExpeditionCombatHudState, ExpeditionWeaponId } from '../types/expeditionCombat';
import { useMobileViewport } from './useMobileViewport';

export interface ExpeditionCombatHudProps {
  combat: ExpeditionCombatHudState;
  onFireChange: (active: boolean) => void;
  onFlare: () => void;
}

function WeaponIcon({ id, color }: { id: ExpeditionWeaponId; color: string }) {
  if (id === 'homing_missile') return <Target size={14} color={color} />;
  if (id === 'emp_disruptor') return <Zap size={14} color={color} />;
  if (id === 'rail_lance') return <Crosshair size={14} color={color} />;
  return <Flame size={14} color={color} />;
}

export function ExpeditionCombatHud({ combat, onFireChange, onFlare }: ExpeditionCombatHudProps) {
  const { isTouchDevice, isMobileLandscape } = useMobileViewport();
  const isMobileUi = isTouchDevice || isMobileLandscape;
  const spec = getExpeditionWeaponSpec(combat.weaponId);
  const heatPct = Math.round(Math.max(0, Math.min(1, combat.heat01)) * 100);
  const lockPct = Math.round(Math.max(0, Math.min(1, combat.lockProgress01)) * 100);
  const flareCdPct = Math.round(Math.max(0, Math.min(1, combat.flareCooldown01)) * 100);
  const showLockBar = combat.weaponId === 'homing_missile' && combat.lockTargetId !== null;

  const holdingFireRef = useRef(false);
  const onFireChangeRef = useRef(onFireChange);
  onFireChangeRef.current = onFireChange;

  const startFire = () => {
    if (holdingFireRef.current) return;
    holdingFireRef.current = true;
    onFireChangeRef.current(true);
  };

  const stopFire = () => {
    if (!holdingFireRef.current) return;
    holdingFireRef.current = false;
    onFireChangeRef.current(false);
  };

  useEffect(() => () => {
    if (holdingFireRef.current) {
      holdingFireRef.current = false;
      onFireChangeRef.current(false);
    }
  }, []);

  const panelStyle: CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: '8px 10px',
    minWidth: 212,
    borderColor: combat.counterWindowActive
      ? '#FFE48F'
      : combat.overheated
        ? '#FF4655'
        : undefined,
  };

  return (
    <section className="lacquer-panel" style={panelStyle} aria-label="战术火控">
      {/* Row 1: Weapon + Heat/Lock + Fire Trigger */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            startFire();
          }}
          onPointerUp={stopFire}
          onPointerLeave={stopFire}
          onPointerCancel={stopFire}
          onBlur={stopFire}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              startFire();
            }
          }}
          onKeyUp={(e) => {
            if (e.key === 'Enter' || e.key === ' ') stopFire();
          }}
          aria-label={`按住开火 ${combat.weaponNameZh}`}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flex: 1,
            background: 'rgba(12, 18, 30, 0.72)',
            border: `1px solid ${combat.overheated ? '#FF4655' : spec.accentColor}`,
            borderRadius: 6,
            padding: '5px 8px',
            color: '#F6EFE0',
            cursor: 'pointer',
          }}
        >
          <WeaponIcon id={combat.weaponId} color={combat.overheated ? '#FF4655' : spec.accentColor} />
          <div style={{ flex: 1, textAlign: 'left', minWidth: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, fontWeight: 700 }}>
              <span>{combat.weaponNameZh}</span>
              <span className="mono-num" style={{ color: combat.overheated ? '#FF6B78' : '#C8D4E6', fontSize: 10 }}>
                {combat.overheated
                  ? `过热 ${combat.overheatRemainingSec.toFixed(1)}s`
                  : showLockBar
                    ? lockPct >= 99 ? '已锁定' : `锁定 ${lockPct}%`
                    : `${heatPct}%`}
              </span>
            </div>
            <div style={{ height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.12)', marginTop: 4, overflow: 'hidden' }}>
              <div
                style={{
                  height: '100%',
                  width: `${showLockBar ? lockPct : heatPct}%`,
                  background: combat.overheated
                    ? '#FF4655'
                    : showLockBar
                      ? (lockPct >= 99 ? '#FF6B4A' : '#FFE48F')
                      : heatPct > 75
                        ? '#FF6B4A'
                        : spec.accentColor,
                  transition: 'width 60ms linear',
                }}
              />
            </div>
          </div>
          <kbd className="keycap">J</kbd>
        </button>

        {/* Countermeasure Flare Trigger */}
        <button
          type="button"
          onClick={onFlare}
          disabled={combat.flareCharges <= 0}
          aria-label={`反制干扰弹 ${combat.flareCharges}/${combat.maxFlareCharges}`}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 2,
            minWidth: 56,
            padding: '4px 6px',
            borderRadius: 6,
            cursor: combat.flareCharges > 0 ? 'pointer' : 'not-allowed',
            opacity: combat.flareCharges > 0 ? 1 : 0.55,
            background: combat.counterWindowActive
              ? 'rgba(245, 184, 46, 0.28)'
              : 'rgba(12, 18, 30, 0.72)',
            border: `1px solid ${combat.counterWindowActive ? '#FFE48F' : '#38E8F5'}`,
            color: combat.counterWindowActive ? '#FFE48F' : '#DFF7FF',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 10, fontWeight: 700 }}>
            <ShieldAlert size={12} />
            <span className="mono-num">
              {combat.flareCharges}/{combat.maxFlareCharges}
            </span>
          </div>
          <div style={{ width: '100%', height: 3, borderRadius: 2, background: 'rgba(255,255,255,0.14)', overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${flareCdPct}%`, background: combat.counterWindowActive ? '#FFE48F' : '#38E8F5' }} />
          </div>
          <kbd className="keycap" style={{ fontSize: 9 }}>R</kbd>
        </button>
      </div>

      {/* Row 2: Contextual Threat / Perfect Counter / Altitude Alignment Strip */}
      {combat.perfectCounterFeedbackSec > 0 ? (
        <div
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
            fontSize: 11, fontWeight: 700, color: '#FFE48F',
            background: 'rgba(245, 184, 46, 0.2)', borderRadius: 4, padding: '2px 6px',
          }}
        >
          <span>完美反制 · 目标破防 +50%</span>
        </div>
      ) : combat.counterWindowActive ? (
        <div
          role="alert"
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
            fontSize: 11, fontWeight: 700, color: '#FFE48F',
            background: 'rgba(255, 70, 85, 0.28)', borderRadius: 4, padding: '2px 6px',
          }}
        >
          <AlertTriangle size={12} />
          <span>{isMobileUi ? '完美反制窗口' : '按 R 完美反制'}</span>
        </div>
      ) : combat.incomingLockWarning ? (
        <div
          role="alert"
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
            fontSize: 11, fontWeight: 700, color: '#FFB3BA',
            background: 'rgba(255, 70, 85, 0.2)', borderRadius: 4, padding: '2px 6px',
          }}
        >
          <AlertTriangle size={12} />
          <span>敌机锁定警告</span>
        </div>
      ) : combat.altMisaligned && combat.altHint ? (
        <div
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
            fontSize: 10.5, fontWeight: 600, color: '#A6E0FF',
            background: 'rgba(56, 184, 255, 0.16)', borderRadius: 4, padding: '2px 6px',
          }}
        >
          <span>
            {combat.altHint === 'climb'
              ? isMobileUi ? '爬升对齐高度层' : '爬升对齐高度层 [W]'
              : isMobileUi ? '俯冲对齐高度层' : '俯冲对齐高度层 [S]'}
          </span>
        </div>
      ) : null}
    </section>
  );
}
