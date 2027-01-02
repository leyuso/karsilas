import {
  Suspense,
  type FormEvent,
  lazy,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Briefcase,
  ChevronDown,
  ChevronLeft,
  LogOut,
  Mail,
  Pencil,
  Send,
  Settings,
  Share2,
} from 'lucide-react';
import {
  INTENT_OPTIONS,
  getIntentMeta,
  type CurrentUserProfile,
  type Gender,
  type IntentFilter,
  type IntentId,
} from '../types/radar';
import { formatDisplayName } from '../services/radarService';
import { APP_VERSION } from '../constants/appVersion';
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
  cleanupRemovedOwnedProfilePhotos,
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
import { normalizeTurkishCityName } from '../constants/turkishCities';
import { resolveAvatarUrl } from '../services/avatarUrlService';
import { IntentIcon } from './IntentIcon';
import type { ManagedPhotoItem, PhotoChangeOptions } from './ProfilePhotoUploader';
import { UserAvatar } from './UserAvatar';
import type {
  BlockedUserSummary,
  NotificationPrefs,
  ProfileSettingsModalId,
} from '../utils/notificationPrefs';

const MAX_PROFILE_PHOTOS = 3;

const ProfilePhotoUploader = lazy(() =>
  import('./ProfilePhotoUploader').then((m) => ({ default: m.ProfilePhotoUploader }))
);
const ProfileSettingsView = lazy(() =>
  import('./ProfileSettingsView').then((m) => ({ default: m.ProfileSettingsView }))
);
const ProfileSettingsModals = lazy(() =>
  import('./ProfileSettingsModals').then((m) => ({ default: m.ProfileSettingsModals }))
);
import type { ThemePreference } from '../services/themeService';
import {
  getCurrentPushState,
  getPushStatusMeta,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications,
  type PushSubscriptionStatus,
} from '../utils/pushNotifications';
import { toSupabaseUuid } from '../utils/userId';
import { trackEvent } from '../utils/attribution';
import { ROTATING_STATUS_NOTE_PLACEHOLDERS, shareInviteLink } from '../utils/inviteShare';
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


interface ProfileScreenProps {
  user: CurrentUserProfile;
  accountEmail: string;
  blockedUsers: BlockedUserSummary[];
  mutedMeetupRequesters?: BlockedUserSummary[];
  notificationPrefs: NotificationPrefs;
  themePreference: ThemePreference;
  intentFilter?: IntentFilter;
  onSelectIntentFilter?: (next: IntentFilter) => void;
  pushSyncVersion?: number;
  retapSignal?: number;
  autoOpenPhotoUpload?: boolean;
  onAutoOpenPhotoUploadHandled?: () => void;
  hasPassword?: boolean;
  onPasswordUpdated?: () => Promise<void> | void;
  onChangeTheme: (next: ThemePreference) => void;
  onUpdateProfile: (
    updates: Partial<CurrentUserProfile>
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateCity?: (city: string | null) => Promise<void> | void;
  onHydrateProfile?: (hydrated: Partial<CurrentUserProfile>) => void;
  onEditDirtyChange?: (dirty: boolean) => void;
  onUnblockUser: (profileId: string) => Promise<unknown> | void;
  onUnmuteMeetupRequester?: (profileId: string) => Promise<unknown> | void;
  onUpdateNotificationPrefs: (next: NotificationPrefs) => void;
  onDeactivateAccount: (mode: 'freeze' | 'delete') => Promise<boolean | { ok?: boolean } | void> | void;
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
  mutedMeetupRequesters = [],
  notificationPrefs,
  themePreference,
  intentFilter = 'all',
  onSelectIntentFilter,
  pushSyncVersion = 0,
  retapSignal = 0,
  autoOpenPhotoUpload = false,
  onAutoOpenPhotoUploadHandled,
  hasPassword = true,
  onPasswordUpdated,
  onChangeTheme,
  onUpdateProfile,
  onUpdateCity,
  onHydrateProfile,
  onEditDirtyChange,
  onUnblockUser,
  onUnmuteMeetupRequester,
  onUpdateNotificationPrefs,
  onDeactivateAccount,
  onNotify,
  onBackToRadar: _onBackToRadar,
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
  const savingProfileRef = useRef(false);
  const [isEditDirty, setIsEditDirty] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const editDirtyRef = useRef(false);

  const savedBirthParts = useMemo(() => parseIsoBirthDate(user.birthDate), [user.birthDate]);
  const isBirthDateLocked = Boolean(savedBirthParts.year);
  const savedGender = useMemo(() => normalizeProfileGender(user.gender), [user.gender]);
  const isGenderLocked = Boolean(savedGender);
  const eligibleBirthYears = useMemo(() => getEligibleBirthYears(), []);

  const markEditDirty = useCallback(
    (dirty: boolean) => {
      editDirtyRef.current = dirty;
      setIsEditDirty(dirty);
      onEditDirtyChange?.(dirty);
    },
    [onEditDirtyChange]
  );

  const isMountedRef = useRef(true);
  const hydrateSeqRef = useRef(0);
  const uncommittedEditUploadsRef = useRef<string[]>([]);
  const onEditDirtyChangeRef = useRef(onEditDirtyChange);
  onEditDirtyChangeRef.current = onEditDirtyChange;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      hydrateSeqRef.current += 1;
      const uncommitted = uncommittedEditUploadsRef.current;
      if (uncommitted.length > 0) {
        uncommittedEditUploadsRef.current = [];
        const savedPhotoUrls = userSnapshotRef.current.photos.map((photo) => photo.src);
        void cleanupRemovedOwnedProfilePhotos(
          resolvedSupabaseUserIdRef.current,
          uncommitted,
          savedPhotoUrls
        );
      }
      onEditDirtyChangeRef.current?.(false);
    };
  }, []);

  const [activeModal, setActiveModal] = useState<ProfileSettingsModalId>(null);
  const profileScrollRef = useRef<HTMLElement | null>(null);
  const lastRetapSignalRef = useRef<number>(retapSignal);

  // Reliably return to root Profile screen on bottom-nav Profile avatar re-tap (without remounting)
  useEffect(() => {
    if (retapSignal === lastRetapSignalRef.current) return;
    lastRetapSignalRef.current = retapSignal;
    if (editing && editDirtyRef.current) {
      setDiscardConfirmOpen(true);
      return;
    }
    setActiveModal(null);
    setSettingsOpen(false);
    setEditing(false);
    setDiscardConfirmOpen(false);
    profileScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [retapSignal, editing]);

  useSwipeBack({
    enabled: settingsOpen && !editing,
    touchEnabled: activeModal === null,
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
  const resolvedSupabaseUserIdRef = useRef(resolvedSupabaseUserId);
  resolvedSupabaseUserIdRef.current = resolvedSupabaseUserId;

  const [notePlaceholderIndex, setNotePlaceholderIndex] = useState(0);

  useEffect(() => {
    if (!editing) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setNotePlaceholderIndex(
        (prev) => (prev + 1) % ROTATING_STATUS_NOTE_PLACEHOLDERS.length
      );
    }, 3500);
    return () => window.clearInterval(timer);
  }, [editing]);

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
        trackEvent('notification_prompted');
        const res = await subscribeToPushNotifications(resolvedSupabaseUserId);
        setPushStatus(res.status);
        if (res.ok) {
          if (res.status === 'subscribed') {
            trackEvent('notification_granted');
          }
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
      const targetUserId = current.id;
      if (!targetUserId) return;
      const requestSeq = ++hydrateSeqRef.current;

      const row = await fetchUserProfileFromSupabase(targetUserId);
      if (
        !row ||
        !isMountedRef.current ||
        requestSeq !== hydrateSeqRef.current ||
        userSnapshotRef.current.id !== targetUserId
      ) {
        return;
      }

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
        showInNationwide:
          typeof row.show_in_nationwide === 'boolean'
            ? row.show_in_nationwide
            : (current.showInNationwide ?? true),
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

  const cleanupUncommittedEditUploads = useCallback(() => {
    const uncommitted = uncommittedEditUploadsRef.current;
    if (uncommitted.length === 0) return;
    uncommittedEditUploadsRef.current = [];
    const savedPhotoUrls = userSnapshotRef.current.photos.map((photo) => photo.src);
    void cleanupRemovedOwnedProfilePhotos(resolvedSupabaseUserId, uncommitted, savedPhotoUrls);
  }, [resolvedSupabaseUserId]);

  const openEdit = useCallback(() => {
    const current = userSnapshotRef.current;
    const parsedBirth = parseIsoBirthDate(current.birthDate);
    uncommittedEditUploadsRef.current = [];
    markEditDirty(false);
    setDiscardConfirmOpen(false);
    setEditNickname(current.firstName);
    setEditBirthDay(parsedBirth.day);
    setEditBirthMonth(parsedBirth.month);
    setEditBirthYear(parsedBirth.year);
    setEditGender(current.gender ?? '');
    setEditOccupation(current.occupation ?? '');
    setEditIntent(current.intent);
    setEditLiveNote(current.liveNote);
    setEditPhotos(extractValidEditablePhotos(current.photos, current.firstName));
    setEditSelectedAvatarId(resolveInitialPresetAvatarId(current));
    setEditError(null);
    setEditing(true);
    void hydrateProfileFromSupabase({ populateEditForm: true });
  }, [hydrateProfileFromSupabase, markEditDirty]);

  useEffect(() => {
    if (!autoOpenPhotoUpload) return;
    setActiveModal(null);
    setSettingsOpen(false);
    openEdit();
    onAutoOpenPhotoUploadHandled?.();
  }, [autoOpenPhotoUpload, onAutoOpenPhotoUploadHandled, openEdit]);

  const handleRequestExitEdit = useCallback(() => {
    if (isEditDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    cleanupUncommittedEditUploads();
    markEditDirty(false);
    setEditing(false);
  }, [cleanupUncommittedEditUploads, isEditDirty, markEditDirty]);

  useSwipeBack({
    enabled: editing,
    touchEnabled: !discardConfirmOpen,
    historyKey: 'profile-edit',
    onSwipeBack: handleRequestExitEdit,
  });

  const handleConfirmDiscardEdit = () => {
    cleanupUncommittedEditUploads();
    setDiscardConfirmOpen(false);
    markEditDirty(false);
    setEditing(false);
  };

  // Draft-only handlers — zero network calls until "Değişiklikleri Kaydet"
  const handleEditPhotosChange = (
    nextPhotos: ManagedPhotoItem[],
    options?: PhotoChangeOptions
  ) => {
    markEditDirty(true);
    const trimmedPhotos = nextPhotos.slice(0, MAX_PROFILE_PHOTOS);
    if (uncommittedEditUploadsRef.current.length > 0) {
      const nextSrcs = new Set(trimmedPhotos.map((photo) => photo.src));
      const removedUncommitted = uncommittedEditUploadsRef.current.filter(
        (url) => !nextSrcs.has(url)
      );
      if (removedUncommitted.length > 0) {
        uncommittedEditUploadsRef.current = uncommittedEditUploadsRef.current.filter((url) =>
          nextSrcs.has(url)
        );
        const keepUrls = [
          ...trimmedPhotos.map((photo) => photo.src),
          ...userSnapshotRef.current.photos.map((photo) => photo.src),
        ];
        void cleanupRemovedOwnedProfilePhotos(
          resolvedSupabaseUserId,
          removedUncommitted,
          keepUrls
        );
      }
    }
    setEditPhotos(trimmedPhotos);

    if (trimmedPhotos.length === 0) {
      const fallbackPresetId =
        findPresetAvatar(editSelectedAvatarId)?.id ??
        getDefaultAvatarForGender(editGender || user.gender).id;
      setEditSelectedAvatarId(fallbackPresetId);
    } else if (options?.activatePrimaryPhoto === true) {
      setEditSelectedAvatarId(null);
    }

    setEditError(null);
  };

  const handleSelectEditGender = (nextGender: Gender) => {
    if (isGenderLocked) return;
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
    if (savingProfile || savingProfileRef.current) return;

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
    if (trimmedNote.length > 90) {
      setEditError('Anlık not en fazla 90 karakter olabilir.');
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
    savingProfileRef.current = true;
    setSavingProfile(true);
    try {
      // Upload any newly staged local photo blobs and swap each with its publicUrl immediately so retries never duplicate-upload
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
          const uploadedUrl = uploadRes.publicUrl;
          if (!uncommittedEditUploadsRef.current.includes(uploadedUrl)) {
            uncommittedEditUploadsRef.current.push(uploadedUrl);
          }
          setEditPhotos((prev) =>
            prev.map((entry) =>
              entry.id === item.id ? { ...entry, src: uploadedUrl, blob: undefined } : entry
            )
          );
          finalUploadedUrls.push(uploadedUrl);
        } else if (isValidPersistablePhotoUrl(item.src)) {
          finalUploadedUrls.push(item.src.trim());
        }
      }

      const resolvedGender: Gender | undefined = isGenderLocked
        ? savedGender
        : editGender || user.gender;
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
        intent: (typeof editIntent === 'string' && editIntent.trim()
          ? editIntent
          : user.intent || 'coffee'),
        liveNote: trimmedNote.slice(0, 90),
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

      hydrateSeqRef.current += 1;
      const orphanedEditUploads = uncommittedEditUploadsRef.current.filter(
        (url) => !cleanUrls.includes(url)
      );
      uncommittedEditUploadsRef.current = [];
      if (orphanedEditUploads.length > 0) {
        await cleanupRemovedOwnedProfilePhotos(
          resolvedSupabaseUserId,
          orphanedEditUploads,
          cleanUrls
        );
      }

      markEditDirty(false);
      setEditing(false);
    } catch {
      setEditError('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.');
    } finally {
      savingProfileRef.current = false;
      setSavingProfile(false);
    }
  };

  // Profile Edit View (NO Age Input, Nickname-Only + Compressed Photo Upload or 6 Abstract Avatars)
  if (editing) {
    return (
      <div
        className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913]"
      >
        <header className="ios-safe-top-header px-3.5 lg:px-0 pt-[calc(env(safe-area-inset-top)+8px)] pb-2 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0d17] shadow-none flex items-center justify-between shrink-0">
          <div className="w-full flex items-center justify-between lg:max-w-[760px] lg:mx-auto lg:px-6">
            <button
              type="button"
              data-testid="edit-profile-back-btn"
              onClick={handleRequestExitEdit}
              className="inline-flex items-center gap-1 min-h-[40px] px-2 -ml-2 rounded-lg text-sm font-medium text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC] cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={2} />
              <span>Geri</span>
            </button>
            <h1 className="text-[15px] font-bold text-slate-900 dark:text-[#F8FAFC]">Profili Düzenle</h1>
            <div className="w-14" aria-hidden="true" />
          </div>
        </header>

        <form
          onSubmit={handleSaveProfile}
          data-testid="edit-profile-form"
          className="flex-1 w-full max-w-full overflow-x-hidden overflow-y-auto overscroll-contain px-3.5 py-3 pb-[calc(7rem+env(safe-area-inset-bottom))] space-y-2.5 lg:py-8 lg:px-6"
        >
          <div className="space-y-2.5 lg:max-w-[760px] lg:w-full lg:mx-auto lg:space-y-4">
          {/* Active Profile Visual Preview + Up to 3 Profile Photos + Preset Avatar Picker */}
          {(() => {
            const effectiveGender = editGender || user.gender;
            const explicitPreset = findPresetAvatar(editSelectedAvatarId);
            const primaryUploadedSrc = editPhotos[0]
              ? (editPhotos[0].blob
                  ? editPhotos[0].src
                  : (resolveAvatarUrl(editPhotos[0].src) ?? editPhotos[0].src))
              : null;
            const effectiveSelectedAvatar =
              explicitPreset ??
              (!primaryUploadedSrc ? getDefaultAvatarForGender(effectiveGender) : null);
            const isPresetActive = Boolean(effectiveSelectedAvatar);

            return (
              <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] px-2.5 py-2.5 space-y-2.5 shadow-none">
                <div
                  data-testid="edit-active-avatar-preview"
                  className="flex items-center gap-2.5 pb-2.5 border-b border-slate-200/70 dark:border-white/[0.06]"
                >
                  <div className="w-12 h-12 rounded-full p-[2px] border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-[#070913] shrink-0 overflow-hidden shadow-none">
                    <UserAvatar
                      src={
                        isPresetActive
                          ? effectiveSelectedAvatar?.src
                          : (primaryUploadedSrc ?? undefined)
                      }
                      avatarId={effectiveSelectedAvatar?.id ?? null}
                      gender={effectiveGender}
                      alt={editNickname || 'Aktif profil görseli'}
                      className="w-full h-full rounded-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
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
                      {effectiveSelectedAvatar
                        ? `${effectiveSelectedAvatar.label} avatarı Radar ve Profil kartında gösteriliyor.`
                        : 'İlk yüklediğin fotoğraf profil kapağın olarak kullanılıyor.'}
                    </p>
                  </div>
                </div>

                <Suspense
                  fallback={
                    <div
                      data-testid="profile-photo-uploader-skeleton"
                      aria-hidden="true"
                      className="space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 h-4">
                        <div className="h-3.5 w-36 rounded bg-slate-200/80 dark:bg-white/[0.08] animate-pulse" />
                        <div className="h-3 w-8 rounded bg-slate-200/70 dark:bg-white/[0.06] animate-pulse" />
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {[0, 1, 2].map((slotIdx) => (
                          <div
                            key={slotIdx}
                            className="w-full aspect-square rounded-2xl bg-slate-200/75 dark:bg-white/[0.07] border border-slate-200/80 dark:border-white/10 animate-pulse"
                          />
                        ))}
                      </div>
                    </div>
                  }
                >
                  <ProfilePhotoUploader
                    photos={editPhotos}
                    onChange={handleEditPhotosChange}
                    presetAvatarActive={isPresetActive}
                    selectedAvatar={effectiveSelectedAvatar}
                    fallbackGender={effectiveGender}
                    size="compact"
                    label="Profil Fotoğrafları (En fazla 3)"
                    helperText=""
                  />
                </Suspense>

                <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                  <span className="block text-[11px] font-semibold text-slate-600 dark:text-[#CBD5E1] mb-1.5">
                    Veya Avatar Kullan
                  </span>
                  <div className="grid grid-cols-6 gap-1.5" data-testid="avatar-picker-grid">
                    {ABSTRACT_AVATARS.map((avatar) => {
                      const selected = effectiveSelectedAvatar?.id === avatar.id;
                      return (
                        <button
                          key={avatar.id}
                          type="button"
                          data-testid={`avatar-option-${avatar.id}`}
                          data-selected={selected ? 'true' : 'false'}
                          aria-pressed={selected}
                          onClick={() => handleSelectAbstractAvatar(avatar)}
                          aria-label={`${avatar.label} avatarını seç`}
                          className={`aspect-square rounded-xl overflow-hidden transition-colors cursor-pointer shadow-none select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70 ${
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
            );
          })()}

          {/* Ad Soyad — Full Clean Row Width */}
          <div>
            <label htmlFor="edit-nickname" className="block text-xs font-medium text-slate-600 dark:text-[#94A3B8] mb-1">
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
              className="w-full max-w-full min-w-0 box-border min-h-[42px] rounded-xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/10 px-3 text-base text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] focus-visible:ring-2 focus-visible:ring-cyan-500/30 dark:focus-visible:ring-[#00E5FF]/30"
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
            const lockedBoxClass =
              'w-full max-w-full min-w-0 box-border h-[42px] min-h-[42px] rounded-xl border px-3 flex items-center text-base font-medium bg-slate-100/90 dark:bg-[#101426]/65 border-slate-200/80 dark:border-white/[0.08] text-slate-500 dark:text-[#94A3B8] cursor-not-allowed select-none';
            const lockedMonthLabel =
              TURKISH_MONTHS.find((m) => m.value === activeMonth)?.label ?? '—';
            const selectBaseClass = `w-full max-w-full min-w-0 block box-border appearance-none h-[42px] min-h-[42px] rounded-xl border pl-2.5 pr-6 text-base font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/30 dark:focus-visible:ring-[#00E5FF]/30 transition-colors select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] dark:[color-scheme:dark] ${
              birthEval.status === 'underage'
                ? 'bg-white dark:bg-[#101426] border-red-400 dark:border-red-500/70 text-slate-900 dark:text-[#F8FAFC] focus:border-red-500 cursor-pointer'
                : 'bg-white dark:bg-[#101426] border-slate-200 dark:border-white/10 text-slate-900 dark:text-[#F8FAFC] focus:border-cyan-500 dark:focus:border-[#00E5FF] cursor-pointer'
            }`;

            return (
              <div data-testid="edit-age-date-section" className="space-y-1">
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

                {isBirthDateLocked ? (
                  <div className="grid grid-cols-[0.82fr_1.3fr_0.98fr] gap-1.5">
                    <div
                      data-testid="edit-birth-day-locked"
                      aria-label="Doğum günü"
                      aria-readonly="true"
                      className={`${lockedBoxClass} tabular-nums`}
                    >
                      <span className="truncate">{activeDay ? Number(activeDay) : '—'}</span>
                    </div>
                    <div
                      data-testid="edit-birth-month-locked"
                      aria-label="Doğum ayı"
                      aria-readonly="true"
                      className={lockedBoxClass}
                    >
                      <span className="truncate">{lockedMonthLabel}</span>
                    </div>
                    <div
                      data-testid="edit-birth-year-locked"
                      aria-label="Doğum yılı"
                      aria-readonly="true"
                      className={`${lockedBoxClass} tabular-nums`}
                    >
                      <span className="truncate">{activeYear || '—'}</span>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-[0.82fr_1.3fr_0.98fr] gap-1.5">
                    {/* Gün */}
                    <div className="relative min-w-0 overflow-hidden rounded-xl">
                      <select
                        id="edit-birth-day"
                        data-testid="edit-birth-day-select"
                        aria-label="Doğum günü"
                        value={activeDay}
                        onChange={(e) => {
                          markEditDirty(true);
                          setEditBirthDay(e.target.value);
                          setEditError(null);
                        }}
                        className={`${selectBaseClass} ${
                          !activeDay ? '!text-slate-400 dark:!text-[#94A3B8]/55' : ''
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
                        value={activeMonth}
                        onChange={(e) => {
                          const nextMonth = e.target.value;
                          markEditDirty(true);
                          setEditBirthMonth(nextMonth);
                          setEditBirthDay((prevDay) =>
                            clampDayForMonthYear(prevDay, nextMonth, editBirthYear)
                          );
                          setEditError(null);
                        }}
                        className={`${selectBaseClass} ${
                          !activeMonth ? '!text-slate-400 dark:!text-[#94A3B8]/55' : ''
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
                        value={activeYear}
                        onChange={(e) => {
                          const nextYear = e.target.value;
                          markEditDirty(true);
                          setEditBirthYear(nextYear);
                          setEditBirthDay((prevDay) =>
                            clampDayForMonthYear(prevDay, editBirthMonth, nextYear)
                          );
                          setEditError(null);
                        }}
                        className={`${selectBaseClass} tabular-nums ${
                          !activeYear ? '!text-slate-400 dark:!text-[#94A3B8]/55' : ''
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
                )}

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

          {/* Compact Gender Field (Locked Once Saved, Matches Birth Date) */}
          {(() => {
            const lockedGenderLabel =
              savedGender === 'male'
                ? 'Erkek'
                : savedGender === 'female'
                  ? 'Kadın'
                  : savedGender === 'prefer_not_to_say'
                    ? 'Belirtmek istemiyorum'
                    : '';

            if (isGenderLocked) {
              return (
                <div data-testid="edit-gender-section" className="space-y-1">
                  <span className="block text-xs font-medium text-slate-600 dark:text-[#94A3B8]">
                    Cinsiyet
                  </span>
                  <div
                    data-testid="edit-gender-locked"
                    aria-label="Cinsiyet"
                    aria-readonly="true"
                    className="w-full max-w-full min-w-0 box-border h-[42px] min-h-[42px] rounded-xl border px-3 flex items-center text-base font-medium bg-slate-100/90 dark:bg-[#101426]/65 border-slate-200/80 dark:border-white/[0.08] text-slate-500 dark:text-[#94A3B8] cursor-not-allowed select-none"
                  >
                    <span className="truncate">{lockedGenderLabel}</span>
                  </div>
                  <p
                    data-testid="edit-gender-locked-caption"
                    className="text-[11px] text-slate-500 dark:text-[#94A3B8]"
                  >
                    Cinsiyet bilgin kaydedildi.
                  </p>
                </div>
              );
            }

            return (
              <div data-testid="edit-gender-section">
                <label
                  htmlFor="edit-gender"
                  className="block text-xs font-medium text-slate-600 dark:text-[#94A3B8] mb-1"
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
                    className={`w-full max-w-full min-w-0 block box-border appearance-none h-[42px] min-h-[42px] rounded-xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/10 pl-3 pr-9 text-base focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] focus-visible:ring-2 focus-visible:ring-cyan-500/30 dark:focus-visible:ring-[#00E5FF]/30 transition-colors cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] dark:[color-scheme:dark] ${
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
                    className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </div>
              </div>
            );
          })()}

          {/* Profession (Optional) */}
          <div>
            <label htmlFor="edit-occupation" className="block text-xs font-medium text-slate-600 dark:text-[#94A3B8] mb-1">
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
              className="w-full max-w-full min-w-0 box-border min-h-[42px] rounded-xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/10 px-3 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/50 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] focus-visible:ring-2 focus-visible:ring-cyan-500/30 dark:focus-visible:ring-[#00E5FF]/30"
            />
          </div>

          {/* Strictly 4 Neutral Categories */}
          <div>
            <span className="block text-xs font-medium text-slate-600 dark:text-[#94A3B8] mb-1">Aktivite Kategorin</span>
            <div className="grid grid-cols-2 gap-1.5">
              {INTENT_OPTIONS.map((option) => {
                const selected = editIntent === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    data-testid={`edit-intent-${option.id}`}
                    aria-pressed={selected}
                    onClick={() => handleSelectEditIntent(option.id)}
                    className={`min-h-[42px] px-2.5 rounded-xl border text-left flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer shadow-none select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70 ${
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
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="edit-live-note" className="text-xs font-medium text-slate-600 dark:text-[#94A3B8]">
                Anlık not
              </label>
              <span className="text-xs text-slate-500 dark:text-[#94A3B8] tabular-nums">{editLiveNote.length}/90</span>
            </div>
            <input
              id="edit-live-note"
              type="text"
              maxLength={90}
              value={editLiveNote}
              placeholder={ROTATING_STATUS_NOTE_PLACEHOLDERS[notePlaceholderIndex]}
              onChange={(e) => {
                markEditDirty(true);
                setEditLiveNote(e.target.value.slice(0, 90));
                setEditError(null);
              }}
              className="w-full max-w-full min-w-0 box-border min-h-[42px] rounded-xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/10 px-3 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] focus-visible:ring-2 focus-visible:ring-cyan-500/30 dark:focus-visible:ring-[#00E5FF]/30"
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
            className="w-full min-h-[44px] mt-1 rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-white font-semibold text-sm transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70"
          >
            {savingProfile ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
          </button>
          </div>
        </form>

        {/* Unsaved Changes Confirmation Modal */}
        {discardConfirmOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-discard-title"
            data-testid="profile-discard-modal"
            className="absolute inset-0 lg:fixed z-[95] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center justify-center p-4 lg:p-6"
          >
            <div className="w-full max-w-[380px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 p-4 space-y-3 animate-toast-enter">
              <h2
                id="profile-discard-title"
                className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] leading-snug"
              >
                Kaydedilmemiş değişiklikler var. Çıkmak istediğine emin misin?
              </h2>
              <p className="text-xs text-slate-600 dark:text-[#94A3B8] leading-snug">
                Çıkarsan bu ekranda yaptığın fotoğraf ve profil düzenlemeleri kaydedilmez.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="profile-discard-stay-btn"
                  onClick={() => setDiscardConfirmOpen(false)}
                  className="min-h-[42px] rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-xs font-bold text-white cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70"
                >
                  Düzenlemeye Devam Et
                </button>
                <button
                  type="button"
                  data-testid="profile-discard-exit-btn"
                  onClick={handleConfirmDiscardEdit}
                  className="min-h-[42px] rounded-2xl bg-slate-100 dark:bg-white/[0.08] border border-slate-200 dark:border-white/10 text-xs font-semibold text-red-600 dark:text-[#FCA5A5] cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70"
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

  if (settingsOpen) {
    return (
      <Suspense fallback={null}>
        <ProfileSettingsView
          user={user}
          displayName={displayName}
          accountEmail={accountEmail}
          hasPassword={hasPassword}
          blockedUsers={blockedUsers}
          mutedMeetupRequesters={mutedMeetupRequesters}
          notificationPrefs={notificationPrefs}
          themePreference={themePreference}
          pushStatus={pushStatus}
          pushBusy={pushBusy}
          pushMeta={pushMeta}
          activeModal={activeModal}
          onSetActiveModal={setActiveModal}
          onCloseSettings={() => setSettingsOpen(false)}
          onChangeTheme={onChangeTheme}
          onToggleWebPush={handleToggleWebPush}
          onUnblockUser={onUnblockUser}
          onUnmuteMeetupRequester={onUnmuteMeetupRequester}
          onUpdateNotificationPrefs={onUpdateNotificationPrefs}
          onOpenEditProfile={openEdit}
          onUpdateCity={onUpdateCity}
          onPasswordUpdated={onPasswordUpdated}
          onDeactivateAccount={onDeactivateAccount}
          onNotify={onNotify}
        />
      </Suspense>
    );
  }

  return (
    <div className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913] overflow-hidden">
      {/* Clean Primary Tab Header: "Profil" on left (no back arrow), Settings Gear on top-right */}
      <header
        data-testid="profile-header"
        className="ios-safe-top-header pt-[calc(env(safe-area-inset-top)+12px)] pb-3 px-4 lg:px-0 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0d17] shadow-none flex items-center justify-between shrink-0"
      >
        <div className="w-full flex items-center justify-between lg:max-w-[760px] lg:mx-auto lg:px-6">
          <h1 className="text-[19px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC] truncate">
            Profil
          </h1>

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
        </div>
      </header>

      {/* Clean, Spacious Personal Profile Hub */}
      <main
        ref={profileScrollRef}
        data-testid="profile-scroll-container"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-3.5 pb-7 space-y-3.5 lg:py-8 lg:px-6"
      >
        <div className="space-y-3.5 lg:max-w-[760px] lg:w-full lg:mx-auto lg:space-y-5">
        {/* User Profile Summary Card */}
        <section
          aria-label="Profil özeti"
          data-testid="profile-identity-card"
          className="rounded-3xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/10 shadow-none px-4 py-3.5 space-y-2.5"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-16 h-16 rounded-full border border-slate-200 dark:border-white/15 p-[2px] bg-white dark:bg-[#070913] shadow-none shrink-0">
              <div className="w-full h-full rounded-full overflow-hidden bg-slate-100 dark:bg-[#070913]">
                <UserAvatar
                  src={
                    findPresetAvatar(user.selectedAvatarId)?.src ??
                    user.photos[0]?.src
                  }
                  photos={user.photos}
                  avatarId={user.selectedAvatarId}
                  gender={user.gender}
                  alt={displayName}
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

              {user.occupation && (
                <p
                  data-testid="profile-occupation"
                  className="text-xs text-slate-600 dark:text-slate-300 font-medium flex items-center gap-1.5 truncate mt-1 max-w-full"
                >
                  <Briefcase className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.1} />
                  <span className="truncate">{user.occupation}</span>
                </p>
              )}

              <div className="flex items-center flex-wrap gap-2 text-xs text-slate-500 dark:text-[#94A3B8] mt-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-50 dark:bg-[#00E5FF]/10 border border-cyan-200/80 dark:border-[#00E5FF]/25 text-cyan-700 dark:text-[#00E5FF] font-semibold text-[11px] truncate">
                  <IntentIcon intent={user.intent} className="w-3 h-3 shrink-0" />
                  <span>{getIntentMeta(user.intent).label}</span>
                </span>
              </div>
            </div>
          </div>

          {user.liveNote.trim() && (
            <p className="text-[13px] text-slate-700 dark:text-slate-200 leading-snug">
              “{user.liveNote.trim()}”
            </p>
          )}

          <button
            type="button"
            data-testid="profile-edit-btn"
            onClick={openEdit}
            className="w-full min-h-[40px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-white/15 shadow-none text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70"
          >
            <Pencil className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.2} />
            <span>Profili Düzenle</span>
          </button>
        </section>

        {/* 2. Radar'da Görmek İstediğin Kişiler */}
        {onSelectIntentFilter && (
          <section
            aria-label="Radar'da Görmek İstediğin Kişiler"
            data-testid="profile-section-radar-category"
          >
            <h2 className="text-[13px] font-semibold text-slate-700 dark:text-slate-200 mb-1.5 px-1">
              Radar&apos;da Görmek İstediğin Kişiler
            </h2>

            <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] px-3.5 py-2.5 space-y-2">
              <p className="text-xs text-slate-500 dark:text-[#94A3B8] leading-snug">
                Seçtiğin kategoriye göre Radar akışın filtrelenir.
              </p>

              <div
                role="tablist"
                aria-label="Radar'da Görmek İstediğin Kişiler"
                data-testid="profile-radar-category-selector"
                className="flex items-center gap-2 flex-nowrap overflow-x-auto no-scrollbar touch-pan-x [-webkit-overflow-scrolling:touch] pb-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={intentFilter === 'all'}
                  data-testid="profile-radar-category-all"
                  onClick={() => onSelectIntentFilter('all')}
                  className={`shrink-0 min-h-[36px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70 ${
                    intentFilter === 'all'
                      ? 'border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-white'
                      : 'border bg-slate-50 border-slate-200 text-slate-700 hover:text-slate-900 hover:border-slate-300 dark:bg-white/[0.04] dark:border-white/12 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  Tümü
                </button>
                {INTENT_OPTIONS.map((option) => {
                  const selected = intentFilter === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      data-testid={`profile-radar-category-${option.id}`}
                      onClick={() => onSelectIntentFilter(option.id)}
                      className={`shrink-0 min-h-[36px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap border transition-colors inline-flex items-center gap-1.5 cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70 ${
                        selected
                          ? 'bg-neon-gradient-subtle border-cyan-500/70 dark:border-[#00E5FF]/70 text-slate-900 dark:text-[#F8FAFC]'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:text-slate-900 hover:border-slate-300 dark:bg-white/[0.04] dark:border-white/12 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                      }`}
                    >
                      <IntentIcon intent={option.id} className="w-3.5 h-3.5 shrink-0" />
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* 3 & 4. Destek E-postası & Uygulamayı Tavsiye Et (2-column grid on desktop lg:) */}
        <div className="space-y-3.5 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-4">
        {/* 3. Destek E-postası (Directly above Uygulamayı Tavsiye Et) */}
        <section aria-label="Destek E-postası" data-testid="profile-section-support-email">
          <h2 className="text-[13px] font-semibold text-slate-700 dark:text-slate-200 mb-1.5 px-1">
            Destek E-postası
          </h2>

          <div
            data-testid="profile-support-email-card"
            className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-2"
          >
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              data-testid="contact-email-link"
              className="flex items-center gap-2.5 min-w-0 flex-1 hover:opacity-90 transition-opacity rounded-lg select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70"
            >
              <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
                <Mail className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">Yardım ve İletişim</p>
                <p className="text-[12.5px] font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                  {SUPPORT_EMAIL}
                </p>
              </div>
            </a>

            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              data-testid="send-support-email-btn"
              aria-label={`${SUPPORT_EMAIL} adresine e-posta gönder`}
              className="min-h-[36px] px-2.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/14 dark:hover:bg-[#00E5FF]/22 dark:border-[#00E5FF]/35 dark:text-[#F8FAFC] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70"
            >
              <Send
                className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0"
                strokeWidth={2.1}
                aria-hidden="true"
              />
              <span>Mail Gönder</span>
            </a>
          </div>
        </section>

        {/* 4. Uygulamayı Tavsiye Et */}
        <section aria-label="Uygulamayı Tavsiye Et" data-testid="profile-section-recommend">
          <h2 className="text-[13px] font-semibold text-slate-700 dark:text-slate-200 mb-1.5 px-1">
            Uygulamayı Tavsiye Et
          </h2>

          <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
                <Share2
                  className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">Bağlantını Paylaş</p>
                <p className="text-[12.5px] font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                  Arkadaşını Davet Et
                </p>
              </div>
            </div>

            <button
              type="button"
              data-testid="profile-share-app-btn"
              onClick={async () => {
                const outcome = await shareInviteLink(user.id);
                if (outcome.method === 'copy') {
                  onNotify('Davet bağlantısı kopyalandı.');
                }
              }}
              className="min-h-[36px] px-2.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/14 dark:hover:bg-[#00E5FF]/22 dark:border-[#00E5FF]/35 dark:text-[#F8FAFC] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Share2
                className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0"
                strokeWidth={2.1}
                aria-hidden="true"
              />
              <span>Davet Et</span>
            </button>
          </div>
        </section>
        </div>

        {/* Sign-Out Button followed by Compact Social Icon Row */}
        <div className="pt-2 pb-2 space-y-3.5">
          <button
            type="button"
            data-testid="profile-main-logout-btn"
            onClick={onLogout}
            className="w-full min-h-[48px] px-4 rounded-2xl bg-rose-50/75 hover:bg-rose-100/85 dark:bg-rose-500/10 dark:hover:bg-rose-500/18 border border-rose-200/90 dark:border-rose-500/35 text-rose-600 dark:text-rose-300 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer select-none outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/75 active:scale-[0.99]"
          >
            <LogOut className="w-4 h-4 shrink-0" strokeWidth={2.1} aria-hidden="true" />
            <span>Çıkış Yap</span>
          </button>

          {(() => {
            const validSocialLinks = OFFICIAL_SOCIAL_LINKS.filter((social) => {
              const raw = social.url?.trim() ?? '';
              if (!raw || raw === '#' || /^about:/i.test(raw) || /placeholder|example\.com/i.test(raw)) {
                return false;
              }
              try {
                const parsed = new URL(raw);
                return (
                  (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
                  parsed.pathname.length > 1
                );
              } catch {
                return false;
              }
            });
            if (validSocialLinks.length === 0) return null;
            return (
              <div
                aria-label="Sosyal medya hesaplarımız"
                data-testid="profile-social-compact-row"
                className="flex items-center justify-center gap-3 pt-0.5"
              >
                {validSocialLinks.map((social) => (
                  <a
                    key={social.id}
                    href={social.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid={`social-link-${social.id}`}
                    aria-label={`${social.label} (${social.handle})`}
                    title={`${social.label} · ${social.handle}`}
                    className="w-10 h-10 rounded-full bg-white hover:bg-slate-50 dark:bg-[#101426] dark:hover:bg-[#151B33] border border-slate-200/90 dark:border-white/[0.09] hover:border-cyan-400/60 dark:hover:border-[#00E5FF]/40 flex items-center justify-center text-slate-800 dark:text-[#F8FAFC] transition-colors select-none outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/75 dark:focus-visible:ring-[#00E5FF]/75 active:scale-95"
                  >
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
                  </a>
                ))}
              </div>
            );
          })()}

          <footer
            data-testid="profile-app-version"
            className="pt-1 pb-2 text-center text-[11px] font-medium text-slate-400 dark:text-[#64748B] select-none"
          >
            v{APP_VERSION}
          </footer>
        </div>
        </div>
      </main>

      {activeModal !== null && (
        <Suspense fallback={null}>
          <ProfileSettingsModals
            activeModal={activeModal}
            user={user}
            displayName={displayName}
            accountEmail={accountEmail}
            blockedUsers={blockedUsers}
            mutedMeetupRequesters={mutedMeetupRequesters}
            notificationPrefs={notificationPrefs}
            pushStatus={pushStatus}
            pushBusy={pushBusy}
            pushMeta={pushMeta}
            onToggleWebPush={handleToggleWebPush}
            onClose={() => setActiveModal(null)}
            onUnblockUser={onUnblockUser}
            onUnmuteMeetupRequester={onUnmuteMeetupRequester}
            onUpdateNotificationPrefs={onUpdateNotificationPrefs}
            onOpenEditProfile={openEdit}
            onUpdateCity={onUpdateCity}
            hasPassword={hasPassword}
            onPasswordUpdated={onPasswordUpdated}
            onDeactivateAccount={onDeactivateAccount}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </div>
  );
}
