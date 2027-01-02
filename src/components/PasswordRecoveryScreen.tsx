import { type FormEvent, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Lock } from 'lucide-react';
import { completePasswordRecovery } from '../services/authService';
import {
  MIN_RECOVERY_PASSWORD_LENGTH,
  PASSWORD_UPDATED_SUCCESS_MESSAGE,
  validateRecoveryNewPassword,
} from '../services/passwordRecoveryService';
import { translateAuthError } from '../utils/authErrors';
import { evaluateStrongSignupPassword } from '../utils/signupPasswordPolicy';
import { DesktopAuthHero } from './DesktopAuthHero';

interface PasswordRecoveryScreenProps {
  onSuccess: () => void | Promise<void>;
  onCancelToLogin: () => void;
}

export function PasswordRecoveryScreen({
  onSuccess,
  onCancelToLogin,
}: PasswordRecoveryScreenProps) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const passwordEvaluation = useMemo(
    () => evaluateStrongSignupPassword(newPassword),
    [newPassword]
  );
  const passwordsMatch =
    confirmPassword.length > 0 && newPassword === confirmPassword;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || submitting) return;
    setError(null);

    const validation = validateRecoveryNewPassword(newPassword, confirmPassword);
    if (!validation.valid) {
      setError(validation.error ?? 'Lütfen şifre alanlarını kontrol et.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await completePasswordRecovery(newPassword, confirmPassword);

      if (!res.ok) {
        setError(translateAuthError(res.error));
        return;
      }

      setSuccessMessage(res.message ?? PASSWORD_UPDATED_SUCCESS_MESSAGE);
      await onSuccess();
    } catch (err) {
      setError(
        err instanceof Error && err.message.trim()
          ? translateAuthError(err.message)
          : 'Şifre güncellenemedi. Lütfen tekrar dene.'
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="password-recovery-screen"
      className="relative flex-1 w-full max-w-full min-h-0 bg-[#F5F7FA] dark:bg-[#070913] text-slate-900 dark:text-[#F8FAFC] overflow-x-hidden overflow-y-auto overscroll-contain"
    >
      {/* Subtle Top Ambient Neon Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[280px] overflow-hidden"
      >
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[320px] h-[240px] rounded-full opacity-15 dark:opacity-28 blur-3xl bg-[radial-gradient(circle,_rgba(0,229,255,0.45)_0%,_rgba(139,92,246,0.32)_50%,_rgba(236,72,153,0.26)_100%)]" />
      </div>

      <div
        data-testid="recovery-safe-container"
        className="relative z-10 w-full max-w-full min-w-0 min-h-full flex flex-col mx-auto px-4 pt-[calc(env(safe-area-inset-top)+16px)] pb-[calc(env(safe-area-inset-bottom)+24px)] lg:grid lg:grid-cols-12 lg:min-h-screen lg:w-full lg:items-center lg:max-w-6xl lg:mx-auto lg:px-10 lg:py-6 lg:gap-12"
      >
        <DesktopAuthHero />

        <div className="my-auto w-full min-w-0 flex flex-col lg:col-span-6 lg:flex lg:flex-col lg:items-center lg:justify-center lg:my-0">
          <div className="w-full min-w-0 flex flex-col lg:w-full lg:max-w-[440px] lg:rounded-3xl lg:bg-white dark:lg:bg-[#0E1222] lg:border lg:border-slate-200/90 dark:lg:border-white/10 lg:p-6 lg:shadow-2xl dark:lg:shadow-[0_24px_70px_rgba(0,0,0,0.65)]">
          {/* Enlarged Sharp Brand Logo */}
          <div className="flex flex-col items-center text-center lg:items-start lg:text-left">
            <div className="w-[92px] h-[92px] rounded-[23px] dark:shadow-neon-dual overflow-hidden flex items-center justify-center lg:hidden">
              <img
                src="/logo.png"
                alt="Karşılaş"
                className="w-full h-full object-cover scale-[1.03] block"
              />
            </div>

            <h1
              data-testid="recovery-heading"
              className="mt-2.5 lg:mt-0 text-[23px] lg:text-lg font-extrabold tracking-tight text-slate-900 dark:text-[#F8FAFC]"
            >
              Yeni Şifre Belirle
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-[#94A3B8] max-w-[300px] lg:max-w-none leading-snug">
              Hesabın için yeni ve güvenli bir şifre oluştur.
            </p>
          </div>

          {/* Glassmorphic Form Card */}
          <div className="mt-5 lg:mt-4 w-full max-w-full min-w-0 rounded-3xl glass-surface lg-auth-card-inner p-5 lg:p-0 lg:rounded-none overflow-hidden">
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="flex items-center gap-2.5 pb-1 border-b border-slate-200/80 dark:border-white/[0.06]">
                <div className="w-9 h-9 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.2} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">Şifre Sıfırlama</p>
                  <p className="text-[11px] text-slate-600 dark:text-[#94A3B8]">
                    En az {MIN_RECOVERY_PASSWORD_LENGTH} karakter; büyük harf, küçük harf, rakam ve sembol içeren yeni şifreni gir.
                  </p>
                </div>
              </div>

              {/* Yeni Şifre */}
              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-new-password"
                  className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                >
                  Yeni Şifre
                </label>
                <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                  <Lock
                    className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={2}
                  />
                  <input
                    id="recovery-new-password"
                    data-testid="recovery-new-password-input"
                    type={showNewPw ? 'text' : 'password'}
                    minLength={MIN_RECOVERY_PASSWORD_LENGTH}
                    placeholder="Güçlü bir şifre oluştur"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      setError(null);
                    }}
                    autoComplete="new-password"
                    className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-11 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                  />
                  <button
                    type="button"
                    data-testid="recovery-toggle-new-pw"
                    onClick={() => setShowNewPw((prev) => !prev)}
                    aria-label={showNewPw ? 'Yeni şifreyi gizle' : 'Yeni şifreyi göster'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
                  >
                    {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <div
                  data-testid="recovery-password-checklist"
                  aria-label="Şifre gereksinimleri"
                  className="flex flex-wrap gap-x-3 gap-y-1 pt-0.5 px-0.5"
                >
                  {passwordEvaluation.rules.map((rule) => (
                    <span
                      key={rule.id}
                      data-testid={`recovery-pw-rule-${rule.id}`}
                      data-met={rule.met ? 'true' : 'false'}
                      className={`inline-flex items-center gap-1 text-[11px] font-medium transition-colors ${
                        rule.met
                          ? 'text-emerald-600 dark:text-[#34D399]'
                          : 'text-slate-500 dark:text-[#94A3B8]'
                      }`}
                    >
                      {rule.met ? (
                        <Check
                          className="w-3 h-3 shrink-0 text-emerald-600 dark:text-[#34D399]"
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
              </div>

              {/* Yeni Şifre Tekrar */}
              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-confirm-password"
                  className="block text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]"
                >
                  Yeni Şifre Tekrar
                </label>
                <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
                  <Lock
                    className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={2}
                  />
                  <input
                    id="recovery-confirm-password"
                    data-testid="recovery-confirm-password-input"
                    type={showConfirmPw ? 'text' : 'password'}
                    placeholder="Yeni şifreni tekrar gir"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setError(null);
                    }}
                    autoComplete="new-password"
                    className="w-full max-w-full min-w-0 block box-border h-[46px] min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#070913]/90 border border-slate-200 dark:border-white/12 pl-10 pr-11 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors"
                  />
                  <button
                    type="button"
                    data-testid="recovery-toggle-confirm-pw"
                    onClick={() => setShowConfirmPw((prev) => !prev)}
                    aria-label={
                      showConfirmPw ? 'Tekrar şifresini gizle' : 'Tekrar şifresini göster'
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
                  >
                    {showConfirmPw ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {confirmPassword.length > 0 && (
                  <p
                    className={`text-[11px] px-0.5 ${
                      passwordsMatch ? 'text-emerald-600 dark:text-[#34D399]' : 'text-red-600 dark:text-[#FCA5A5]'
                    }`}
                  >
                    {passwordsMatch
                      ? 'Şifreler eşleşiyor.'
                      : 'Şifreler birbiriyle eşleşmiyor.'}
                  </p>
                )}
              </div>

              {error && (
                <p
                  role="alert"
                  data-testid="recovery-error-banner"
                  className="text-xs font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-3 py-2 leading-relaxed"
                >
                  {error}
                </p>
              )}

              {successMessage && (
                <p
                  role="status"
                  data-testid="recovery-success-banner"
                  className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-[#A7F3D0] bg-emerald-50 dark:bg-[#10B981]/12 border border-emerald-200 dark:border-[#10B981]/35 rounded-xl px-3 py-2 leading-relaxed"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-[#10B981] shrink-0" />
                  <span>{successMessage}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                data-testid="recovery-submit-btn"
                className="w-full min-h-[50px] rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] dark:shadow-neon-dual text-white font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Güncelleniyor...</span>
                  </>
                ) : (
                  <span>Şifreyi Güncelle</span>
                )}
              </button>
            </form>
          </div>

          <div className="mt-4 flex justify-center">
            <button
              type="button"
              disabled={submitting}
              data-testid="recovery-back-login-btn"
              onClick={() => {
                if (submitting || submittingRef.current) return;
                onCancelToLogin();
              }}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={2.2} />
              <span>Giriş Ekranına Dön</span>
            </button>
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}
