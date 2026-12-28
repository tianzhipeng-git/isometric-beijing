import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { subscribeInputReset } from '../game/inputManager';

export const JOYSTICK_OUTER_RADIUS = 54;
export const JOYSTICK_MAX_TRAVEL = 48;
export const JOYSTICK_DEADZONE = 0.12;
export const JOYSTICK_RUDDER_EXPONENT = 1.35;

/** Remaps raw normalized magnitude in [0, 1] past deadzone into [0, 1]. */
export function applyJoystickDeadzone(raw01: number, deadzone = JOYSTICK_DEADZONE): number {
  const clamped = Math.max(0, Math.min(1, raw01));
  if (clamped <= deadzone) return 0;
  return (clamped - deadzone) / (1 - deadzone);
}

/** Non-linear horizontal rudder curve: fine control near center, full authority near edges. */
export function applyRudderCurve(
  rawX: number,
  deadzone = JOYSTICK_DEADZONE,
  exponent = JOYSTICK_RUDDER_EXPONENT
): number {
  const mag = applyJoystickDeadzone(Math.abs(rawX), deadzone);
  if (mag <= 0) return 0;
  return Math.sign(rawX) * Math.pow(mag, exponent);
}

export interface VirtualJoystickProps {
  scheme: 'heading' | 'rudder';
  floating: boolean;
  onSteerChange: (steer: number) => void;
  onHeadingChange: (angleRad: number | null) => void;
}

interface KnobState {
  active: boolean;
  originX: number;
  originY: number;
  dx: number;
  dy: number;
  angleRad: number | null;
}

const IDLE_KNOB: KnobState = {
  active: false,
  originX: 0,
  originY: 0,
  dx: 0,
  dy: 0,
  angleRad: null,
};

export function VirtualJoystick({
  scheme,
  floating,
  onSteerChange,
  onHeadingChange,
}: VirtualJoystickProps) {
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const originRef = useRef<{ x: number; y: number } | null>(null);
  const [knob, setKnob] = useState<KnobState>(IDLE_KNOB);

  const onSteerRef = useRef(onSteerChange);
  const onHeadingRef = useRef(onHeadingChange);
  onSteerRef.current = onSteerChange;
  onHeadingRef.current = onHeadingChange;

  const resetStick = useCallback(() => {
    activePointerIdRef.current = null;
    originRef.current = null;
    setKnob(IDLE_KNOB);
    onSteerRef.current(0);
    onHeadingRef.current(null);
  }, []);

  // Reset cleanly on scheme change, unmount, or global input reset (pause/background/blur)
  useEffect(() => {
    resetStick();
  }, [scheme, floating, resetStick]);

  useEffect(() => {
    const unsub = subscribeInputReset(resetStick);
    return () => {
      unsub();
      resetStick();
    };
  }, [resetStick]);

  const updateFromClientPos = (clientX: number, clientY: number) => {
    const zone = zoneRef.current;
    const origin = originRef.current;
    if (!zone || !origin) return;
    const rect = zone.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const rawDx = localX - origin.x;
    const rawDy = localY - origin.y;

    if (scheme === 'rudder') {
      const clampedX = Math.max(-JOYSTICK_MAX_TRAVEL, Math.min(JOYSTICK_MAX_TRAVEL, rawDx));
      const subtleY = Math.max(-10, Math.min(10, rawDy * 0.2));
      const steer = applyRudderCurve(clampedX / JOYSTICK_MAX_TRAVEL);
      onHeadingRef.current(null);
      onSteerRef.current(steer);
      setKnob({
        active: true,
        originX: origin.x,
        originY: origin.y,
        dx: clampedX,
        dy: subtleY,
        angleRad: null,
      });
      return;
    }

    const dist = Math.hypot(rawDx, rawDy);
    const clampedDist = Math.min(JOYSTICK_MAX_TRAVEL, dist);
    const scale = dist > 1e-4 ? clampedDist / dist : 0;
    const dx = rawDx * scale;
    const dy = rawDy * scale;
    const norm = applyJoystickDeadzone(dist / JOYSTICK_MAX_TRAVEL);
    const angleRad = norm > 0 ? Math.atan2(rawDy, rawDx) : null;

    onSteerRef.current(0);
    onHeadingRef.current(angleRad);
    setKnob({
      active: true,
      originX: origin.x,
      originY: origin.y,
      dx,
      dy,
      angleRad,
    });
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== null) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const zone = zoneRef.current;
    if (!zone) return;

    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture
    }

    const rect = zone.getBoundingClientRect();
    const padX = Math.min(JOYSTICK_OUTER_RADIUS + 6, rect.width * 0.5);
    const padY = Math.min(JOYSTICK_OUTER_RADIUS + 6, rect.height * 0.5);
    let originX: number;
    let originY: number;

    if (floating) {
      originX = Math.max(padX, Math.min(rect.width - padX, e.clientX - rect.left));
      originY = Math.max(padY, Math.min(rect.height - padY, e.clientY - rect.top));
    } else {
      originX = Math.min(rect.width - padX, padX + 8);
      originY = Math.max(padY, rect.height - padY - 4);
    }

    activePointerIdRef.current = e.pointerId;
    originRef.current = { x: originX, y: originY };
    if (floating) {
      setKnob({ active: true, originX, originY, dx: 0, dy: 0, angleRad: null });
      onSteerRef.current(0);
      onHeadingRef.current(null);
    } else {
      updateFromClientPos(e.clientX, e.clientY);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    updateFromClientPos(e.clientX, e.clientY);
  };

  const handlePointerRelease = (e: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore already released capture
      }
    }
    resetStick();
  };

  const showRing = !floating || knob.active;
  const ringStyle: CSSProperties = floating
    ? {
        left: `${knob.originX}px`,
        top: `${knob.originY}px`,
      }
    : {
        left: `${JOYSTICK_OUTER_RADIUS + 14}px`,
        bottom: `${JOYSTICK_OUTER_RADIUS + 10}px`,
      };

  return (
    <div
      ref={zoneRef}
      className={`vj-zone ${floating ? 'vj-zone--floating' : 'vj-zone--fixed'}`}
      role="application"
      aria-label={scheme === 'heading' ? '360度航向摇杆' : '左右转向摇杆'}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerRelease}
      onPointerCancel={handlePointerRelease}
      onLostPointerCapture={handlePointerRelease}
    >
      {!knob.active && floating ? (
        <div
          className={`vj-idle-hint vj-idle-hint--${scheme}`}
          aria-hidden="true"
        >
          {scheme === 'rudder' ? (
            <>
              <ChevronLeft size={14} className="vj-rudder-arrow vj-rudder-arrow--l" />
              <span className="vj-idle-dot" />
              <ChevronRight size={14} className="vj-rudder-arrow vj-rudder-arrow--r" />
            </>
          ) : (
            <span className="vj-idle-dot" />
          )}
        </div>
      ) : null}

      {showRing ? (
        <div
          className={`vj-base vj-base--${scheme} ${knob.active ? 'vj-base--active' : ''}`}
          style={ringStyle}
          aria-hidden="true"
        >
          {scheme === 'heading' ? (
            <>
              <span className="vj-tick vj-tick--n" />
              <span className="vj-tick vj-tick--s" />
              <span className="vj-tick vj-tick--w" />
              <span className="vj-tick vj-tick--e" />
              {knob.angleRad !== null ? (
                <span
                  className="vj-heading-arc"
                  style={{ transform: `rotate(${(knob.angleRad * 180) / Math.PI}deg)` }}
                />
              ) : null}
            </>
          ) : (
            <>
              <ChevronLeft size={16} className="vj-rudder-arrow vj-rudder-arrow--l" />
              <ChevronRight size={16} className="vj-rudder-arrow vj-rudder-arrow--r" />
            </>
          )}

          <div
            className={`vj-knob ${knob.active ? 'vj-knob--active' : ''}`}
            style={{ transform: `translate3d(${knob.dx}px, ${knob.dy}px, 0)` }}
          />
        </div>
      ) : null}
    </div>
  );
}
