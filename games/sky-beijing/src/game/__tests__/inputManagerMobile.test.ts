import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlightCamera } from '../../engine/camera';
import type { WeatherState } from '../../types';
import { applyJoystickDeadzone, applyRudderCurve } from '../../ui/VirtualJoystick';
import {
  FlightInputManager,
  dispatchVirtualHeading,
  subscribeInputReset,
  type InputCallbacks,
} from '../inputManager';
import {
  DEFAULT_MOBILE_CONTROLS_CONFIG,
  MOBILE_CONTROLS_STORAGE_KEY,
  haptic,
  loadMobileControlsConfig,
  saveMobileControlsConfig,
  subscribeMobileControlsConfig,
} from '../mobileControlsConfig';
import {
  aggregateModifiers,
  createFlightState,
  stepFlightPhysics,
} from '../physics';

type Listener = (ev: Event) => void;

class MockEventTarget {
  private map = new Map<string, Set<Listener>>();

  addEventListener(type: string, fn: Listener): void {
    let set = this.map.get(type);
    if (!set) {
      set = new Set();
      this.map.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: Listener): void {
    this.map.get(type)?.delete(fn);
  }

  dispatchEvent(event: Event): boolean {
    const list = this.map.get(event.type);
    if (!list) return true;
    for (const fn of [...list]) fn(event);
    return true;
  }
}

class MockStorage {
  private store = new Map<string, string>();
  getItem(k: string): string | null { return this.store.has(k) ? this.store.get(k)! : null; }
  setItem(k: string, v: string): void { this.store.set(k, v); }
  removeItem(k: string): void { this.store.delete(k); }
  clear(): void { this.store.clear(); }
}

function makePointerEvent(
  type: string,
  props: { pointerId: number; pointerType: string; button?: number; clientX?: number; clientY?: number }
): PointerEvent {
  return {
    type,
    pointerId: props.pointerId,
    pointerType: props.pointerType,
    button: props.button ?? 0,
    clientX: props.clientX ?? 0,
    clientY: props.clientY ?? 0,
    preventDefault: vi.fn(),
  } as unknown as PointerEvent;
}

const mockCamera = {
  screenToWorld: (sx: number, sy: number) => ({ x: sx, y: sy }),
} as unknown as FlightCamera;

const CALM_WEATHER: WeatherState = {
  phase: 'noon',
  nextPhase: 'noon',
  blend: 0,
  windX: 0,
  windY: 0,
  gustStrength: 0,
  lightningFlash: 0,
  cycleLoop: 0,
};

describe('Mobile Controls Config & Haptics', () => {
  let mockWin: MockEventTarget & { localStorage: MockStorage };
  const origWindow = globalThis.window;
  const origNavigator = globalThis.navigator;

  beforeEach(() => {
    mockWin = Object.assign(new MockEventTarget(), { localStorage: new MockStorage() });
    vi.stubGlobal('window', mockWin);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (origWindow !== undefined) globalThis.window = origWindow;
    if (origNavigator !== undefined) {
      Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true });
    }
  });

  it('loads defaults, persists patches, sanitizes invalid values, and notifies subscribers', () => {
    expect(loadMobileControlsConfig()).toEqual(DEFAULT_MOBILE_CONTROLS_CONFIG);

    const received: ReturnType<typeof loadMobileControlsConfig>[] = [];
    const unsub = subscribeMobileControlsConfig((cfg) => received.push(cfg));

    const saved = saveMobileControlsConfig({ scheme: 'rudder', floatingJoystick: false });
    expect(saved).toEqual({
      scheme: 'rudder',
      floatingJoystick: false,
      expeditionAutoFire: true,
      hapticsEnabled: true,
    });
    expect(loadMobileControlsConfig()).toEqual(saved);
    expect(received).toHaveLength(1);
    expect(received[0].scheme).toBe('rudder');

    // Corrupt storage falls back safely
    mockWin.localStorage.setItem(MOBILE_CONTROLS_STORAGE_KEY, '{"scheme":"invalid","hapticsEnabled":false}');
    expect(loadMobileControlsConfig()).toEqual({
      ...DEFAULT_MOBILE_CONTROLS_CONFIG,
      hapticsEnabled: false,
    });

    unsub();
  });

  it('degrades haptic() silently when navigator.vibrate is absent or disabled', () => {
    vi.stubGlobal('navigator', {});
    expect(haptic(18)).toBe(false);

    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    expect(haptic(18)).toBe(true);
    expect(vibrate).toHaveBeenCalledWith(18);

    saveMobileControlsConfig({ hapticsEnabled: false });
    expect(haptic(18)).toBe(false);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });
});

describe('VirtualJoystick curve helpers', () => {
  it('applies deadzone remap and non-linear rudder curve cleanly', () => {
    expect(applyJoystickDeadzone(0.05)).toBe(0);
    expect(applyJoystickDeadzone(0.12)).toBe(0);
    expect(applyJoystickDeadzone(1)).toBeCloseTo(1, 5);
    expect(applyRudderCurve(0.1)).toBe(0);
    expect(applyRudderCurve(-1)).toBeCloseTo(-1, 5);
    expect(applyRudderCurve(1)).toBeCloseTo(1, 5);
    // Mid deflection is gentler than linear for fine aim
    expect(Math.abs(applyRudderCurve(0.5))).toBeLessThan(0.5);
  });
});

describe('FlightInputManager Mobile Multi-Touch & Reset', () => {
  let mockWin: MockEventTarget & { localStorage: MockStorage };
  let mockCanvas: MockEventTarget & { getBoundingClientRect: () => DOMRect };
  let fireCalls: boolean[];
  let mgr: FlightInputManager;

  beforeEach(() => {
    mockWin = Object.assign(new MockEventTarget(), { localStorage: new MockStorage() });
    vi.stubGlobal('window', mockWin);
    mockCanvas = Object.assign(new MockEventTarget(), {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 } as DOMRect),
    });
    fireCalls = [];
    const callbacks: InputCallbacks = {
      getStatus: () => 'playing',
      getMode: () => 'expedition',
      unlockAudio: vi.fn(),
      togglePause: vi.fn(),
      toggleMute: vi.fn(),
      canPickDraftByKey: () => false,
      pickUpgradeByIndex: vi.fn(),
      onExpeditionFire: (active) => fireCalls.push(active),
    };
    mgr = new FlightInputManager(mockCanvas as unknown as HTMLCanvasElement, callbacks);
  });

  afterEach(() => {
    mgr.dispose();
    vi.unstubAllGlobals();
  });

  it('ignores blank-canvas touch in heading/rudder scheme and isolates pointerId in drag scheme', () => {
    // Default scheme is 'heading' -> touch on canvas must not drag or misfire expedition weapon
    mockCanvas.dispatchEvent(
      makePointerEvent('pointerdown', { pointerId: 10, pointerType: 'touch', clientX: 200, clientY: 150 })
    );
    const outHeading = mgr.consumeFlightInput(mockCamera, { x: 100, y: 100 });
    expect(outHeading.pointerTargetHeading).toBeNull();
    expect(fireCalls).toEqual([]);

    // Switch to 'drag' scheme -> touch tracks pointerId 20 and ignores unrelated pointerId 21
    mgr.setTouchControlScheme('drag');
    mockCanvas.dispatchEvent(
      makePointerEvent('pointerdown', { pointerId: 20, pointerType: 'touch', clientX: 200, clientY: 200 })
    );
    mockWin.dispatchEvent(
      makePointerEvent('pointermove', { pointerId: 20, pointerType: 'touch', clientX: 260, clientY: 200 })
    );
    // Second finger lifts (pointerId 21) -> must NOT cancel pointerId 20 drag
    mockWin.dispatchEvent(
      makePointerEvent('pointerup', { pointerId: 21, pointerType: 'touch', clientX: 700, clientY: 300 })
    );
    const outDrag = mgr.consumeFlightInput(mockCamera, { x: 100, y: 100 });
    expect(outDrag.pointerTargetHeading).toBeCloseTo(0, 5);
    expect(fireCalls).toEqual([]);

    // Original finger lifts -> drag ends cleanly
    mockWin.dispatchEvent(
      makePointerEvent('pointerup', { pointerId: 20, pointerType: 'touch', clientX: 260, clientY: 200 })
    );
    const outAfterUp = mgr.consumeFlightInput(mockCamera, { x: 100, y: 100 });
    expect(outAfterUp.pointerTargetHeading).toBeNull();
  });

  it('resets virtualInput, virtualHeading, edges, and firing on resetAllInputs() and window blur', () => {
    const resetSpy = vi.fn();
    const unsubReset = subscribeInputReset(resetSpy);

    mgr.setVirtualInput({ steer: 0.8, boost: true, climbAxis: 1, skillPressed: true, powerDivePressed: true });
    mgr.setVirtualHeading(1.2);
    // Desktop mouse triggers expedition fire
    mockCanvas.dispatchEvent(
      makePointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 300, clientY: 200 })
    );
    expect(fireCalls).toEqual([true]);

    mgr.resetAllInputs();

    expect(fireCalls).toEqual([true, false]);
    expect(resetSpy).toHaveBeenCalledTimes(1);
    const cleared = mgr.consumeFlightInput(mockCamera, { x: 100, y: 100 });
    expect(cleared.steer).toBe(0);
    expect(cleared.boost).toBe(false);
    expect(cleared.climbAxis).toBe(0);
    expect(cleared.skillEdge).toBe(false);
    expect(cleared.powerDiveEdge).toBe(false);
    expect(cleared.pointerTargetHeading).toBeNull();

    // Window blur also clears stuck virtual input
    mgr.setVirtualInput({ steer: -1, boost: true });
    mockWin.dispatchEvent({ type: 'blur' } as Event);
    const afterBlur = mgr.consumeFlightInput(mockCamera, { x: 100, y: 100 });
    expect(afterBlur.steer).toBe(0);
    expect(afterBlur.boost).toBe(false);

    unsubReset();
  });

  it('supports 360° setVirtualHeading and launches drift_slingshot immediately on release', () => {
    dispatchVirtualHeading(0.5);
    expect(mgr.consumeFlightInput(mockCamera, { x: 0, y: 0 }).pointerTargetHeading).toBeCloseTo(0.5, 5);

    dispatchVirtualHeading(null);
    expect(mgr.consumeFlightInput(mockCamera, { x: 0, y: 0 }).pointerTargetHeading).toBeNull();

    // Integration with maglev-dart (drift_slingshot) physics:
    const flight = createFlightState('maglev-dart', { x: 7000, y: 10000 }, -Math.PI * 0.5);
    const mods = aggregateModifiers('maglev-dart', new Map());

    // Continuously hold joystick 90° right of current heading for ~1.1s to charge drift
    for (let i = 0; i < 66; i++) {
      mgr.setVirtualHeading(flight.heading + Math.PI * 0.5);
      const input = mgr.consumeFlightInput(mockCamera, { x: flight.x, y: flight.y });
      stepFlightPhysics(flight, input, CALM_WEATHER, mods, 1 / 60);
    }
    expect(flight.mechanicStage).toBeGreaterThanOrEqual(1);

    // Release joystick -> virtualHeading = null -> immediate slingshot release
    mgr.setVirtualHeading(null);
    const releaseInput = mgr.consumeFlightInput(mockCamera, { x: flight.x, y: flight.y });
    const events = stepFlightPhysics(flight, releaseInput, CALM_WEATHER, mods, 1 / 60);
    expect(events.driftReleaseStage).toBeGreaterThanOrEqual(1);
  });
});
