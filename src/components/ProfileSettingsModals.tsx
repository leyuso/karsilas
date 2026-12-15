import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  Bell,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  ExternalLink,
  HelpCircle,
  KeyRound,
  Mail,
  MapPin,
  PauseCircle,
  Scale,
  Send,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User,
  Users,
  UserX,
  Volume2,
  X,
} from 'lucide-react';
import { GENDER_LABELS, type CurrentUserProfile } from '../types/radar';
import {
  checkPasswordStrength,
  createAccountPassword,
  updateAccountPassword,
} from '../services/authService';
import { resolveAccountDisplayAge } from '../services/chatSafetyService';
import {
  FEEDBACK_TOPICS,
  LEGAL_HUB_URLS,
  OFFICIAL_WEB_URL,
  SUPPORT_EMAIL,
  loadFeedbackRecords,
  submitFeedbackRecord,
  type FeedbackRecord,
  type FeedbackTopicId,
} from '../services/complianceService';
import { playNotificationChime } from '../services/notificationSoundService';
import { translateAuthError } from '../utils/authErrors';
import { normalizeTurkishCityName } from '../constants/turkishCities';
import { SafetyPillarsCard } from './TrustGuardModals';
import { useSwipeBack } from '../hooks/useSwipeBack';

export type ProfileSettingsModalId =
  | null
  | 'blocked'
  | 'account'
  | 'password'
  | 'notifications'
  | 'help'
  | 'privacy'
  | 'delete';

export interface BlockedUserSummary {
  id: string;
  displayName: string;
  areaLabel: string;
  avatarUrl?: string | null;
}

export interface NotificationPrefs {
  enabled: boolean;
  soundEnabled: boolean;
  newMatches: boolean;
  messages: boolean;
  radarTimerReminder: boolean;
}

export const NOTIF_STORAGE_KEY = 'karsilas_notif_prefs_v2';

export function loadNotificationPrefs(): NotificationPrefs {
  const defaults: NotificationPrefs = {
    enabled: true,
    soundEnabled: true,
    newMatches: true,
    messages: true,
    radarTimerReminder: true,
  };
  try {
    if (typeof window === 'undefined') return defaults;
    const raw = window.localStorage.getItem(NOTIF_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      enabled: parsed.enabled ?? true,
      soundEnabled: parsed.soundEnabled ?? true,
      newMatches: parsed.newMatches ?? true,
      messages: parsed.messages ?? true,
      radarTimerReminder: parsed.radarTimerReminder ?? true,
    };
  } catch {
    return defaults;
  }
}

export function saveNotificationPrefs(prefs: NotificationPrefs): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(prefs));
    }
  } catch {
    // ignore storage errors
  }
}

type LegalHubTab = 'kvkk' | 'policy5651' | 'imprint';

interface ProfileSettingsModalsProps {
  activeModal: ProfileSettingsModalId;
  user: CurrentUserProfile;
  displayName: string;
  accountEmail: string;
  blockedUsers: BlockedUserSummary[];
  notificationPrefs: NotificationPrefs;
  onClose: () => void;
  onUnblockUser: (profileId: string) => void;
  onUpdateNotificationPrefs: (next: NotificationPrefs) => void;
  onOpenEditProfile: () => void;
  onUpdateCity?: (city: string | null) => Promise<void> | void;
  hasPassword?: boolean;
  onPasswordUpdated?: () => Promise<void> | void;
  onDeactivateAccount: (mode: 'freeze' | 'delete') => void;
  onNotify: (message: string) => void;
}

export function ProfileSettingsModals({
  activeModal,
  user,
  displayName,
  accountEmail,
  blockedUsers,
  notificationPrefs,
  onClose,
  onUnblockUser,
  onUpdateNotificationPrefs,
  onOpenEditProfile,
  hasPassword = true,
  onPasswordUpdated,
  onDeactivateAccount,
  onNotify,
}: ProfileSettingsModalsProps) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [pwLoading, setPwLoading] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  // 3-tab legal hub
  const [legalTab, setLegalTab] = useState<LegalHubTab>('kvkk');

  const isSyntheticInternalEmail = accountEmail.trim().toLowerCase().endsWith('@users.karsilas.internal');
  const displayableEmail = isSyntheticInternalEmail ? '' : accountEmail;

  // Beta feedback & safety report state
  const [feedbackTopic, setFeedbackTopic] = useState<FeedbackTopicId>('beta_feedback');
  const [feedbackEmail, setFeedbackEmail] = useState(displayableEmail);
  const [feedbackDescription, setFeedbackDescription] = useState('');
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackRecords, setFeedbackRecords] = useState<FeedbackRecord[]>(() =>
    loadFeedbackRecords()
  );

  // Browser notification permission indicator
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    () =>
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported'
  );

  useEffect(() => {
    if (activeModal === 'help') {
      setFeedbackEmail(displayableEmail);
      setFeedbackError(null);
      setFeedbackRecords(loadFeedbackRecords());
    }
    if (activeModal === 'privacy') {
      setLegalTab('kvkk');
    }
    if (activeModal === 'notifications' && typeof window !== 'undefined' && 'Notification' in window) {
      setNotifPermission(Notification.permission);
    }
  }, [activeModal, displayableEmail]);

  const handleClose = useCallback(() => {
    setNewPassword('');
    setConfirmPassword('');
    setPwError(null);
    setPwSuccess(null);
    setDeleteConfirmText('');
    setFeedbackError(null);
    onClose();
  }, [onClose]);

  useSwipeBack({
    enabled: activeModal !== null,
    historyKey: activeModal ? `profile-modal-${activeModal}` : undefined,
    onSwipeBack: handleClose,
  });

  if (!activeModal) return null;

  const isHardDeleteConfirmed =
    deleteConfirmText.trim().toLocaleUpperCase('tr-TR') === 'SİL' ||
    deleteConfirmText.trim().toUpperCase() === 'SIL';

  const resolvedAutoCity = normalizeTurkishCityName(user.city);
  const resolvedAutoDistrict = user.district?.trim() || null;

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);
    setPwLoading(true);
    const result = hasPassword
      ? await updateAccountPassword(newPassword, confirmPassword)
      : await createAccountPassword(newPassword, confirmPassword);
    setPwLoading(false);

    if (!result.ok) {
      setPwError(translateAuthError(result.error));
      return;
    }

    const msg =
      result.message ?? (hasPassword ? 'Şifren başarıyla güncellendi.' : 'Şifren oluşturuldu.');
    setPwSuccess(msg);
    setNewPassword('');
    setConfirmPassword('');
    onNotify(msg);
    await onPasswordUpdated?.();
  };

  const handleToggleNotif = (key: keyof NotificationPrefs) => {
    const turningOn = !notificationPrefs[key];
    const next = { ...notificationPrefs, [key]: turningOn };
    onUpdateNotificationPrefs(next);

    if (key === 'soundEnabled' && turningOn) {
      playNotificationChime('default');
    }
  };

  const handleRequestBrowserNotifPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
      if (perm === 'granted') {
        onNotify('Tarayıcı bildirim izni açıldı.');
      }
    } catch {
      // ignore browser permission dialog errors
    }
  };

  const handleFeedbackSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    const res = submitFeedbackRecord({
      topic: feedbackTopic,
      contactEmail: feedbackEmail,
      description: feedbackDescription,
    });
    if (!res.ok) {
      setFeedbackError(res.error ?? 'Bildirim oluşturulamadı.');
      return;
    }
    setFeedbackRecords(res.records);
    setFeedbackDescription('');
    onNotify(
      `Geri bildirimin alındı (${res.record?.referenceCode}). Ekibimiz inceleyip sana dönüş yapacaktır.`
    );
  };

  const modalTitle: Record<Exclude<ProfileSettingsModalId, null>, string> = {
    blocked: 'Engellenen Kullanıcılar',
    account: 'Hesap Bilgileri',
    password: hasPassword ? 'Şifre Değiştir' : 'Şifre Oluştur',
    notifications: 'Bildirim Ayarları',
    help: 'Yardım ve Destek',
    privacy: 'Gizlilik ve Şartlar',
    delete: 'Hesabı Dondur / Kalıcı Sil',
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-settings-modal-title"
      data-testid={activeModal === 'privacy' ? 'legal-hub-modal' : `profile-modal-${activeModal}`}
      className="absolute inset-0 z-[90] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
    >
      <div className="w-full max-w-[398px] max-h-[86%] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 shadow-[0_20px_50px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden animate-toast-enter">
        {/* Modal Header */}
        <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <h2
            id="profile-settings-modal-title"
            className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] tracking-tight truncate"
          >
            {modalTitle[activeModal]}
          </h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Kapat"
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/12 text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={2.2} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {activeModal === 'blocked' && (
            <>
              {blockedUsers.length === 0 ? (
                <div className="py-8 text-center space-y-2.5">
                  <div className="mx-auto w-12 h-12 rounded-2xl bg-slate-100 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 flex items-center justify-center">
                    <UserX className="w-5 h-5 text-slate-500 dark:text-[#94A3B8]" strokeWidth={2} />
                  </div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                    Engellenen kullanıcı yok
                  </p>
                  <p className="text-xs text-slate-500 dark:text-[#94A3B8] max-w-[260px] mx-auto leading-relaxed">
                    Sohbette bildirdiğin veya engellediğin kişiler burada görünür ve radarda bir
                    daha karşına çıkmaz.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200/80 dark:divide-white/[0.07] rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/10 overflow-hidden">
                  {blockedUsers.map((person) => {
                    const initial = (person.displayName.trim().charAt(0) || '?').toLocaleUpperCase('tr-TR');
                    return (
                      <div
                        key={person.id}
                        data-testid={`blocked-user-row-${person.id}`}
                        className="px-3.5 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {person.avatarUrl ? (
                            <img
                              src={person.avatarUrl}
                              alt={person.displayName}
                              className="w-9 h-9 rounded-full object-cover border border-slate-200 dark:border-white/12 shrink-0 bg-slate-200 dark:bg-[#161C34]"
                            />
                          ) : (
                            <div
                              aria-hidden="true"
                              className="w-9 h-9 rounded-full bg-slate-200/90 dark:bg-white/[0.08] border border-slate-300/70 dark:border-white/12 flex items-center justify-center text-xs font-bold text-slate-700 dark:text-[#E2E8F0] shrink-0"
                            >
                              {initial}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p
                              data-testid="blocked-user-display-name"
                              className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC] truncate"
                            >
                              {person.displayName}
                            </p>
                            {person.areaLabel && (
                              <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
                                {person.areaLabel}
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onUnblockUser(person.id)}
                          className="min-h-[34px] px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 dark:bg-white/[0.07] dark:hover:bg-white/12 dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] transition-colors cursor-pointer shrink-0"
                        >
                          Engeli Kaldır
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {activeModal === 'account' && (
            <div className="space-y-3">
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-200/75 dark:divide-white/[0.06]">
                {user.username && (
                  <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-[#94A3B8] shrink-0">
                      <AtSign className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                      Kullanıcı Adı
                    </span>
                    <span
                      data-testid="account-modal-username"
                      className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] truncate"
                    >
                      @{user.username}
                    </span>
                  </div>
                )}
                {displayableEmail && (
                  <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-[#94A3B8] shrink-0">
                      <Mail className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                      E-posta
                    </span>
                    <span className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                      {displayableEmail}
                    </span>
                  </div>
                )}
                <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-[#94A3B8] shrink-0">
                    <User className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                    Görünen Ad
                  </span>
                  <span
                    data-testid="account-modal-name"
                    className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] truncate"
                  >
                    {displayName}
                  </span>
                </div>
                <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-[#94A3B8] shrink-0">
                    <Calendar className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                    Yaş
                  </span>
                  <span
                    data-testid="account-modal-age"
                    className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] tabular-nums"
                  >
                    {resolveAccountDisplayAge(user.birthDate, user.age)}
                  </span>
                </div>
                <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-[#94A3B8] shrink-0">
                    <Users className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                    Cinsiyet
                  </span>
                  <span
                    data-testid="account-modal-gender"
                    className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC]"
                  >
                    {user.gender ? GENDER_LABELS[user.gender] : 'Belirtilmedi'}
                  </span>
                </div>
                <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-[#94A3B8] shrink-0">
                    <Briefcase className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                    Meslek
                  </span>
                  <span
                    data-testid="account-modal-profession"
                    className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] truncate"
                  >
                    {user.occupation?.trim() || 'Belirtilmedi'}
                  </span>
                </div>
                <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-[#94A3B8] shrink-0">
                    <MapPin className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                    Konum
                  </span>
                  <span
                    data-testid="account-modal-city"
                    className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] truncate text-right"
                  >
                    {resolvedAutoCity
                      ? `Otomatik konum: ${resolvedAutoCity}${resolvedAutoDistrict ? ` / ${resolvedAutoDistrict}` : ''}`
                      : 'Konum izniyle otomatik belirlenir'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  handleClose();
                  onOpenEditProfile();
                }}
                className="w-full min-h-[44px] rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 dark:bg-white/[0.08] dark:hover:bg-white/12 dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] transition-colors cursor-pointer"
              >
                Profil Bilgilerini Düzenle
              </button>
            </div>
          )}

          {activeModal === 'password' && (
            <form onSubmit={handlePasswordSubmit} className="space-y-3.5">
              <p className="text-xs text-slate-500 dark:text-[#94A3B8] leading-relaxed">
                {hasPassword
                  ? 'Hesap güvenliğin için güçlü bir şifre belirle.'
                  : 'Hesabın için en az 6 karakterlik yeni bir şifre oluştur.'}
              </p>

              <div>
                <label htmlFor="modal-new-password" className="block text-xs text-slate-600 dark:text-[#94A3B8] mb-1.5">
                  Yeni Şifre
                </label>
                <div className="relative">
                  <KeyRound
                    className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={2}
                  />
                  <input
                    id="modal-new-password"
                    type={showNewPw ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={hasPassword ? 'Güçlü bir şifre oluşturun' : 'En az 6 karakter'}
                    autoComplete="new-password"
                    className="w-full max-w-full min-w-0 box-border min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#101426] border border-slate-200 dark:border-white/12 pl-10 pr-11 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw((prev) => !prev)}
                    aria-label={showNewPw ? 'Yeni şifreyi gizle' : 'Yeni şifreyi göster'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
                  >
                    {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {hasPassword &&
                  newPassword.length > 0 &&
                  (() => {
                    const pw = checkPasswordStrength(newPassword);
                    return (
                      <div
                        data-testid="modal-password-rules"
                        className="mt-2 flex flex-wrap gap-1.5 text-[10.5px] animate-toast-enter"
                      >
                        {[
                          { label: 'En az 8 karakter', ok: pw.minLength },
                          { label: 'Büyük harf', ok: pw.hasUppercase },
                          { label: 'Küçük harf', ok: pw.hasLowercase },
                          { label: 'Rakam', ok: pw.hasNumber },
                          { label: 'Özel karakter', ok: pw.hasSpecial },
                        ].map((rule) => (
                          <span
                            key={rule.label}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border transition-colors ${
                              rule.ok
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-[#10B981]/12 dark:border-[#10B981]/35 dark:text-[#6EE7B7]'
                                : 'bg-slate-100 border-slate-200 text-slate-500 dark:bg-[#070913] dark:border-white/[0.08] dark:text-[#94A3B8]'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3 shrink-0" strokeWidth={2.2} />
                            <span>{rule.label}</span>
                          </span>
                        ))}
                      </div>
                    );
                  })()}
              </div>

              <div>
                <label
                  htmlFor="modal-confirm-password"
                  className="block text-xs text-slate-600 dark:text-[#94A3B8] mb-1.5"
                >
                  Yeni Şifre (Tekrar)
                </label>
                <div className="relative">
                  <KeyRound
                    className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={2}
                  />
                  <input
                    id="modal-confirm-password"
                    type={showConfirmPw ? 'text' : 'password'}
                    placeholder="Güçlü bir şifre oluşturun"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    className="w-full max-w-full min-w-0 box-border min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#101426] border border-slate-200 dark:border-white/12 pl-10 pr-11 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPw((prev) => !prev)}
                    aria-label={showConfirmPw ? 'Tekrar şifresini gizle' : 'Tekrar şifresini göster'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
                  >
                    {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {pwError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/30 rounded-xl px-3 py-2"
                >
                  {pwError}
                </p>
              )}

              {pwSuccess && (
                <p
                  role="status"
                  className="text-xs font-medium text-emerald-700 dark:text-[#6EE7B7] bg-emerald-50 dark:bg-[#10B981]/12 border border-emerald-200 dark:border-[#10B981]/35 rounded-xl px-3 py-2 flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={2} />
                  <span>{pwSuccess}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={pwLoading}
                data-testid="password-modal-submit-btn"
                className="w-full min-h-[46px] rounded-xl bg-neon-gradient hover:brightness-110 shadow-none dark:shadow-neon-dual text-white font-semibold text-sm transition-all cursor-pointer disabled:opacity-60"
              >
                {pwLoading
                  ? hasPassword
                    ? 'Güncelleniyor...'
                    : 'Oluşturuluyor...'
                  : hasPassword
                    ? 'Şifreyi Güncelle'
                    : 'Şifre Oluştur'}
              </button>
            </form>
          )}

          {activeModal === 'notifications' && (
            <div className="space-y-3" data-testid="notifications-settings-list">
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-200/75 dark:divide-white/[0.06]">
                {(
                  [
                    {
                      key: 'enabled',
                      title: 'Bildirimler',
                      desc: 'Uygulama içi ve tarayıcı bildirimlerini aç veya kapat.',
                      Icon: Bell,
                    },
                    {
                      key: 'soundEnabled',
                      title: 'Bildirim Sesi',
                      desc: 'Yeni istek, eşleşme ve mesaj geldiğinde hafif bildirim sesi çal.',
                      Icon: Volume2,
                    },
                    {
                      key: 'newMatches',
                      title: 'Tanışma İstekleri ve Eşleşmeler',
                      desc: 'Yeni tanışma isteği veya karşılıklı eşleşme olduğunda anında uyar.',
                      Icon: Bell,
                    },
                    {
                      key: 'messages',
                      title: 'Mesajlar',
                      desc: 'Aktif 10 dakikalık sohbetlerden yeni mesaj geldiğinde uyar.',
                      Icon: Bell,
                    },
                    {
                      key: 'radarTimerReminder',
                      title: 'Sohbet Süre Uyarıları',
                      desc: '10 dakikalık sohbette son 2 dakika ve son 1 dakika kaldığında hatırlat.',
                      Icon: Clock,
                    },
                  ] as const
                ).map((item) => {
                  const enabled = notificationPrefs[item.key];
                  const isSubSettingDisabled =
                    item.key !== 'enabled' && !notificationPrefs.enabled;
                  const RowIcon = item.Icon;
                  return (
                    <div
                      key={item.key}
                      className={`px-3.5 py-3 flex items-center justify-between gap-3 transition-opacity ${
                        isSubSettingDisabled ? 'opacity-50' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC] flex items-center gap-1.5">
                          <RowIcon className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                          <span>{item.title}</span>
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5 leading-snug">
                          {item.desc}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        data-testid={`notif-toggle-${item.key}`}
                        aria-checked={enabled}
                        aria-label={item.title}
                        disabled={isSubSettingDisabled}
                        onClick={() => handleToggleNotif(item.key)}
                        className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                          enabled
                            ? 'bg-neon-gradient dark:shadow-neon-cyan'
                            : 'bg-slate-300 dark:bg-white/15'
                        }`}
                      >
                        <span
                          className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                            enabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>

              {notifPermission === 'default' && (
                <button
                  type="button"
                  data-testid="request-browser-notif-btn"
                  onClick={() => void handleRequestBrowserNotifPermission()}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/12 dark:hover:bg-[#00E5FF]/20 dark:border-[#00E5FF]/35 text-xs font-semibold dark:text-[#00E5FF] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Bell className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                  <span>Tarayıcı Bildirimlerine İzin Ver</span>
                </button>
              )}

              <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-relaxed px-1">
                {notifPermission === 'granted'
                  ? 'Tarayıcı bildirim izni açık. Sekme arka plandayken yeni karşılaşma ve mesajlarda anında uyarılırsın.'
                  : notifPermission === 'denied'
                    ? 'Tarayıcı bildirim izni engellenmiş görünüyor. Bildirim almak için tarayıcı site ayarlarından izin verebilirsin.'
                    : notifPermission === 'unsupported'
                      ? 'Bu tarayıcı arka plan web bildirimlerini desteklemiyor; uygulama içi bildirimlerin aktif.'
                      : 'Arka plan bildirimleri almak istersen yukarıdaki düğmeden tarayıcı izni verebilirsin.'}
              </p>
            </div>
          )}

          {activeModal === 'help' && (
            <div className="space-y-4">
              <SafetyPillarsCard />

              <form
                onSubmit={handleFeedbackSubmit}
                data-testid="feedback-form"
                className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/10 p-3.5 space-y-3"
              >
                <div className="flex items-center gap-2 text-slate-900 dark:text-[#F8FAFC]">
                  <Scale className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                  <div>
                    <h3 className="text-xs font-bold">
                      Yardım, Geri Bildirim &amp; Güvenlik Talebi
                    </h3>
                    <p className="text-[10.5px] text-slate-500 dark:text-[#94A3B8]">
                      Önerilerini, teknik hataları veya güvenlik bildirimlerini ilet.
                    </p>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="feedback-topic-select"
                    className="block text-[11px] text-slate-600 dark:text-[#94A3B8] mb-1"
                  >
                    Bildirim Konusu
                  </label>
                  <select
                    id="feedback-topic-select"
                    data-testid="feedback-topic-select"
                    value={feedbackTopic}
                    onChange={(e) => setFeedbackTopic(e.target.value as FeedbackTopicId)}
                    className="w-full min-h-[40px] rounded-xl bg-white dark:bg-[#070913] border border-slate-200 dark:border-white/12 px-3 text-xs text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF]"
                  >
                    {FEEDBACK_TOPICS.map((topic) => (
                      <option key={topic.id} value={topic.id}>
                        {topic.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="feedback-email-input"
                    className="block text-[11px] text-slate-600 dark:text-[#94A3B8] mb-1"
                  >
                    İletişim E-postası
                  </label>
                  <input
                    id="feedback-email-input"
                    data-testid="feedback-email-input"
                    type="email"
                    value={feedbackEmail}
                    onChange={(e) => setFeedbackEmail(e.target.value)}
                    placeholder="E-posta adresiniz"
                    className="w-full max-w-full min-w-0 box-border min-h-[44px] rounded-xl bg-white dark:bg-[#070913] border border-slate-200 dark:border-white/12 px-3 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/50 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="feedback-description-input"
                    className="block text-[11px] text-slate-600 dark:text-[#94A3B8] mb-1"
                  >
                    Açıklama (en az 10 karakter)
                  </label>
                  <textarea
                    id="feedback-description-input"
                    data-testid="feedback-description-input"
                    rows={3}
                    value={feedbackDescription}
                    onChange={(e) => {
                      setFeedbackDescription(e.target.value.slice(0, 400));
                      setFeedbackError(null);
                    }}
                    placeholder="Gözlemlediğin sorunu, önerini veya güvenlik talebini yaz..."
                    className="w-full rounded-xl bg-white dark:bg-[#070913] border border-slate-200 dark:border-white/12 px-3 py-2 text-xs text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/50 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] resize-none"
                  />
                </div>

                {feedbackError && (
                  <p role="alert" className="text-[11px] font-medium text-red-600 dark:text-[#FCA5A5]">
                    {feedbackError}
                  </p>
                )}

                <button
                  type="submit"
                  data-testid="feedback-submit-btn"
                  className="w-full min-h-[42px] rounded-xl bg-neon-gradient hover:brightness-110 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Bildirimi Gönder</span>
                </button>
              </form>

              {feedbackRecords.length > 0 && (
                <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8]">
                    Gönderilen Bildirimlerim
                  </p>
                  <div className="space-y-2">
                    {feedbackRecords.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl bg-white dark:bg-[#070913] border border-slate-200/80 dark:border-white/[0.07] p-2.5 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-bold text-cyan-600 dark:text-[#00E5FF]">
                            {item.referenceCode}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-400/30 text-[10px] font-semibold dark:text-emerald-300">
                            {item.status}
                          </span>
                        </div>
                        <p className="text-[11px] font-semibold text-slate-900 dark:text-[#F8FAFC]">
                          {item.topicLabel}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] line-clamp-2">
                          {item.description}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-1 text-[11px] text-slate-600 dark:text-[#94A3B8] leading-relaxed">
                <div className="flex items-center gap-2 text-xs text-slate-900 dark:text-[#F8FAFC] font-semibold mb-1">
                  <HelpCircle className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
                  <span>Doğrudan İletişim</span>
                </div>
                <p>
                  Destek ve Güvenlik:{' '}
                  <a
                    href={`mailto:${SUPPORT_EMAIL}`}
                    className="font-semibold text-cyan-600 dark:text-[#00E5FF] hover:underline"
                  >
                    {SUPPORT_EMAIL}
                  </a>
                </p>
                <p>
                  Web:{' '}
                  <a
                    href={OFFICIAL_WEB_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-slate-900 dark:text-[#F8FAFC] hover:text-cyan-600 dark:hover:text-[#00E5FF]"
                  >
                    {OFFICIAL_WEB_URL}
                  </a>
                </p>
              </div>
            </div>
          )}

          {activeModal === 'privacy' && (
            <div className="space-y-3.5">
              {/* 3 Clean Legal Tabs */}
              <div
                role="tablist"
                aria-label="Yasal bilgi sekmeleri"
                className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-slate-100 dark:bg-[#070913] border border-slate-200/80 dark:border-white/10"
              >
                {(
                  [
                    { id: 'kvkk', label: 'KVKK Aydınlatma' },
                    { id: 'policy5651', label: '5651 & Güvenlik' },
                    { id: 'imprint', label: 'Künye & İletişim' },
                  ] as const
                ).map((tab) => {
                  const active = legalTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`legal-tab-${tab.id}`}
                      onClick={() => setLegalTab(tab.id)}
                      className={`min-h-[34px] px-1.5 rounded-xl text-[10.5px] font-bold transition-all cursor-pointer shadow-none transform-gpu ${
                        active
                          ? 'bg-neon-gradient text-white'
                          : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {legalTab === 'kvkk' && (
                <div data-testid="legal-kvkk-content" className="space-y-2.5">
                  <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.09] p-3.5 flex items-start gap-3">
                    <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-[#10B981]/14 border border-emerald-200 dark:border-[#10B981]/30 flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-[#10B981]" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                        KVKK 2026/347 · Takma Ad Minimizasyonu &amp; Sıfır Biyometri
                      </h3>
                      <p className="text-[11px] text-slate-600 dark:text-[#CBD5E1] mt-1 leading-relaxed">
                        Gerçek ad-soyad, T.C. kimlik numarası, kimlik görseli veya biyometrik yüz
                        verisi toplanmaz. Yalnızca seçtiğin takma ad (nick), e-posta ve isteğe
                        bağlı profil görselin işlenir. Aydınlatma metni açık rızayla hiçbir
                        biçimde tek kutuda birleştirilmez.
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.09] p-3.5 flex items-start gap-3">
                    <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center shrink-0">
                      <MapPin className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                        Yalnızca Aktif Oturum Konumu &amp; 10 dk Sohbet İmhası
                      </h3>
                      <p className="text-[11px] text-slate-600 dark:text-[#CBD5E1] mt-1 leading-relaxed">
                        Konumun yalnızca sen Görünürüm modunu açık tuttuğun sürece işlenir ve
                        kapattığında anında sıfırlanır. Sohbet içerikleri 10 dakika sonunda
                        otomatik olarak silinir.
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.09] p-3.5 flex items-start gap-3">
                    <div className="w-8 h-8 rounded-xl bg-violet-50 dark:bg-[#8B5CF6]/14 border border-violet-200 dark:border-[#8B5CF6]/30 flex items-center justify-center shrink-0">
                      <Server className="w-4 h-4 text-violet-600 dark:text-[#A78BFA]" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                        AB (Frankfurt) Şifreli Altyapı &amp; KVKK m.11
                      </h3>
                      <p className="text-[11px] text-slate-600 dark:text-[#CBD5E1] mt-1 leading-relaxed">
                        Verilerin şifreli AB (Frankfurt) Supabase altyapısında standart sözleşme
                        güvenceleriyle korunur. KVKK m.11 kapsamındaki silme, erişim ve düzeltme
                        haklarını Profil ekranından veya{' '}
                        <strong className="text-slate-900 dark:text-[#F8FAFC]">{SUPPORT_EMAIL}</strong> üzerinden
                        kullanabilirsin.
                      </p>
                    </div>
                  </div>

                  <a
                    href={LEGAL_HUB_URLS.kvkk}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="legal-ext-kvkk"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/10 dark:hover:bg-[#00E5FF]/18 dark:border-[#00E5FF]/30 text-xs font-semibold dark:text-[#00E5FF] flex items-center justify-between gap-2 transition-colors"
                  >
                    <span>KVKK Aydınlatma Metni (Web)</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                  </a>
                </div>
              )}

              {legalTab === 'policy5651' && (
                <div data-testid="legal-5651-content" className="space-y-2.5">
                  <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.09] p-3.5 flex items-start gap-3">
                    <div className="w-8 h-8 rounded-xl bg-pink-50 dark:bg-[#EC4899]/14 border border-pink-200 dark:border-[#EC4899]/30 flex items-center justify-center shrink-0">
                      <Clock className="w-4 h-4 text-pink-600 dark:text-[#EC4899]" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                        10 dk Sohbet Silme vs. 2 Yıllık İzole 5651 Trafik Logları
                      </h3>
                      <p className="text-[11px] text-slate-600 dark:text-[#CBD5E1] mt-1 leading-relaxed">
                        Sohbet mesaj içerikleri 10 dakika sonunda otomatik silinir. Buna karşılık
                        5651 sayılı Kanun ve 7590 sayılı düzenlemeler gereği zorunlu olan teknik
                        trafik kayıtları (IP adresi, kaynak/hedef port, zaman damgası ve SHA-256
                        hash bütünlüğü — mesaj içeriği hariç) izole güvenlik ortamında{' '}
                        <strong className="text-slate-900 dark:text-[#F8FAFC]">2 yıl</strong> boyunca saklanır.
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.09] p-3.5 flex items-start gap-3">
                    <div className="w-8 h-8 rounded-xl bg-red-50 dark:bg-[#EF4444]/14 border border-red-200 dark:border-[#EF4444]/35 flex items-center justify-center shrink-0">
                      <ShieldAlert className="w-4 h-4 text-red-600 dark:text-[#EF4444]" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                        2–4 Saat Hızlı Kaldırma &amp; 18+ Sıfır Tolerans
                      </h3>
                      <p className="text-[11px] text-slate-600 dark:text-[#CBD5E1] mt-1 leading-relaxed">
                        Karşılaş yalnızca 18 yaş ve üzeri kullanıcılar içindir. 18 yaş altı
                        şüphesi, taciz, dolandırıcılık ve acil güvenlik ihbarları en geç{' '}
                        <strong className="text-emerald-700 dark:text-emerald-300">2–4 saat içinde</strong> incelenir;
                        ihlal tespitinde hesap derhal kapatılır.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2 pt-0.5">
                    <a
                      href={LEGAL_HUB_URLS.privacy5651}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="legal-ext-gizlilik"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/10 dark:hover:bg-[#00E5FF]/18 dark:border-[#00E5FF]/30 text-xs font-semibold dark:text-[#00E5FF] flex items-center justify-between gap-2 transition-colors"
                    >
                      <span>Gizlilik &amp; 5651 Politikası (Web)</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                    </a>
                    <a
                      href={LEGAL_HUB_URLS.terms}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="legal-ext-kosullar"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 dark:bg-white/[0.05] dark:hover:bg-white/10 dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] flex items-center justify-between gap-2 transition-colors"
                    >
                      <span>Kullanım Koşulları (Web)</span>
                      <ExternalLink className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} />
                    </a>
                  </div>
                </div>
              )}

              {legalTab === 'imprint' && (
                <div data-testid="legal-imprint-content" className="space-y-2.5">
                  <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.09] p-3.5 space-y-2.5 text-[11px] text-slate-600 dark:text-[#CBD5E1]">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-[#F8FAFC] font-bold text-xs mb-1">
                      <Building2 className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" />
                      <span>Künye ve İletişim</span>
                    </div>
                    {[
                      ['Platform', 'Karşılaş'],
                      ['Web', OFFICIAL_WEB_URL],
                      ['İletişim & Destek', SUPPORT_EMAIL],
                      ['Acil Kaldırma Süresi', 'Usule uygun ihbarlarda en geç 2–4 saat'],
                      ['Yaş Sınırı', 'Yalnızca 18 yaş ve üzeri'],
                    ].map(([label, val]) => (
                      <div
                        key={label}
                        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 py-1.5 border-b border-slate-200/75 dark:border-white/[0.06] last:border-b-0"
                      >
                        <span className="text-slate-500 dark:text-[#94A3B8]">{label}</span>
                        <span className="font-semibold text-slate-900 dark:text-[#F8FAFC] sm:text-right">{val}</span>
                      </div>
                    ))}
                  </div>

                  <a
                    href={LEGAL_HUB_URLS.imprint}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="legal-ext-kunye"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/10 dark:hover:bg-[#00E5FF]/18 dark:border-[#00E5FF]/30 text-xs font-semibold dark:text-[#00E5FF] flex items-center justify-between gap-2 transition-colors"
                  >
                    <span>Künye ve İletişim (Web)</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                  </a>
                </div>
              )}
            </div>
          )}

          {activeModal === 'delete' && (
            <div className="space-y-3.5">
              {/* Option 1: Account Freeze */}
              <div
                data-testid="account-freeze-card"
                className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.09] p-3.5 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
                    <PauseCircle className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">Hesabı Geçici Dondur</h3>
                    <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5 leading-relaxed">
                      Görünürlüğünü ve konum kaydını duraklatır. Hesabın silinmez; dilediğin zaman
                      tekrar giriş yaparak devam edebilirsin.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="account-freeze-btn"
                  onClick={() => {
                    handleClose();
                    onDeactivateAccount('freeze');
                  }}
                  className="w-full min-h-[42px] rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 dark:bg-white/[0.07] dark:hover:bg-white/12 dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] transition-colors cursor-pointer"
                >
                  Hesabı Geçici Dondur
                </button>
              </div>

              {/* Option 2: Permanent Hard Delete */}
              <div
                data-testid="account-hard-delete-card"
                className="rounded-2xl bg-red-50/80 dark:bg-[#EF4444]/10 border border-red-200 dark:border-[#EF4444]/35 p-3.5 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-red-100 dark:bg-[#EF4444]/18 border border-red-200 dark:border-[#EF4444]/40 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-4 h-4 text-red-600 dark:text-[#EF4444]" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-red-700 dark:text-[#FCA5A5]">
                      Hesabı Kalıcı Sil (Tüm Verileri Yok Et)
                    </h3>
                    <p className="text-[11px] text-red-700/85 dark:text-[#FECACA]/90 mt-0.5 leading-relaxed">
                      <strong className="text-red-900 dark:text-white">Kalıcı İmha:</strong> Profil kaydın, kör
                      bölgelerin, ayarların ve aktif oturumların geri döndürülemez biçimde silinir.
                    </p>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="hard-delete-confirm-input"
                    className="block text-[11px] font-medium text-red-700 dark:text-[#FECACA] mb-1.5"
                  >
                    Kalıcı silmeyi onaylamak için aşağıya <strong>SİL</strong> yaz:
                  </label>
                  <input
                    id="hard-delete-confirm-input"
                    data-testid="hard-delete-confirm-input"
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="SİL"
                    autoComplete="off"
                    className="w-full max-w-full min-w-0 box-border min-h-[44px] rounded-xl bg-white dark:bg-[#070913] border border-red-300 dark:border-[#EF4444]/40 px-3 text-base font-bold tracking-wider text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/40 focus:outline-none focus:border-red-500 dark:focus:border-[#EF4444]"
                  />
                </div>

                <button
                  type="button"
                  data-testid="account-hard-delete-btn"
                  disabled={!isHardDeleteConfirmed}
                  onClick={() => {
                    if (!isHardDeleteConfirmed) return;
                    handleClose();
                    onDeactivateAccount('delete');
                  }}
                  className={`w-full min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all ${
                    isHardDeleteConfirmed
                      ? 'bg-[#EF4444] hover:bg-[#DC2626] text-white cursor-pointer'
                      : 'bg-slate-200 dark:bg-[#161B2E] border border-slate-300/70 dark:border-white/10 text-slate-500 dark:text-[#94A3B8] cursor-not-allowed'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Hesabı ve Tüm Verileri Kalıcı Sil</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
