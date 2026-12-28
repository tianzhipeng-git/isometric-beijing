/**
 * Unified keyboard, mouse/pointer-steer, continuous linear altitude (W/S, ↑/↓),
 * Power Dive (F/C), Active Skill (E/Q/Right-Click), Sky-Canvas Paint toggle (P),
 * Free-Flight Craft Hot-Swap (1-8), and multi-touch isolated mobile virtual input manager.
 */

import type { FlightCamera } from '../engine/camera';
import type { AltitudeTier, GameMode, WorldCoord } from '../types';
import {
  loadMobileControlsConfig,
  subscribeMobileControlsConfig,
  type TouchControlScheme,
} from './mobileControlsConfig';
import type { ModeRules } from './modes/types';
import type { FlightInput } from './physics';
import type { GameStatus, VirtualFlightInput } from './types';

export interface InputCallbacks {
  getStatus(): GameStatus;
  getMode?(): GameMode;
  getModeRules?(): ModeRules;
  unlockAudio(): void;
  togglePause(): void;
  toggleMute(): void;
  canPickDraftByKey(): boolean;
  pickUpgradeByIndex(index: number): void;
  onTogglePaint?(): void;
  onUndoPaint?(): void;
  onToggleBrake?(): void;
  onHotSwapAircraftByIndex?(index: number): void;
  onToggleCargoDrawer?(): void;
  onAcceptCargoSwap?(): void;
  onAcceptCourierOrder?(): void;
  onExpeditionFire?(active: boolean): void;
  onExpeditionFlare?(): void;
  onExpeditionUseConsumable?(slotIndex: 0 | 1): void;
  isDrawerPaused?(): boolean;
  onPointerSteerChange?(enabled: boolean): void;
}

const DRAG_MIN_DELTA_PX = 12;

let activeInputManager: FlightInputManager | null = null;
const globalResetListeners = new Set<() => void>();

/** Forwards 360° virtual joystick heading to the active FlightInputManager without requiring extra prop drilling. */
export function dispatchVirtualHeading(angleRad: number | null): void {
  activeInputManager?.setVirtualHeading(angleRad);
}

/** Subscribes UI touch widgets to input-reset events (pause, background, blur) to prevent stuck buttons. */
export function subscribeInputReset(listener: () => void): () => void {
  globalResetListeners.add(listener);
  return () => {
    globalResetListeners.delete(listener);
  };
}

export class FlightInputManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: InputCallbacks;
  private keysDown = new Set<string>();
  private pendingClimbEdge = false;
  private pendingDiveEdge = false;
  private pendingPowerDiveEdge = false;
  private pendingSkillEdge = false;
  private pendingDirectTier: AltitudeTier | null = null;
  private pendingTargetAltitude01: number | null = null;
  private pointerSteerEnabled = false;
  private pointerDragging = false;
  private pointerFiring = false;
  private activeCanvasPointerId: number | null = null;
  private activeCanvasPointerType: string | null = null;
  private pointerScreenX = 0;
  private pointerScreenY = 0;
  private dragOriginX = 0;
  private dragOriginY = 0;
  private virtualInput: VirtualFlightInput = { steer: 0, boost: false, climbAxis: 0 };
  private virtualHeadingRad: number | null = null;
  private touchControlScheme: TouchControlScheme;
  private expeditionAutoFire: boolean;
  private unsubscribeMobileConfig: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement, callbacks: InputCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    const cfg = loadMobileControlsConfig();
    this.touchControlScheme = cfg.scheme;
    this.expeditionAutoFire = cfg.expeditionAutoFire;
    activeInputManager = this;
    this.bind();
    this.unsubscribeMobileConfig = subscribeMobileControlsConfig((next) => {
      this.setTouchControlScheme(next.scheme);
      this.setExpeditionAutoFire(next.expeditionAutoFire);
    });
  }

  isPointerSteerEnabled(): boolean {
    return this.pointerSteerEnabled;
  }

  setPointerSteer(enabled: boolean): void {
    this.pointerSteerEnabled = enabled;
    this.callbacks.onPointerSteerChange?.(enabled);
  }

  getTouchControlScheme(): TouchControlScheme {
    return this.touchControlScheme;
  }

  setTouchControlScheme(scheme: TouchControlScheme): void {
    if (this.touchControlScheme === scheme) return;
    this.touchControlScheme = scheme;
    // Clear active touch drag/heading state cleanly when switching scheme mid-flight
    this.virtualHeadingRad = null;
    if (this.activeCanvasPointerType === 'touch') {
      this.activeCanvasPointerId = null;
      this.activeCanvasPointerType = null;
      this.pointerDragging = false;
    }
  }

  isExpeditionAutoFireEnabled(): boolean {
    return this.expeditionAutoFire;
  }

  setExpeditionAutoFire(enabled: boolean): void {
    this.expeditionAutoFire = enabled;
  }

  /**
   * Sets target heading in radians from a 360° virtual joystick, or `null` on release.
   * Compatible with `drift_slingshot`: holding >0.45 rad off-heading saturates steer in physics,
   * and releasing back to `null` immediately drops steer to 0 to launch the slingshot.
   */
  setVirtualHeading(angleRad: number | null): void {
    this.virtualHeadingRad =
      angleRad !== null && Number.isFinite(angleRad) ? angleRad : null;
  }

  queueSkillTrigger(): void {
    this.pendingSkillEdge = true;
  }

  queuePowerDive(): void {
    this.pendingPowerDiveEdge = true;
  }

  setVirtualInput(input: Partial<VirtualFlightInput>): void {
    if (input.steer !== undefined) this.virtualInput.steer = input.steer;
    if (input.boost !== undefined) this.virtualInput.boost = input.boost;
    if (input.climbAxis !== undefined) this.virtualInput.climbAxis = input.climbAxis;
    if (input.climbPressed) this.pendingClimbEdge = true;
    if (input.divePressed) this.pendingDiveEdge = true;
    if (input.powerDivePressed) this.pendingPowerDiveEdge = true;
    if (input.skillPressed) this.pendingSkillEdge = true;
    if (input.targetTier !== undefined) this.pendingDirectTier = input.targetTier;
    if (input.targetAltitude01 !== undefined) this.pendingTargetAltitude01 = input.targetAltitude01;
  }

  /** Clears all keyboard, touch, virtual joystick, and firing states to prevent stuck controls. */
  resetAllInputs(): void {
    const wasFiring = this.pointerFiring || this.keysDown.has('KeyJ');
    this.keysDown.clear();
    this.virtualInput = { steer: 0, boost: false, climbAxis: 0 };
    this.virtualHeadingRad = null;
    this.pendingClimbEdge = false;
    this.pendingDiveEdge = false;
    this.pendingPowerDiveEdge = false;
    this.pendingSkillEdge = false;
    this.pendingDirectTier = null;
    this.pendingTargetAltitude01 = null;
    this.pointerDragging = false;
    this.pointerFiring = false;
    this.activeCanvasPointerId = null;
    this.activeCanvasPointerType = null;
    if (wasFiring && this.callbacks.getMode?.() === 'expedition') {
      this.callbacks.onExpeditionFire?.(false);
    }
    for (const listener of globalResetListeners) {
      listener();
    }
  }

  consumeFlightInput(camera: FlightCamera, playerPos: WorldCoord): FlightInput {
    let steer = this.virtualInput.steer;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) steer -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) steer += 1;
    steer = Math.max(-1, Math.min(1, steer));

    let climbAxis = this.virtualInput.climbAxis ?? 0;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) climbAxis += 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) climbAxis -= 1;
    climbAxis = Math.max(-1, Math.min(1, climbAxis));

    const boost =
      this.virtualInput.boost ||
      this.keysDown.has('Space') ||
      this.keysDown.has('ShiftLeft') ||
      this.keysDown.has('ShiftRight');

    let pointerTargetHeading: number | null = null;
    if (Math.abs(steer) < 0.05) {
      if (this.virtualHeadingRad !== null) {
        pointerTargetHeading = this.virtualHeadingRad;
      } else if (
        this.pointerDragging &&
        this.activeCanvasPointerType === 'touch' &&
        this.touchControlScheme === 'drag'
      ) {
        const dragDx = this.pointerScreenX - this.dragOriginX;
        const dragDy = this.pointerScreenY - this.dragOriginY;
        if (dragDx * dragDx + dragDy * dragDy >= DRAG_MIN_DELTA_PX * DRAG_MIN_DELTA_PX) {
          pointerTargetHeading = Math.atan2(dragDy, dragDx);
        } else {
          const targetWorld = camera.screenToWorld(this.pointerScreenX, this.pointerScreenY);
          const dx = targetWorld.x - playerPos.x;
          const dy = targetWorld.y - playerPos.y;
          if (dx * dx + dy * dy > 16) pointerTargetHeading = Math.atan2(dy, dx);
        }
      } else if (
        this.pointerSteerEnabled ||
        (this.pointerDragging && this.activeCanvasPointerType !== 'touch')
      ) {
        const targetWorld = camera.screenToWorld(this.pointerScreenX, this.pointerScreenY);
        const dx = targetWorld.x - playerPos.x;
        const dy = targetWorld.y - playerPos.y;
        if (dx * dx + dy * dy > 16) pointerTargetHeading = Math.atan2(dy, dx);
      }
    }

    const input: FlightInput = {
      steer,
      boost,
      climbAxis,
      climbEdge: this.pendingClimbEdge,
      diveEdge: this.pendingDiveEdge,
      powerDiveEdge: this.pendingPowerDiveEdge,
      skillEdge: this.pendingSkillEdge,
      directTier: this.pendingDirectTier,
      targetAltitude01: this.pendingTargetAltitude01,
      pointerTargetHeading,
    };
    this.pendingClimbEdge = false;
    this.pendingDiveEdge = false;
    this.pendingPowerDiveEdge = false;
    this.pendingSkillEdge = false;
    this.pendingDirectTier = null;
    this.pendingTargetAltitude01 = null;
    return input;
  }

  dispose(): void {
    if (activeInputManager === this) activeInputManager = null;
    this.unsubscribeMobileConfig?.();
    this.unsubscribeMobileConfig = null;
    if (typeof window === 'undefined') return;
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
  }

  private bind(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.callbacks.unlockAudio();
    const status = this.callbacks.getStatus();

    if (e.code === 'Escape') {
      if (status === 'playing' || status === 'paused') {
        e.preventDefault();
        this.callbacks.togglePause();
      }
      return;
    }
    if (e.code === 'KeyM' && !e.metaKey && !e.ctrlKey) {
      this.callbacks.toggleMute();
      return;
    }
    if (status === 'upgrade_draft') {
      if (!this.callbacks.canPickDraftByKey()) return;
      if (e.code === 'Digit1') this.callbacks.pickUpgradeByIndex(0);
      else if (e.code === 'Digit2') this.callbacks.pickUpgradeByIndex(1);
      else if (e.code === 'Digit3') this.callbacks.pickUpgradeByIndex(2);
      return;
    }
    if (status !== 'playing') return;

    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();

    const mode = this.callbacks.getMode?.();
    const isExpedition = mode === 'expedition';
    const isCourier = mode === 'courier';
    if ((isExpedition || isCourier) && e.code === 'Tab') {
      e.preventDefault();
      if (!this.keysDown.has(e.code)) {
        this.keysDown.add(e.code);
        this.callbacks.onToggleCargoDrawer?.();
      }
      return;
    }

    const rules = this.callbacks.getModeRules?.();

    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      if (rules?.allowPaint) {
        e.preventDefault();
        this.callbacks.onUndoPaint?.();
      }
      return;
    }

    const wasDown = this.keysDown.has(e.code);
    this.keysDown.add(e.code);
    if (wasDown) return;

    if (this.callbacks.isDrawerPaused?.()) {
      if (isCourier && e.code === 'KeyG' && !e.metaKey && !e.ctrlKey) {
        this.callbacks.onAcceptCourierOrder?.();
      }
      return;
    }

    if (e.code === 'KeyF' || e.code === 'KeyC') {
      this.pendingPowerDiveEdge = true;
    } else if (e.code === 'KeyE' || e.code === 'KeyQ') {
      this.pendingSkillEdge = true;
    } else if (isExpedition && e.code === 'KeyJ' && !e.metaKey && !e.ctrlKey) {
      this.callbacks.onExpeditionFire?.(true);
    } else if (isExpedition && (e.code === 'KeyR' || e.code === 'KeyK') && !e.metaKey && !e.ctrlKey) {
      this.callbacks.onExpeditionFlare?.();
    } else if (isExpedition && (e.code === 'Digit1' || e.code === 'KeyZ') && !e.metaKey && !e.ctrlKey) {
      this.callbacks.onExpeditionUseConsumable?.(0);
    } else if (isExpedition && (e.code === 'Digit2' || e.code === 'KeyX') && !e.metaKey && !e.ctrlKey) {
      this.callbacks.onExpeditionUseConsumable?.(1);
    } else if (isExpedition && e.code === 'KeyG' && !e.metaKey && !e.ctrlKey) {
      this.callbacks.onAcceptCargoSwap?.();
    } else if (isCourier && e.code === 'KeyG' && !e.metaKey && !e.ctrlKey) {
      this.callbacks.onAcceptCourierOrder?.();
    } else if (e.code === 'KeyP' && !e.metaKey && !e.ctrlKey) {
      if (rules?.allowPaint) this.callbacks.onTogglePaint?.();
    } else if (e.code === 'KeyB' && !e.metaKey && !e.ctrlKey) {
      if (rules?.allowBrake) this.callbacks.onToggleBrake?.();
    } else if (rules?.allowHotSwap && this.callbacks.onHotSwapAircraftByIndex) {
      const match = /^Digit([1-9])$/.exec(e.code);
      if (match) this.callbacks.onHotSwapAircraftByIndex(Number(match[1]) - 1);
    } else {
      if (e.code === 'Digit0' || e.code === 'Backquote') {
        this.pendingDirectTier = 'ultra_low';
      } else if (e.code === 'Digit1') {
        this.pendingDirectTier = 'low';
      } else if (e.code === 'Digit2') {
        this.pendingDirectTier = 'mid';
      } else if (e.code === 'Digit3') {
        this.pendingDirectTier = 'high';
      } else if (e.code === 'Digit4') {
        this.pendingDirectTier = 'stratosphere';
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
    if (e.code === 'KeyJ' && this.callbacks.getMode?.() === 'expedition' && !this.pointerFiring) {
      this.callbacks.onExpeditionFire?.(false);
    }
  };

  private handleBlur = (): void => {
    this.resetAllInputs();
  };

  private handleContextMenu = (e: MouseEvent): void => {
    if (this.callbacks.getStatus() === 'playing') {
      e.preventDefault();
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.callbacks.unlockAudio();
    if (this.callbacks.getStatus() !== 'playing') return;
    if (e.button === 2) {
      e.preventDefault();
      this.pendingSkillEdge = true;
      return;
    }
    if (e.button !== 0) return;

    const pointerType = e.pointerType || 'mouse';
    if (pointerType === 'touch') {
      // Touch on blank canvas is ignored unless the user explicitly selected drag-steer mode
      if (this.touchControlScheme !== 'drag') return;
      if (this.activeCanvasPointerId !== null) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      this.activeCanvasPointerId = e.pointerId;
      this.activeCanvasPointerType = 'touch';
      this.pointerScreenX = x;
      this.pointerScreenY = y;
      this.dragOriginX = x;
      this.dragOriginY = y;
      this.pointerDragging = true;
      return;
    }

    // Desktop mouse / pen path
    if (this.activeCanvasPointerId !== null && this.activeCanvasPointerId !== e.pointerId) return;
    const rect = this.canvas.getBoundingClientRect();
    this.activeCanvasPointerId = e.pointerId;
    this.activeCanvasPointerType = pointerType;
    this.pointerScreenX = e.clientX - rect.left;
    this.pointerScreenY = e.clientY - rect.top;
    this.pointerDragging = true;
    if (this.callbacks.getMode?.() === 'expedition' && !this.callbacks.isDrawerPaused?.()) {
      this.pointerFiring = true;
      this.callbacks.onExpeditionFire?.(true);
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.pointerDragging) {
      if (this.activeCanvasPointerId !== null && e.pointerId !== this.activeCanvasPointerId) return;
      const rect = this.canvas.getBoundingClientRect();
      this.pointerScreenX = e.clientX - rect.left;
      this.pointerScreenY = e.clientY - rect.top;
      return;
    }
    if (this.pointerSteerEnabled && e.pointerType !== 'touch') {
      const rect = this.canvas.getBoundingClientRect();
      this.pointerScreenX = e.clientX - rect.left;
      this.pointerScreenY = e.clientY - rect.top;
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.activeCanvasPointerId !== null && e.pointerId !== this.activeCanvasPointerId) return;
    this.activeCanvasPointerId = null;
    this.activeCanvasPointerType = null;
    this.pointerDragging = false;
    if (this.pointerFiring) {
      this.pointerFiring = false;
      if (this.callbacks.getMode?.() === 'expedition' && !this.keysDown.has('KeyJ')) {
        this.callbacks.onExpeditionFire?.(false);
      }
    }
  };
}
