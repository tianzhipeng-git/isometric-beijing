/**
 * Persistent mobile touch-control configuration & safe haptic feedback helper.
 * Shared via localStorage + CustomEvent so UI settings modals and input runtime
 * stay synchronized without tight cross-module coupling.
 */

export type TouchControlScheme = 'heading' | 'rudder' | 'drag';

export interface MobileControlsConfig {
  /** 'heading' = 360° directional joystick, 'rudder' = horizontal left/right rudder, 'drag' = screen drag steer. */
  scheme: TouchControlScheme;
  /** True = joystick spawns at touch origin; false = fixed bottom-left base. */
  floatingJoystick: boolean;
  /** Auto-fire Expedition weapon when an aligned target enters the forward cone. */
  expeditionAutoFire: boolean;
  /** Enable light vibration cues on supported Android/WebView devices. */
  hapticsEnabled: boolean;
}

export const MOBILE_CONTROLS_STORAGE_KEY = 'sky-beijing:mobile-controls-v1';
export const MOBILE_CONTROLS_CHANGED_EVENT = 'sky-beijing:mobile-controls-changed';

export const DEFAULT_MOBILE_CONTROLS_CONFIG: Readonly<MobileControlsConfig> = {
  scheme: 'heading',
  floatingJoystick: true,
  expeditionAutoFire: true,
  hapticsEnabled: true,
};

function isValidScheme(value: unknown): value is TouchControlScheme {
  return value === 'heading' || value === 'rudder' || value === 'drag';
}

export function sanitizeMobileControlsConfig(raw: unknown): MobileControlsConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_MOBILE_CONTROLS_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  return {
    scheme: isValidScheme(obj.scheme) ? obj.scheme : DEFAULT_MOBILE_CONTROLS_CONFIG.scheme,
    floatingJoystick:
      typeof obj.floatingJoystick === 'boolean'
        ? obj.floatingJoystick
        : DEFAULT_MOBILE_CONTROLS_CONFIG.floatingJoystick,
    expeditionAutoFire:
      typeof obj.expeditionAutoFire === 'boolean'
        ? obj.expeditionAutoFire
        : DEFAULT_MOBILE_CONTROLS_CONFIG.expeditionAutoFire,
    hapticsEnabled:
      typeof obj.hapticsEnabled === 'boolean'
        ? obj.hapticsEnabled
        : DEFAULT_MOBILE_CONTROLS_CONFIG.hapticsEnabled,
  };
}

export function loadMobileControlsConfig(): MobileControlsConfig {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return { ...DEFAULT_MOBILE_CONTROLS_CONFIG };
  }
  try {
    const raw = window.localStorage.getItem(MOBILE_CONTROLS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MOBILE_CONTROLS_CONFIG };
    return sanitizeMobileControlsConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_MOBILE_CONTROLS_CONFIG };
  }
}

export function saveMobileControlsConfig(
  patch: Partial<MobileControlsConfig>
): MobileControlsConfig {
  const next = sanitizeMobileControlsConfig({
    ...loadMobileControlsConfig(),
    ...patch,
  });
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(MOBILE_CONTROLS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or private-mode security errors
    }
    try {
      window.dispatchEvent(
        new CustomEvent<MobileControlsConfig>(MOBILE_CONTROLS_CHANGED_EVENT, { detail: next })
      );
    } catch {
      // Ignore non-browser event dispatch errors
    }
  }
  return next;
}

export function subscribeMobileControlsConfig(
  cb: (config: MobileControlsConfig) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (event: Event) => {
    const custom = event as CustomEvent<unknown>;
    cb(custom.detail ? sanitizeMobileControlsConfig(custom.detail) : loadMobileControlsConfig());
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === MOBILE_CONTROLS_STORAGE_KEY || event.key === null) {
      cb(loadMobileControlsConfig());
    }
  };
  window.addEventListener(MOBILE_CONTROLS_CHANGED_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(MOBILE_CONTROLS_CHANGED_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * Triggers subtle tactile feedback on devices supporting `navigator.vibrate`.
 * Silently degrades to a no-op on iOS Safari / WKWebView or when disabled.
 */
export function haptic(pattern: number | number[]): boolean {
  if (!loadMobileControlsConfig().hapticsEnabled) return false;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return false;
  }
  try {
    return Boolean(navigator.vibrate(pattern));
  } catch {
    return false;
  }
}
