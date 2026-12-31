import {
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import {
  resendEmailSignupOtp,
  verifyEmailSignupOtp,
  type AuthSession,
  type EmailSignupDraft,
} from '../services/authService';
import {
  OTP_INVALID_OR_EXPIRED_ERROR,
  OTP_LENGTH,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_RESEND_SUCCESS_MESSAGE,
  applyOtpBackspace,
  applyOtpDigitInput,
  applyOtpPaste,
  createEmptyOtpDigits,
  formatResendCooldownLabel,
  getCompleteOtpCode,
} from '../utils/emailOtpLogic';
import { DesktopAuthHero } from './DesktopAuthHero';

const TURNSTILE_SITE_KEY = String(import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();
const TURNSTILE_SCRIPT_ID = 'cf-turnstile-script';
const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

function ensureTurnstileReady(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.turnstile) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (ok) resolve();
      else reject(new Error('Turnstile script failed to load'));
    };

    const timer = window.setTimeout(() => done(false), 10_000);
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      if (window.turnstile) {
        done(true);
        return;
      }
      existing.addEventListener('load', () => done(true), { once: true });
      existing.addEventListener('error', () => done(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => done(true);
    script.onerror = () => done(false);
    document.head.appendChild(script);
  });
}

interface EmailOtpVerificationScreenProps {
  email: string;
  signupDraft?: EmailSignupDraft;
  onBeginVerify?: () => void;
  onVerifyFailed?: () => void;
  onVerified: (session: AuthSession) => void;
  onUseDifferentEmail: () => void;
}

export function EmailOtpVerificationScreen({
  email,
  signupDraft,
  onBeginVerify,
  onVerifyFailed,
  onVerified,
  onUseDifferentEmail,
}: EmailOtpVerificationScreenProps) {
  const trimmedEmail = email.trim();
  const [digits, setDigits] = useState<string[]>(() => createEmptyOtpDigits());
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState<number>(OTP_RESEND_COOLDOWN_SECONDS);
  const [resendStatus, setResendStatus] = useState<string | null>(null);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const verifyLockRef = useRef(false);
  const resendLockRef = useRef(false);
  const lastAutoSubmittedCodeRef = useRef<string | null>(null);
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  const captchaTokenRef = useRef<string | null>(null);

  const focusBox = useCallback((index: number) => {
    const safeIdx = Math.max(0, Math.min(OTP_LENGTH - 1, index));
    const el = inputRefs.current[safeIdx];
    if (el) {
      el.focus();
      el.select();
    }
  }, []);

  // Auto-focus first OTP box and start 60s resend cooldown on mount or when email changes
  useEffect(() => {
    setDigits(createEmptyOtpDigits());
    setError(null);
    setResendStatus(null);
    setResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
    lastAutoSubmittedCodeRef.current = null;
    const timer = window.setTimeout(() => {
      focusBox(0);
    }, 50);
    return () => window.clearTimeout(timer);
  }, [trimmedEmail, focusBox]);

  // Background interaction-only Cloudflare Turnstile token for `/auth/v1/resend` when enabled
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let cancelled = false;

    void ensureTurnstileReady()
      .then(() => {
        if (cancelled || !turnstileContainerRef.current || !window.turnstile) return;
        const isDark = document.documentElement.classList.contains('dark');
        turnstileWidgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: isDark ? 'dark' : 'light',
          size: 'flexible',
          appearance: 'interaction-only',
          language: 'tr',
          callback: (token: string) => {
            captchaTokenRef.current = token;
          },
          'expired-callback': () => {
            captchaTokenRef.current = null;
            if (turnstileWidgetIdRef.current && window.turnstile) {
              try {
                window.turnstile.reset(turnstileWidgetIdRef.current);
              } catch {
                // ignore if widget already unmounted
              }
            }
          },
          'timeout-callback': () => {
            captchaTokenRef.current = null;
            if (turnstileWidgetIdRef.current && window.turnstile) {
              try {
                window.turnstile.reset(turnstileWidgetIdRef.current);
              } catch {
                // ignore if widget already unmounted
              }
            }
          },
          'error-callback': () => {
            captchaTokenRef.current = null;
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          captchaTokenRef.current = null;
        }
      });

    return () => {
      cancelled = true;
      captchaTokenRef.current = null;
      if (turnstileWidgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // ignore if widget already removed
        }
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [trimmedEmail]);

  // 60-second resend cooldown interval — starts on mount and restarts after each successful resend
  const isCooldownActive = resendCooldown > 0;
  useEffect(() => {
    if (!isCooldownActive) return;
    const intervalId = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [isCooldownActive]);

  const submitOtpCode = useCallback(
    async (codeToVerify: string) => {
      if (verifyLockRef.current || codeToVerify.length !== OTP_LENGTH) return;
      verifyLockRef.current = true;
      setVerifying(true);
      setError(null);
      onBeginVerify?.();

      try {
        const res = await verifyEmailSignupOtp({
          email: trimmedEmail,
          code: codeToVerify,
          signupDraft,
        });

        if (!res.ok || !res.session) {
          onVerifyFailed?.();
          setError(res.error || OTP_INVALID_OR_EXPIRED_ERROR);
          return;
        }

        onVerified(res.session);
      } finally {
        verifyLockRef.current = false;
        setVerifying(false);
      }
    },
    [trimmedEmail, signupDraft, onBeginVerify, onVerifyFailed, onVerified]
  );

  // Auto-submit once when all 6 digits are entered
  const completeCode = getCompleteOtpCode(digits);
  useEffect(() => {
    if (!completeCode) {
      lastAutoSubmittedCodeRef.current = null;
      return;
    }
    if (verifying || verifyLockRef.current) return;
    if (lastAutoSubmittedCodeRef.current === completeCode) return;

    lastAutoSubmittedCodeRef.current = completeCode;
    void submitOtpCode(completeCode);
  }, [completeCode, verifying, submitOtpCode]);

  const handleDigitChange = (index: number, rawValue: string) => {
    if (verifying) return;
    setError(null);
    const { nextDigits, nextFocusIndex } = applyOtpDigitInput(digits, index, rawValue);
    setDigits(nextDigits);
    if (rawValue.trim().length > 0) {
      focusBox(nextFocusIndex);
    }
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (verifying) return;

    if (e.key === 'Backspace') {
      e.preventDefault();
      setError(null);
      const { nextDigits, nextFocusIndex } = applyOtpBackspace(digits, index);
      setDigits(nextDigits);
      focusBox(nextFocusIndex);
      return;
    }

    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      focusBox(index - 1);
      return;
    }

    if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      e.preventDefault();
      focusBox(index + 1);
      return;
    }

    if (e.key === 'Enter' && completeCode) {
      e.preventDefault();
      lastAutoSubmittedCodeRef.current = completeCode;
      void submitOtpCode(completeCode);
    }
  };

  const handlePaste = (index: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    if (verifying) return;
    const pastedText = e.clipboardData?.getData('text') ?? '';
    if (!pastedText) return;

    setError(null);
    const { nextDigits, nextFocusIndex } = applyOtpPaste(pastedText, index, digits);
    setDigits(nextDigits);
    focusBox(nextFocusIndex);
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!completeCode || verifying) return;
    lastAutoSubmittedCodeRef.current = completeCode;
    void submitOtpCode(completeCode);
  };

  const resetTurnstileWidget = useCallback(() => {
    captchaTokenRef.current = null;
    if (turnstileWidgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(turnstileWidgetIdRef.current);
      } catch {
        // ignore reset errors if unmounted
      }
    }
  }, []);

  const handleResend = async () => {
    if (resendLockRef.current || resending || verifying || resendCooldown > 0) return;
    if (!trimmedEmail) {
      setError('Lütfen geçerli bir e-posta adresi gir.');
      return;
    }

    resendLockRef.current = true;
    setError(null);
    setResendStatus(null);
    setResending(true);

    try {
      const tokenToUse = captchaTokenRef.current ?? undefined;
      const res = await resendEmailSignupOtp(trimmedEmail, tokenToUse);
      resetTurnstileWidget();

      if (!res.ok) {
        setError(res.error || 'Kod tekrar gönderilemedi. Lütfen tekrar dene.');
        return;
      }

      setError(null);
      setResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
      setResendStatus(OTP_RESEND_SUCCESS_MESSAGE);
      setDigits(createEmptyOtpDigits());
      lastAutoSubmittedCodeRef.current = null;
      focusBox(0);
    } finally {
      resendLockRef.current = false;
      setResending(false);
    }
  };

  return (
    <div
      data-testid="email-otp-screen"
      className="relative flex-1 w-full max-w-full min-h-0 bg-[#F5F7FA] dark:bg-[#070913] text-slate-900 dark:text-[#F8FAFC] overflow-x-hidden overflow-y-auto overscroll-contain"
    >
      {/* Subtle Top Ambient Neon Glow (matches AuthScreen & ProfilePhotoSetupScreen) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[260px] overflow-hidden"
      >
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[320px] h-[240px] rounded-full opacity-15 dark:opacity-25 blur-3xl bg-[radial-gradient(circle,_rgba(0,229,255,0.45)_0%,_rgba(139,92,246,0.32)_50%,_rgba(236,72,153,0.26)_100%)]" />
      </div>

      <div className="relative z-10 w-full max-w-full min-w-0 min-h-full flex flex-col mx-auto px-4 pt-[calc(env(safe-area-inset-top)+20px)] pb-[calc(env(safe-area-inset-bottom)+88px)] lg:grid lg:grid-cols-12 lg:min-h-screen lg:w-full lg:items-center lg:max-w-6xl lg:mx-auto lg:px-10 lg:py-6 lg:gap-12">
        <DesktopAuthHero />

        <div className="my-auto w-full min-w-0 flex flex-col items-center justify-center lg:col-span-6 lg:my-0">
          <div className="w-full max-w-[440px] min-w-0 flex flex-col rounded-3xl glass-surface lg:bg-white dark:lg:bg-[#0E1222] border border-slate-200/90 dark:border-white/10 p-5 sm:p-6 shadow-xl dark:shadow-[0_24px_70px_rgba(0,0,0,0.65)]">
            {/* Compact Brand & Icon Header */}
            <div className="flex flex-col items-center text-center">
              <div className="w-14 h-14 rounded-2xl bg-cyan-500/12 dark:bg-[#00E5FF]/12 border border-cyan-500/25 dark:border-[#00E5FF]/30 flex items-center justify-center mb-3.5">
                <MailCheck
                  className="w-7 h-7 text-cyan-600 dark:text-[#00E5FF]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>

              <h1
                data-testid="email-otp-heading"
                className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-950 dark:text-[#F8FAFC]"
              >
                Doğrulama Kodunu Gir
              </h1>

              <p className="mt-2 text-xs sm:text-[13px] text-slate-600 dark:text-[#94A3B8] leading-relaxed">
                <span
                  data-testid="email-otp-address"
                  className="font-semibold text-slate-900 dark:text-[#F8FAFC] break-all"
                >
                  {trimmedEmail}
                </span>{' '}
                adresine 6 haneli doğrulama kodu gönderdik. Devam etmek için kodu aşağıya gir.
              </p>

              <p
                data-testid="email-otp-spam-note"
                className="mt-2 text-[11.5px] text-slate-500 dark:text-[#94A3B8]/85 leading-snug"
              >
                E-posta ulaşmadıysa <span className="font-semibold">Spam / Gereksiz</span>{' '}
                klasörünü kontrol etmeyi unutma.
              </p>
            </div>

            <form onSubmit={handleFormSubmit} className="mt-6 space-y-4" noValidate>
              {/* 6 Separate Numeric OTP Boxes */}
              <div
                role="group"
                aria-label="6 haneli doğrulama kodu"
                data-testid="email-otp-inputs"
                className="grid grid-cols-6 gap-2 sm:gap-2.5"
              >
                {digits.map((digit, index) => (
                  <input
                    key={index}
                    ref={(el) => {
                      inputRefs.current[index] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={1}
                    autoComplete="one-time-code"
                    aria-label={`Doğrulama kodu ${index + 1}. hane`}
                    data-testid={`otp-digit-input-${index}`}
                    value={digit}
                    disabled={verifying}
                    onChange={(e) => handleDigitChange(index, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(index, e)}
                    onPaste={(e) => handlePaste(index, e)}
                    onFocus={(e) => e.currentTarget.select()}
                    className={`w-full h-13 sm:h-14 text-center text-xl sm:text-2xl font-extrabold tabular-nums rounded-2xl border transition-all focus:outline-none disabled:opacity-60 ${
                      error
                        ? 'bg-red-50/70 dark:bg-[#EF4444]/10 border-red-400 dark:border-[#EF4444]/70 text-red-900 dark:text-[#FCA5A5]'
                        : digit
                          ? 'bg-white dark:bg-[#10162B] border-cyan-500 dark:border-[#00E5FF] text-slate-950 dark:text-[#F8FAFC] shadow-[0_0_0_1px_rgba(6,182,212,0.18)]'
                          : 'bg-slate-50 dark:bg-[#070913]/90 border-slate-200 dark:border-white/15 text-slate-950 dark:text-[#F8FAFC] focus:border-cyan-500 dark:focus:border-[#00E5FF] focus:ring-2 focus:ring-cyan-500/20 dark:focus:ring-[#00E5FF]/20'
                    }`}
                  />
                ))}
              </div>

              {/* Error Banner */}
              {error && (
                <div
                  role="alert"
                  data-testid="email-otp-error"
                  className="flex items-start gap-2 text-xs font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-3 py-2.5 leading-relaxed"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 dark:text-[#FCA5A5] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {/* Resend Status Feedback */}
              {resendStatus && !error && (
                <div
                  role="status"
                  data-testid="email-otp-resend-status"
                  className="flex items-start gap-2 text-xs font-medium text-emerald-700 dark:text-[#A7F3D0] bg-emerald-50 dark:bg-[#10B981]/12 border border-emerald-200 dark:border-[#10B981]/35 rounded-xl px-3 py-2.5 leading-relaxed"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-[#10B981] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{resendStatus}</span>
                </div>
              )}

              {/* Primary Verify CTA */}
              <button
                type="submit"
                disabled={!completeCode || verifying}
                data-testid="email-otp-verify-btn"
                className="w-full min-h-[50px] rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] dark:shadow-neon-dual text-white font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {verifying ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Doğrulanıyor...</span>
                  </>
                ) : (
                  <span>Doğrula</span>
                )}
              </button>
            </form>

            {/* Secondary Actions: Resend with 60s cooldown + Different Email */}
            <div className="mt-5 pt-4 border-t border-slate-200/80 dark:border-white/10 flex flex-col gap-2.5">
              {TURNSTILE_SITE_KEY && (
                <div
                  ref={turnstileContainerRef}
                  className="w-full flex justify-center empty:hidden"
                />
              )}

              <button
                type="button"
                disabled={resending || verifying || resendCooldown > 0}
                data-testid="email-otp-resend-btn"
                onClick={() => void handleResend()}
                className="w-full min-h-[44px] px-4 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] border border-slate-200/90 dark:border-white/10 text-xs font-semibold text-slate-800 dark:text-[#E2E8F0] flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
              >
                {resending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-600 dark:text-[#00E5FF]" aria-hidden="true" />
                    <span>Kod gönderiliyor...</span>
                  </>
                ) : resendCooldown > 0 ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 text-slate-400 dark:text-[#94A3B8]" aria-hidden="true" />
                    <span className="tabular-nums">
                      {formatResendCooldownLabel(resendCooldown)}
                    </span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF]" aria-hidden="true" />
                    <span>Kodu tekrar gönder</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={verifying}
                data-testid="email-otp-different-email-btn"
                onClick={onUseDifferentEmail}
                className="w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-950 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                <span>Farklı bir e-posta kullan</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
