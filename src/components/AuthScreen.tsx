import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  AtSign,
  Calendar,
  Check,
  CheckCircle2,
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
} from 'lucide-react';
import type { Gender } from '../types/radar';
import {
  UNDERAGE_WARNING_MESSAGE,
  calculateAgeFromBirthDate,
  recoverPasswordWithCodeApi,
  requestPasswordReset,
  signInWithIdentifierApi,
  signInWithSupabaseGoogle,
  signUpWithUsernameApi,
  type AuthSession,
} from '../services/authService';
import { LEGAL_HUB_URLS } from '../services/complianceService';
import { copyTextToClipboard, isInAppBrowserUserAgent } from '../utils/inAppBrowser';
import {
  TURKISH_EMAIL_CHAR_ERROR,
  formatBirthDateDDMMYYYY,
  hasTurkishEmailCharacters,
  translateAuthError,
} from '../utils/authErrors';
import {
  normalizeUsername,
  validateUserTextSafety,
  validateUsername,
} from '../utils/contentSafety';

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

  // Login & Forgot Password state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotMethod, setForgotMethod] = useState<'code' | 'email'>('code');
  const [resetEmail, setResetEmail] = useState('');
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);
  const [recoverUsername, setRecoverUsername] = useState('');
  const [recoverCode, setRecoverCode] = useState('');
  const [recoverNewPassword, setRecoverNewPassword] = useState('');
  const [showRecoverPw, setShowRecoverPw] = useState(false);
  const [rotatedRecoveryCode, setRotatedRecoveryCode] = useState<string | null>(null);
  const [copiedRecoveryCode, setCopiedRecoveryCode] = useState(false);

  // One-time post-signup KVKK recovery code modal state
  const [pendingRecoveryModal, setPendingRecoveryModal] = useState<{
    session: AuthSession;
    recoveryCode: string;
  } | null>(null);

  // Step 1 Registration ("Katıl") state — KVKK-friendly Username + Password (no personal email required)
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [gender, setGender] = useState<Gender | ''>('');
  const [birthDate, setBirthDate] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [showSignupPw, setShowSignupPw] = useState(false);
  const [kvkkAccepted, setKvkkAccepted] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [copiedLink, setCopiedLink] = useState(false);
  const copyResetTimerRef = useRef<number | null>(null);

  const isInAppBrowser = useMemo(() => isInAppBrowserUserAgent(), []);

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

  const todayIso = new Date().toISOString().split('T')[0];

  // Real-time 18+ age verification on Doğum Tarihi
  const birthDateStatus = useMemo(() => {
    if (!birthDate.trim()) {
      return { isUnderage: false, isFuture: false, isAdult: false };
    }
    const age = calculateAgeFromBirthDate(birthDate);
    if (age === null) return { isUnderage: false, isFuture: false, isAdult: false };
    if (age < 0) return { isUnderage: false, isFuture: true, isAdult: false };
    return { isUnderage: age < 18, isFuture: false, isAdult: age >= 18 };
  }, [birthDate]);

  const usernameValidation = useMemo(() => {
    if (!username.trim()) return { ok: false, error: undefined as string | undefined };
    return validateUsername(username);
  }, [username]);

  const isSignupPasswordValid = signupPassword.length >= 6;

  const switchTab = (next: AuthTab) => {
    setTab(next);
    setForgotMode(false);
    setResetSuccess(null);
    setError(null);
    onClearInitialError?.();
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedIdentifier = loginIdentifier.trim().replace(/^@+/, '');
    if (!trimmedIdentifier) {
      setError('Lütfen kullanıcı adını veya e-posta adresini gir.');
      return;
    }
    if (trimmedIdentifier.includes('@') && hasTurkishEmailCharacters(trimmedIdentifier)) {
      setError(TURKISH_EMAIL_CHAR_ERROR);
      return;
    }
    if (!loginPassword) {
      setError('Lütfen şifreni gir.');
      return;
    }

    setSubmitting(true);

    const res = await signInWithIdentifierApi({
      identifier: trimmedIdentifier,
      password: loginPassword,
    });

    setSubmitting(false);
    if (!res.ok || !res.session) {
      setError(res.error || 'Kullanıcı adı veya şifre hatalı.');
      return;
    }

    onAuthenticated(res.session);
  };

  const handleForgotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetSuccess(null);

    if (forgotMethod === 'code') {
      const cleanUser = recoverUsername.trim().replace(/^@+/, '').toLowerCase();
      const cleanCode = recoverCode.trim().toUpperCase();
      if (!cleanUser || !cleanCode) {
        setError('Lütfen kullanıcı adını ve kurtarma kodunu gir.');
        return;
      }
      if (recoverNewPassword.length < 6) {
        setError('Yeni şifre en az 6 karakter olmalıdır.');
        return;
      }

      setSubmitting(true);
      const res = await recoverPasswordWithCodeApi({
        username: cleanUser,
        recoveryCode: cleanCode,
        newPassword: recoverNewPassword,
      });
      setSubmitting(false);

      if (!res.ok) {
        setError(res.error || 'Kullanıcı adı veya kurtarma kodu hatalı.');
        return;
      }

      setRotatedRecoveryCode(res.newRecoveryCode ?? null);
      setCopiedRecoveryCode(false);
      setResetSuccess('Şifren başarıyla güncellendi! Yeni tek kullanımlık kurtarma kodunu kaydet.');
      setLoginIdentifier(cleanUser);
      setRecoverCode('');
      setRecoverNewPassword('');
      return;
    }

    const trimmedEmail = resetEmail.trim();
    if (hasTurkishEmailCharacters(trimmedEmail)) {
      setError(TURKISH_EMAIL_CHAR_ERROR);
      return;
    }

    setSubmitting(true);

    const res = await requestPasswordReset(trimmedEmail);
    setSubmitting(false);

    if (!res.ok) {
      setError(translateAuthError(res.error, trimmedEmail));
      return;
    }

    setResetSuccess(res.message ?? 'Şifre sıfırlama bağlantısı e-posta adresine gönderildi.');
  };

  const handleCopyRecoveryCode = async (code: string) => {
    await copyTextToClipboard(code);
    setCopiedRecoveryCode(true);
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = window.setTimeout(() => {
      setCopiedRecoveryCode(false);
      copyResetTimerRef.current = null;
    }, 2000);
  };

  const handleSignUpSubmit = async (e: FormEvent) => {
    e.preventDefault();

    const uCheck = validateUsername(username);
    if (!uCheck.ok) {
      setError(uCheck.error ?? 'Geçerli bir kullanıcı adı gir.');
      return;
    }

    const cleanDisplayName = fullName.trim();
    if (cleanDisplayName.length > 0) {
      if (cleanDisplayName.length < 2) {
        setError('Görünen ad en az 2 karakter olmalıdır.');
        return;
      }
      const safety = validateUserTextSafety(cleanDisplayName);
      if (!safety.ok) {
        setError(safety.error ?? 'Uygunsuz ifade kullanılamaz.');
        return;
      }
    }

    if (!gender) {
      setError('Lütfen cinsiyetini seç.');
      return;
    }

    if (birthDateStatus.isUnderage) {
      setError(UNDERAGE_WARNING_MESSAGE);
      return;
    }
    if (birthDateStatus.isFuture) {
      setError('Doğum tarihi ileri bir tarih olamaz.');
      return;
    }
    if (!birthDateStatus.isAdult) {
      setError('Lütfen doğum tarihini seç.');
      return;
    }

    if (!isSignupPasswordValid) {
      setError('Şifre en az 6 karakter olmalıdır.');
      return;
    }

    if (!kvkkAccepted) {
      setError('Devam etmek için KVKK Aydınlatma Metni onayını işaretle.');
      return;
    }

    setError(null);
    setSubmitting(true);
    onBeginSignUp?.();

    const normalizedUser = normalizeUsername(username);
    const res = await signUpWithUsernameApi({
      username: normalizedUser,
      password: signupPassword,
      birthDate,
      kvkkAccepted: true,
      displayName: cleanDisplayName || normalizedUser,
      gender,
    });

    setSubmitting(false);
    if (!res.ok || !res.session) {
      onSignUpFailed?.();
      setError(res.error || 'Hesap oluşturulamadı. Lütfen tekrar dene.');
      return;
    }

    // If server returned a one-time KVKK recovery code, show it once before entering Step 2
    if (res.recoveryCode) {
      setCopiedRecoveryCode(false);
      setPendingRecoveryModal({
        session: res.session,
        recoveryCode: res.recoveryCode,
      });
      return;
    }

    // Step 1 succeeded -> transition immediately to Step 2 ("Profilini Tamamla")
    onSignedUp(res.session);
  };

  const handleGoogleSignIn = async (mode: 'login' | 'signup') => {
    if (submitting || googleLoading) return;
    setError(null);
    setResetSuccess(null);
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

  const isSignupBlocked =
    submitting ||
    googleLoading ||
    !usernameValidation.ok ||
    !gender ||
    !birthDateStatus.isAdult ||
    !isSignupPasswordValid ||
    !kvkkAccepted;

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
        className="relative z-10 w-full max-w-full min-w-0 min-h-full flex flex-col mx-auto px-4 pt-[calc(env(safe-area-inset-top)+28px)] pb-[calc(env(safe-area-inset-bottom)+24px)]"
      >
        <div className="my-auto w-full min-w-0 flex flex-col">
        {/* Centered Enlarged Logo & Clean Title */}
        <div className="flex flex-col items-center text-center">
          <div className="w-[92px] h-[92px] rounded-[28px] p-[2.5px] bg-neon-gradient dark:shadow-neon-dual overflow-hidden">
            <img
              src="/logo.png"
              alt="Karşılaş"
              data-testid="auth-brand-logo"
              className="w-full h-full object-cover rounded-[25px] bg-[#070913]"
            />
          </div>

          <h1
            data-testid="auth-heading"
            className="mt-3.5 font-brand-wordmark text-[28px] font-bold tracking-normal leading-tight text-slate-900 dark:text-[#F8FAFC]"
          >
            Karşılaş
          </h1>
          <p
            data-testid="auth-slogan"
            className="mt-1.5 px-2 text-xs sm:text-sm text-slate-600 dark:text-[#94A3B8] leading-snug text-center whitespace-nowrap"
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

              {/* 1. Kullanıcı Adı (KVKK-friendly — kişisel e-posta gerektirmez) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="signup-username"
                  className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                >
                  Kullanıcı Adı
                </label>
                <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                  <AtSign
                    className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={2}
                  />
                  <input
                    id="signup-username"
                    data-testid="signup-username-input"
                    type="text"
                    maxLength={24}
                    placeholder="ornek.kullanici"
                    value={username}
                    onChange={(e) => {
                      const clean = e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, '');
                      setUsername(clean);
                      setError(null);
                    }}
                    aria-describedby="signup-username-helper"
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoComplete="username"
                    className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-3.5 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                  />
                </div>
                <p
                  id="signup-username-helper"
                  data-testid="signup-username-helper"
                  className={`text-[11px] leading-snug px-0.5 ${
                    username.length > 0 && !usernameValidation.ok
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-slate-500 dark:text-[#94A3B8]'
                  }`}
                >
                  {username.length > 0 && !usernameValidation.ok
                    ? usernameValidation.error
                    : 'Kişisel e-posta gerekmez · 3-24 karakter (a-z, 0-9, ., _)'}
                </p>
              </div>

              {/* 1b. Görünen Ad (İsteğe bağlı — boşsa kullanıcı adı kullanılır) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="signup-full-name"
                  className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                >
                  Görünen Ad <span className="font-normal text-slate-400">(İsteğe bağlı)</span>
                </label>
                <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                  <User
                    className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={2}
                  />
                  <input
                    id="signup-full-name"
                    data-testid="signup-fullname-input"
                    type="text"
                    maxLength={50}
                    placeholder="Kartında görünecek adın"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      setError(null);
                    }}
                    aria-describedby="signup-fullname-helper"
                    autoComplete="name"
                    className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-3.5 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                  />
                </div>
                <p
                  id="signup-fullname-helper"
                  data-testid="signup-fullname-helper"
                  className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-snug px-0.5"
                >
                  Boş bırakırsan kullanıcı adın profil adın olarak görünür.
                </p>
              </div>

              {/* 2. Cinsiyet (Erkek / Kadın / Belirtmek istemiyorum) */}
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]">Cinsiyet</span>
                <div
                  role="radiogroup"
                  aria-label="Cinsiyet"
                  data-testid="signup-gender-group"
                  className="grid grid-cols-2 gap-2"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={gender === 'male'}
                    data-testid="signup-gender-male"
                    onClick={() => {
                      setGender('male');
                      setError(null);
                    }}
                    className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                      gender === 'male'
                        ? 'bg-cyan-50 border-cyan-500 text-cyan-800 dark:bg-[#00E5FF]/14 dark:border-[#00E5FF]/75 dark:text-[#F8FAFC] dark:shadow-[0_0_14px_rgba(0,229,255,0.2)]'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-[#070913]/90 dark:border-white/12 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] dark:hover:border-white/20'
                    }`}
                  >
                    Erkek
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={gender === 'female'}
                    data-testid="signup-gender-female"
                    onClick={() => {
                      setGender('female');
                      setError(null);
                    }}
                    className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                      gender === 'female'
                        ? 'bg-pink-50 border-pink-500 text-pink-800 dark:bg-[#EC4899]/16 dark:border-[#EC4899]/75 dark:text-[#F8FAFC] dark:shadow-[0_0_14px_rgba(236,72,153,0.22)]'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-[#070913]/90 dark:border-white/12 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] dark:hover:border-white/20'
                    }`}
                  >
                    Kadın
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={gender === 'prefer_not_to_say'}
                    data-testid="signup-gender-prefer-not-to-say"
                    onClick={() => {
                      setGender('prefer_not_to_say');
                      setError(null);
                    }}
                    className={`col-span-2 min-h-[40px] rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                      gender === 'prefer_not_to_say'
                        ? 'bg-violet-50 border-violet-500 text-violet-800 dark:bg-[#8B5CF6]/18 dark:border-[#A78BFA]/70 dark:text-[#F8FAFC] dark:shadow-[0_0_14px_rgba(139,92,246,0.22)]'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-[#070913]/90 dark:border-white/12 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] dark:hover:border-white/20'
                    }`}
                  >
                    Belirtmek istemiyorum
                  </button>
                </div>
              </div>

              {/* 4. Doğum Tarihi (Real-time <18 restriction) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="signup-birth-date"
                  className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                >
                  Doğum Tarihi
                </label>
                <div
                  data-testid="signup-birthdate-container"
                  className={`relative w-full min-w-0 h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border px-3.5 flex items-center transition-colors overflow-hidden ${
                    birthDateStatus.isUnderage || birthDateStatus.isFuture
                      ? 'border-red-500/75 focus-within:border-red-500'
                      : 'border-slate-200 dark:border-white/12 focus-within:border-cyan-500 dark:focus-within:border-[#00E5FF]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 w-full min-w-0 pointer-events-none select-none">
                    <Calendar
                      className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] shrink-0"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    {birthDate ? (
                      <span
                        data-testid="signup-birthdate-display"
                        className="text-base leading-none text-slate-900 dark:text-[#F8FAFC] truncate"
                      >
                        {formatBirthDateDDMMYYYY(birthDate)}
                      </span>
                    ) : (
                      <span
                        aria-hidden="true"
                        data-testid="signup-birthdate-placeholder"
                        className="text-base leading-none text-slate-400 dark:text-[#94A3B8]/55 truncate"
                      >
                        GG.AA.YYYY
                      </span>
                    )}
                  </div>
                  <input
                    id="signup-birth-date"
                    data-testid="signup-birthdate-input"
                    type="date"
                    max={todayIso}
                    min="1900-01-01"
                    value={birthDate}
                    onChange={(e) => {
                      setBirthDate(e.target.value);
                      setError(null);
                    }}
                    aria-invalid={birthDateStatus.isUnderage || birthDateStatus.isFuture}
                    aria-describedby="signup-birthdate-helper"
                    autoComplete="bday"
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 dark:[color-scheme:dark]"
                  />
                </div>
                {birthDateStatus.isUnderage ? (
                  <p
                    role="alert"
                    data-testid="signup-age-warning"
                    className="flex items-start gap-1.5 text-[11.5px] font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-2.5 py-2 leading-snug"
                  >
                    <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-[#EF4444] shrink-0 mt-0.5" />
                    <span>{UNDERAGE_WARNING_MESSAGE}</span>
                  </p>
                ) : birthDateStatus.isFuture ? (
                  <p
                    role="alert"
                    data-testid="signup-age-warning"
                    className="flex items-start gap-1.5 text-[11.5px] font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-2.5 py-2 leading-snug"
                  >
                    <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-[#EF4444] shrink-0 mt-0.5" />
                    <span>Doğum tarihi ileri bir tarih olamaz.</span>
                  </p>
                ) : (
                  <p
                    id="signup-birthdate-helper"
                    data-testid="signup-birthdate-helper"
                    className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-snug px-0.5"
                  >
                    Yaş doğrulaması için gereklidir; kartında yalnızca yaşın görünür.
                  </p>
                )}
              </div>

              {/* 4. Şifre (En az 6 karakter) */}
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
                  />
                  <input
                    id="signup-password"
                    data-testid="signup-password-input"
                    type={showSignupPw ? 'text' : 'password'}
                    placeholder="En az 6 karakterlik şifre oluştur"
                    value={signupPassword}
                    onChange={(e) => {
                      setSignupPassword(e.target.value);
                      setError(null);
                    }}
                    aria-describedby="signup-password-helper"
                    autoComplete="new-password"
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
                  id="signup-password-helper"
                  data-testid="signup-password-helper"
                  className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-snug px-0.5 flex items-center gap-1.5"
                >
                  {signupPassword.length > 0 && isSignupPasswordValid && (
                    <Check className="w-3 h-3 shrink-0 text-emerald-600 dark:text-[#10B981]" strokeWidth={2.8} />
                  )}
                  <span>Hesabına giriş yapmak için geçerli bir şifre oluştur (en az 6 karakter).</span>
                </p>
              </div>

              {/* 5. KVKK Onayı */}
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
                    setKvkkAccepted(e.target.checked);
                    setError(null);
                  }}
                  className="mt-0.5 w-4 h-4 rounded accent-cyan-600 dark:accent-[#00E5FF] shrink-0 cursor-pointer"
                />
                <span className="text-[11.5px] text-slate-600 dark:text-[#CBD5E1] leading-snug">
                  <a
                    href={LEGAL_HUB_URLS.kvkk}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="font-semibold text-cyan-700 dark:text-[#00E5FF] underline underline-offset-2"
                  >
                    KVKK Aydınlatma Metni
                  </a>
                  &apos;ni okudum, 18 yaşından büyüğüm ve onaylıyorum.
                </span>
              </label>

              {error && !birthDateStatus.isUnderage && !birthDateStatus.isFuture && (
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
                disabled={isSignupBlocked}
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
                  setRotatedRecoveryCode(null);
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
                  {forgotMethod === 'code'
                    ? 'Kullanıcı adın ve kayıt sırasında aldığın tek kullanımlık kurtarma koduyla şifreni hemen yenile.'
                    : 'Kayıtlı e-posta adresini gir; şifreni yenilemen için güvenli bağlantı gönderelim.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/10">
                <button
                  type="button"
                  data-testid="forgot-method-code"
                  onClick={() => {
                    setForgotMethod('code');
                    setError(null);
                    setResetSuccess(null);
                  }}
                  className={`min-h-[36px] rounded-lg text-[11.5px] font-semibold transition-all cursor-pointer ${
                    forgotMethod === 'code'
                      ? 'bg-white dark:bg-[#161D36] text-slate-900 dark:text-[#F8FAFC] shadow-sm'
                      : 'text-slate-500 dark:text-[#94A3B8]'
                  }`}
                >
                  Kurtarma Kodu
                </button>
                <button
                  type="button"
                  data-testid="forgot-method-email"
                  onClick={() => {
                    setForgotMethod('email');
                    setError(null);
                    setResetSuccess(null);
                    setRotatedRecoveryCode(null);
                  }}
                  className={`min-h-[36px] rounded-lg text-[11.5px] font-semibold transition-all cursor-pointer ${
                    forgotMethod === 'email'
                      ? 'bg-white dark:bg-[#161D36] text-slate-900 dark:text-[#F8FAFC] shadow-sm'
                      : 'text-slate-500 dark:text-[#94A3B8]'
                  }`}
                >
                  E-posta ile
                </button>
              </div>

              {forgotMethod === 'code' ? (
                <>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="recover-username"
                      className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                    >
                      Kullanıcı Adı
                    </label>
                    <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                      <AtSign
                        className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={2}
                      />
                      <input
                        id="recover-username"
                        data-testid="recover-username-input"
                        type="text"
                        placeholder="ornek.kullanici"
                        value={recoverUsername}
                        onChange={(e) => {
                          setRecoverUsername(
                            e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, '')
                          );
                          setError(null);
                        }}
                        autoCapitalize="none"
                        autoCorrect="off"
                        autoComplete="username"
                        className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-3.5 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="recover-code"
                      className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                    >
                      Kurtarma Kodu
                    </label>
                    <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                      <ShieldCheck
                        className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={2}
                      />
                      <input
                        id="recover-code"
                        data-testid="recover-code-input"
                        type="text"
                        placeholder="KRS-XXXX-XXXX-XXXX"
                        value={recoverCode}
                        onChange={(e) => {
                          setRecoverCode(e.target.value.toUpperCase());
                          setError(null);
                        }}
                        autoCapitalize="characters"
                        autoCorrect="off"
                        className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-3.5 font-mono text-sm tracking-wider text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="recover-new-password"
                      className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                    >
                      Yeni Şifre
                    </label>
                    <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                      <KeyRound
                        className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={2}
                      />
                      <input
                        id="recover-new-password"
                        data-testid="recover-new-password-input"
                        type={showRecoverPw ? 'text' : 'password'}
                        placeholder="En az 6 karakterlik yeni şifre"
                        value={recoverNewPassword}
                        onChange={(e) => {
                          setRecoverNewPassword(e.target.value);
                          setError(null);
                        }}
                        autoComplete="new-password"
                        className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-11 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRecoverPw((prev) => !prev)}
                        aria-label={showRecoverPw ? 'Şifreyi gizle' : 'Şifreyi göster'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
                      >
                        {showRecoverPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </>
              ) : (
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
                      autoComplete="email"
                      className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-3.5 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                    />
                  </div>
                </div>
              )}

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
                  className="space-y-2.5 text-xs font-medium text-emerald-700 dark:text-[#A7F3D0] bg-emerald-50 dark:bg-[#10B981]/12 border border-emerald-200 dark:border-[#10B981]/35 rounded-xl px-3 py-2.5 leading-relaxed"
                >
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-[#10B981] shrink-0 mt-0.5" />
                    <span>{resetSuccess}</span>
                  </div>
                  {rotatedRecoveryCode && (
                    <div className="rounded-xl bg-white/90 dark:bg-[#070913]/90 border border-emerald-300/60 dark:border-emerald-400/30 p-2.5 space-y-2">
                      <p className="text-[11px] font-semibold text-slate-600 dark:text-[#CBD5E1]">
                        Yeni Kurtarma Kodun:
                      </p>
                      <div className="flex items-center justify-between gap-2">
                        <code
                          data-testid="rotated-recovery-code"
                          className="select-all font-mono text-sm font-bold tracking-wider text-slate-900 dark:text-[#00E5FF]"
                        >
                          {rotatedRecoveryCode}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopyRecoveryCode(rotatedRecoveryCode)}
                          className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/15 text-[11px] font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{copiedRecoveryCode ? 'Kopyalandı ✓' : 'Kopyala'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                data-testid="forgot-submit-btn"
                className="w-full min-h-[48px] rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] dark:shadow-neon-dual text-white font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>İşleniyor...</span>
                  </>
                ) : (
                  <span>
                    {forgotMethod === 'code'
                      ? 'Şifreyi Sıfırla'
                      : 'Sıfırlama Bağlantısı Gönder'}
                  </span>
                )}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLoginSubmit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <label
                  htmlFor="login-identifier"
                  className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                >
                  Kullanıcı Adı veya E-posta
                </label>
                <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                  <AtSign
                    className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={2}
                  />
                  <input
                    id="login-identifier"
                    data-testid="login-email-input"
                    type="text"
                    placeholder="kullanici.adi veya e-posta"
                    value={loginIdentifier}
                    onChange={(e) => {
                      setLoginIdentifier(e.target.value);
                      setError(null);
                    }}
                    aria-describedby="login-identifier-helper"
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoComplete="username"
                    className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-3.5 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                  />
                </div>
                <p
                  id="login-identifier-helper"
                  className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-snug px-0.5"
                >
                  Kayıtlı kullanıcı adın veya e-posta adresin.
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
                    aria-describedby="login-password-helper"
                    autoComplete="current-password"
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
                <div className="space-y-1 pt-0.5 px-0.5">
                  <p
                    id="login-password-helper"
                    data-testid="login-password-helper"
                    className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-snug"
                  >
                    Hesabına giriş yapmak için kayıtlı şifreni gir.
                  </p>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      data-testid="forgot-password-btn"
                      onClick={() => {
                        const trimmed = loginIdentifier.trim().replace(/^@+/, '');
                        if (trimmed.includes('@')) {
                          setResetEmail(trimmed);
                          setForgotMethod('email');
                        } else {
                          setRecoverUsername(trimmed.toLowerCase());
                          setForgotMethod('code');
                        }
                        setError(null);
                        setResetSuccess(null);
                        setRotatedRecoveryCode(null);
                        setForgotMode(true);
                      }}
                      className="shrink-0 whitespace-nowrap text-[11.5px] font-semibold text-cyan-700 hover:text-cyan-800 dark:text-[#00E5FF] dark:hover:text-[#7CF0FF] transition-colors cursor-pointer"
                    >
                      Şifremi Unuttum (Kurtarma Kodu)
                    </button>
                  </div>
                </div>
              </div>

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
                className="w-full min-h-[50px] mt-1 rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] dark:shadow-neon-dual text-white font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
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

        {/* Clean Minimal Footer: Standalone KVKK link without bundled checkboxes */}
        <div className="mt-4 flex flex-col items-center gap-1.5 text-center">
          <p className="text-[11px] text-slate-600 dark:text-[#94A3B8] leading-relaxed">
            Devam ederek{' '}
            <a
              href={LEGAL_HUB_URLS.kvkk}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="auth-kvkk-link"
              className="no-underline text-cyan-700 dark:text-[#00E5FF] font-semibold hover:text-cyan-800 dark:hover:text-[#7CF0FF] transition-colors"
            >
              KVKK Aydınlatma Metni
            </a>
            &apos;ni inceleyebilirsin.
          </p>
        </div>
        </div>
      </div>

      {/* One-Time KVKK Recovery Code Modal (shown once after username signup) */}
      {pendingRecoveryModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recovery-code-modal-title"
          data-testid="kvkk-recovery-code-modal"
          className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div className="w-full max-w-[380px] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-[#00E5FF]/30 p-5 space-y-4 shadow-2xl animate-toast-enter">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.2} />
              </div>
              <div>
                <h2
                  id="recovery-code-modal-title"
                  className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]"
                >
                  Tek Kullanımlık Kurtarma Kodun
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                  Sadece bir kez gösterilir
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 dark:bg-[#070913] border border-slate-200 dark:border-white/12 p-3.5 text-center space-y-2.5">
              <code
                data-testid="signup-recovery-code-value"
                className="block select-all font-mono text-base font-bold tracking-wider text-slate-900 dark:text-[#00E5FF]"
              >
                {pendingRecoveryModal.recoveryCode}
              </code>
              <button
                type="button"
                data-testid="copy-recovery-code-btn"
                onClick={() => void handleCopyRecoveryCode(pendingRecoveryModal.recoveryCode)}
                className={`w-full min-h-[42px] rounded-xl font-semibold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  copiedRecoveryCode
                    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-white hover:bg-slate-100 dark:bg-[#161D36] dark:hover:bg-[#1E2747] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-[#F8FAFC]'
                }`}
              >
                {copiedRecoveryCode ? (
                  <>
                    <Check className="w-4 h-4" strokeWidth={2.4} />
                    <span>Kopyalandı ✓</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" strokeWidth={2.2} />
                    <span>Kopyala</span>
                  </>
                )}
              </button>
            </div>

            <p className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-400/25 rounded-2xl p-3 leading-relaxed">
              Bu kurtarma kodunu güvenli bir yere kaydet. E-posta olmadan şifreni unutursan yalnızca
              bu kodla sıfırlayabilirsin.
            </p>

            <button
              type="button"
              data-testid="confirm-recovery-code-continue-btn"
              onClick={() => {
                const sess = pendingRecoveryModal.session;
                setPendingRecoveryModal(null);
                onSignedUp(sess);
              }}
              className="w-full min-h-[48px] rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] text-white font-bold text-sm cursor-pointer transition-all"
            >
              Kaydettim, Devam Et
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
