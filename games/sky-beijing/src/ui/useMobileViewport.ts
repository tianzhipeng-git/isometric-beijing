import { useEffect, useState } from 'react';
import type { SafeAreaInsets } from '../platform';

export interface MobileViewportState {
  width: number;
  height: number;
  isTouchDevice: boolean;
  isMobileLandscape: boolean;
  isPortraitTouch: boolean;
}

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const maxTouch = typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
  return coarse || maxTouch;
}

export function readMobileViewport(): MobileViewportState {
  if (typeof window === 'undefined') {
    return {
      width: 1440,
      height: 900,
      isTouchDevice: false,
      isMobileLandscape: false,
      isPortraitTouch: false,
    };
  }

  const vv = window.visualViewport;
  const width = Math.round(vv?.width ?? window.innerWidth);
  const height = Math.round(vv?.height ?? window.innerHeight);
  const isTouchDevice = detectTouchDevice();
  const isLandscape = width >= height;
  const isPortraitTouch = isTouchDevice && height > width;
  const isMobileLandscape =
    isLandscape && (height <= 500 || (isTouchDevice && width <= 960));

  return {
    width,
    height,
    isTouchDevice,
    isMobileLandscape,
    isPortraitTouch,
  };
}

export function applyPlatformSafeArea(insets: SafeAreaInsets): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--platform-safe-top', `${insets.top}px`);
  root.style.setProperty('--platform-safe-right', `${insets.right}px`);
  root.style.setProperty('--platform-safe-bottom', `${insets.bottom}px`);
  root.style.setProperty('--platform-safe-left', `${insets.left}px`);
}

function applyViewportAttributes(state: MobileViewportState): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--app-w', `${state.width}px`);
  root.style.setProperty('--app-h', `${state.height}px`);
  root.dataset.mobileLandscape = state.isMobileLandscape ? 'true' : 'false';
  root.dataset.touchDevice = state.isTouchDevice ? 'true' : 'false';
}

export function useMobileViewport(): MobileViewportState {
  const [state, setState] = useState<MobileViewportState>(() => {
    const initial = readMobileViewport();
    applyViewportAttributes(initial);
    return initial;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let rafId = 0;
    const sync = () => {
      rafId = 0;
      const next = readMobileViewport();
      applyViewportAttributes(next);
      setState((prev) =>
        prev.width === next.width &&
        prev.height === next.height &&
        prev.isTouchDevice === next.isTouchDevice &&
        prev.isMobileLandscape === next.isMobileLandscape &&
        prev.isPortraitTouch === next.isPortraitTouch
          ? prev
          : next
      );
    };

    const scheduleSync = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(sync);
    };

    const onOrientationChange = () => {
      scheduleSync();
      // Some iOS / Android WebViews settle visualViewport dimensions a frame or two after orientationchange
      window.setTimeout(scheduleSync, 120);
      window.setTimeout(scheduleSync, 320);
    };

    const preventGestureZoom = (e: Event) => {
      e.preventDefault();
    };

    sync();

    const vv = window.visualViewport;
    vv?.addEventListener('resize', scheduleSync);
    vv?.addEventListener('scroll', scheduleSync);
    window.addEventListener('resize', scheduleSync, { passive: true });
    window.addEventListener('orientationchange', onOrientationChange);
    document.addEventListener('gesturestart', preventGestureZoom, { passive: false });
    document.addEventListener('gesturechange', preventGestureZoom, { passive: false });

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      vv?.removeEventListener('resize', scheduleSync);
      vv?.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('orientationchange', onOrientationChange);
      document.removeEventListener('gesturestart', preventGestureZoom);
      document.removeEventListener('gesturechange', preventGestureZoom);
    };
  }, []);

  return state;
}
