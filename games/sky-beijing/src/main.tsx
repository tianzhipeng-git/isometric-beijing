import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { isMapViewerRoute } from './mapViewer/route';

const MAP_VIEWER_ENABLED = import.meta.env.VITE_PLATFORM !== 'bilibili-toy';

const rootEl = document.getElementById('root');

if (rootEl) {
  const root = createRoot(rootEl);

  if (MAP_VIEWER_ENABLED && isMapViewerRoute()) {
    const MapViewerApp = lazy(() =>
      import('./mapViewer/MapViewerApp').then((m) => ({ default: m.MapViewerApp }))
    );
    root.render(
      <StrictMode>
        <ErrorBoundary>
          <Suspense fallback={null}>
            <MapViewerApp />
          </Suspense>
        </ErrorBoundary>
      </StrictMode>
    );
  } else {
    void Promise.all([
      import('./styles/theme.css'),
      import('./styles/title.css'),
      import('./styles/hud.css'),
      import('./styles/hud-nav.css'),
      import('./styles/modals.css'),
      import('./App'),
    ]).then(([, , , , , { App }]) => {
      root.render(
        <StrictMode>
          <ErrorBoundary>
            <App />
          </ErrorBoundary>
        </StrictMode>
      );
    });

    // Defer non-first-screen mode/summary stylesheets until after initial paint
    // (expedition-modals.css is already imported by its lazy modal chunks).
    const loadDeferredStyles = () => {
      void import('./styles/passport-summary.css');
      void import('./styles/expedition-hud.css');
    };

    if (typeof window !== 'undefined') {
      const ric = (
        window as Window & {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback;
      if (typeof ric === 'function') {
        ric(loadDeferredStyles, { timeout: 600 });
      } else {
        window.setTimeout(loadDeferredStyles, 120);
      }
    }
  }
}
