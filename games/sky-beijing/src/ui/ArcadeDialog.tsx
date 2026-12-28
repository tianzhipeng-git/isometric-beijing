import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';

export interface ArcadeDialogProps {
  open: boolean;
  onClose?: () => void;
  titleZh: string;
  titleEn?: string;
  subtitle?: string;
  icon?: ReactNode;
  headerExtra?: ReactNode;
  onTitleClick?: () => void;
  maxWidth?: number;
  /** Whether clicking outside or pressing Esc dismisses the modal. */
  dismissible?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * Accessible native `<dialog>` modal following Modern Web Guidance:
 * - Uses `showModal()` for inert background, focus containment, top-layer & focus return.
 * - Uses `closedby="any"` / `"none"` with Safari pointerdown/pointerup fallback.
 * - Keeps `<h1>` for dialog heading referenced via `aria-labelledby`.
 */
export function ArcadeDialog({
  open,
  onClose,
  titleZh,
  titleEn,
  subtitle,
  icon,
  headerExtra,
  onTitleClick,
  maxWidth = 780,
  dismissible = true,
  footer,
  children,
}: ArcadeDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleCancel = (event: Event) => {
      event.preventDefault();
      if (dismissible && onClose) {
        soundEngine.playSfx('ui_click');
        onClose();
      }
    };

    const handleClose = () => {
      dialog.returnValue = '';
      if (open && dismissible && onClose) {
        onClose();
      }
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose);

    // Light-dismiss fallback for browsers without HTMLDialogElement.prototype.closedBy (e.g. Safari)
    let cleanupOutside: (() => void) | undefined;
    if (dismissible && onClose && !('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) {
          soundEngine.playSfx('ui_click');
          onClose();
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupOutside = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleClose);
      cleanupOutside?.();
    };
  }, [dismissible, onClose, open]);

  const style = { '--dialog-max-w': `${maxWidth}px` } as CSSProperties;
  const closedByProp = { closedby: dismissible ? 'any' : 'none' } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      className="arcade-dialog"
      style={style}
      aria-labelledby={titleId}
      {...closedByProp}
    >
      <header className="arcade-dialog__header">
        <div className="arcade-dialog__title-group">
          {icon}
          <div>
            <h1 id={titleId} className="arcade-dialog__title" onClick={onTitleClick}>
              {titleZh}
              {titleEn ? (
                <span
                  className="mono-num"
                  style={{ marginLeft: 10, fontSize: 12, color: 'var(--jade-bright)', fontWeight: 700 }}
                >
                  {titleEn}
                </span>
              ) : null}
            </h1>
            {subtitle ? <p className="arcade-dialog__subtitle">{subtitle}</p> : null}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
          {headerExtra}
          {dismissible && onClose ? (
            <button
              type="button"
              className="icon-btn"
              aria-label="关闭"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onClose();
              }}
            >
              <X size={18} />
            </button>
          ) : null}
        </div>
      </header>

      <div className="arcade-dialog__body lacquer-scroll">{children}</div>

      {footer ? <footer className="arcade-dialog__footer">{footer}</footer> : null}
    </dialog>
  );
}
