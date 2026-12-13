import { useState } from 'react';
import { ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import {
  saveOnboardingPhotosForSession,
  type AuthSession,
} from '../services/authService';
import {
  LEGAL_HUB_URLS,
  getDefaultAvatarForGender,
} from '../services/complianceService';
import { ProfilePhotoUploader, type ManagedPhotoItem } from './ProfilePhotoUploader';

interface ProfilePhotoSetupScreenProps {
  session: AuthSession;
  onComplete: (updatedSession: AuthSession, uploadedCount: number) => void;
}

export function ProfilePhotoSetupScreen({
  session,
  onComplete,
}: ProfilePhotoSetupScreenProps) {
  const [photos, setPhotos] = useState<ManagedPhotoItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const defaultAvatarSrc = getDefaultAvatarForGender(session.gender).src;

  const handleSaveAndContinue = async () => {
    setError(null);
    setSaving(true);
    const res = await saveOnboardingPhotosForSession(session, photos);
    setSaving(false);

    if (!res.ok) {
      setError(res.error ?? 'Fotoğraflar kaydedilemedi. Lütfen tekrar dene.');
      return;
    }

    const resolvedUrls = res.photoUrls.length > 0 ? res.photoUrls : [defaultAvatarSrc];
    onComplete(
      {
        ...session,
        avatarUrl: resolvedUrls[0],
        photoUrls: resolvedUrls,
        isNewAccount: false,
      },
      photos.length
    );
  };

  const handleSkip = async () => {
    if (saving) return;
    setSaving(true);
    const res = await saveOnboardingPhotosForSession(session, []);
    setSaving(false);
    const fallbackUrls = res.photoUrls.length > 0 ? res.photoUrls : [defaultAvatarSrc];

    onComplete(
      {
        ...session,
        avatarUrl: fallbackUrls[0],
        photoUrls: fallbackUrls,
        isNewAccount: false,
      },
      0
    );
  };

  return (
    <div
      data-testid="photo-setup-screen"
      className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913] text-slate-900 dark:text-[#F8FAFC] overflow-y-auto overscroll-contain"
    >
      {/* Subtle Top Ambient Neon Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[260px] overflow-hidden"
      >
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[340px] h-[260px] rounded-full opacity-15 dark:opacity-25 blur-3xl bg-[radial-gradient(circle,_rgba(0,229,255,0.45)_0%,_rgba(139,92,246,0.32)_50%,_rgba(236,72,153,0.26)_100%)]" />
      </div>

      {/* Compact Top Step Bar */}
      <header className="relative z-10 px-5 pt-[calc(env(safe-area-inset-top)+16px)] pb-2 shrink-0">
        <div className="flex items-center justify-between gap-2 min-h-[36px]">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg p-[1px] bg-neon-gradient dark:shadow-neon-cyan overflow-hidden">
              <img
                src="/logo.png"
                alt="Karşılaş"
                className="w-full h-full object-cover rounded-[7px] bg-[#070913]"
              />
            </div>
            <span
              data-testid="photo-step-indicator"
              className="text-xs font-semibold text-slate-600 dark:text-[#94A3B8] tabular-nums"
            >
              Adım 2 / 2
            </span>
          </div>

          <button
            type="button"
            disabled={saving}
            data-testid="photo-step-skip-top-btn"
            onClick={handleSkip}
            className="min-h-[36px] px-3 -mr-2 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] dark:hover:bg-white/[0.05] transition-colors cursor-pointer disabled:opacity-50"
          >
            Atla
          </button>
        </div>

        {/* 2-Step Progress Indicator */}
        <div className="grid grid-cols-2 gap-1.5 mt-2.5" aria-hidden="true">
          <div className="h-1 rounded-full bg-neon-gradient" />
          <div className="h-1 rounded-full bg-neon-gradient" />
        </div>
      </header>

      <div className="relative z-10 flex-1 flex flex-col px-5 pt-4 pb-safe">
        {/* Heading */}
        <div className="text-center space-y-1.5">
          <h1
            data-testid="photo-setup-heading"
            className="text-[22px] font-extrabold tracking-tight text-slate-900 dark:text-[#F8FAFC]"
          >
            Profilini Tamamla
          </h1>
          <p className="text-xs text-slate-600 dark:text-[#94A3B8] max-w-[300px] mx-auto leading-relaxed">
            Hoş geldin, <span className="text-slate-900 dark:text-[#F8FAFC] font-semibold">{session.nickname}</span>.
            Yakındaki insanların seni tanıması için en fazla 3 profil fotoğrafı ekleyebilirsin.
          </p>
        </div>

        {/* Glassmorphic 3-Slot Photo Uploader Card */}
        <div className="mt-5 rounded-3xl glass-surface p-4 space-y-4">
          <ProfilePhotoUploader
            photos={photos}
            onChange={setPhotos}
            label="Profil Fotoğrafları"
            helperText="En fazla 3 fotoğraf ekleyebilirsin. İlk fotoğraf profil kapağın olur."
          />

          <div className="rounded-2xl bg-slate-50 dark:bg-[#070913]/75 border border-slate-200/80 dark:border-white/[0.07] p-3 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-[#10B981] shrink-0 mt-0.5" strokeWidth={2} />
            <p className="text-[11px] text-slate-600 dark:text-[#94A3B8] leading-relaxed">
              Fotoğrafların cihazında küçültülerek güvenle kaydedilir. Dilediğin zaman Profil
              ekranından güncelleyebilir veya kaldırabilirsin.
            </p>
          </div>

          {error && (
            <p
              role="alert"
              className="text-xs font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-3 py-2 leading-relaxed"
            >
              {error}
            </p>
          )}
        </div>

        {/* Bottom Primary & Skip Actions */}
        <div className="mt-auto pt-6 pb-4 space-y-2.5">
          <button
            type="button"
            disabled={saving}
            data-testid="photo-step-save-btn"
            onClick={() => void handleSaveAndContinue()}
            className="w-full min-h-[50px] rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] dark:shadow-neon-dual text-white font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Fotoğraflar kaydediliyor...</span>
              </>
            ) : (
              <>
                <span>Fotoğrafları Kaydet ve Devam Et</span>
                <ArrowRight className="w-4 h-4" strokeWidth={2.4} />
              </>
            )}
          </button>

          <button
            type="button"
            disabled={saving}
            data-testid="photo-step-skip-btn"
            onClick={handleSkip}
            className="w-full min-h-[44px] rounded-2xl bg-white hover:bg-slate-50 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.08] text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-50"
          >
            Atla ve Radara Geç
          </button>

          <p className="pt-1 text-center text-[11px] text-slate-600 dark:text-[#94A3B8] leading-relaxed">
            Kişisel verilerin{' '}
            <a
              href={LEGAL_HUB_URLS.kvkk}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="photo-setup-kvkk-link"
              className="no-underline text-cyan-700 dark:text-[#00E5FF] font-semibold hover:text-cyan-800 dark:hover:text-[#7CF0FF] transition-colors"
            >
              KVKK Aydınlatma Metni
            </a>{' '}
            kapsamında korunur.
          </p>
        </div>
      </div>
    </div>
  );
}
