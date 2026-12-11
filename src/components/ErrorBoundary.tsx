import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
  description?: string;
  retryLabel?: string;
  backLabel?: string;
  onBack?: () => void;
  variant?: 'page' | 'modal';
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

/**
 * Recoverable React Error Boundary: prevents any unexpected render error from
 * leaving the entire application on a blank white screen.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const msg =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : null;
    return { hasError: true, errorMessage: msg };
  }

  componentDidCatch(error: unknown) {
    // Keep console diagnostics for developers without breaking user recovery
    console.error('[CONTA KLASSEN] Render error caught by ErrorBoundary:', error);
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const {
      title = 'Ocurrió un error al mostrar esta pantalla',
      description = 'Tus datos contables están seguros. Puedes volver a la pantalla anterior o intentar nuevamente.',
      retryLabel = 'Reintentar',
      backLabel = 'Volver',
      onBack,
      variant = 'page',
    } = this.props;

    if (variant === 'modal') {
      return (
        <div
          role="alertdialog"
          aria-modal="true"
          className="no-print fixed inset-0 z-50 bg-slate-900/42 backdrop-blur-[3px] flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200/90 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#DC4545]/10 text-[#DC4545] shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm font-bold text-slate-900">{title}</h3>
                <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 min-h-[38px] text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{retryLabel}</span>
              </button>
              {onBack && (
                <button
                  type="button"
                  onClick={() => {
                    this.setState({ hasError: false, errorMessage: null });
                    onBack();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#009B70] hover:bg-[#006B52] px-4 min-h-[38px] text-xs font-semibold text-white cursor-pointer"
                >
                  <span>{backLabel}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="h-dvh w-full bg-[#F3F6F5] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200/90 shadow-xl p-6 space-y-4 text-center">
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#DC4545]/10 text-[#DC4545]">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-slate-900">{title}</h2>
            <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            {onBack && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, errorMessage: null });
                  onBack();
                }}
                className="rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-4 min-h-[40px] text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {backLabel}
              </button>
            )}
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#009B70] hover:bg-[#006B52] px-4 min-h-[40px] text-xs font-semibold text-white cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{retryLabel}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
