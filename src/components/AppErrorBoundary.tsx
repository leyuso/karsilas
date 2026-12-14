import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { reportAppErrorSilently } from '../services/errorTelemetryService';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const combined = new Error(error.message || 'Render hatası');
    combined.stack = [error.stack, info.componentStack].filter(Boolean).join('\n');
    void reportAppErrorSilently(combined);
  }

  handleReload = () => {
    try {
      window.location.reload();
    } catch {
      this.setState({ hasError: false });
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        data-testid="app-error-boundary"
        className="min-h-[100dvh] w-full flex flex-col items-center justify-center px-6 text-center bg-[#F5F7FA] dark:bg-[#070913] text-slate-900 dark:text-[#F8FAFC]"
      >
        <div className="w-full max-w-[360px] rounded-3xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/12 p-6 space-y-4 shadow-none">
          <div className="w-12 h-12 rounded-2xl mx-auto bg-amber-50 dark:bg-[#F59E0B]/14 border border-amber-200 dark:border-[#F59E0B]/35 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6 text-amber-600 dark:text-[#FBBF24]" strokeWidth={2.1} />
          </div>

          <div className="space-y-1.5">
            <h1 className="text-lg font-bold tracking-tight">Beklenmedik bir hata oluştu</h1>
            <p className="text-xs text-slate-600 dark:text-[#94A3B8] leading-relaxed">
              Merak etme, hata ekibimize otomatik bildirildi. Uygulamayı yenileyerek kaldığın
              yerden devam edebilirsin.
            </p>
          </div>

          <button
            type="button"
            onClick={this.handleReload}
            className="w-full min-h-[46px] rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" strokeWidth={2.2} />
            <span>Uygulamayı Yenile</span>
          </button>
        </div>
      </div>
    );
  }
}
