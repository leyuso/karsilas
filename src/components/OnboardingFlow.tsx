import { type ChangeEvent, Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  Crop,
  Loader2,
  MapPin,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  INTENT_OPTIONS,
  type CurrentUserProfile,
  type IntentId,
} from '../types/radar';
import {
  ABSTRACT_AVATARS,
  checkProfanityOrAbuse,
  findPresetAvatar,
} from '../services/complianceService';
import {
  calculateAgeFromBirthDate,
  validateBirthDate,
  validateFullName,
} from '../services/authService';
import {
  cleanupRemovedOwnedProfilePhotos,
  uploadProfileAvatarToSupabase,
  validateProfilePhotoFile,
} from '../services/betaSupabaseService';
import {
  INVALID_PHOTO_ERROR,
  validatePhotoMagicBytesAndSafety,
} from '../utils/contentSafety';
import {
  isPushSupported,
  subscribeToPushNotifications,
} from '../utils/pushNotifications';
import { IntentIcon } from './IntentIcon';
const LegalHubModal = lazy(() =>
  import('./LegalHubModal').then((m) => ({ default: m.LegalHubModal }))
);
import { type CroppedPhotoResult, PhotoCropperModal } from './PhotoCropperModal';
import { UserAvatar } from './UserAvatar';
import { DesktopAuthHero } from './DesktopAuthHero';
import { stripLegacyBoilerplateNote } from '../utils/radarCardHelpers';
import {
  EXPLICIT_CONSENT_LABEL,
  LEGAL_PAGE_PATHS,
  SIGNUP_CONSENT_ERROR_MESSAGE,
} from '../constants/legal';
import { ROTATING_STATUS_NOTE_PLACEHOLDERS } from '../utils/inviteShare';

interface OnboardingFlowProps {
  initialUser: CurrentUserProfile;
  useSupabaseStorage: boolean;
  needsConsentConfirmation?: boolean;
  onComplete: (
    completedUser: CurrentUserProfile,
    enableVisibilityNow: boolean
  ) => void | Promise<{ ok: boolean; error?: string } | void>;
}

export function OnboardingFlow({
  initialUser,
  useSupabaseStorage,
  needsConsentConfirmation = false,
  onComplete,
}: OnboardingFlowProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [nickname, setNickname] = useState(initialUser.firstName);
  const [occupation, setOccupation] = useState(initialUser.occupation ?? '');
  const needsBirthDate = !initialUser.birthDate;
  const uncommittedUploadedUrlsRef = useRef<string[]>([]);
  const [birthDate, setBirthDate] = useState(initialUser.birthDate ?? '');
  const [avatarSrc, setAvatarSrc] = useState(
    initialUser.photos[0]?.src || ABSTRACT_AVATARS[0].src
  );
  const [uploading, setUploading] = useState(false);
  const [pendingCropSource, setPendingCropSource] = useState<File | Blob | string | null>(null);
  const [selectedPhotoOriginal, setSelectedPhotoOriginal] = useState<File | null>(null);
  const [intent, setIntent] = useState<IntentId>(initialUser.intent);
  const [liveNote, setLiveNote] = useState(() =>
    stripLegacyBoilerplateNote(initialUser.liveNote)
  );
  const [noticeConsentAccepted, setNoticeConsentAccepted] = useState(false);
  const [kvkkNoticeRead, setKvkkNoticeRead] = useState(false);
  const [explicitConsentAccepted, setExplicitConsentAccepted] = useState(false);
  const [kvkkConfirmModalOpen, setKvkkConfirmModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const [submittingFinish, setSubmittingFinish] = useState(false);
  const finishLockRef = useRef(false);

  useEffect(() => {
    if (step !== 2) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setPlaceholderIndex((prev) => (prev + 1) % ROTATING_STATUS_NOTE_PLACEHOLDERS.length);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [step]);

  const isCustomPhotoSelected = Boolean(avatarSrc) && !findPresetAvatar(avatarSrc);

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validation = validateProfilePhotoFile(file);
    if (!validation.valid) {
      setError(validation.error ?? INVALID_PHOTO_ERROR);
      return;
    }

    setError(null);
    setUploading(true);
    try {
      const safety = await validatePhotoMagicBytesAndSafety(file);
      if (!safety.ok || !safety.sanitizedFile) {
        setError(safety.error ?? INVALID_PHOTO_ERROR);
        return;
      }
      setPendingCropSource(safety.sanitizedFile);
    } catch (err) {
      setError(err instanceof Error ? err.message : INVALID_PHOTO_ERROR);
    } finally {
      setUploading(false);
    }
  };

  const handleConfirmCrop = async (cropped: CroppedPhotoResult) => {
    if (uploading) return;
    const originalIfFile = pendingCropSource instanceof File ? pendingCropSource : selectedPhotoOriginal;
    setUploading(true);
    setError(null);
    try {
      const res = await uploadProfileAvatarToSupabase(
        initialUser.id,
        cropped.file,
        useSupabaseStorage
      );
      if (!res.ok || !res.publicUrl) {
        setError(res.error ?? 'Fotoğraf yüklenemedi.');
        setPendingCropSource(null);
        return;
      }
      const previousAvatarSrc = avatarSrc;
      const newPublicUrl = res.publicUrl;
      if (!uncommittedUploadedUrlsRef.current.includes(newPublicUrl)) {
        uncommittedUploadedUrlsRef.current.push(newPublicUrl);
      }
      if (
        previousAvatarSrc &&
        previousAvatarSrc !== newPublicUrl &&
        uncommittedUploadedUrlsRef.current.includes(previousAvatarSrc)
      ) {
        uncommittedUploadedUrlsRef.current = uncommittedUploadedUrlsRef.current.filter(
          (url) => url !== previousAvatarSrc
        );
        void cleanupRemovedOwnedProfilePhotos(
          initialUser.id,
          [previousAvatarSrc],
          [newPublicUrl]
        );
      }
      setAvatarSrc(newPublicUrl);
      if (originalIfFile) {
        setSelectedPhotoOriginal(originalIfFile);
      }
      setPendingCropSource(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fotoğraf yüklenemedi.');
      setPendingCropSource(null);
    } finally {
      setUploading(false);
    }
  };

  const handleNext = () => {
    if (uploading) return;
    const nameCheck = validateFullName(nickname);
    if (!nameCheck.valid) {
      setError(nameCheck.error ?? 'Ad Soyad en az 2 karakter olmalıdır.');
      return;
    }
    if (needsBirthDate) {
      const birthCheck = validateBirthDate(birthDate);
      if (!birthCheck.valid) {
        setError(birthCheck.error ?? 'Lütfen geçerli bir doğum tarihi seçin (18+).');
        return;
      }
    }
    setError(null);
    setStep(2);
  };

  const handleFinish = async () => {
    if (finishLockRef.current || uploading) return;

    const nameCheck = validateFullName(nickname);
    if (!nameCheck.valid) {
      setError(nameCheck.error ?? 'Ad Soyad en az 2 karakter olmalıdır.');
      return;
    }

    const resolvedBirthDate = (birthDate.trim() || initialUser.birthDate || '').trim();
    const birthCheck = validateBirthDate(resolvedBirthDate);
    const computedAge = resolvedBirthDate ? calculateAgeFromBirthDate(resolvedBirthDate) : null;
    if (!birthCheck.valid || computedAge === null || computedAge < 18) {
      setError(birthCheck.error ?? 'Devam etmek için 18 yaşından büyük olmalısın.');
      return;
    }

    const trimmedNote = liveNote.trim();
    if (trimmedNote.length < 4) {
      setError('Kısa bir anlık not yaz (en az 4 karakter).');
      return;
    }
    if (trimmedNote.length > 90) {
      setError('Anlık not en fazla 90 karakter olabilir.');
      return;
    }
    const modCheck = checkProfanityOrAbuse(trimmedNote);
    if (modCheck.blocked) {
      setError(modCheck.error ?? 'Uygunsuz ifade tespit edildi.');
      return;
    }

    if (needsConsentConfirmation && (!noticeConsentAccepted || !explicitConsentAccepted)) {
      setError(SIGNUP_CONSENT_ERROR_MESSAGE);
      return;
    }

    setError(null);
    finishLockRef.current = true;
    setSubmittingFinish(true);

    // Request Web Push opt-in directly inside the user tap gesture (iOS Safari/PWA compatible)
    if (isPushSupported() && Notification.permission === 'default') {
      void subscribeToPushNotifications(initialUser.id);
    }

    const matchedPreset = findPresetAvatar(avatarSrc);

    try {
      const result = await onComplete(
        {
          ...initialUser,
          firstName: nickname.trim(),
          lastInitial: '',
          birthDate: resolvedBirthDate,
          age: computedAge,
          occupation: occupation.trim() || undefined,
          city: initialUser?.city ?? null,
          selectedAvatarId: matchedPreset ? matchedPreset.id : null,
          photos: [
            {
              id: `avatar_${Date.now()}`,
              src: avatarSrc,
              alt: `${nickname.trim()} profil görseli`,
              objectPosition: 'center 20%',
            },
          ],
          intent: (typeof intent === 'string' && intent.trim()
            ? intent
            : initialUser.intent || 'coffee'),
          liveNote: trimmedNote.slice(0, 90),
          isVerified: true,
          onboardingCompleted: true,
          locationPermissionGranted: true,
        },
        false
      );
      const isExplicitSuccess =
        result && typeof result === 'object' && 'ok' in result && result.ok === true;
      if (isExplicitSuccess) {
        const leftoverUploads = uncommittedUploadedUrlsRef.current.filter(
          (url) => url !== avatarSrc
        );
        uncommittedUploadedUrlsRef.current = [];
        if (leftoverUploads.length > 0) {
          void cleanupRemovedOwnedProfilePhotos(initialUser.id, leftoverUploads, [avatarSrc]);
        }
      } else {
        finishLockRef.current = false;
        setSubmittingFinish(false);
        if (result && typeof result === 'object' && result.ok === false) {
          setError(result.error ?? 'Profilin kaydedilemedi. Lütfen tekrar dene.');
        }
      }
    } catch (err) {
      finishLockRef.current = false;
      setSubmittingFinish(false);
      setError(
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Profilin kaydedilemedi. Lütfen tekrar dene.'
      );
    }
  };

  return (
    <div className="flex flex-col flex-1 bg-[#070913] text-[#F8FAFC] overflow-y-auto">
      <div className="flex flex-col flex-1 w-full lg:grid lg:grid-cols-12 lg:min-h-screen lg:w-full lg:items-center lg:max-w-6xl lg:mx-auto lg:px-10 lg:py-6 lg:gap-12">
      <DesktopAuthHero forceDark />
      <div className="flex flex-col flex-1 w-full lg:col-span-6 lg:flex-none lg:flex lg:justify-center lg:items-center">
      <div className="flex flex-col flex-1 w-full lg:flex-none lg:w-full lg:max-w-[460px] lg:rounded-3xl lg:bg-[#0E1222] lg:border lg:border-white/10 lg:overflow-hidden lg:shadow-2xl">
      <header className="sticky top-0 z-20 bg-[#0b0d17] border-b border-white/10 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3 shadow-none lg:static lg:pt-4 lg:px-6">
        <div className="flex items-center justify-between gap-2 min-h-[44px]">
          {step === 2 ? (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStep(1);
              }}
              className="inline-flex items-center gap-1 min-h-[44px] px-2 -ml-2 text-sm font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={2} />
              <span>Geri</span>
            </button>
          ) : (
            <div className="flex items-center gap-2.5">
              <div className="h-[44px] sm:h-[52px] w-auto rounded-[11px] overflow-hidden flex items-center justify-center shrink-0">
                <img
                  src="/logo.png"
                  alt="Karşılaş"
                  className="h-full w-auto object-contain block"
                />
              </div>
              <span className="font-brand-wordmark text-lg font-bold tracking-normal">Karşılaş</span>
            </div>
          )}
          <span className="text-xs font-medium text-[#94A3B8] tabular-nums">Adım {step}/2</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 mt-2" aria-hidden="true">
          {[1, 2].map((index) => (
            <div
              key={index}
              className={`h-1 rounded-full transition-colors ${
                index <= step ? 'bg-neon-gradient' : 'bg-white/10'
              }`}
            />
          ))}
        </div>
      </header>

      <main className="flex-1 px-5 py-6 flex flex-col">
        {step === 1 ? (
          <div className="flex flex-col flex-1 space-y-5">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Profilini tamamla</h1>
              <p className="text-sm text-[#94A3B8] mt-1 leading-relaxed">
                Fotoğrafını (tanışma isteği göndermek için en az 1 gerçek fotoğraf gerekir) veya
                avatarını seç, adını ve mesleğini ekle.
              </p>
            </div>

            <div className="rounded-2xl bg-[#101426] border border-white/[0.08] p-3.5 space-y-3">
              <div className="flex items-center gap-3.5">
                <div className="w-16 h-16 rounded-full p-[1.5px] bg-neon-gradient shrink-0">
                  <div className="w-full h-full rounded-full overflow-hidden bg-[#070913]">
                    <UserAvatar
                      src={avatarSrc}
                      avatarId={initialUser.selectedAvatarId}
                      gender={initialUser.gender}
                      alt={nickname || 'Profil'}
                    />
                  </div>
                </div>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl bg-white/[0.08] hover:bg-white/12 border border-white/12 text-xs font-semibold text-[#F8FAFC] cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-within:ring-2 focus-within:ring-[#00E5FF]">
                      {uploading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00E5FF]" />
                      ) : (
                        <Camera className="w-3.5 h-3.5 text-[#00E5FF]" />
                      )}
                      <span>{uploading ? 'Yükleniyor...' : 'Fotoğraf Yükle'}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={uploading}
                        data-testid="onboarding-photo-input"
                        onChange={(e) => void handlePhotoUpload(e)}
                        className="sr-only"
                      />
                    </label>

                    {isCustomPhotoSelected && (
                      <button
                        type="button"
                        data-testid="onboarding-photo-adjust-btn"
                        disabled={uploading}
                        onClick={() => {
                          setError(null);
                          setPendingCropSource(selectedPhotoOriginal ?? avatarSrc);
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/12 border border-white/12 text-xs font-semibold text-[#CBD5E1] hover:text-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF]"
                      >
                        <Crop className="w-3.5 h-3.5 text-[#00E5FF]" />
                        <span>Ayarla</span>
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Veya aşağıdan minimalist bir avatar seç.
                  </p>
                </div>
              </div>

              <div>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#CBD5E1] mb-2">
                  <Sparkles className="w-3.5 h-3.5 text-[#00E5FF]" />
                  Avatar Kullan
                </span>
                <div className="grid grid-cols-6 gap-2">
                  {ABSTRACT_AVATARS.map((avatar) => {
                    const selected = avatarSrc === avatar.src;
                    return (
                      <button
                        key={avatar.id}
                        type="button"
                        onClick={() => {
                          if (avatarSrc && uncommittedUploadedUrlsRef.current.includes(avatarSrc)) {
                            const replacedUrl = avatarSrc;
                            uncommittedUploadedUrlsRef.current =
                              uncommittedUploadedUrlsRef.current.filter(
                                (url) => url !== replacedUrl
                              );
                            void cleanupRemovedOwnedProfilePhotos(
                              initialUser.id,
                              [replacedUrl],
                              [avatar.src]
                            );
                          }
                          setAvatarSrc(avatar.src);
                          setSelectedPhotoOriginal(null);
                        }}
                        aria-label={`${avatar.label} avatarını seç`}
                        className={`aspect-square rounded-xl overflow-hidden border transition-all cursor-pointer ${
                          selected
                            ? 'border-[#10B981] ring-2 ring-[#10B981]/60'
                            : 'border-white/15 hover:border-[#00E5FF]'
                        }`}
                      >
                        <img
                          src={avatar.src}
                          alt={avatar.label}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="onboarding-nickname"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                Ad Soyad
              </label>
              <input
                id="onboarding-nickname"
                type="text"
                value={nickname}
                onChange={(e) => {
                  setNickname(e.target.value);
                  setError(null);
                }}
                placeholder="Örn. Deniz Yılmaz"
                maxLength={50}
                className="w-full min-h-[46px] rounded-xl bg-[#101426] border border-white/10 px-3.5 text-sm text-[#F8FAFC] placeholder:text-[#94A3B8]/50 focus:outline-none focus:border-[#00E5FF]"
              />
            </div>

            <div>
              <label
                htmlFor="onboarding-occupation"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                Meslek / Alan (İsteğe bağlı)
              </label>
              <input
                id="onboarding-occupation"
                type="text"
                value={occupation}
                onChange={(e) => setOccupation(e.target.value.slice(0, 40))}
                placeholder="Örn: Mimar, Yazılımcı, Öğrenci"
                maxLength={40}
                className="w-full min-h-[46px] rounded-xl bg-[#101426] border border-white/10 px-3.5 text-sm text-[#F8FAFC] placeholder:text-[#94A3B8]/50 focus:outline-none focus:border-[#00E5FF]"
              />
            </div>

            {needsBirthDate && (
              <div>
                <label
                  htmlFor="onboarding-birth-date"
                  className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                >
                  Doğum Tarihi
                </label>
                <input
                  id="onboarding-birth-date"
                  type="date"
                  value={birthDate}
                  min="1920-01-01"
                  max={(() => {
                    const d = new Date();
                    d.setFullYear(d.getFullYear() - 18);
                    return d.toISOString().slice(0, 10);
                  })()}
                  onChange={(e) => {
                    setBirthDate(e.target.value);
                    setError(null);
                  }}
                  className="w-full min-h-[46px] rounded-xl bg-[#101426] border border-white/10 px-3.5 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00E5FF] [color-scheme:dark]"
                />
                <p className="text-[11px] text-[#94A3B8] mt-1">
                  Yaşın profilinde otomatik hesaplanır.
                </p>
              </div>
            )}

            {error && (
              <p role="alert" className="text-xs font-medium text-[#FCA5A5]">
                {error}
              </p>
            )}

            <div className="mt-auto pt-4 pb-safe">
              <button
                type="button"
                disabled={uploading}
                onClick={handleNext}
                className="w-full min-h-[48px] rounded-xl bg-neon-gradient hover:brightness-110 shadow-neon-dual text-white font-semibold text-sm cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed disabled:shadow-none"
              >
                {uploading ? 'Fotoğraf yükleniyor...' : 'Devam Et'}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col flex-1 space-y-5">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Şu an neye açıksın?</h1>
              <p className="text-sm text-[#94A3B8] mt-1 leading-relaxed">
                Aktivite kategorini ve tek satırlık anlık notunu belirle.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {INTENT_OPTIONS.map((option) => {
                const selected = intent === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setIntent(option.id);
                      setError(null);
                    }}
                    className={`min-h-[72px] rounded-2xl p-3.5 text-left border transition-colors flex flex-col justify-between cursor-pointer ${
                      selected
                        ? 'bg-neon-gradient-subtle border-[#00E5FF]/60 text-[#F8FAFC]'
                        : 'bg-[#101426] border-white/[0.08] text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <IntentIcon
                      intent={option.id}
                      className={`w-5 h-5 ${selected ? 'text-[#00E5FF]' : 'text-[#94A3B8]'}`}
                    />
                    <span className="text-sm font-semibold mt-2">{option.label}</span>
                  </button>
                );
              })}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="onboarding-live-note" className="text-xs font-medium text-[#94A3B8]">
                  Anlık not
                </label>
                <span className="text-xs text-[#94A3B8] tabular-nums">{liveNote.length}/90</span>
              </div>
              <input
                id="onboarding-live-note"
                type="text"
                maxLength={90}
                value={liveNote}
                onChange={(e) => {
                  setLiveNote(e.target.value.slice(0, 90));
                  setError(null);
                }}
                placeholder={ROTATING_STATUS_NOTE_PLACEHOLDERS[placeholderIndex]}
                className="w-full min-h-[48px] rounded-xl bg-[#101426] border border-white/10 px-3.5 text-sm text-[#F8FAFC] placeholder:text-[#94A3B8]/50 focus:outline-none focus:border-[#00E5FF]"
              />
            </div>

            <div className="rounded-2xl bg-[#101426] border border-white/[0.08] p-3.5 flex items-start gap-2.5">
              <MapPin className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Karşılaş konumunu yalnızca <strong className="text-[#F8FAFC]">Görünürüm</strong>{' '}
                modu açıkken (~111 m yuvarlanmış olarak) kullanır; kapattığında veya görünürlük
                süresi otomatik dolduğunda konumun anında gizlenir.
              </p>
            </div>

            {needsConsentConfirmation && (
              <div className="space-y-2" data-testid="onboarding-consents-group">
                <label
                  htmlFor="onboarding-kvkk-checkbox"
                  className="flex items-start gap-2.5 rounded-xl bg-[#101426] border border-white/10 p-3 cursor-pointer select-none"
                >
                  <input
                    id="onboarding-kvkk-checkbox"
                    data-testid="onboarding-kvkk-checkbox"
                    type="checkbox"
                    checked={noticeConsentAccepted}
                    onChange={(e) => {
                      if (e.target.checked && !kvkkNoticeRead) {
                        setKvkkConfirmModalOpen(true);
                        return;
                      }
                      setNoticeConsentAccepted(e.target.checked);
                      setError(null);
                    }}
                    className="mt-0.5 w-4 h-4 rounded accent-[#00E5FF] shrink-0 cursor-pointer"
                  />
                  <span className="text-[11.5px] text-[#CBD5E1] leading-snug">
                    <button
                      type="button"
                      data-testid="onboarding-kvkk-open-btn"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setKvkkConfirmModalOpen(true);
                      }}
                      className="inline font-semibold text-[#00E5FF] underline underline-offset-2 hover:text-[#7CF0FF] cursor-pointer"
                    >
                      Aydınlatma Metnini
                    </button>{' '}
                    ve{' '}
                    <a
                      href={LEGAL_PAGE_PATHS.privacy}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="onboarding-privacy-open-btn"
                      onClick={(e) => e.stopPropagation()}
                      className="inline font-semibold text-[#00E5FF] underline underline-offset-2 hover:text-[#7CF0FF] cursor-pointer"
                    >
                      Gizlilik Politikasını
                    </a>{' '}
                    okudum, kabul ediyorum.
                  </span>
                </label>

                <label
                  htmlFor="onboarding-explicit-consent-checkbox"
                  className="flex items-start gap-2.5 rounded-xl bg-[#101426] border border-white/10 p-3 cursor-pointer select-none"
                >
                  <input
                    id="onboarding-explicit-consent-checkbox"
                    data-testid="onboarding-explicit-consent-checkbox"
                    type="checkbox"
                    checked={explicitConsentAccepted}
                    onChange={(e) => {
                      setExplicitConsentAccepted(e.target.checked);
                      setError(null);
                    }}
                    className="mt-0.5 w-4 h-4 rounded accent-[#00E5FF] shrink-0 cursor-pointer"
                  />
                  <span className="text-[11.5px] text-[#CBD5E1] leading-snug">
                    {EXPLICIT_CONSENT_LABEL}
                  </span>
                </label>
              </div>
            )}

            {error && (
              <p role="alert" className="text-xs font-medium text-[#FCA5A5]">
                {error}
              </p>
            )}

            <div className="mt-auto pt-4 pb-safe">
              <button
                type="button"
                disabled={
                  uploading ||
                  submittingFinish ||
                  (needsConsentConfirmation && (!noticeConsentAccepted || !explicitConsentAccepted))
                }
                onClick={handleFinish}
                className="w-full min-h-[48px] rounded-xl bg-neon-gradient hover:brightness-110 shadow-neon-dual text-white font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed disabled:shadow-none"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Radara Geç</span>
              </button>
            </div>
          </div>
        )}
      </main>
      </div>
      </div>
      </div>

      <PhotoCropperModal
        open={Boolean(pendingCropSource)}
        source={pendingCropSource}
        frameVariant="avatar"
        title="Profil Fotoğrafını Ayarla"
        submitting={uploading}
        onCancel={() => {
          if (!uploading) {
            setPendingCropSource(null);
          }
        }}
        onConfirm={handleConfirmCrop}
      />

      {kvkkConfirmModalOpen && (
        <Suspense fallback={null}>
          <LegalHubModal
            open={true}
            initialTab="kvkk"
            requireScrollConfirm={true}
            onClose={() => setKvkkConfirmModalOpen(false)}
            onConfirmRead={() => {
              setKvkkNoticeRead(true);
              setNoticeConsentAccepted(true);
              setError(null);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
