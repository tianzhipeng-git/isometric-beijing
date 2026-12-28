import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  Check,
  Crosshair,
  Flame,
  Package,
  Paintbrush,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { dispatchVirtualHeading, subscribeInputReset } from '../game/inputManager';
import {
  haptic,
  loadMobileControlsConfig,
  subscribeMobileControlsConfig,
  type MobileControlsConfig,
} from '../game/mobileControlsConfig';
import type { ModeAction } from '../game/modes/types';
import type { HudSnapshot, VirtualFlightInput } from '../game/types';
import { VirtualJoystick } from './VirtualJoystick';
import '../styles/touch-controls.css';

export interface HudTouchControlsProps {
  onSetVirtualInput: (input: Partial<VirtualFlightInput>) => void;
  onTriggerSkill: () => void;
  snapshot?: HudSnapshot;
  onModeAction?: (action: ModeAction) => void;
  onTriggerPowerDive?: () => void;
  onSetVirtualHeading?: (angleRad: number | null) => void;
}

interface HoldButtonProps {
  className: string;
  ariaLabel: string;
  disabled?: boolean;
  onHoldChange: (active: boolean) => void;
  onPressHaptic?: number | number[];
  children: ReactNode;
}

/** Multi-touch isolated press-and-hold button using pointerId + setPointerCapture. */
function HoldTouchButton({
  className,
  ariaLabel,
  disabled = false,
  onHoldChange,
  onPressHaptic,
  children,
}: HoldButtonProps) {
  const pointerIdRef = useRef<number | null>(null);
  const [pressed, setPressed] = useState(false);
  const onHoldRef = useRef(onHoldChange);
  onHoldRef.current = onHoldChange;

  const release = useCallback(() => {
    if (pointerIdRef.current === null) return;
    pointerIdRef.current = null;
    setPressed(false);
    onHoldRef.current(false);
  }, []);

  useEffect(() => {
    const unsub = subscribeInputReset(release);
    return () => {
      unsub();
      release();
    };
  }, [release]);

  const handleDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (disabled || pointerIdRef.current !== null) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events
    }
    pointerIdRef.current = e.pointerId;
    setPressed(true);
    if (onPressHaptic !== undefined) haptic(onPressHaptic);
    onHoldRef.current(true);
  };

  const handleUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore already released capture
      }
    }
    release();
  };

  return (
    <button
      type="button"
      disabled={disabled}
      className={`${className} ${pressed ? 'tc-btn--pressed' : ''}`}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      onPointerDown={handleDown}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onLostPointerCapture={handleUp}
    >
      {children}
    </button>
  );
}

/** Paired Climb / Descend hold buttons with generous >=48px thumb targets. */
function AltitudeButtons({
  onClimbChange,
}: {
  onClimbChange: (axis: -1 | 0 | 1) => void;
}) {
  const climbHeldRef = useRef(false);
  const descendHeldRef = useRef(false);
  const axisRef = useRef<-1 | 0 | 1>(0);
  const onClimbRef = useRef(onClimbChange);
  onClimbRef.current = onClimbChange;

  const syncAxis = useCallback((preferred?: -1 | 1) => {
    let next: -1 | 0 | 1 = 0;
    if (preferred === 1 && climbHeldRef.current) next = 1;
    else if (preferred === -1 && descendHeldRef.current) next = -1;
    else if (climbHeldRef.current) next = 1;
    else if (descendHeldRef.current) next = -1;
    if (next !== axisRef.current) {
      axisRef.current = next;
      onClimbRef.current(next);
    }
  }, []);

  const handleClimbHold = useCallback(
    (active: boolean) => {
      climbHeldRef.current = active;
      syncAxis(active ? 1 : undefined);
    },
    [syncAxis]
  );

  const handleDescendHold = useCallback(
    (active: boolean) => {
      descendHeldRef.current = active;
      syncAxis(active ? -1 : undefined);
    },
    [syncAxis]
  );

  return (
    <div className="tc-alt-pair" role="group" aria-label="高度升降控制">
      <HoldTouchButton
        className="tc-btn tc-btn--alt tc-btn--climb"
        ariaLabel="拉升高度"
        onHoldChange={handleClimbHold}
        onPressHaptic={8}
      >
        <ArrowUp size={20} strokeWidth={2.4} />
        <span>升</span>
      </HoldTouchButton>
      <HoldTouchButton
        className="tc-btn tc-btn--alt tc-btn--descend"
        ariaLabel="降低高度"
        onHoldChange={handleDescendHold}
        onPressHaptic={8}
      >
        <span>降</span>
        <ArrowDown size={20} strokeWidth={2.4} />
      </HoldTouchButton>
    </div>
  );
}

export function HudTouchControls({
  onSetVirtualInput,
  onTriggerSkill,
  snapshot,
  onModeAction,
  onTriggerPowerDive,
  onSetVirtualHeading,
}: HudTouchControlsProps) {
  const [config, setConfig] = useState<MobileControlsConfig>(() => loadMobileControlsConfig());
  const manualFireRef = useRef(false);
  const autoFireActiveRef = useRef(false);

  useEffect(() => subscribeMobileControlsConfig(setConfig), []);

  const handleSteerChange = useCallback(
    (steer: number) => {
      onSetVirtualInput({ steer });
    },
    [onSetVirtualInput]
  );

  const handleHeadingChange = useCallback(
    (angleRad: number | null) => {
      if (onSetVirtualHeading) onSetVirtualHeading(angleRad);
      else dispatchVirtualHeading(angleRad);
    },
    [onSetVirtualHeading]
  );

  const handleBoostChange = useCallback(
    (boost: boolean) => {
      onSetVirtualInput({ boost });
    },
    [onSetVirtualInput]
  );

  const handleClimbChange = useCallback(
    (climbAxis: -1 | 0 | 1) => {
      onSetVirtualInput({ climbAxis });
    },
    [onSetVirtualInput]
  );

  const handleSkillTap = useCallback(
    (e: PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      haptic(18);
      onTriggerSkill();
    },
    [onTriggerSkill]
  );

  const handlePowerDiveTap = useCallback(
    (e: PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      haptic(20);
      if (onTriggerPowerDive) onTriggerPowerDive();
      else onSetVirtualInput({ powerDivePressed: true });
    },
    [onTriggerPowerDive, onSetVirtualInput]
  );

  // Expedition optional smart auto-fire when an aligned target is in the forward cone
  const combat = snapshot?.mode === 'expedition' ? snapshot.expedition?.combat : undefined;
  const shouldAutoFire = Boolean(
    config.expeditionAutoFire &&
      onModeAction &&
      snapshot?.status === 'playing' &&
      snapshot.mode === 'expedition' &&
      !snapshot.expedition?.drawerOpen &&
      combat &&
      combat.lockTargetId !== null &&
      !combat.overheated
  );

  useEffect(() => {
    if (!onModeAction) return;
    if (manualFireRef.current) return;
    if (shouldAutoFire !== autoFireActiveRef.current) {
      autoFireActiveRef.current = shouldAutoFire;
      onModeAction({ type: 'expedition_fire', active: shouldAutoFire });
    }
  }, [shouldAutoFire, onModeAction]);

  useEffect(() => {
    return () => {
      if (autoFireActiveRef.current && onModeAction) {
        autoFireActiveRef.current = false;
        onModeAction({ type: 'expedition_fire', active: false });
      }
    };
  }, [onModeAction]);

  const handleManualFireChange = useCallback(
    (active: boolean) => {
      manualFireRef.current = active;
      autoFireActiveRef.current = false;
      onModeAction?.({ type: 'expedition_fire', active });
    },
    [onModeAction]
  );

  const skill = snapshot?.skill;
  const skillReady = !skill || snapshot?.rules.zeroSkillCooldown || skill.isReady;
  const skillActive = Boolean(skill?.isActive);
  const skillLabel = skillActive
    ? `${skill!.activeRemaining.toFixed(1)}s`
    : skill && !skillReady
      ? `${skill.cooldownRemaining.toFixed(1)}s`
      : '技能';
  const showSkillCharges = Boolean(
    skill && !snapshot?.rules.zeroSkillCooldown && skill.maxCharges > 1
  );

  const canPowerDive = Boolean(snapshot?.canPowerDive);
  const isExpedition = snapshot?.mode === 'expedition' && Boolean(onModeAction);
  const isCourier = snapshot?.mode === 'courier' && Boolean(onModeAction);
  const canPaint = Boolean(snapshot?.rules.allowPaint && onModeAction);

  const canQuickAcceptCourier = Boolean(
    isCourier &&
      snapshot?.courier &&
      !snapshot.courier.drawerOpen &&
      snapshot.courier.recommendedOrder &&
      snapshot.courier.activeOrderCount < snapshot.courier.maxConcurrentOrders
  );

  const hasModeColumn = Boolean(
    canPowerDive || (isExpedition && combat) || isCourier || canPaint
  );

  return (
    <div className="touch-controls" aria-label="移动端触控面板">
      {/* Left Steering Area */}
      {config.scheme === 'drag' ? (
        <div className="tc-drag-hint" aria-live="off">
          滑屏引导
        </div>
      ) : (
        <VirtualJoystick
          scheme={config.scheme}
          floating={config.floatingJoystick}
          onSteerChange={handleSteerChange}
          onHeadingChange={handleHeadingChange}
        />
      )}

      {/* Right Layered Action Sector */}
      <div className="tc-right-sector">
        {/* Column 1: Mode Dynamic Slot + Bottom-Anchored Conditional Power Dive */}
        {hasModeColumn ? (
          <div className="tc-col tc-col--mode">
            {isExpedition && combat ? (
              <>
                <button
                  type="button"
                  disabled={combat.flareCharges <= 0}
                  className={`tc-btn tc-btn--flare ${
                    combat.counterWindowActive ? 'tc-btn--flare-alert' : ''
                  }`}
                  aria-label="反制干扰弹"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (combat.flareCharges <= 0) return;
                    haptic(combat.counterWindowActive ? [15, 30, 20] : 16);
                    onModeAction?.({ type: 'expedition_flare' });
                  }}
                >
                  <ShieldAlert size={20} />
                  <span>反制</span>
                  <span className="tc-badge mono-num">{combat.flareCharges}</span>
                </button>

                <HoldTouchButton
                  className="tc-btn tc-btn--fire"
                  ariaLabel="武器开火"
                  onHoldChange={handleManualFireChange}
                  onPressHaptic={12}
                >
                  <Crosshair size={21} />
                  <span>开火</span>
                  {config.expeditionAutoFire ? <span className="tc-badge">自动</span> : null}
                </HoldTouchButton>
              </>
            ) : null}

            {isCourier ? (
              <>
                {canQuickAcceptCourier ? (
                  <button
                    type="button"
                    className="tc-btn tc-btn--mode tc-btn--mode-on"
                    aria-label="快速接单"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      haptic(14);
                      onModeAction?.({
                        type: 'courier_accept_order',
                        orderId: snapshot?.courier?.recommendedOrder?.id,
                      });
                    }}
                  >
                    <Check size={19} />
                    <span>接单</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="tc-btn tc-btn--mode"
                  aria-label="调度与理货"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onModeAction?.({ type: 'courier_toggle_drawer' });
                  }}
                >
                  <Package size={19} />
                  <span>调度</span>
                </button>
              </>
            ) : null}

            {canPaint ? (
              <button
                type="button"
                className={`tc-btn tc-btn--mode ${
                  snapshot?.paintState.enabled ? 'tc-btn--mode-on' : ''
                }`}
                aria-label="天际画笔开关"
                aria-pressed={Boolean(snapshot?.paintState.enabled)}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  haptic(12);
                  onModeAction?.({ type: 'paint_toggle' });
                }}
              >
                <Paintbrush size={19} />
                <span>画笔</span>
              </button>
            ) : null}

            {canPowerDive ? (
              <button
                type="button"
                className="tc-btn tc-btn--dive"
                aria-label="高空俯冲"
                onPointerDown={handlePowerDiveTap}
              >
                <ArrowDownToLine size={20} />
                <span>俯冲</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Column 2: Generous Paired Climb / Descend Altitude Buttons */}
        <div className="tc-col tc-col--altitude">
          <AltitudeButtons onClimbChange={handleClimbChange} />
        </div>

        {/* Column 3: Active Skill + Primary Boost */}
        <div className="tc-col tc-col--primary">
          <button
            type="button"
            className={`tc-btn tc-btn--skill ${
              skillActive ? 'tc-btn--skill-active' : skillReady ? '' : 'tc-btn--cooling'
            }`}
            aria-label="释放主动技能"
            onPointerDown={handleSkillTap}
          >
            <Zap size={20} />
            <span className={skillActive || !skillReady ? 'mono-num' : undefined}>{skillLabel}</span>
            {showSkillCharges ? (
              <span className="tc-badge mono-num">{skill!.charges}</span>
            ) : null}
          </button>

          <HoldTouchButton
            className="tc-btn tc-btn--boost"
            ariaLabel="气流喷射加速"
            onHoldChange={handleBoostChange}
            onPressHaptic={12}
          >
            <Flame size={24} />
            <span>喷射</span>
          </HoldTouchButton>
        </div>
      </div>
    </div>
  );
}
