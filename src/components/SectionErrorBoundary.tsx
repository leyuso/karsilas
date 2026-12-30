import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { captureSafeSentryException } from '../lib/sentry';

export interface SectionErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string | number | null;
  sectionLabel?: string;
  compact?: boolean;
  onReset?: () => void;
}

interface SectionErrorBoundaryState {
  hasError: boolean;
}

/**
 * Lightweight resettable ErrorBoundary isolating lazy screens and sheets
 * (RadarScreen, ChatScreen, NotificationsScreen, ProfileScreen, OnboardingFlow,
 * ChatMiniGamesSheet) so a single section crash never whites out the entire app.
 */
export class SectionErrorBoundary extends Component<
  SectionErrorBoundaryProps,
  SectionErrorBoundaryState
> {
  state: SectionErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): SectionErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    captureSafeSentryException(error);
  }

  componentDidUpdate(prevProps: SectionErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false });
    this.props.onReset?.();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const label = this.props.sectionLabel ?? 'Bu bölüm';
    return (
      <div
        role="alert"
        data-testid="section-error-boundary-fallback"
        className={
          this.props.compact
            ? 'p-4 rounded-2xl bg-white dark:bg-[#0D101D] border border-slate-200/80 dark:border-white/10 text-center space-y-2.5'
            : 'flex-1 min-h-[240px] flex flex-col items-center justify-center p-6 text-center bg-white dark:bg-[#0b0d17]'
        }
      >
        <p className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
          {label} yüklenirken beklenmedik bir sorun oluştu
        </p>
        <p className="text-xs text-slate-500 dark:text-[#94A3B8] max-w-[280px] leading-relaxed">
          Bağlantını veya sayfayı yenilemeden bu bölümü yeniden başlatabilirsin.
        </p>
        <button
          type="button"
          onClick={this.handleRetry}
          className="mt-1 inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold shadow-sm hover:opacity-90 transition-opacity cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" strokeWidth={2.2} />
          Tekrar Dene
        </button>
      </div>
    );
  }
}
