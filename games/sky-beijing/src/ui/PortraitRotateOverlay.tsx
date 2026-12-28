import { useEffect, useRef } from 'react';
import { Maximize2, RotateCw, Smartphone } from 'lucide-react';

export interface PortraitRotateOverlayProps {
  open: boolean;
}

function canAttemptLandscapeLock(): boolean {
  if (typeof document === 'undefined' || typeof screen === 'undefined') return false;
  const docEl = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  const hasFullscreen =
    typeof docEl.requestFullscreen === 'function' ||
    typeof docEl.webkitRequestFullscreen === 'function';
  const orientation = screen.orientation as (ScreenOrientation & {
    lock?: (orientation: string) => Promise<void>;
  }) | undefined;
  return hasFullscreen && typeof orientation?.lock === 'function';
}

export function PortraitRotateOverlay({ open }: PortraitRotateOverlayProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const showFullscreenBtn = canAttemptLandscapeLock();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute('open', '');
      }
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onCancel = (e: Event) => {
      e.preventDefault();
    };
    dialog.addEventListener('cancel', onCancel);
    return () => dialog.removeEventListener('cancel', onCancel);
  }, []);

  const handleRequestLandscape = async () => {
    try {
      const docEl = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void> | void;
      };
      if (!document.fullscreenElement) {
        if (typeof docEl.requestFullscreen === 'function') {
          await docEl.requestFullscreen();
        } else if (typeof docEl.webkitRequestFullscreen === 'function') {
          await docEl.webkitRequestFullscreen();
        }
      }
      const orientation = screen.orientation as (ScreenOrientation & {
        lock?: (orientation: string) => Promise<void>;
      }) | undefined;
      await orientation?.lock?.('landscape');
    } catch {
      // iOS Safari / in-app WebViews disallow programmatic orientation lock; user rotates device manually.
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="portrait-rotate-dialog"
      aria-label="请横屏游玩"
      aria-modal="true"
    >
      <div className="portrait-rotate-card">
        <div className="portrait-rotate-icon" aria-hidden="true">
          <Smartphone size={44} strokeWidth={1.75} className="portrait-rotate-phone" />
          <RotateCw size={20} strokeWidth={2.2} className="portrait-rotate-arrow" />
        </div>
        <h2 className="portrait-rotate-title">请横屏游玩</h2>
        {showFullscreenBtn ? (
          <button
            type="button"
            className="arcade-btn arcade-btn--gold portrait-rotate-btn"
            onClick={() => {
              void handleRequestLandscape();
            }}
          >
            <Maximize2 size={15} />
            <span>全屏横屏</span>
          </button>
        ) : null}
      </div>
    </dialog>
  );
}
