import { Component, type ErrorInfo, type ReactNode } from 'react';
import { STORAGE_KEY } from '../game/storage';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || '',
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleResetAndReload = (): void => {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors in private/restricted browsing contexts.
    }
    window.location.reload();
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="error-boundary-screen" role="alert">
        <div className="error-boundary-card lacquer-panel">
          <h1 className="error-boundary-title">页面运行异常</h1>
          <p className="error-boundary-desc">
            游戏界面发生未预期错误，请尝试重新加载。
          </p>
          {this.state.errorMessage ? (
            <pre className="error-boundary-detail mono-num">
              {this.state.errorMessage}
            </pre>
          ) : null}
          <div className="error-boundary-actions">
            <button
              type="button"
              className="error-boundary-btn error-boundary-btn--primary"
              onClick={this.handleReload}
            >
              重新加载
            </button>
            <button
              type="button"
              className="error-boundary-btn error-boundary-btn--danger"
              onClick={this.handleResetAndReload}
            >
              重置存档并重启
            </button>
          </div>
        </div>
      </div>
    );
  }
}
