import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, ShieldCheck } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
  };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return {
      hasError: true,
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[Kims Bot] Application rendering error:', error);
    console.error('[Kims Bot] Component stack:', errorInfo.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <main className="kims-error-screen">
          <div className="kims-error-screen__ambient" aria-hidden="true">
            <span />
            <span />
          </div>

          <section
            className="kims-error-card"
            role="alert"
            aria-labelledby="kims-error-title"
          >
            <div className="kims-error-card__brand">
              <span className="kims-error-card__brand-icon">
                <ShieldCheck size={19} />
              </span>
              <span>KIMS BOT</span>
              <span className="kims-error-card__brand-divider" />
              <span className="kims-error-card__brand-label">
                APPLICATION RECOVERY
              </span>
            </div>

            <div className="kims-error-card__icon">
              <AlertTriangle size={25} />
            </div>

            <span className="kims-error-card__eyebrow">
              UNEXPECTED APPLICATION ERROR
            </span>

            <h1 id="kims-error-title">
              Something interrupted
              <br />
              your workspace.
            </h1>

            <p>
              Kims Bot encountered an unexpected rendering problem.
              Your account data has not been intentionally changed.
              Reload the application to try again.
            </p>

            <button
              type="button"
              className="kims-error-card__button"
              onClick={this.handleReload}
            >
              <RefreshCw size={16} />
              Reload application
            </button>

            <div className="kims-error-card__footer">
              <ShieldCheck size={14} />
              <span>
                Your session and saved server data are managed separately.
              </span>
            </div>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}
