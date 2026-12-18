import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import type { Gender } from '../types/radar';
import {
  EMAIL_CONFIRMATION_NOTICE,
  UNDERAGE_WARNING_MESSAGE,
  requestPasswordReset,
  signInWithSupabase,
  signInWithSupabaseGoogle,
  signUpWithSupabase,
  validateEmail,
  validateFullName,
  type AuthSession,
} from '../services/authService';
import { LEGAL_HUB_URLS, SUPPORT_EMAIL } from '../services/complianceService';
import { copyTextToClipboard, isInAppBrowserUserAgent } from '../utils/inAppBrowser';
import {
  TURKISH_EMAIL_CHAR_ERROR,
  hasTurkishEmailCharacters,
  translateAuthError,
} from '../utils/authErrors';
import { validateUserTextSafety } from '../utils/contentSafety';
import {
  TURKISH_MONTHS,
  clampDayForMonthYear,
  evaluateBirthDateSelection,
  formatBirthDateIso,
  getDaysInMonth,
  getEligibleBirthYears,
} from '../utils/birthDatePicker';
import {
  STRONG_SIGNUP_PASSWORD_ERROR,
  STRONG_SIGNUP_PASSWORD_MIN_LENGTH,
  evaluateStrongSignupPassword,
} from '../utils/signupPasswordPolicy';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'light' | 'dark' | 'auto';
          size?: 'normal' | 'compact' | 'flexible';
          language?: string;
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

const TURNSTILE_SITE_KEY = String(import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();
const TURNSTILE_SCRIPT_ID = 'cf-turnstile-script';
const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let turnstileScriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      if (window.turnstile) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Turnstile yüklenemedi')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      turnstileScriptPromise = null;
      reject(new Error('Turnstile yüklenemedi'));
    };
    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

interface TurnstileBoxProps {
  siteKey: string;
  resetKey: number;
  onToken: (token: string | null) => void;
  onError?: () => void;
}

function TurnstileBox({ siteKey, resetKey, onToken, onError }: TurnstileBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onErrorRef = useRef(onError);
  const prevResetKeyRef = useRef(resetKey);

  useEffect(() => {
    onTokenRef.current = onToken;
    onErrorRef.current = onError;
  }, [onToken, onError]);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;

    void loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        const isDark = document.documentElement.classList.contains('dark');
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: isDark ? 'dark' : 'light',
          size: 'flexible',
          language: 'tr',
          callback: (token: string) => onTokenRef.current(token),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => {
            onTokenRef.current(null);
            onErrorRef.current?.();
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          onTokenRef.current(null);
          onErrorRef.current?.();
        }
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Widget zaten DOM'dan kaldırılmış olabilir
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  useEffect(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.reset(widgetIdRef.current);
      }
      onTokenRef.current(null);
    }
  }, [resetKey]);

  return (
    <div className="w-full min-h-[65px] pt-0.5 flex items-center justify-center overflow-hidden">
      <div ref={containerRef} className="w-full" />
    </div>
  );
}

function GoogleBrandIcon() {
  return (
    <svg className="w-[18px] h-[18px] shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3a7.2 7.2 0 0 1-10.72-3.78H1.34v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.34 14.31a7.22 7.22 0 0 1 0-4.62V6.6H1.34a12 12 0 0 0 0 10.8l4-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.34 6.6l4 3.09A7.18 7.18 0 0 1 12 4.77Z"
      />
    </svg>
  );
}

interface AuthScreenProps {
  onAuthenticated: (session: AuthSession) => void;
  onSignedUp: (session: AuthSession) => void;
  onBeginSignUp?: () => void;
  onSignUpFailed?: () => void;
  initialTab?: AuthTab;
  initialError?: string | null;
  onClearInitialError?: () => void;
}

type AuthTab = 'login' | 'signup';

export function AuthScreen({
  onAuthenticated,
  onSignedUp,
  onBeginSignUp,
  onSignUpFailed,
  initialTab = 'signup',
  initialError = null,
  onClearInitialError,
}: AuthScreenProps) {
  const [tab, setTab] = useState<AuthTab>(initialTab);

  // Log In ("Giriş Yap") & Forgot Password state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [forgotMode, setForgotMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  // Sign Up ("Katıl") state — Native Supabase Email + Password
  const [signupEmail, setSignupEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [gender, setGender] = useState<Gender | ''>('');
  const [birthDay, setBirthDay] = useState('');
  const [birthMonth, setBirthMonth] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [showSignupPw, setShowSignupPw] = useState(false);
  const [kvkkAccepted, setKvkkAccepted] = useState(false);
  const [kvkkModalOpen, setKvkkModalOpen] = useState(false);
  const [copiedLegalLink, setCopiedLegalLink] = useState(false);
  const [signupInfo, setSignupInfo] = useState<string | null>(null);

  // Cloudflare Turnstile state
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetKey, setCaptchaResetKey] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [copiedLink, setCopiedLink] = useState(false);

  const submitLockRef = useRef(false);
  const copyResetTimerRef = useRef<number | null>(null);

  const resetCaptcha = () => {
    setCaptchaToken(null);
    setCaptchaResetKey((k) => k + 1);
  };

  const isInAppBrowser = useMemo(() => isInAppBrowserUserAgent(), []);
  const eligibleBirthYears = useMemo(() => getEligibleBirthYears(), []);
  const maxDaysInSelectedMonth = useMemo(
    () => getDaysInMonth(birthYear || null, birthMonth || null),
    [birthYear, birthMonth]
  );
  const dayOptions = useMemo(
    () => Array.from({ length: maxDaysInSelectedMonth }, (_, i) => String(i + 1).padStart(2, '0')),
    [maxDaysInSelectedMonth]
  );

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialError) {
      setForgotMode(false);
      setError(initialError);
    }
  }, [initialError]);

  const birthDate = useMemo(
    () => formatBirthDateIso({ year: birthYear, month: birthMonth, day: birthDay }) ?? '',
    [birthYear, birthMonth, birthDay]
  );

  // Real-time 18+ age verification on Doğum Tarihi (Gün / Ay / Yıl)
  const birthDateEvaluation = useMemo(
    () => evaluateBirthDateSelection({ year: birthYear, month: birthMonth, day: birthDay }),
    [birthYear, birthMonth, birthDay]
  );

  const birthDateStatus = useMemo(
    () => ({
      isUnderage: birthDateEvaluation.status === 'underage',
      isFuture: false,
      isIncomplete: birthDateEvaluation.status === 'incomplete',
      isAdult: birthDateEvaluation.status === 'valid',
    }),
    [birthDateEvaluation]
  );

  const signupPasswordEvaluation = useMemo(
    () => evaluateStrongSignupPassword(signupPassword),
    [signupPassword]
  );
  const isSignupPasswordValid = signupPasswordEvaluation.valid;

  const switchTab = (next: AuthTab) => {
    setTab(next);
    setForgotMode(false);
    setResetSuccess(null);
    setSignupInfo(null);
    setError(null);
    setCaptchaToken(null);
    onClearInitialError?.();
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || submitting || googleLoading) return;
    setError(null);

    const trimmedEmail = loginEmail.trim();
    const emailCheck = validateEmail(trimmedEmail);
    if (!emailCheck.valid) {
      setError(emailCheck.error ?? 'Lütfen geçerli bir e-posta adresi gir.');
      return;
    }
    if (!loginPassword) {
      setError('Lütfen şifreni gir.');
      return;
    }
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setError('Lütfen güvenlik doğrulamasını tamamla.');
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);

    try {
      const res = await signInWithSupabase({
        email: trimmedEmail,
        password: loginPassword,
        captchaToken: captchaToken ?? undefined,
      });

      if (!res.ok || !res.session) {
        resetCaptcha();
        setError(res.error || 'E-posta adresi veya şifre hatalı.');
        return;
      }

      onAuthenticated(res.session);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || submitting || googleLoading) return;
    setError(null);
    setResetSuccess(null);

    const trimmedEmail = resetEmail.trim();
    if (hasTurkishEmailCharacters(trimmedEmail)) {
      setError(TURKISH_EMAIL_CHAR_ERROR);
      return;
    }
    const emailCheck = validateEmail(trimmedEmail);
    if (!emailCheck.valid) {
      setError(emailCheck.error ?? 'Lütfen geçerli bir e-posta adresi gir.');
      return;
    }
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setError('Lütfen güvenlik doğrulamasını tamamla.');
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);

    try {
      const res = await requestPasswordReset(trimmedEmail, captchaToken ?? undefined);
      resetCaptcha();

      if (!res.ok) {
        setError(translateAuthError(res.error, trimmedEmail));
        return;
      }

      setResetSuccess(
        'Eğer bu e-posta adresine kayıtlı bir hesap varsa şifre sıfırlama bağlantısı gönderildi.'
      );
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSignUpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || submitting || googleLoading) return;
    setError(null);
    setSignupInfo(null);

    const trimmedEmail = signupEmail.trim();
    const emailCheck = validateEmail(trimmedEmail);
    if (!emailCheck.valid) {
      setError(emailCheck.error ?? 'Lütfen geçerli bir e-posta adresi gir.');
      return;
    }

    const cleanFullName = fullName.trim();
    const nameCheck = validateFullName(cleanFullName);
    if (!nameCheck.valid) {
      setError(nameCheck.error ?? 'Ad Soyad en az 2 karakter olmalıdır.');
      return;
    }
    const safety = validateUserTextSafety(cleanFullName);
    if (!safety.ok) {
      setError(safety.error ?? 'Uygunsuz ifade kullanılamaz.');
      return;
    }

    if (!gender) {
      setError('Lütfen cinsiyetini seç.');
      return;
    }

    if (birthDateStatus.isUnderage) {
      setError(UNDERAGE_WARNING_MESSAGE);
      return;
    }
    if (birthDateStatus.isIncomplete) {
      setError('Lütfen gün, ay ve yıl alanlarının tamamını seç.');
      return;
    }
    if (!birthDateStatus.isAdult || !birthDate) {
      setError('Lütfen doğum tarihini seç.');
      return;
    }

    if (!isSignupPasswordValid) {
      setError(STRONG_SIGNUP_PASSWORD_ERROR);
      return;
    }

    if (!kvkkAccepted) {
      setError('Devam etmek için KVKK Aydınlatma Metni onayını işaretle.');
      return;
    }

    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setError('Lütfen güvenlik doğrulamasını tamamla.');
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    onBeginSignUp?.();

    try {
      const res = await signUpWithSupabase({
        email: trimmedEmail,
        fullName: cleanFullName,
        gender,
        birthDate,
        password: signupPassword,
        captchaToken: captchaToken ?? undefined,
      });

      if (!res.ok) {
        resetCaptcha();
        onSignUpFailed?.();
        setError(res.error || 'Hesap oluşturulamadı. Lütfen tekrar dene.');
        return;
      }

      if (!res.session) {
        resetCaptcha();
        onSignUpFailed?.();
        setSignupInfo(res.info || EMAIL_CONFIRMATION_NOTICE);
        return;
      }

      // Step 1 succeeded with active session -> transition to Step 2 ("Profilini Tamamla")
      onSignedUp(res.session);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async (mode: 'login' | 'signup') => {
    if (submitLockRef.current || submitting || googleLoading) return;
    setError(null);
    setResetSuccess(null);
    setSignupInfo(null);
    setGoogleLoading(true);

    const res = await signInWithSupabaseGoogle(mode);
    if (!res.ok) {
      setGoogleLoading(false);
      setError(translateAuthError(res.error));
      return;
    }

    if (res.session) {
      setGoogleLoading(false);
      onAuthenticated(res.session);
    }
  };

  const isSignupDisabled =
    submitting || googleLoading || birthDateStatus.isUnderage || birthDateStatus.isFuture;

  const handleCopyCurrentLink = async () => {
    const targetUrl = typeof window !== 'undefined' ? window.location.href : '';
    await copyTextToClipboard(targetUrl);
    setCopiedLink(true);
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = window.setTimeout(() => {
      setCopiedLink(false);
      copyResetTimerRef.current = null;
    }, 2000);
  };

  const renderTurnstileSection = (widgetKey: string) =>
    TURNSTILE_SITE_KEY ? (
      <TurnstileBox
        key={widgetKey}
        siteKey={TURNSTILE_SITE_KEY}
        resetKey={captchaResetKey}
        onToken={(token) => {
          setCaptchaToken(token);
          if (token) setError(null);
        }}
        onError={() =>
          setError('Güvenlik doğrulaması yüklenemedi. Sayfayı yenileyip tekrar dene.')
        }
      />
    ) : null;

  const renderGoogleSignInSection = (mode: 'signup' | 'login') => (
    <div className="pt-1 space-y-3" data-testid={`google-auth-section-${mode}`}>
      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-slate-200 dark:bg-white/10" aria-hidden="true" />
        <span className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8]">veya</span>
        <span className="h-px flex-1 bg-slate-200 dark:bg-white/10" aria-hidden="true" />
      </div>

      {isInAppBrowser ? (
        <div
          data-testid={`in-app-browser-card-${mode}`}
          className="rounded-2xl bg-slate-50 dark:bg-[#0D1224] border border-slate-200 dark:border-[#00E5FF]/25 p-4 space-y-3 text-left"
        >
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200/70 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0 mt-0.5">
              <ExternalLink
                className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]"
                strokeWidth={2.2}
                aria-hidden="true"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] leading-snug">
                Tarayıcıda Aç
              </h3>
              <p className="text-xs text-slate-600 dark:text-[#94A3B8] leading-relaxed">
                Google ile güvenli giriş yapabilmek için sağ üstteki menüden (⋯) &apos;Tarayıcıda
                Aç&apos; (Safari / Chrome) seçeneğine dokun.
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid={`in-app-copy-link-btn-${mode}`}
            onClick={() => void handleCopyCurrentLink()}
            className={`w-full min-h-[44px] px-4 rounded-xl font-semibold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.99] ${
              copiedLink
                ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-white hover:bg-slate-100 dark:bg-[#161D36] dark:hover:bg-[#1E2747] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-[#F8FAFC]'
            }`}
          >
            {copiedLink ? (
              <span>Kopyalandı ✓</span>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                <span>Linki Kopyala</span>
              </>
            )}
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={submitting || googleLoading}
          data-testid={`google-signin-btn-${mode}`}
          onClick={() => void handleGoogleSignIn(mode)}
          className="w-full min-h-[48px] px-4 rounded-2xl bg-white hover:bg-slate-50 dark:bg-[#101426] dark:hover:bg-[#161C34] active:scale-[0.99] border border-slate-200 hover:border-cyan-500/50 dark:border-white/15 dark:hover:border-[#00E5FF]/45 text-slate-900 dark:text-[#F8FAFC] font-semibold text-sm flex items-center justify-center gap-2.5 transition-all cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
        >
          {googleLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-cyan-600 dark:text-[#00E5FF]" />
              <span>Google ile bağlanılıyor...</span>
            </>
          ) : (
            <>
              <GoogleBrandIcon />
              <span>Google ile Devam Et</span>
            </>
          )}
        </button>
      )}
    </div>
  );

  return (
    <div
      data-testid="auth-screen"
      className="relative flex-1 w-full max-w-full min-h-0 bg-[#F5F7FA] dark:bg-[#070913] text-slate-900 dark:text-[#F8FAFC] overflow-x-hidden overflow-y-auto overscroll-contain"
    >
      {/* Subtle Top Ambient Neon Glow (clipped strictly inside viewport) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[260px] overflow-hidden"
      >
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[320px] h-[240px] rounded-full opacity-15 dark:opacity-25 blur-3xl bg-[radial-gradient(circle,_rgba(0,229,255,0.45)_0%,_rgba(139,92,246,0.32)_50%,_rgba(236,72,153,0.26)_100%)]" />
      </div>

      <div
        data-testid="auth-safe-container"
        className="relative z-10 w-full max-w-full min-w-0 min-h-full flex flex-col mx-auto px-4 pt-[calc(env(safe-area-inset-top)+14px)] pb-[calc(env(safe-area-inset-bottom)+24px)]"
      >
        <div className="my-auto w-full min-w-0 flex flex-col">
          {/* Centered Enlarged Logo & Clean Title */}
          <div className="flex flex-col items-center text-center">
            <div className="w-[104px] h-[104px] rounded-[26px] dark:shadow-neon-dual overflow-hidden flex items-center justify-center">
              <img
                src="/logo.png"
                alt="Karşılaş"
                data-testid="auth-brand-logo"
                className="w-full h-full object-cover scale-[1.03] block"
              />
            </div>

            <h1
              data-testid="auth-heading"
              className="mt-2.5 font-brand-wordmark text-[28px] font-bold tracking-normal leading-tight text-slate-900 dark:text-[#F8FAFC]"
            >
              Karşılaş
            </h1>
            <p
              data-testid="auth-slogan"
              className="mt-1 px-2 text-xs sm:text-sm text-slate-600 dark:text-[#94A3B8] leading-snug text-center whitespace-nowrap"
            >
              Aynı ortamda anlık karşılaş ve sosyalleş.
            </p>
          </div>

          {/* Clean Segmented Mode Switch: Katıl | Giriş Yap */}
          <div
            role="tablist"
            aria-label="Hesap işlemleri"
            className="mt-3.5 w-full grid grid-cols-2 gap-1 p-1 rounded-2xl bg-slate-200/80 dark:bg-[#101426] border border-slate-200 dark:border-white/[0.08]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'signup'}
              data-testid="auth-tab-signup"
              onClick={() => switchTab('signup')}
              className={`min-h-[40px] rounded-xl text-xs font-bold transition-all cursor-pointer ${
                tab === 'signup'
                  ? 'bg-neon-gradient text-white shadow-none dark:shadow-neon-cyan'
                  : 'text-slate-600 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
            >
              Katıl
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'login'}
              data-testid="auth-tab-login"
              onClick={() => switchTab('login')}
              className={`min-h-[40px] rounded-xl text-xs font-bold transition-all cursor-pointer ${
                tab === 'login'
                  ? 'bg-neon-gradient text-white shadow-none dark:shadow-neon-cyan'
                  : 'text-slate-600 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
            >
              Giriş Yap
            </button>
          </div>

          {/* Auth Form Container */}
          <div className="mt-3 w-full max-w-full min-w-0 rounded-3xl glass-surface p-4 overflow-hidden">
            {tab === 'signup' ? (
              <form onSubmit={handleSignUpSubmit} className="space-y-3" noValidate>
                {/* Subtle Step 1/2 Header */}
                <div className="space-y-1.5 pb-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-semibold text-slate-800 dark:text-[#E2E8F0]">
                      Hesap Bilgileri
                    </span>
                    <span
                      data-testid="signup-step-indicator"
                      className="text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8] tabular-nums"
                    >
                      Adım 1 / 2
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5" aria-hidden="true">
                    <div className="h-1 rounded-full bg-neon-gradient" />
                    <div className="h-1 rounded-full bg-slate-200 dark:bg-white/10" />
                  </div>
                </div>

                {/* 1. E-posta */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="signup-email"
                    className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                  >
                    E-posta
                  </label>
                  <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                    <Mail
                      className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <input
                      id="signup-email"
                      data-testid="signup-email-input"
                      type="email"
                      placeholder="ornek@eposta.com"
                      value={signupEmail}
                      onChange={(e) => {
                        setSignupEmail(e.target.value);
                        setError(null);
                        setSignupInfo(null);
                      }}
                      autoCapitalize="none"
                      autoCorrect="off"
                      autoComplete="email"
                      required
                      className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-3.5 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                    />
                  </div>
                  <p
                    data-testid="signup-email-helper"
                    className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1 leading-snug"
                  >
                    Yalnızca giriş ve şifre sıfırlama için; profilinde görünmez.
                  </p>
                </div>

                {/* 2. Ad Soyad (Zorunlu) */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="signup-full-name"
                    className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                  >
                    Ad Soyad
                  </label>
                  <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                    <User
                      className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <input
                      id="signup-full-name"
                      data-testid="signup-fullname-input"
                      type="text"
                      minLength={2}
                      maxLength={50}
                      placeholder="Adınız Soyadınız"
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        setError(null);
                        setSignupInfo(null);
                      }}
                      autoComplete="name"
                      required
                      className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-3.5 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                    />
                  </div>
                  <p
                    data-testid="signup-fullname-helper"
                    className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1 leading-snug"
                  >
                    Profil kartında bu isimle görünürsün.
                  </p>
                </div>

                {/* 3. Cinsiyet (Kompakt Select) */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="signup-gender"
                    className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                  >
                    Cinsiyet
                  </label>
                  <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                    <select
                      id="signup-gender"
                      data-testid="signup-gender-select"
                      value={gender}
                      onChange={(e) => {
                        setGender(e.target.value as Gender | '');
                        setError(null);
                        setSignupInfo(null);
                      }}
                      required
                      className={`w-full max-w-full min-w-0 block box-border appearance-none h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-3.5 pr-10 text-base focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors cursor-pointer dark:[color-scheme:dark] ${
                        gender
                          ? 'text-slate-900 dark:text-[#F8FAFC]'
                          : 'text-slate-400 dark:text-[#94A3B8]/55'
                      }`}
                    >
                      <option value="" disabled>
                        Cinsiyet seçin
                      </option>
                      <option value="male">Erkek</option>
                      <option value="female">Kadın</option>
                      <option value="prefer_not_to_say">Belirtmek istemiyorum</option>
                    </select>
                    <ChevronDown
                      className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </div>
                  <p
                    data-testid="signup-gender-helper"
                    className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1 leading-snug"
                  >
                    Profil kartında cinsiyet ikonu olarak görünür.
                  </p>
                </div>

                {/* 4. Doğum Tarihi (Gün / Ay / Yıl — 18+ kontrolü) */}
                <div className="space-y-1.5">
                  <span
                    id="signup-birthdate-label"
                    className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                  >
                    Doğum Tarihi
                  </span>
                  <div
                    role="group"
                    aria-labelledby="signup-birthdate-label"
                    data-testid="signup-birthdate-container"
                    className="grid grid-cols-[minmax(0,0.85fr)_minmax(0,1.25fr)_minmax(0,1fr)] gap-2 w-full min-w-0"
                  >
                    {/* Gün */}
                    <div className="relative min-w-0">
                      <select
                        id="signup-birth-day"
                        data-testid="signup-birth-day-select"
                        aria-label="Doğum günü"
                        aria-invalid={birthDateStatus.isUnderage}
                        value={birthDay}
                        onChange={(e) => {
                          setBirthDay(e.target.value);
                          setError(null);
                          setSignupInfo(null);
                        }}
                        required
                        className={`w-full min-w-0 block box-border appearance-none h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border pl-3 pr-7 text-sm font-medium focus:outline-none transition-colors cursor-pointer dark:[color-scheme:dark] ${
                          birthDateStatus.isUnderage
                            ? 'border-red-500/75 focus:border-red-500'
                            : 'border-slate-200 dark:border-white/12 focus:border-cyan-500 dark:focus:border-[#00E5FF]'
                        } ${
                          birthDay
                            ? 'text-slate-900 dark:text-[#F8FAFC]'
                            : 'text-slate-400 dark:text-[#94A3B8]/60'
                        }`}
                      >
                        <option value="" disabled>
                          Gün
                        </option>
                        {dayOptions.map((d) => (
                          <option key={d} value={d}>
                            {Number(d)}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className="w-3.5 h-3.5 text-slate-400 dark:text-[#94A3B8] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    </div>

                    {/* Ay */}
                    <div className="relative min-w-0">
                      <select
                        id="signup-birth-month"
                        data-testid="signup-birth-month-select"
                        aria-label="Doğum ayı"
                        aria-invalid={birthDateStatus.isUnderage}
                        value={birthMonth}
                        onChange={(e) => {
                          const nextMonth = e.target.value;
                          setBirthMonth(nextMonth);
                          setBirthDay((prevDay) =>
                            clampDayForMonthYear(prevDay, nextMonth, birthYear)
                          );
                          setError(null);
                          setSignupInfo(null);
                        }}
                        required
                        className={`w-full min-w-0 block box-border appearance-none h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border pl-3 pr-7 text-sm font-medium focus:outline-none transition-colors cursor-pointer dark:[color-scheme:dark] ${
                          birthDateStatus.isUnderage
                            ? 'border-red-500/75 focus:border-red-500'
                            : 'border-slate-200 dark:border-white/12 focus:border-cyan-500 dark:focus:border-[#00E5FF]'
                        } ${
                          birthMonth
                            ? 'text-slate-900 dark:text-[#F8FAFC]'
                            : 'text-slate-400 dark:text-[#94A3B8]/60'
                        }`}
                      >
                        <option value="" disabled>
                          Ay
                        </option>
                        {TURKISH_MONTHS.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className="w-3.5 h-3.5 text-slate-400 dark:text-[#94A3B8] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    </div>

                    {/* Yıl */}
                    <div className="relative min-w-0">
                      <select
                        id="signup-birth-year"
                        data-testid="signup-birth-year-select"
                        aria-label="Doğum yılı"
                        aria-invalid={birthDateStatus.isUnderage}
                        value={birthYear}
                        onChange={(e) => {
                          const nextYear = e.target.value;
                          setBirthYear(nextYear);
                          setBirthDay((prevDay) =>
                            clampDayForMonthYear(prevDay, birthMonth, nextYear)
                          );
                          setError(null);
                          setSignupInfo(null);
                        }}
                        required
                        className={`w-full min-w-0 block box-border appearance-none h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border pl-3 pr-7 text-sm font-medium focus:outline-none transition-colors cursor-pointer dark:[color-scheme:dark] ${
                          birthDateStatus.isUnderage
                            ? 'border-red-500/75 focus:border-red-500'
                            : 'border-slate-200 dark:border-white/12 focus:border-cyan-500 dark:focus:border-[#00E5FF]'
                        } ${
                          birthYear
                            ? 'text-slate-900 dark:text-[#F8FAFC]'
                            : 'text-slate-400 dark:text-[#94A3B8]/60'
                        }`}
                      >
                        <option value="" disabled>
                          Yıl
                        </option>
                        {eligibleBirthYears.map((y) => (
                          <option key={y} value={String(y)}>
                            {y}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className="w-3.5 h-3.5 text-slate-400 dark:text-[#94A3B8] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                  <p
                    data-testid="signup-birthdate-helper"
                    className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1 leading-snug"
                  >
                    Profil kartında yalnızca yaşın görünür.
                  </p>
                  {birthDateStatus.isUnderage && (
                    <p
                      role="alert"
                      data-testid="signup-age-warning"
                      className="flex items-start gap-1.5 text-[11.5px] font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-2.5 py-2 leading-snug"
                    >
                      <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-[#EF4444] shrink-0 mt-0.5" />
                      <span>{UNDERAGE_WARNING_MESSAGE}</span>
                    </p>
                  )}
                </div>

                {/* 5. Şifre (Güçlü şifre politikası — yalnızca Katıl ekranında) */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="signup-password"
                    className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                  >
                    Şifre
                  </label>
                  <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                    <KeyRound
                      className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <input
                      id="signup-password"
                      data-testid="signup-password-input"
                      type={showSignupPw ? 'text' : 'password'}
                      minLength={STRONG_SIGNUP_PASSWORD_MIN_LENGTH}
                      placeholder="Güçlü bir şifre oluştur"
                      value={signupPassword}
                      onChange={(e) => {
                        setSignupPassword(e.target.value);
                        setError(null);
                        setSignupInfo(null);
                      }}
                      autoComplete="new-password"
                      required
                      className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-11 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSignupPw((prev) => !prev)}
                      aria-label={showSignupPw ? 'Şifreyi gizle' : 'Şifreyi göster'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
                    >
                      {showSignupPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  <p
                    data-testid="signup-password-helper"
                    className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1 leading-snug"
                  >
                    Hesabını korumak için güçlü bir şifre belirle.
                  </p>

                  {signupPassword.length > 0 && (
                    <div
                      data-testid="signup-password-checklist"
                      aria-label="Şifre gereksinimleri"
                      className="flex flex-wrap gap-x-3 gap-y-1 mt-1.5"
                    >
                      {signupPasswordEvaluation.rules.map((rule) => (
                        <span
                          key={rule.id}
                          data-testid={`signup-pw-rule-${rule.id}`}
                          data-met={rule.met ? 'true' : 'false'}
                          className={`inline-flex items-center gap-1 text-[11px] font-medium transition-colors ${
                            rule.met
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {rule.met ? (
                            <Check
                              className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400"
                              strokeWidth={2.6}
                              aria-hidden="true"
                            />
                          ) : (
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-slate-400/70 shrink-0 mx-0.5"
                            />
                          )}
                          <span>{rule.label}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* 6. KVKK ve 18+ Onayı (Tapping checkbox or link opens in-app scrollable modal) */}
                <label
                  htmlFor="signup-kvkk-checkbox"
                  className="flex items-start gap-2.5 rounded-xl bg-slate-50/90 dark:bg-[#070913]/75 border border-slate-200 dark:border-white/10 p-2.5 cursor-pointer select-none"
                >
                  <input
                    id="signup-kvkk-checkbox"
                    data-testid="signup-kvkk-checkbox"
                    type="checkbox"
                    checked={kvkkAccepted}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setCopiedLegalLink(false);
                        setKvkkModalOpen(true);
                        return;
                      }
                      setKvkkAccepted(false);
                      setError(null);
                    }}
                    className="mt-0.5 w-4 h-4 rounded accent-cyan-600 dark:accent-[#00E5FF] shrink-0 cursor-pointer"
                  />
                  <span className="text-[11.5px] text-slate-600 dark:text-[#CBD5E1] leading-snug">
                    <button
                      type="button"
                      data-testid="signup-kvkk-open-btn"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setCopiedLegalLink(false);
                        setKvkkModalOpen(true);
                      }}
                      className="inline font-semibold text-cyan-700 dark:text-[#00E5FF] underline underline-offset-2 hover:text-cyan-800 dark:hover:text-[#7CF0FF] cursor-pointer"
                    >
                      KVKK Aydınlatma Metni
                    </button>
                    &apos;ni okudum, 18 yaşından büyüğüm ve onaylıyorum.
                  </span>
                </label>

                {renderTurnstileSection('turnstile-signup')}

                {error && !birthDateStatus.isUnderage && !birthDateStatus.isFuture && (
                  <p
                    role="alert"
                    data-testid="auth-error-banner"
                    className="text-xs font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-3 py-2 leading-relaxed"
                  >
                    {error}
                  </p>
                )}

                {signupInfo && (
                  <div
                    role="status"
                    data-testid="signup-info-banner"
                    className="flex items-start gap-2 text-xs font-medium text-emerald-700 dark:text-[#A7F3D0] bg-emerald-50 dark:bg-[#10B981]/12 border border-emerald-200 dark:border-[#10B981]/35 rounded-xl px-3 py-2.5 leading-relaxed"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-[#10B981] shrink-0 mt-0.5" />
                    <span>{signupInfo}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSignupDisabled}
                  data-testid="signup-submit-btn"
                  className="w-full min-h-[50px] mt-1 rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] shadow-neon-dual text-white font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed disabled:shadow-none"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Hesap oluşturuluyor...</span>
                    </>
                  ) : (
                    <span>Katıl</span>
                  )}
                </button>

                {renderGoogleSignInSection('signup')}
              </form>
            ) : forgotMode ? (
              <form
                onSubmit={handleForgotSubmit}
                data-testid="forgot-password-form"
                className="space-y-3.5"
                noValidate
              >
                <button
                  type="button"
                  data-testid="forgot-back-to-login-btn"
                  onClick={() => {
                    setForgotMode(false);
                    setError(null);
                    setResetSuccess(null);
                    setCaptchaToken(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" strokeWidth={2.2} />
                  <span>Giriş ekranına dön</span>
                </button>

                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                    Şifre Sıfırlama
                  </h2>
                  <p className="text-[11.5px] text-slate-600 dark:text-[#94A3B8] leading-relaxed">
                    Kayıtlı e-posta adresini gir; şifreni yenilemen için güvenli bağlantı gönderelim.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="reset-email"
                    className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                  >
                    E-posta
                  </label>
                  <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                    <Mail
                      className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <input
                      id="reset-email"
                      data-testid="forgot-email-input"
                      type="email"
                      placeholder="E-posta adresiniz"
                      value={resetEmail}
                      onChange={(e) => {
                        setResetEmail(e.target.value);
                        setError(null);
                        setResetSuccess(null);
                      }}
                      autoCapitalize="none"
                      autoCorrect="off"
                      autoComplete="email"
                      required
                      className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-3.5 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                    />
                  </div>
                </div>

                {renderTurnstileSection('turnstile-forgot')}

                {error && (
                  <p
                    role="alert"
                    data-testid="auth-error-banner"
                    className="text-xs font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-3 py-2 leading-relaxed"
                  >
                    {error}
                  </p>
                )}

                {resetSuccess && (
                  <div
                    role="status"
                    data-testid="forgot-success-banner"
                    className="flex items-start gap-2 text-xs font-medium text-emerald-700 dark:text-[#A7F3D0] bg-emerald-50 dark:bg-[#10B981]/12 border border-emerald-200 dark:border-[#10B981]/35 rounded-xl px-3 py-2.5 leading-relaxed"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-[#10B981] shrink-0 mt-0.5" />
                    <span>{resetSuccess}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || googleLoading}
                  data-testid="forgot-submit-btn"
                  className="w-full min-h-[48px] rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] dark:shadow-neon-dual text-white font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Gönderiliyor...</span>
                    </>
                  ) : (
                    <span>Sıfırlama Bağlantısı Gönder</span>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLoginSubmit} className="space-y-4" noValidate>
                <div className="space-y-1.5">
                  <label
                    htmlFor="login-email"
                    className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                  >
                    E-posta
                  </label>
                  <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                    <Mail
                      className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <input
                      id="login-email"
                      data-testid="login-email-input"
                      type="email"
                      placeholder="E-posta adresiniz"
                      value={loginEmail}
                      onChange={(e) => {
                        setLoginEmail(e.target.value);
                        setError(null);
                      }}
                      autoCapitalize="none"
                      autoCorrect="off"
                      autoComplete="email"
                      required
                      className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-3.5 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                    />
                  </div>
                  <p
                    data-testid="login-email-helper"
                    className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1 leading-snug"
                  >
                    Kayıtlı e-posta adresini gir.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                  >
                    Şifre
                  </label>
                  <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                    <Lock
                      className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <input
                      id="login-password"
                      data-testid="login-password-input"
                      type={showLoginPw ? 'text' : 'password'}
                      placeholder="Şifreniz"
                      value={loginPassword}
                      onChange={(e) => {
                        setLoginPassword(e.target.value);
                        setError(null);
                      }}
                      autoComplete="current-password"
                      required
                      className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-11 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPw((prev) => !prev)}
                      aria-label={showLoginPw ? 'Şifreyi gizle' : 'Şifreyi göster'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
                    >
                      {showLoginPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <p
                      data-testid="login-password-helper"
                      className="text-[11.5px] text-slate-500 dark:text-slate-400 leading-snug min-w-0"
                    >
                      Hesabına ait şifreni gir.
                    </p>
                    <button
                      type="button"
                      data-testid="forgot-password-btn"
                      onClick={() => {
                        setResetEmail(loginEmail.trim());
                        setError(null);
                        setResetSuccess(null);
                        setCaptchaToken(null);
                        setForgotMode(true);
                      }}
                      className="shrink-0 whitespace-nowrap text-[11.5px] font-semibold text-cyan-700 hover:text-cyan-800 dark:text-[#00E5FF] dark:hover:text-[#7CF0FF] transition-colors cursor-pointer"
                    >
                      Şifremi Unuttum
                    </button>
                  </div>
                </div>

                {renderTurnstileSection('turnstile-login')}

                {error && (
                  <p
                    role="alert"
                    data-testid="auth-error-banner"
                    className="text-xs font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-3 py-2 leading-relaxed"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting || googleLoading}
                  data-testid="login-submit-btn"
                  className="w-full min-h-[50px] mt-1 rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] dark:shadow-neon-dual text-white font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Giriş yapılıyor...</span>
                    </>
                  ) : (
                    <span>Giriş Yap</span>
                  )}
                </button>

                {renderGoogleSignInSection('login')}
              </form>
            )}
          </div>
        </div>
      </div>

      {/* In-App Scrollable KVKK Disclosure Modal (Sign Up Only) */}
      {kvkkModalOpen && tab === 'signup' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="signup-kvkk-modal-title"
          data-testid="signup-kvkk-modal"
          onClick={() => setKvkkModalOpen(false)}
          className="fixed inset-0 z-[100] bg-slate-950/60 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] max-h-[85dvh] rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#0D101D] border-t sm:border border-slate-200/90 dark:border-white/12 shadow-[0_24px_64px_rgba(0,0,0,0.55)] flex flex-col overflow-hidden animate-toast-enter pb-[env(safe-area-inset-bottom)]"
          >
            {/* Mobile drag handle */}
            <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
              <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20" aria-hidden="true" />
            </div>

            {/* Header */}
            <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2.5 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-[#10B981]/14 border border-emerald-200 dark:border-[#10B981]/30 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-[#10B981]" strokeWidth={2.1} />
                </div>
                <h2
                  id="signup-kvkk-modal-title"
                  className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate"
                >
                  KVKK Aydınlatma Metni
                </h2>
              </div>
              <button
                type="button"
                data-testid="signup-kvkk-close-btn"
                onClick={() => setKvkkModalOpen(false)}
                aria-label="Kapat"
                className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/12 text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" strokeWidth={2.2} />
              </button>
            </div>

            {/* Scrollable Legal Content */}
            <div
              data-testid="signup-kvkk-scroll-body"
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-3 text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed"
            >
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                  1. Veri Sorumlusu ve Kapsam
                </h3>
                <p>
                  6698 sayılı Kişisel Verilerin Korunması Kanunu (&ldquo;KVKK&rdquo;) uyarınca,
                  Karşılaş platformunda paylaştığın kişisel veriler yalnızca 18 yaş ve üzeri
                  kullanıcılar için güvenli sosyalleşme deneyimi sunmak amacıyla işlenir.
                </p>
              </div>

              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                  2. İşlenen Veriler ve Veri Minimizasyonu
                </h3>
                <p>
                  T.C. kimlik numarası, kimlik fotoğrafı veya biyometrik yüz verisi toplanmaz.
                  Yalnızca e-posta adresin, ad/takma adın, 18+ doğrulaması için doğum tarihin,
                  cinsiyet tercihin ve isteğe bağlı profil bilgilerin işlenir.
                </p>
              </div>

              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                  3. Aktif Oturum Konumu ve 10 Dakikalık Sohbet İmhası
                </h3>
                <p>
                  Konum bilgin yalnızca Radar görünürlüğünü açık tuttuğun süre boyunca yakın
                  çevre eşleştirme amacıyla işlenir, harita üzerinde tam konumun gösterilmez ve
                  görünürlüğü kapattığında sıfırlanır. Sohbet içerikleri 10 dakika sonunda
                  otomatik olarak silinir.
                </p>
              </div>

              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                  4. Saklama, Güvenlik ve 5651 Yükümlülükleri
                </h3>
                <p>
                  Verilerin şifreli AB (Frankfurt) altyapısında korunur. 5651 sayılı Kanun gereği
                  zorunlu teknik erişim/trafik kayıtları (mesaj içeriği hariç) yasal süresi
                  boyunca izole ortamda muhafaza edilir.
                </p>
              </div>

              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                  5. KVKK Madde 11 Kapsamındaki Hakların
                </h3>
                <p>
                  Verilerine erişim, düzeltme, hesabını dondurma veya kalıcı olarak silme
                  haklarını uygulama içindeki Ayarlar ekranından veya{' '}
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">{SUPPORT_EMAIL}</strong>{' '}
                  adresinden her zaman kullanabilirsin.
                </p>
              </div>

              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-2">
                <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                  6. Resmi Yasal Metin ve Hukuk Merkezi
                </h3>
                <p>
                  KVKK Aydınlatma Metni, Kullanım Koşulları ve Gizlilik Politikası metinlerinin
                  güncel tam sürümüne Karşılaş hukuk adresinden ulaşabilirsin:
                </p>
                <div className="rounded-xl bg-white dark:bg-[#070913] border border-slate-200/80 dark:border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                  <span
                    data-testid="signup-kvkk-legal-link"
                    className="text-[11px] font-semibold text-cyan-700 dark:text-[#00E5FF] truncate select-all"
                  >
                    {LEGAL_HUB_URLS.kvkk}
                  </span>
                  <button
                    type="button"
                    data-testid="signup-kvkk-copy-legal-btn"
                    onClick={async () => {
                      await copyTextToClipboard(LEGAL_HUB_URLS.kvkk);
                      setCopiedLegalLink(true);
                    }}
                    className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/12 text-[11px] font-semibold text-slate-700 dark:text-[#F8FAFC] inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                  >
                    {copiedLegalLink ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-500" strokeWidth={2.4} />
                        <span>Kopyalandı</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" strokeWidth={2.1} />
                        <span>Kopyala</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Sticky Footer Actions */}
            <div className="px-4 py-3 border-t border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#0D101D] flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setKvkkModalOpen(false)}
                className="min-h-[46px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/12 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer shrink-0"
              >
                Kapat
              </button>
              <button
                type="button"
                data-testid="signup-kvkk-accept-btn"
                onClick={() => {
                  setKvkkAccepted(true);
                  setError(null);
                  setKvkkModalOpen(false);
                }}
                className="flex-1 min-h-[46px] px-4 rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 active:scale-[0.99] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                <Check className="w-4 h-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                <span>Kabul Ediyorum</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
