import { type FormEvent, memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellRing,
  Briefcase,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  HelpCircle,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  Monitor,
  Moon,
  Palette,
  Pencil,
  Send,
  Settings,
  Share2,
  Sun,
  Trash2,
  UserX,
} from 'lucide-react';
import {
  INTENT_OPTIONS,
  getIntentMeta,
  type CurrentUserProfile,
  type Gender,
  type IntentId,
} from '../types/radar';
import { formatDisplayName } from '../services/radarService';
import {
  ABSTRACT_AVATARS,
  OFFICIAL_SOCIAL_LINKS,
  SUPPORT_EMAIL,
  checkProfanityOrAbuse,
  findPresetAvatar,
  getDefaultAvatarForGender,
  type AbstractAvatarOption,
} from '../services/complianceService';
import { validateFullName, validateProfession } from '../services/authService';
import {
  fetchUserProfileFromSupabase,
  uploadCompressedPhotoBlobWithResult,
} from '../services/betaSupabaseService';
import {
  computeAdultAgeFromBirthDate,
  isValidPersistablePhotoUrl,
  normalizeProfileGender,
  normalizeProfileIntent,
  sanitizeProfilePhotoUrls,
} from '../services/radarDiscoveryService';
import { APP_VERSION } from '../constants/appVersion';
import { normalizeTurkishCityName } from '../constants/turkishCities';
import { resolveAvatarUrl } from '../services/avatarUrlService';
import { IntentIcon } from './IntentIcon';
import {
  MAX_PROFILE_PHOTOS,
  ProfilePhotoUploader,
  type ManagedPhotoItem,
} from './ProfilePhotoUploader';
import { SafePortrait } from './SafePortrait';
import {
  ProfileSettingsModals,
  type BlockedUserSummary,
  type NotificationPrefs,
  type ProfileSettingsModalId,
} from './ProfileSettingsModals';
import type { ThemePreference } from '../services/themeService';
import {
  getCurrentPushState,
  getPushStatusMeta,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications,
  type PushSubscriptionStatus,
} from '../utils/pushNotifications';
import { toSupabaseUuid } from '../utils/userId';
import { copyTextToClipboard } from '../utils/inAppBrowser';
import { useSwipeBack } from '../hooks/useSwipeBack';
import { validateUserTextSafety } from '../utils/contentSafety';
import {
  TURKISH_MONTHS,
  clampDayForMonthYear,
  evaluateBirthDateSelection,
  getDaysInMonth,
  getEligibleBirthYears,
  parseIsoBirthDate,
} from '../utils/birthDatePicker';
import {
  resolveRadarGenderBadgeMeta,
  type RadarGenderBadgeMeta,
} from '../utils/radarCardHelpers';

const ProfileGenderBadge = memo(function ProfileGenderBadge({
  meta,
}: {
  meta: RadarGenderBadgeMeta;
}) {
  const gradientId = useId();

  if (meta.variant === 'male') {
    return (
      <span
        role="img"
        aria-label={meta.ariaLabel}
        title={meta.ariaLabel}
        data-testid="profile-gender-badge"
        data-gender="male"
        className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 bg-sky-50 border border-sky-200 text-sky-600 dark:bg-sky-500/20 dark:border-sky-400/45 dark:text-sky-300"
      >
        <svg
          className="w-3.5 h-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.3}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="10" cy="14" r="5" />
          <path d="M13.8 10.2L19 5" />
          <path d="M14.5 5H19v4.5" />
        </svg>
      </span>
    );
  }

  if (meta.variant === 'female') {
    return (
      <span
        role="img"
        aria-label={meta.ariaLabel}
        title={meta.ariaLabel}
        data-testid="profile-gender-badge"
        data-gender="female"
        className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 bg-pink-50 border border-pink-200 text-[#EC4899] dark:bg-pink-500/20 dark:border-pink-400/45 dark:text-pink-400"
      >
        <svg
          className="w-3.5 h-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.3}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="9" r="5" />
          <path d="M12 14v7" />
          <path d="M9 18h6" />
        </svg>
      </span>
    );
  }

  return (
    <span
      role="img"
      aria-label={meta.ariaLabel}
      title={meta.ariaLabel}
      data-testid="profile-gender-badge"
      data-gender="pride"
      className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 bg-slate-900 border border-slate-300 dark:bg-[#0b0d17]/75 dark:border-white/25"
    >
      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FF3B30" />
            <stop offset="20%" stopColor="#FF9500" />
            <stop offset="40%" stopColor="#FFCC00" />
            <stop offset="60%" stopColor="#34C759" />
            <stop offset="80%" stopColor="#0A84FF" />
            <stop offset="100%" stopColor="#AF52DE" />
          </linearGradient>
        </defs>
        <circle cx="12" cy="12" r="8" stroke={`url(#${gradientId})`} strokeWidth="2.6" />
        <path
          d="M12 7.4L13.35 10.65L16.6 12L13.35 13.35L12 16.6L10.65 13.35L7.4 12L10.65 10.65L12 7.4Z"
          fill={`url(#${gradientId})`}
        />
      </svg>
    </span>
  );
});

const THEME_OPTIONS: ReadonlyArray<{
  id: ThemePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { id: 'light', label: 'Aydınlık', Icon: Sun },
  { id: 'dark', label: 'Karanlık', Icon: Moon },
  { id: 'system', label: 'Sistem', Icon: Monitor },
];

interface ProfileScreenProps {
  user: CurrentUserProfile;
  accountEmail: string;
  blockedUsers: BlockedUserSummary[];
  notificationPrefs: NotificationPrefs;
  themePreference: ThemePreference;
  pushSyncVersion?: number;
  hasPassword?: boolean;
  onPasswordUpdated?: () => Promise<void> | void;
  onChangeTheme: (next: ThemePreference) => void;
  onUpdateProfile: (
    updates: Partial<CurrentUserProfile>
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateCity?: (city: string | null) => Promise<void> | void;
  onHydrateProfile?: (hydrated: Partial<CurrentUserProfile>) => void;
  onEditDirtyChange?: (dirty: boolean) => void;
  onUnblockUser: (profileId: string) => void;
  onUpdateNotificationPrefs: (next: NotificationPrefs) => void;
  onDeactivateAccount: (mode: 'freeze' | 'delete') => void;
  onNotify: (message: string) => void;
  onBackToRadar: () => void;
  onLogout: () => void;
}

function extractValidEditablePhotos(
  photos: CurrentUserProfile['photos'],
  displayName: string
): ManagedPhotoItem[] {
  const cleanUrls = sanitizeProfilePhotoUrls(photos.map((p) => p.src), null, MAX_PROFILE_PHOTOS);
  return cleanUrls.map((url, idx) => ({
    id: `photo_${idx}_${url.slice(-12)}`,
    src: url,
    alt: `${displayName} profil fotoğrafı ${idx + 1}`,
  }));
}

function resolveInitialPresetAvatarId(user: CurrentUserProfile): string | null {
  const fromField = findPresetAvatar(user.selectedAvatarId);
  if (fromField) return fromField.id;
  const uploaded = sanitizeProfilePhotoUrls(user.photos.map((p) => p.src), null, MAX_PROFILE_PHOTOS);
  if (uploaded.length > 0) return null;
  const fromPrimary = findPresetAvatar(user.photos[0]?.src);
  if (fromPrimary) return fromPrimary.id;
  return getDefaultAvatarForGender(user.gender).id;
}

export function ProfileScreen({
  user,
  accountEmail,
  blockedUsers,
  notificationPrefs,
  themePreference,
  pushSyncVersion = 0,
  hasPassword = true,
  onPasswordUpdated,
  onChangeTheme,
  onUpdateProfile,
  onUpdateCity,
  onHydrateProfile,
  onEditDirtyChange,
  onUnblockUser,
  onUpdateNotificationPrefs,
  onDeactivateAccount,
  onNotify,
  onBackToRadar,
  onLogout,
}: ProfileScreenProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editNickname, setEditNickname] = useState(user.firstName);
  const initialBirthParts = parseIsoBirthDate(user.birthDate);
  const [editBirthDay, setEditBirthDay] = useState<string>(initialBirthParts.day);
  const [editBirthMonth, setEditBirthMonth] = useState<string>(initialBirthParts.month);
  const [editBirthYear, setEditBirthYear] = useState<string>(initialBirthParts.year);
  const [editGender, setEditGender] = useState<Gender | ''>(user.gender ?? '');
  const [editOccupation, setEditOccupation] = useState(user.occupation ?? '');
  const [editIntent, setEditIntent] = useState<IntentId>(user.intent);
  const [editLiveNote, setEditLiveNote] = useState(user.liveNote);
  const [editPhotos, setEditPhotos] = useState<ManagedPhotoItem[]>(() =>
    extractValidEditablePhotos(user.photos, user.firstName)
  );
  const [editSelectedAvatarId, setEditSelectedAvatarId] = useState<string | null>(() =>
    resolveInitialPresetAvatarId(user)
  );
  const [editError, setEditError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [isEditDirty, setIsEditDirty] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const editDirtyRef = useRef(false);

  const savedBirthParts = useMemo(() => parseIsoBirthDate(user.birthDate), [user.birthDate]);
  const isBirthDateLocked = Boolean(savedBirthParts.year);
  const eligibleBirthYears = useMemo(() => getEligibleBirthYears(), []);

  const markEditDirty = useCallback(
    (dirty: boolean) => {
      editDirtyRef.current = dirty;
      setIsEditDirty(dirty);
      onEditDirtyChange?.(dirty);
    },
    [onEditDirtyChange]
  );

  useEffect(() => {
    return () => {
      onEditDirtyChange?.(false);
    };
  }, [onEditDirtyChange]);

  const [activeModal, setActiveModal] = useState<ProfileSettingsModalId>(null);

  useSwipeBack({
    enabled: settingsOpen && !editing && activeModal === null,
    historyKey: 'profile-settings',
    onSwipeBack: () => setSettingsOpen(false),
  });

  // Web Push notification subscription state
  const [pushStatus, setPushStatus] = useState<PushSubscriptionStatus>('loading');
  const [pushBusy, setPushBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void getCurrentPushState().then((nextStatus) => {
      if (active) setPushStatus(nextStatus);
    });
    return () => {
      active = false;
    };
  }, [pushSyncVersion]);

  const resolvedSupabaseUserId = toSupabaseUuid(user.id || '');

  const handleToggleWebPush = async () => {
    if (pushBusy) return;
    if (pushStatus === 'unsupported' || pushStatus === 'denied' || pushStatus === 'loading') return;

    setPushBusy(true);
    try {
      if (pushStatus === 'subscribed') {
        const res = await unsubscribeFromPushNotifications(resolvedSupabaseUserId);
        setPushStatus(res.status);
        if (res.ok) {
          onNotify('Anlık bildirimler kapatıldı.');
        } else if (res.error) {
          onNotify(res.error);
        }
      } else {
        const res = await subscribeToPushNotifications(resolvedSupabaseUserId);
        setPushStatus(res.status);
        if (res.ok) {
          onNotify('Anlık bildirimler açıldı.');
        } else if (res.error) {
          onNotify(res.error);
        }
      }
    } finally {
      setPushBusy(false);
    }
  };

  const pushMeta = getPushStatusMeta(pushStatus);

  const displayName = formatDisplayName(user.firstName);

  const userSnapshotRef = useRef(user);
  userSnapshotRef.current = user;

  // Hydrate live profile fields (avatar_url, photos, nickname, age, profession, category, bio)
  // directly from `public.profiles` so every device shows real saved Storage URLs with zero dead slots.
  const hydrateProfileFromSupabase = useCallback(
    async (options?: { populateEditForm?: boolean }) => {
      const current = userSnapshotRef.current;
      if (!current.id) return;

      const row = await fetchUserProfileFromSupabase(current.id);
      if (!row) return;

      const cleanPhotoUrls = sanitizeProfilePhotoUrls(
        row.photos,
        row.avatar_url,
        MAX_PROFILE_PHOTOS
      );
      const hydratedNickname =
        row.nickname?.trim() || row.full_name?.trim() || current.firstName;
      const hydratedGender = normalizeProfileGender(row.gender) ?? current.gender;
      const hydratedBirthDate = row.birth_date ?? current.birthDate;
      const hydratedAge =
        typeof row.age === 'number' && row.age >= 18 && row.age < 120
          ? Math.round(row.age)
          : (computeAdultAgeFromBirthDate(hydratedBirthDate) ?? current.age);
      const hydratedProfession =
        typeof row.profession === 'string'
          ? row.profession.trim() || undefined
          : current.occupation;
      const hydratedCity =
        row.city !== undefined
          ? (normalizeTurkishCityName(row.city) ?? null)
          : (current.city ?? null);
      const hydratedDistrict =
        typeof row.district === 'string'
          ? row.district.trim() || null
          : (current.district ?? null);
      const hydratedIntent = normalizeProfileIntent(row.category) ?? current.intent;
      const hydratedBio =
        row.bio?.trim() || row.status_note?.trim() || current.liveNote;

      const defaultAvatar = getDefaultAvatarForGender(hydratedGender);
      const explicitPresetAvatar =
        findPresetAvatar(row.avatar_id) ?? findPresetAvatar(row.avatar_url);
      const effectivePresetAvatar =
        explicitPresetAvatar ??
        (cleanPhotoUrls.length === 0
          ? findPresetAvatar(current.selectedAvatarId) ??
            findPresetAvatar(current.photos[0]?.src) ??
            defaultAvatar
          : null);

      const displayPhotos =
        cleanPhotoUrls.length > 0
          ? cleanPhotoUrls.map((url, idx) => ({
              id: idx === 0 ? 'primary_avatar' : `user_photo_${idx}`,
              src: url,
              alt: `${hydratedNickname} profil fotoğrafı ${idx + 1}`,
              objectPosition: 'center 20%',
            }))
          : [
              {
                id: 'primary_avatar',
                src: (effectivePresetAvatar ?? defaultAvatar).src,
                alt: `${hydratedNickname} profil görseli`,
                objectPosition: 'center 20%',
              },
            ];

      onHydrateProfile?.({
        username: row.username ?? current.username ?? null,
        firstName: hydratedNickname,
        age: hydratedAge,
        birthDate: hydratedBirthDate,
        gender: hydratedGender,
        occupation: hydratedProfession,
        city: hydratedCity,
        district: hydratedDistrict,
        intent: hydratedIntent,
        liveNote: hydratedBio,
        selectedAvatarId: effectivePresetAvatar?.id ?? null,
        photos: displayPhotos,
      });

      if (options?.populateEditForm && !editDirtyRef.current) {
        const hydratedParts = parseIsoBirthDate(hydratedBirthDate);
        setEditNickname(hydratedNickname);
        setEditBirthDay(hydratedParts.day);
        setEditBirthMonth(hydratedParts.month);
        setEditBirthYear(hydratedParts.year);
        setEditGender(hydratedGender ?? '');
        setEditOccupation(hydratedProfession ?? '');
        setEditIntent(hydratedIntent);
        setEditLiveNote(hydratedBio);
        setEditPhotos(
          cleanPhotoUrls.map((url, idx) => ({
            id: `photo_${idx}_${url.slice(-12)}`,
            src: url,
            alt: `${hydratedNickname} profil fotoğrafı ${idx + 1}`,
          }))
        );
        setEditSelectedAvatarId(effectivePresetAvatar ? effectivePresetAvatar.id : null);
      }
    },
    [onHydrateProfile]
  );

  useEffect(() => {
    void hydrateProfileFromSupabase({ populateEditForm: false });
  }, [user.id, hydrateProfileFromSupabase]);

  const openEdit = () => {
    const parsedBirth = parseIsoBirthDate(user.birthDate);
    markEditDirty(false);
    setDiscardConfirmOpen(false);
    setEditNickname(user.firstName);
    setEditBirthDay(parsedBirth.day);
    setEditBirthMonth(parsedBirth.month);
    setEditBirthYear(parsedBirth.year);
    setEditGender(user.gender ?? '');
    setEditOccupation(user.occupation ?? '');
    setEditIntent(user.intent);
    setEditLiveNote(user.liveNote);
    setEditPhotos(extractValidEditablePhotos(user.photos, user.firstName));
    setEditSelectedAvatarId(resolveInitialPresetAvatarId(user));
    setEditError(null);
    setEditing(true);
    void hydrateProfileFromSupabase({ populateEditForm: true });
  };

  const handleRequestExitEdit = useCallback(() => {
    if (isEditDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    markEditDirty(false);
    setEditing(false);
  }, [isEditDirty, markEditDirty]);

  useSwipeBack({
    enabled: editing && !discardConfirmOpen,
    historyKey: 'profile-edit',
    onSwipeBack: handleRequestExitEdit,
  });

  const handleConfirmDiscardEdit = () => {
    setDiscardConfirmOpen(false);
    markEditDirty(false);
    setEditing(false);
  };

  // Draft-only handlers — zero network calls until "Değişiklikleri Kaydet"
  const handleEditPhotosChange = (nextPhotos: ManagedPhotoItem[]) => {
    markEditDirty(true);
    const trimmedPhotos = nextPhotos.slice(0, MAX_PROFILE_PHOTOS);
    const fallbackPresetId =
      trimmedPhotos.length === 0
        ? (findPresetAvatar(editSelectedAvatarId)?.id ??
          getDefaultAvatarForGender(editGender || user.gender).id)
        : null;

    setEditPhotos(trimmedPhotos);
    setEditSelectedAvatarId(fallbackPresetId);
    setEditError(null);
  };

  const handleSelectEditGender = (nextGender: Gender) => {
    markEditDirty(true);
    setEditGender(nextGender);
    setEditError(null);
  };

  const handleSelectEditIntent = (nextIntent: IntentId) => {
    markEditDirty(true);
    setEditIntent(nextIntent);
    setEditError(null);
  };

  const handleSelectAbstractAvatar = (avatar: AbstractAvatarOption) => {
    markEditDirty(true);
    setEditError(null);
    setEditSelectedAvatarId(avatar.id);
    onNotify(`${avatar.label} avatarı seçildi. Kaydetmek için Değişiklikleri Kaydet'e dokun.`);
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (savingProfile) return;

    const nameCheck = validateFullName(editNickname);
    if (!nameCheck.valid) {
      setEditError(nameCheck.error ?? 'Ad Soyad en az 2 karakter olmalıdır.');
      return;
    }

    const nameSafety = validateUserTextSafety(editNickname);
    if (!nameSafety.ok) {
      setEditError(nameSafety.error ?? 'Uygunsuz ifade tespit edildi.');
      return;
    }

    let parsedAge: number | undefined = user.age;
    let nextBirthDate: string | undefined = user.birthDate;

    if (isBirthDateLocked) {
      const lockedAge = computeAdultAgeFromBirthDate(user.birthDate);
      if (lockedAge !== null) {
        parsedAge = lockedAge;
      }
    } else {
      const birthEval = evaluateBirthDateSelection({
        year: editBirthYear,
        month: editBirthMonth,
        day: editBirthDay,
      });

      if (birthEval.status === 'incomplete') {
        setEditError('Lütfen gün, ay ve yıl alanlarının tamamını seç.');
        return;
      }
      if (birthEval.status === 'invalid') {
        setEditError('Geçerli bir doğum tarihi seçmelisin.');
        return;
      }
      if (birthEval.status === 'underage') {
        setEditError('Karşılaş yalnızca 18 yaş ve üzeri kullanıcılar içindir.');
        return;
      }
      if (birthEval.status === 'valid') {
        nextBirthDate = birthEval.iso;
        parsedAge = birthEval.age;
      }
    }

    const profCheck = validateProfession(editOccupation);
    if (!profCheck.valid) {
      setEditError(profCheck.error ?? 'Geçerli bir meslek giriniz.');
      return;
    }

    if (editOccupation.trim()) {
      const profSafety = validateUserTextSafety(editOccupation);
      if (!profSafety.ok) {
        setEditError(profSafety.error ?? 'Uygunsuz ifade tespit edildi.');
        return;
      }
    }

    const trimmedNote = editLiveNote.trim();
    if (trimmedNote.length < 4) {
      setEditError('Anlık not en az 4 karakter olmalıdır.');
      return;
    }

    const noteSafety = validateUserTextSafety(trimmedNote);
    if (!noteSafety.ok) {
      setEditError(noteSafety.error ?? 'Uygunsuz ifade tespit edildi.');
      return;
    }

    const noteModeration = checkProfanityOrAbuse(trimmedNote);
    if (noteModeration.blocked) {
      setEditError(noteModeration.error ?? 'Uygunsuz ifade tespit edildi.');
      return;
    }

    setEditError(null);
    setSavingProfile(true);
    try {
      // Upload any newly staged local photo blobs atomically on Save
      const finalUploadedUrls: string[] = [];
      for (let idx = 0; idx < editPhotos.length; idx++) {
        const item = editPhotos[idx];
        if (item.blob) {
          const uploadRes = await uploadCompressedPhotoBlobWithResult(
            resolvedSupabaseUserId,
            item.blob,
            'avatars'
          );
          if (!uploadRes.ok || !uploadRes.publicUrl) {
            setEditError(uploadRes.error ?? 'Fotoğraf yüklenemedi. Lütfen tekrar dene.');
            return;
          }
          finalUploadedUrls.push(uploadRes.publicUrl);
        } else if (isValidPersistablePhotoUrl(item.src)) {
          finalUploadedUrls.push(item.src.trim());
        }
      }

      const resolvedGender: Gender | undefined = editGender || user.gender;
      const explicitPresetAvatar = findPresetAvatar(editSelectedAvatarId);
      const fallbackPresetAvatar = getDefaultAvatarForGender(resolvedGender);
      const cleanUrls = sanitizeProfilePhotoUrls(finalUploadedUrls, null, MAX_PROFILE_PHOTOS);
      const resolvedSelectedAvatarId = explicitPresetAvatar
        ? explicitPresetAvatar.id
        : cleanUrls.length > 0
          ? null
          : fallbackPresetAvatar.id;

      const normalizedPhotos =
        cleanUrls.length > 0
          ? cleanUrls.map((url, idx) => ({
              id: idx === 0 ? 'primary_avatar' : `photo_${Date.now()}_${idx}`,
              src: url,
              alt: `${editNickname.trim()} profil fotoğrafı ${idx + 1}`,
              objectPosition: 'center 20%',
            }))
          : [
              {
                id: 'primary_avatar',
                src: (explicitPresetAvatar ?? fallbackPresetAvatar).src,
                alt: `${editNickname.trim()} profil görseli`,
                objectPosition: 'center 20%',
              },
            ];

      const result = await onUpdateProfile({
        firstName: editNickname.trim(),
        lastInitial: '',
        age: parsedAge,
        ...(!isBirthDateLocked && nextBirthDate ? { birthDate: nextBirthDate } : {}),
        gender: resolvedGender,
        occupation: editOccupation.trim() || undefined,
        intent: editIntent,
        liveNote: trimmedNote,
        selectedAvatarId: resolvedSelectedAvatarId,
        photos: normalizedPhotos,
      });

      if (result && result.ok === false) {
        const rawErr = result.error?.trim();
        setEditError(
          rawErr
            ? rawErr.startsWith('Değişiklikler kaydedilemedi:')
              ? rawErr
              : `Değişiklikler kaydedilemedi: ${rawErr}`
            : 'Değişiklikler kaydedilemedi. Lütfen tekrar dene.'
        );
        return;
      }

      markEditDirty(false);
      setEditing(false);
    } finally {
      setSavingProfile(false);
    }
  };

  // Profile Edit View (NO Age Input, Nickname-Only + Compressed Photo Upload or 6 Abstract Avatars)
  if (editing) {
    const resolvedAutoCity = normalizeTurkishCityName(user.city);
    const resolvedAutoDistrict = user.district?.trim() || null;
    return (
      <div
        className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913]"
      >
        <header className="ios-safe-top-header px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0d17] shadow-none flex items-center justify-between shrink-0">
          <button
            type="button"
            data-testid="edit-profile-back-btn"
            onClick={handleRequestExitEdit}
            className="inline-flex items-center gap-1 min-h-[44px] px-2 -ml-2 text-sm font-medium text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC] cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" strokeWidth={2} />
            <span>Geri</span>
          </button>
          <h1 className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">Profili Düzenle</h1>
          <div className="w-14" aria-hidden="true" />
        </header>

        <form
          onSubmit={handleSaveProfile}
          className="flex-1 w-full max-w-full overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-5 pb-8 space-y-4"
        >
          {/* Active Profile Visual Preview + Up to 3 Profile Photos + Preset Avatar Picker */}
          <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-3.5 shadow-none">
            {(() => {
              const activePreset = findPresetAvatar(editSelectedAvatarId);
              const primaryUploadedSrc = editPhotos[0]
                ? (resolveAvatarUrl(editPhotos[0].src) ?? editPhotos[0].src)
                : null;
              const activePreviewSrc =
                activePreset?.src ??
                primaryUploadedSrc ??
                getDefaultAvatarForGender(editGender || user.gender).src;
              const isPresetActive = Boolean(activePreset) || !primaryUploadedSrc;

              return (
                <div
                  data-testid="edit-active-avatar-preview"
                  className="flex items-center gap-3 pb-3 border-b border-slate-200/70 dark:border-white/[0.06]"
                >
                  <div className="w-14 h-14 rounded-full p-[2px] border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-[#070913] shrink-0 overflow-hidden shadow-none">
                    <SafePortrait
                      src={activePreviewSrc}
                      fallbackSrc={getDefaultAvatarForGender(editGender || user.gender).src}
                      alt={editNickname || 'Aktif profil görseli'}
                      initials={(editNickname || 'K').slice(0, 1)}
                      className="w-full h-full rounded-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                        Aktif Profil Görselin
                      </span>
                      <span
                        data-testid="active-avatar-badge"
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 shadow-none ${
                          isPresetActive
                            ? 'border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-white'
                            : 'border bg-cyan-50 border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/14 dark:border-[#00E5FF]/35 dark:text-[#00E5FF]'
                        }`}
                      >
                        {isPresetActive ? 'Ana Avatar' : 'Ana Fotoğraf'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-snug">
                      {activePreset
                        ? `${activePreset.label} avatarı Radar ve Profil kartında gösteriliyor.`
                        : primaryUploadedSrc
                          ? 'İlk yüklediğin fotoğraf profil kapağın olarak kullanılıyor.'
                          : 'Aşağıdan fotoğraf yükleyebilir veya bir avatar seçebilirsin.'}
                    </p>
                  </div>
                </div>
              );
            })()}

            <ProfilePhotoUploader
              photos={editPhotos}
              onChange={handleEditPhotosChange}
              presetAvatarActive={Boolean(findPresetAvatar(editSelectedAvatarId))}
              label="Profil Fotoğrafları (En fazla 3)"
              helperText="Fotoğraflar cihazında sıkıştırılır ve 'Değişiklikleri Kaydet' dediğinde hesabına yüklenir."
            />

            <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
              <span className="block text-[11px] font-semibold text-slate-600 dark:text-[#CBD5E1] mb-2">
                Veya Avatar Kullan
              </span>
              <div className="grid grid-cols-6 gap-2" data-testid="avatar-picker-grid">
                {ABSTRACT_AVATARS.map((avatar) => {
                  const selected = editSelectedAvatarId === avatar.id;
                  return (
                    <button
                      key={avatar.id}
                      type="button"
                      data-testid={`avatar-option-${avatar.id}`}
                      data-selected={selected ? 'true' : 'false'}
                      aria-pressed={selected}
                      onClick={() => handleSelectAbstractAvatar(avatar)}
                      aria-label={`${avatar.label} avatarını seç`}
                      className={`aspect-square rounded-xl overflow-hidden transition-colors cursor-pointer shadow-none ${
                        selected
                          ? 'border-2 border-[#8B5CF6] dark:border-[#A78BFA] p-[1.5px] bg-[#8B5CF6]/15'
                          : 'border border-slate-200 dark:border-white/15 hover:border-slate-400 dark:hover:border-white/35'
                      }`}
                    >
                      <img
                        src={avatar.src}
                        alt={avatar.label}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover rounded-[9px]"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Ad Soyad — Full Clean Row Width */}
          <div>
            <label htmlFor="edit-nickname" className="block text-xs font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5">
              Ad Soyad
            </label>
            <input
              id="edit-nickname"
              data-testid="edit-nickname-input"
              type="text"
              maxLength={50}
              value={editNickname}
              onChange={(e) => {
                markEditDirty(true);
                setEditNickname(e.target.value);
                setEditError(null);
              }}
              className="w-full max-w-full min-w-0 box-border min-h-[46px] rounded-xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/10 px-3.5 text-base text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF]"
            />
          </div>

          {/* Yaş — Day / Month / Year Selector (18+ Validated, Locked Once Saved) */}
          {(() => {
            const activeYear = isBirthDateLocked ? savedBirthParts.year : editBirthYear;
            const activeMonth = isBirthDateLocked ? savedBirthParts.month : editBirthMonth;
            const activeDay = isBirthDateLocked ? savedBirthParts.day : editBirthDay;
            const maxDays = getDaysInMonth(activeYear || null, activeMonth || null);
            const dayOptions = Array.from({ length: maxDays }, (_, idx) =>
              String(idx + 1).padStart(2, '0')
            );
            const birthEval = evaluateBirthDateSelection({
              year: activeYear,
              month: activeMonth,
              day: activeDay,
            });
            const calculatedAgeLabel =
              birthEval.status === 'valid'
                ? `${birthEval.age} yaşında`
                : !activeYear && !activeMonth && !activeDay && typeof user.age === 'number' && user.age >= 18
                  ? `${user.age} yaşında`
                  : null;
            const selectBaseClass = `w-full max-w-full min-w-0 block box-border appearance-none h-[46px] min-h-[46px] rounded-xl border pl-2.5 pr-6 text-base font-medium focus:outline-none transition-colors dark:[color-scheme:dark] ${
              isBirthDateLocked
                ? 'bg-slate-100/90 dark:bg-[#101426]/65 border-slate-200/80 dark:border-white/[0.08] text-slate-500 dark:text-[#94A3B8] cursor-not-allowed'
                : birthEval.status === 'underage'
                  ? 'bg-white dark:bg-[#101426] border-red-400 dark:border-red-500/70 text-slate-900 dark:text-[#F8FAFC] focus:border-red-500 cursor-pointer'
                  : 'bg-white dark:bg-[#101426] border-slate-200 dark:border-white/10 text-slate-900 dark:text-[#F8FAFC] focus:border-cyan-500 dark:focus:border-[#00E5FF] cursor-pointer'
            }`;

            return (
              <div data-testid="edit-age-date-section" className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 dark:text-[#94A3B8]">
                    Yaş
                  </span>
                  {calculatedAgeLabel && (
                    <span
                      data-testid="edit-calculated-age-badge"
                      className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/30 text-cyan-700 dark:text-[#00E5FF] tabular-nums"
                    >
                      {calculatedAgeLabel}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-[0.82fr_1.3fr_0.98fr] gap-2">
                  {/* Gün */}
                  <div className="relative min-w-0 overflow-hidden rounded-xl">
                    <select
                      id="edit-birth-day"
                      data-testid="edit-birth-day-select"
                      aria-label="Doğum günü"
                      disabled={isBirthDateLocked}
                      value={activeDay}
                      onChange={(e) => {
                        if (isBirthDateLocked) return;
                        markEditDirty(true);
                        setEditBirthDay(e.target.value);
                        setEditError(null);
                      }}
                      className={`${selectBaseClass} ${
                        !activeDay && !isBirthDateLocked ? '!text-slate-400 dark:!text-[#94A3B8]/55' : ''
                      }`}
                    >
                      <option value="">Gün</option>
                      {dayOptions.map((d) => (
                        <option key={d} value={d}>
                          {Number(d)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="w-3.5 h-3.5 text-slate-400 dark:text-[#94A3B8] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </div>

                  {/* Ay */}
                  <div className="relative min-w-0 overflow-hidden rounded-xl">
                    <select
                      id="edit-birth-month"
                      data-testid="edit-birth-month-select"
                      aria-label="Doğum ayı"
                      disabled={isBirthDateLocked}
                      value={activeMonth}
                      onChange={(e) => {
                        if (isBirthDateLocked) return;
                        const nextMonth = e.target.value;
                        markEditDirty(true);
                        setEditBirthMonth(nextMonth);
                        setEditBirthDay((prevDay) =>
                          clampDayForMonthYear(prevDay, nextMonth, editBirthYear)
                        );
                        setEditError(null);
                      }}
                      className={`${selectBaseClass} ${
                        !activeMonth && !isBirthDateLocked ? '!text-slate-400 dark:!text-[#94A3B8]/55' : ''
                      }`}
                    >
                      <option value="">Ay</option>
                      {TURKISH_MONTHS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="w-3.5 h-3.5 text-slate-400 dark:text-[#94A3B8] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </div>

                  {/* Yıl */}
                  <div className="relative min-w-0 overflow-hidden rounded-xl">
                    <select
                      id="edit-birth-year"
                      data-testid="edit-birth-year-select"
                      aria-label="Doğum yılı"
                      disabled={isBirthDateLocked}
                      value={activeYear}
                      onChange={(e) => {
                        if (isBirthDateLocked) return;
                        const nextYear = e.target.value;
                        markEditDirty(true);
                        setEditBirthYear(nextYear);
                        setEditBirthDay((prevDay) =>
                          clampDayForMonthYear(prevDay, editBirthMonth, nextYear)
                        );
                        setEditError(null);
                      }}
                      className={`${selectBaseClass} tabular-nums ${
                        !activeYear && !isBirthDateLocked ? '!text-slate-400 dark:!text-[#94A3B8]/55' : ''
                      }`}
                    >
                      <option value="">Yıl</option>
                      {eligibleBirthYears.map((y) => (
                        <option key={y} value={String(y)}>
                          {y}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="w-3.5 h-3.5 text-slate-400 dark:text-[#94A3B8] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </div>
                </div>

                {isBirthDateLocked ? (
                  <p
                    data-testid="edit-birthdate-locked-caption"
                    className="text-[11px] text-slate-500 dark:text-[#94A3B8]"
                  >
                    Doğum tarihin kaydedildi.
                  </p>
                ) : birthEval.status === 'underage' ? (
                  <p
                    role="alert"
                    data-testid="edit-birthdate-underage-warning"
                    className="text-[11px] font-medium text-red-600 dark:text-[#FCA5A5]"
                  >
                    Karşılaş yalnızca 18 yaş ve üzeri kullanıcılar içindir.
                  </p>
                ) : null}
              </div>
            );
          })()}

          {/* Compact Gender Dropdown (matches Sign Up selector) */}
          <div>
            <label
              htmlFor="edit-gender"
              className="block text-xs font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5"
            >
              Cinsiyet
            </label>
            <div className="relative w-full min-w-0 overflow-hidden rounded-xl">
              <select
                id="edit-gender"
                data-testid="edit-gender-select"
                aria-label="Cinsiyet"
                value={editGender}
                onChange={(e) => {
                  const val = e.target.value as Gender | '';
                  if (val) {
                    handleSelectEditGender(val);
                  }
                }}
                className={`w-full max-w-full min-w-0 block box-border appearance-none h-[46px] min-h-[46px] rounded-xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/10 pl-3.5 pr-10 text-base focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] transition-colors cursor-pointer dark:[color-scheme:dark] ${
                  editGender
                    ? 'text-slate-900 dark:text-[#F8FAFC]'
                    : 'text-slate-400 dark:text-[#94A3B8]/55'
                }`}
              >
                {!editGender && (
                  <option value="" disabled>
                    Cinsiyet seçin
                  </option>
                )}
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
          </div>

          {/* Profession (Optional) */}
          <div>
            <label htmlFor="edit-occupation" className="block text-xs text-slate-600 dark:text-[#94A3B8] mb-1.5">
              Meslek (İsteğe bağlı)
            </label>
            <input
              id="edit-occupation"
              data-testid="edit-occupation-input"
              type="text"
              maxLength={40}
              value={editOccupation}
              onChange={(e) => {
                markEditDirty(true);
                setEditOccupation(e.target.value.slice(0, 40));
                setEditError(null);
              }}
              placeholder="Mesleğiniz"
              className="w-full max-w-full min-w-0 box-border min-h-[46px] rounded-xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/10 px-3.5 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/50 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF]"
            />
          </div>

          {/* Auto-detected City / District (Read-only — synced exclusively via GPS RPC) */}
          <div>
            <span className="block text-xs text-slate-600 dark:text-[#94A3B8] mb-1.5">
              Konum
            </span>
            <div
              data-testid="edit-auto-location-readonly"
              className="w-full min-h-[46px] rounded-xl bg-slate-100/90 dark:bg-[#101426]/80 border border-slate-200/80 dark:border-white/10 px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-[#CBD5E1]"
            >
              <MapPin className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
              <span className="truncate">
                {resolvedAutoCity
                  ? `Otomatik konum: ${resolvedAutoCity}${resolvedAutoDistrict ? ` / ${resolvedAutoDistrict}` : ''}`
                  : 'Konum izniyle otomatik belirlenir'}
              </span>
            </div>
          </div>

          {/* Strictly 4 Neutral Categories */}
          <div>
            <span className="block text-xs text-slate-600 dark:text-[#94A3B8] mb-2">Aktivite Kategorin</span>
            <div className="grid grid-cols-2 gap-2">
              {INTENT_OPTIONS.map((option) => {
                const selected = editIntent === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    data-testid={`edit-intent-${option.id}`}
                    aria-pressed={selected}
                    onClick={() => handleSelectEditIntent(option.id)}
                    className={`min-h-[48px] px-3 rounded-xl border text-left flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer shadow-none ${
                      selected
                        ? 'bg-neon-gradient-subtle border-cyan-500/60 dark:border-[#00E5FF]/60 text-slate-900 dark:text-[#F8FAFC]'
                        : 'bg-white dark:bg-[#101426] border-slate-200/80 dark:border-white/[0.08] text-slate-600 dark:text-[#94A3B8]'
                    }`}
                  >
                    <IntentIcon intent={option.id} className="w-4 h-4 shrink-0" />
                    <span className="truncate">{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Short Status Note */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="edit-live-note" className="text-xs text-slate-600 dark:text-[#94A3B8]">
                Anlık not
              </label>
              <span className="text-xs text-slate-500 dark:text-[#94A3B8] tabular-nums">{editLiveNote.length}/90</span>
            </div>
            <input
              id="edit-live-note"
              type="text"
              value={editLiveNote}
              onChange={(e) => {
                markEditDirty(true);
                setEditLiveNote(e.target.value.slice(0, 90));
                setEditError(null);
              }}
              className="w-full max-w-full min-w-0 box-border min-h-[46px] rounded-xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/10 px-3.5 text-base text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF]"
            />
          </div>

          {editError && (
            <p role="alert" className="text-xs text-red-600 dark:text-[#FCA5A5] font-medium">
              {editError}
            </p>
          )}

          <button
            type="submit"
            disabled={savingProfile}
            data-testid="edit-profile-save-btn"
            className="w-full min-h-[48px] rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-white font-semibold text-sm transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {savingProfile ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
          </button>
        </form>

        {/* Unsaved Changes Confirmation Modal */}
        {discardConfirmOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-discard-title"
            data-testid="profile-discard-modal"
            className="absolute inset-0 z-[95] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
          >
            <div className="w-full max-w-[380px] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 p-5 space-y-4 animate-toast-enter">
              <h2
                id="profile-discard-title"
                className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] leading-snug"
              >
                Kaydedilmemiş değişiklikler var. Çıkmak istediğine emin misin?
              </h2>
              <p className="text-xs text-slate-600 dark:text-[#94A3B8] leading-relaxed">
                Çıkarsan bu ekranda yaptığın fotoğraf ve profil düzenlemeleri kaydedilmez.
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="profile-discard-stay-btn"
                  onClick={() => setDiscardConfirmOpen(false)}
                  className="min-h-[44px] rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-xs font-bold text-white cursor-pointer"
                >
                  Düzenlemeye Devam Et
                </button>
                <button
                  type="button"
                  data-testid="profile-discard-exit-btn"
                  onClick={handleConfirmDiscardEdit}
                  className="min-h-[44px] rounded-2xl bg-slate-100 dark:bg-white/[0.08] border border-slate-200 dark:border-white/10 text-xs font-semibold text-red-600 dark:text-[#FCA5A5] cursor-pointer"
                >
                  Çık
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const resolvedDisplayAge =
    computeAdultAgeFromBirthDate(user.birthDate) ??
    (typeof user.age === 'number' && user.age >= 18 && user.age < 120 ? Math.round(user.age) : null);
  const profileGenderMeta = resolveRadarGenderBadgeMeta(user.gender);
  const resolvedProfileCity = normalizeTurkishCityName(user.city);
  const resolvedProfileDistrict = user.district?.trim() || null;
  const resolvedProfileLocation = resolvedProfileCity
    ? `${resolvedProfileCity}${resolvedProfileDistrict ? ` / ${resolvedProfileDistrict}` : ''}`
    : resolvedProfileDistrict;

  if (settingsOpen) {
    return (
      <div
        data-testid="profile-settings-view"
        className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913] overflow-hidden"
      >
        <header
          data-testid="settings-header"
          className="ios-safe-top-header pt-[calc(env(safe-area-inset-top)+12px)] pb-3 px-4 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0d17] shadow-none flex items-center justify-between shrink-0"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              data-testid="settings-back-button"
              onClick={() => setSettingsOpen(false)}
              aria-label="Profile dön"
              className="min-h-[40px] min-w-[40px] -ml-2.5 rounded-xl flex items-center justify-center text-slate-600 dark:text-[#CBD5E1] hover:text-slate-900 dark:hover:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0 active:scale-95"
            >
              <ChevronLeft className="w-5 h-5" strokeWidth={2.2} />
            </button>
            <h1 className="text-[19px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC] truncate">
              Ayarlar
            </h1>
          </div>
        </header>

        <main
          data-testid="settings-scroll-container"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-4 pb-8 space-y-6"
        >
          {/* SECTION 1: Hesap ve Güvenlik */}
          <section aria-label="Hesap ve Güvenlik" data-testid="profile-section-account">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] mb-2.5 px-1">
              Hesap ve Güvenlik
            </h2>

            <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-200/75 dark:divide-white/[0.08] overflow-hidden">
              <button
                type="button"
                data-testid="profile-password-row"
                onClick={() => setActiveModal('password')}
                className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-violet-50 dark:bg-[#8B5CF6]/14 border border-violet-200 dark:border-[#8B5CF6]/30 flex items-center justify-center shrink-0">
                    <KeyRound className="w-4 h-4 text-violet-600 dark:text-[#A78BFA]" strokeWidth={2} />
                  </div>
                  <span className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                    {hasPassword ? 'Şifre Değiştir' : 'Şifre Oluştur'}
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
              </button>

              <button
                type="button"
                data-testid="profile-blocked-users-row"
                onClick={() => setActiveModal('blocked')}
                className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 flex items-center justify-center shrink-0">
                    <UserX className="w-4 h-4 text-slate-600 dark:text-slate-300" strokeWidth={2} />
                  </div>
                  <span className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                    Engellenen Kullanıcılar
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {blockedUsers.length > 0 && (
                    <span className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8] tabular-nums">
                      {blockedUsers.length}
                    </span>
                  )}
                  <ChevronRight className="w-4 h-4 text-slate-400 dark:text-[#94A3B8]" strokeWidth={2} />
                </div>
              </button>

              <button
                type="button"
                data-testid="profile-delete-row"
                onClick={() => setActiveModal('delete')}
                className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-red-50/70 dark:hover:bg-[#EF4444]/[0.06] transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/30 flex items-center justify-center shrink-0">
                    <Trash2 className="w-4 h-4 text-red-600 dark:text-[#EF4444]" strokeWidth={2} />
                  </div>
                  <span className="text-sm font-semibold text-red-600 dark:text-[#FCA5A5]">
                    Hesabı Dondur / Kalıcı Sil
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-red-400 dark:text-[#FCA5A5]/70 shrink-0" strokeWidth={2} />
              </button>

              <button
                type="button"
                data-testid="profile-logout-btn"
                onClick={onLogout}
                className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 flex items-center justify-center shrink-0">
                    <LogOut className="w-4 h-4 text-slate-600 dark:text-slate-300" strokeWidth={2} />
                  </div>
                  <span className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">Çıkış Yap</span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
              </button>
            </div>
          </section>

          {/* SECTION 2: Görünüm (Aydınlık / Karanlık / Sistem) */}
          <section aria-label="Görünüm" data-testid="profile-section-appearance">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] mb-2.5 px-1">
              Görünüm
            </h2>

            <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] px-4 py-3.5 space-y-3 overflow-hidden">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-violet-50 dark:bg-[#8B5CF6]/14 border border-violet-200 dark:border-[#8B5CF6]/30 flex items-center justify-center shrink-0">
                    <Palette className="w-4 h-4 text-violet-600 dark:text-[#A78BFA]" strokeWidth={2} />
                  </div>
                  <span className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">Tema</span>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
                  {THEME_OPTIONS.find((t) => t.id === themePreference)?.label ?? 'Karanlık'}
                </span>
              </div>

              <div
                role="radiogroup"
                aria-label="Uygulama teması"
                data-testid="theme-selector-options"
                className="grid grid-cols-3 gap-1.5 p-1.5 rounded-xl bg-slate-100 dark:bg-[#070913]/85 border border-slate-200/80 dark:border-white/[0.07]"
              >
                {THEME_OPTIONS.map(({ id, label, Icon }) => {
                  const active = themePreference === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-testid={`theme-option-${id}`}
                      onClick={() => onChangeTheme(id)}
                      className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-none ${
                        active
                          ? 'border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-white'
                          : 'border border-transparent text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC] hover:bg-white/70 dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={2.1} />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* SECTION 3: Bildirimler (Consolidated Web Push + Notification Preferences) */}
          <section aria-label="Bildirimler" data-testid="profile-section-web-push">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] mb-2.5 px-1">
              Bildirimler
            </h2>

            <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-200/75 dark:divide-white/[0.08] overflow-hidden">
              <div className="px-4 py-3.5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 shadow-none flex items-center justify-center shrink-0">
                      <BellRing className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                          Anlık Bildirimler
                        </span>
                        <span
                          data-testid="web-push-status-label"
                          className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full border shadow-none ${
                            pushStatus === 'subscribed'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-[#10B981]/14 dark:border-[#10B981]/35 dark:text-[#34D399]'
                              : pushStatus === 'denied'
                                ? 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-[#F59E0B]/14 dark:border-[#F59E0B]/35 dark:text-[#FBBF24]'
                                : 'bg-slate-100 border-slate-200 text-slate-600 dark:bg-white/[0.06] dark:border-white/10 dark:text-[#94A3B8]'
                          }`}
                        >
                          {pushBusy ? 'İşleniyor...' : pushMeta.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-snug mt-0.5">
                        {pushMeta.description}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    data-testid="web-push-toggle"
                    aria-checked={pushMeta.checked}
                    aria-label="Anlık Bildirimler"
                    disabled={!pushMeta.canToggle || pushBusy}
                    onClick={() => void handleToggleWebPush()}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 shadow-none border-0 overflow-hidden ${
                      !pushMeta.canToggle || pushBusy
                        ? 'bg-slate-200 dark:bg-white/10 opacity-55 cursor-not-allowed'
                        : pushMeta.checked
                          ? 'bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border cursor-pointer'
                          : 'bg-slate-300 dark:bg-white/15 cursor-pointer'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white border border-slate-200/80 dark:border-transparent shadow-none transition-transform ${
                        pushMeta.checked ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {pushMeta.hint && (
                  <div
                    data-testid="web-push-hint"
                    className="rounded-xl bg-amber-50/90 dark:bg-[#F59E0B]/10 border border-amber-200/80 dark:border-[#F59E0B]/30 px-3 py-2 flex items-start gap-2"
                  >
                    <AlertCircle
                      className="w-3.5 h-3.5 text-amber-600 dark:text-[#FBBF24] shrink-0 mt-0.5"
                      strokeWidth={2.1}
                    />
                    <p className="text-[11px] text-amber-900 dark:text-[#FDE68A] leading-snug">
                      {pushMeta.hint}
                    </p>
                  </div>
                )}
              </div>

              <button
                type="button"
                data-testid="profile-notifications-row"
                onClick={() => setActiveModal('notifications')}
                className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-pink-50 dark:bg-[#EC4899]/14 border border-pink-200 dark:border-[#EC4899]/30 flex items-center justify-center shrink-0">
                    <Bell className="w-4 h-4 text-pink-600 dark:text-[#EC4899]" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                      Bildirim Ayarları
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
                      Karşılaşmalar ve anlık mesaj bildirimleri
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
              </button>
            </div>
          </section>

          {/* SECTION 4: Destek ve Gizlilik */}
          <section aria-label="Destek ve Gizlilik" data-testid="profile-section-privacy">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] mb-2.5 px-1">
              Destek ve Gizlilik
            </h2>

            <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-200/75 dark:divide-white/[0.08] overflow-hidden">
              <button
                type="button"
                data-testid="profile-legal-hub-row"
                onClick={() => setActiveModal('privacy')}
                className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-[#10B981]/14 border border-emerald-200 dark:border-[#10B981]/30 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4 text-emerald-600 dark:text-[#10B981]" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                      Gizlilik ve Şartlar
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
                      KVKK, kullanım koşulları ve künye
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
              </button>

              <button
                type="button"
                data-testid="profile-help-row"
                onClick={() => setActiveModal('help')}
                className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
                    <HelpCircle className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                      Yardım ve Destek
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
                      Sorun bildir, geri bildirim gönder veya güvenlik talebi oluştur
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
              </button>
            </div>
          </section>

          {/* Subtle Muted Version Footer */}
          <footer
            data-testid="profile-app-version"
            className="pt-2 pb-4 text-center text-[11px] font-medium text-slate-400 dark:text-[#64748B] select-none"
          >
            Karşılaş • Sürüm {APP_VERSION}
          </footer>
        </main>

        <ProfileSettingsModals
          activeModal={activeModal}
          user={user}
          displayName={displayName}
          accountEmail={accountEmail}
          blockedUsers={blockedUsers}
          notificationPrefs={notificationPrefs}
          onClose={() => setActiveModal(null)}
          onUnblockUser={onUnblockUser}
          onUpdateNotificationPrefs={onUpdateNotificationPrefs}
          onOpenEditProfile={openEdit}
          onUpdateCity={onUpdateCity}
          hasPassword={hasPassword}
          onPasswordUpdated={onPasswordUpdated}
          onDeactivateAccount={onDeactivateAccount}
          onNotify={onNotify}
        />
      </div>
    );
  }

  return (
    <div className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913] overflow-hidden">
      {/* Clean Minimal Header: < Back + "Profil" on left, Settings Gear on top-right */}
      <header
        data-testid="profile-header"
        className="ios-safe-top-header pt-[calc(env(safe-area-inset-top)+12px)] pb-3 px-4 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0d17] shadow-none flex items-center justify-between shrink-0"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            data-testid="profile-back-button"
            onClick={onBackToRadar}
            aria-label="Radara dön"
            className="min-h-[40px] min-w-[40px] -ml-2.5 rounded-xl flex items-center justify-center text-slate-600 dark:text-[#CBD5E1] hover:text-slate-900 dark:hover:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0 active:scale-95"
          >
            <ChevronLeft className="w-5 h-5" strokeWidth={2.2} />
          </button>
          <h1 className="text-[19px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC] truncate">
            Profil
          </h1>
        </div>

        <button
          type="button"
          data-testid="profile-settings-btn"
          onClick={() => setSettingsOpen(true)}
          aria-label="Ayarlar"
          title="Ayarlar"
          className="min-h-[40px] min-w-[40px] -mr-1.5 rounded-xl flex items-center justify-center text-slate-600 dark:text-[#CBD5E1] hover:text-slate-900 dark:hover:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0 active:scale-95"
        >
          <Settings className="w-5 h-5" strokeWidth={2} />
        </button>
      </header>

      {/* Clean, Spacious Personal Profile Hub */}
      <main
        data-testid="profile-scroll-container"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-4 pb-8 space-y-5"
      >
        {/* User Profile Summary Card */}
        <section
          aria-label="Profil özeti"
          data-testid="profile-identity-card"
          className="rounded-3xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/10 shadow-none p-4 space-y-3.5"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-16 h-16 rounded-full border border-slate-200 dark:border-white/15 p-[2px] bg-white dark:bg-[#070913] shadow-none shrink-0">
              <div className="w-full h-full rounded-full overflow-hidden bg-slate-100 dark:bg-[#070913]">
                <SafePortrait
                  src={
                    findPresetAvatar(user.selectedAvatarId)?.src ??
                    resolveAvatarUrl(user.photos[0]?.src) ??
                    undefined
                  }
                  fallbackSrc={getDefaultAvatarForGender(user.gender).src}
                  alt={displayName}
                  initials={displayName.slice(0, 1)}
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <h2
                  data-testid="profile-display-name"
                  className="text-[18px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC] truncate"
                >
                  {displayName}
                  {resolvedDisplayAge !== null && (
                    <span className="font-normal text-slate-500 dark:text-[#CBD5E1] tabular-nums">
                      , {resolvedDisplayAge}
                    </span>
                  )}
                </h2>
                {profileGenderMeta && <ProfileGenderBadge meta={profileGenderMeta} />}
              </div>

              {resolvedProfileLocation && (
                <p
                  data-testid="profile-location-summary"
                  className="text-xs text-slate-500 dark:text-[#94A3B8] font-medium inline-flex items-center gap-1.5 truncate mt-0.5 max-w-full"
                >
                  <MapPin className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.1} />
                  <span className="truncate">{resolvedProfileLocation}</span>
                </p>
              )}

              {user.occupation && (
                <p
                  data-testid="profile-occupation"
                  className="text-xs text-slate-600 dark:text-slate-300 font-medium flex items-center gap-1.5 truncate mt-0.5 max-w-full"
                >
                  <Briefcase className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.1} />
                  <span className="truncate">{user.occupation}</span>
                </p>
              )}

              <div className="flex items-center flex-wrap gap-2 text-xs text-slate-500 dark:text-[#94A3B8] mt-1.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-50 dark:bg-[#00E5FF]/10 border border-cyan-200/80 dark:border-[#00E5FF]/25 text-cyan-700 dark:text-[#00E5FF] font-semibold text-[11px] truncate">
                  <IntentIcon intent={user.intent} className="w-3 h-3 shrink-0" />
                  <span>{getIntentMeta(user.intent).label}</span>
                </span>
              </div>
            </div>
          </div>

          {user.liveNote.trim() && (
            <p className="text-[13px] text-slate-700 dark:text-slate-200 leading-relaxed">
              “{user.liveNote.trim()}”
            </p>
          )}

          <button
            type="button"
            data-testid="profile-edit-btn"
            onClick={openEdit}
            className="w-full min-h-[42px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-white/15 shadow-none text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.2} />
            <span>Profili Düzenle</span>
          </button>
        </section>

        {/* 1. Bizi Takip Et (Top) */}
        <section aria-label="Bizi Takip Et" data-testid="profile-section-social">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] mb-2.5 px-1">
            Bizi Takip Et
          </h2>

          <div className="grid grid-cols-2 gap-2">
            {OFFICIAL_SOCIAL_LINKS.map((social) => (
              <a
                key={social.id}
                href={social.url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid={`social-link-${social.id}`}
                className="min-h-[50px] px-3.5 py-2.5 rounded-2xl bg-white hover:bg-slate-50 dark:bg-[#101426] dark:hover:bg-[#151B33] border border-slate-200/80 dark:border-white/[0.08] hover:border-cyan-400/60 dark:hover:border-[#00E5FF]/40 flex items-center gap-2.5 transition-all"
              >
                <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 flex items-center justify-center shrink-0 text-slate-900 dark:text-[#F8FAFC]">
                  {social.id === 'x' && (
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                    </svg>
                  )}
                  {social.id === 'instagram' && (
                    <svg className="w-4 h-4 text-[#EC4899]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
                      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                      <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
                    </svg>
                  )}
                  {social.id === 'youtube' && (
                    <svg className="w-4 h-4 text-[#EF4444]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M23.5 6.2a3.01 3.01 0 0 0-2.12-2.13C19.5 3.56 12 3.56 12 3.56s-7.5 0-9.38.51A3.01 3.01 0 0 0 .5 6.2C0 8.08 0 12 0 12s0 3.92.5 5.8a3.01 3.01 0 0 0 2.12 2.13c1.88.51 9.38.51 9.38.51s7.5 0 9.38-.51a3.01 3.01 0 0 0 2.12-2.13C24 15.92 24 12 24 12s0-3.92-.5-5.8ZM9.6 15.6V8.4l6.27 3.6-6.27 3.6Z" />
                    </svg>
                  )}
                  {social.id === 'tiktok' && (
                    <svg className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z" />
                    </svg>
                  )}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC] truncate">{social.label}</p>
                  <p className="text-[10.5px] text-slate-500 dark:text-[#94A3B8] truncate">{social.handle}</p>
                </div>
              </a>
            ))}
          </div>
        </section>

        {/* 2. İletişim & Destek (Middle) */}
        <section aria-label="İletişim ve Destek" data-testid="profile-section-contact">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] mb-2.5 px-1">
            İletişim &amp; Destek
          </h2>

          <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] px-3.5 py-3.5 flex items-center justify-between gap-2">
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              data-testid="contact-email-link"
              className="flex items-center gap-2.5 min-w-0 flex-1 hover:opacity-90 transition-opacity"
            >
              <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
                <Mail className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">Destek E-postası</p>
                <p className="text-[12.5px] font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                  {SUPPORT_EMAIL}
                </p>
              </div>
            </a>

            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              data-testid="send-support-email-btn"
              aria-label={`${SUPPORT_EMAIL} adresine e-posta gönder`}
              className="min-h-[36px] px-2.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/14 dark:hover:bg-[#00E5FF]/22 dark:border-[#00E5FF]/35 dark:text-[#F8FAFC] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.1} aria-hidden="true" />
              <span>Mail Gönder</span>
            </a>
          </div>
        </section>

        {/* 3. Uygulamayı Tavsiye Et (Bottom) */}
        <section aria-label="Uygulamayı Tavsiye Et" data-testid="profile-section-recommend">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] mb-2.5 px-1">
            Uygulamayı Tavsiye Et
          </h2>

          <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] px-3.5 py-3.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
                <Share2
                  className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">Arkadaşlarına Öner</p>
                <p className="text-[12.5px] font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                  Karşılaş&apos;ı Tavsiye Et
                </p>
              </div>
            </div>

            <button
              type="button"
              data-testid="profile-share-app-btn"
              onClick={async () => {
                const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';
                if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                  try {
                    await navigator.share({
                      title: 'Karşılaş',
                      text: 'Aynı anda, aynı ortamda anlık tanış! Sen de katıl:',
                      url: shareUrl,
                    });
                    return;
                  } catch (err) {
                    if (err instanceof Error && err.name === 'AbortError') {
                      return;
                    }
                  }
                }
                await copyTextToClipboard(shareUrl);
                onNotify('Davet linki kopyalandı');
              }}
              className="min-h-[36px] px-2.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/14 dark:hover:bg-[#00E5FF]/22 dark:border-[#00E5FF]/35 dark:text-[#F8FAFC] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Share2
                className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0"
                strokeWidth={2.1}
                aria-hidden="true"
              />
              <span>Paylaş</span>
            </button>
          </div>
        </section>

        {/* Bottom Sign-Out Button */}
        <div className="pt-1 pb-2">
          <button
            type="button"
            data-testid="profile-main-logout-btn"
            onClick={onLogout}
            className="w-full min-h-[48px] px-4 rounded-2xl bg-rose-50/75 hover:bg-rose-100/85 dark:bg-rose-500/10 dark:hover:bg-rose-500/18 border border-rose-200/90 dark:border-rose-500/35 text-rose-600 dark:text-rose-300 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.99]"
          >
            <LogOut className="w-4 h-4 shrink-0" strokeWidth={2.1} aria-hidden="true" />
            <span>Çıkış Yap</span>
          </button>
        </div>
      </main>

      <ProfileSettingsModals
        activeModal={activeModal}
        user={user}
        displayName={displayName}
        accountEmail={accountEmail}
        blockedUsers={blockedUsers}
        notificationPrefs={notificationPrefs}
        onClose={() => setActiveModal(null)}
        onUnblockUser={onUnblockUser}
        onUpdateNotificationPrefs={onUpdateNotificationPrefs}
        onOpenEditProfile={openEdit}
        onUpdateCity={onUpdateCity}
        hasPassword={hasPassword}
        onPasswordUpdated={onPasswordUpdated}
        onDeactivateAccount={onDeactivateAccount}
        onNotify={onNotify}
      />
    </div>
  );
}
