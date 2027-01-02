import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  HelpCircle,
  KeyRound,
  Mail,
  PauseCircle,
  Scale,
  Send,
  ShieldAlert,
  Trash2,
  UserX,
  Volume2,
  X,
} from 'lucide-react';
import type { CurrentUserProfile } from '../types/radar';
import { UserAvatar } from './UserAvatar';
import {
  checkPasswordStrength,
  createAccountPassword,
  updateAccountPassword,
} from '../services/authService';
import {
  FEEDBACK_TOPICS,
  LEGAL_HUB_URLS,
  OFFICIAL_WEB_URL,
  SUPPORT_EMAIL,
  buildSupportMailtoPayload,
  type FeedbackTopicId,
  type SupportMailtoDraft,
} from '../services/complianceService';
import {
  CHAT_RETENTION_DAYS,
  KUNYE_FIELDS,
  KVKK_SECTIONS,
  KVKK_VERSION_BADGE,
  LEGAL_PAGE_PATHS,
} from '../constants/legal';
import { playNotificationChime } from '../services/notificationSoundService';
import { translateAuthError } from '../utils/authErrors';
import { SafetyPillarsCard } from './TrustGuardModals';
import { useSwipeBack } from '../hooks/useSwipeBack';

import {
  NOTIF_STORAGE_KEY,
  loadNotificationPrefs,
  saveNotificationPrefs,
  type BlockedUserSummary,
  type NotificationPrefs,
  type ProfileSettingsModalId,
} from '../utils/notificationPrefs';
import type { PushSubscriptionStatus } from '../utils/pushNotifications';

export {
  NOTIF_STORAGE_KEY,
  loadNotificationPrefs,
  saveNotificationPrefs,
  type BlockedUserSummary,
  type NotificationPrefs,
  type ProfileSettingsModalId,
};

type LegalHubTab = 'kvkk' | 'policy5651' | 'imprint';

interface ProfileSettingsModalsProps {
  activeModal: ProfileSettingsModalId;
  user: CurrentUserProfile;
  displayName: string;
  accountEmail: string;
  blockedUsers: BlockedUserSummary[];
  mutedMeetupRequesters?: BlockedUserSummary[];
  notificationPrefs: NotificationPrefs;
  pushStatus?: PushSubscriptionStatus;
  pushBusy?: boolean;
  pushMeta?: {
    label: string;
    description: string;
    checked: boolean;
    canToggle: boolean;
    hint?: string;
  };
  onToggleWebPush?: () => Promise<void> | void;
  onClose: () => void;
  onUnblockUser: (profileId: string) => Promise<unknown> | void;
  onUnmuteMeetupRequester?: (profileId: string) => Promise<unknown> | void;
  onUpdateNotificationPrefs: (next: NotificationPrefs) => void;
  onOpenEditProfile: () => void;
  onUpdateCity?: (city: string | null) => Promise<void> | void;
  hasPassword?: boolean;
  onPasswordUpdated?: () => Promise<void> | void;
  onDeactivateAccount: (mode: 'freeze' | 'delete') => Promise<boolean | { ok?: boolean } | void> | void;
  onNotify: (message: string) => void;
}

export function ProfileSettingsModals({
  activeModal,
  user: _user,
  displayName: _displayName,
  accountEmail,
  blockedUsers,
  mutedMeetupRequesters = [],
  notificationPrefs,
  pushStatus = 'unsupported',
  pushBusy = false,
  pushMeta,
  onToggleWebPush,
  onClose,
  onUnblockUser,
  onUnmuteMeetupRequester,
  onUpdateNotificationPrefs,
  onOpenEditProfile: _onOpenEditProfile,
  hasPassword = true,
  onPasswordUpdated,
  onDeactivateAccount,
  onNotify,
}: ProfileSettingsModalsProps) {
  void _user;
  void _displayName;
  void _onOpenEditProfile;
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [pwLoading, setPwLoading] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [busyUnblockIds, setBusyUnblockIds] = useState<Record<string, boolean>>({});
  const [busyUnmuteIds, setBusyUnmuteIds] = useState<Record<string, boolean>>({});
  const [deactivatingMode, setDeactivatingMode] = useState<'freeze' | 'delete' | null>(null);

  // 2-tab legal hub (KVKK stays exclusively on Sign Up)
  const [legalTab, setLegalTab] = useState<LegalHubTab>('policy5651');

  const isSyntheticInternalEmail = accountEmail.trim().toLowerCase().endsWith('@users.karsilas.internal');
  const displayableEmail = isSyntheticInternalEmail ? '' : accountEmail;

  // Support & safety appeal mailto draft state
  const [feedbackTopic, setFeedbackTopic] = useState<FeedbackTopicId>('beta_feedback');
  const [feedbackEmail, setFeedbackEmail] = useState(displayableEmail);
  const [feedbackDescription, setFeedbackDescription] = useState('');
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [preparedSupportDraft, setPreparedSupportDraft] = useState<SupportMailtoDraft | null>(null);
  const [supportCopied, setSupportCopied] = useState(false);

  useEffect(() => {
    if (activeModal === 'help') {
      setFeedbackEmail(displayableEmail);
      setFeedbackError(null);
      setPreparedSupportDraft(null);
      setSupportCopied(false);
    }
    if (activeModal === 'privacy') {
      setLegalTab('policy5651');
    }
  }, [activeModal, displayableEmail]);

  const handleClose = useCallback(() => {
    setNewPassword('');
    setConfirmPassword('');
    setPwError(null);
    setPwSuccess(null);
    setDeleteConfirmText('');
    setFeedbackError(null);
    setPreparedSupportDraft(null);
    setSupportCopied(false);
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

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (pwLoading) return;
    setPwError(null);
    setPwSuccess(null);
    setPwLoading(true);
    try {
      const result = hasPassword
        ? await updateAccountPassword(newPassword, confirmPassword)
        : await createAccountPassword(newPassword, confirmPassword);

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
    } catch (err) {
      setPwError(
        err instanceof Error && err.message.trim()
          ? translateAuthError(err.message)
          : 'Şifre güncellenemedi. Lütfen tekrar dene.'
      );
    } finally {
      setPwLoading(false);
    }
  };

  const handleUnblockClick = async (profileId: string) => {
    if (busyUnblockIds[profileId]) return;
    setBusyUnblockIds((prev) => ({ ...prev, [profileId]: true }));
    try {
      await onUnblockUser(profileId);
    } finally {
      setBusyUnblockIds((prev) => {
        const next = { ...prev };
        delete next[profileId];
        return next;
      });
    }
  };

  const handleUnmuteClick = async (profileId: string) => {
    if (!onUnmuteMeetupRequester || busyUnmuteIds[profileId]) return;
    setBusyUnmuteIds((prev) => ({ ...prev, [profileId]: true }));
    try {
      await onUnmuteMeetupRequester(profileId);
    } finally {
      setBusyUnmuteIds((prev) => {
        const next = { ...prev };
        delete next[profileId];
        return next;
      });
    }
  };

  const handleDeactivateClick = async (mode: 'freeze' | 'delete') => {
    if (deactivatingMode !== null) return;
    if (mode === 'delete' && !isHardDeleteConfirmed) return;
    setDeactivatingMode(mode);
    try {
      const result = await onDeactivateAccount(mode);
      const failed =
        result === false ||
        (typeof result === 'object' && result !== null && result.ok === false);
      if (!failed) {
        handleClose();
      }
    } finally {
      setDeactivatingMode(null);
    }
  };

  const handleToggleNotif = (key: keyof NotificationPrefs) => {
    const turningOn = !notificationPrefs[key];
    const next = { ...notificationPrefs, [key]: turningOn };
    onUpdateNotificationPrefs(next);

    if (key === 'soundEnabled' && turningOn) {
      playNotificationChime('default');
    }
  };

  const handleFeedbackSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    setSupportCopied(false);
    const res = buildSupportMailtoPayload({
      topic: feedbackTopic,
      contactEmail: feedbackEmail,
      description: feedbackDescription,
    });
    if (!res.ok || !res.draft) {
      setFeedbackError(res.error ?? 'E-posta taslağı hazırlanamadı.');
      return;
    }

    setPreparedSupportDraft(res.draft);

    // Trigger native <a href="mailto:..."> launch (never window.open)
    try {
      if (typeof document !== 'undefined') {
        const anchor = document.createElement('a');
        anchor.href = res.draft.mailtoUrl;
        anchor.rel = 'noopener noreferrer';
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      }
    } catch {
      // Fallback panel below still offers direct mailto link & copy button
    }

    onNotify(
      `E-posta taslağı ${res.draft.recipient} için hazırlandı. E-postayı gönderdiğinde talebin ekibimize ulaşır.`
    );
  };

  const handleCopySupportFallback = async () => {
    if (!preparedSupportDraft) return;
    const textToCopy = preparedSupportDraft.copyText;
    let copied = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(textToCopy);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = textToCopy;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setSupportCopied(true);
      onNotify(`Destek adresi (${SUPPORT_EMAIL}) ve mesaj metni kopyalandı.`);
    } else {
      onNotify(`Kopyalanamadı. Mesajını doğrudan ${SUPPORT_EMAIL} adresine gönderebilirsin.`);
    }
  };

  const modalTitle: Record<Exclude<ProfileSettingsModalId, null>, string> = {
    blocked: 'Engellenenler',
    password: hasPassword ? 'Şifre Değiştir' : 'Şifre Oluştur',
    notifications: 'Bildirim Ayarları',
    help: 'Tavsiye / Öneri ve Destek',
    privacy: 'Gizlilik ve Şartlar',
    delete: 'Hesabı Dondur / Kalıcı Sil',
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-settings-modal-title"
      data-testid={activeModal === 'privacy' ? 'legal-hub-modal' : `profile-modal-${activeModal}`}
      className="absolute inset-0 lg:fixed z-[90] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
    >
      <div className="w-full max-w-[398px] lg:max-w-lg max-h-[86%] rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 shadow-[0_20px_50px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden animate-toast-enter">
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
            <div className="space-y-5" data-testid="blocked-users-view">
              {/* Section 1: Fully Blocked Users */}
              <section aria-label="Engellenen Kullanıcılar" className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <UserX
                      className="w-3.5 h-3.5 text-slate-500 dark:text-[#94A3B8] shrink-0"
                      strokeWidth={2.2}
                    />
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] truncate">
                      Engellenen Kullanıcılar
                    </h3>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-400 dark:text-[#64748B] tabular-nums shrink-0">
                    {blockedUsers.length}
                  </span>
                </div>

                {blockedUsers.length === 0 ? (
                  <div className="rounded-2xl bg-slate-50/90 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] px-4 py-5 text-center space-y-1.5">
                    <p className="text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]">
                      Engellenen kullanıcı yok
                    </p>
                    <p className="text-[11.5px] text-slate-500 dark:text-[#94A3B8] leading-relaxed">
                      Engellediğin kişiler burada görünür ve radarda bir daha karşına çıkmaz.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/80 dark:divide-white/[0.07] rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/10 overflow-hidden">
                    {blockedUsers.map((person) => (
                      <div
                        key={person.id}
                        data-testid={`blocked-user-row-${person.id}`}
                        className="px-3.5 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-full overflow-hidden border border-slate-200 dark:border-white/12 shrink-0 bg-slate-200 dark:bg-[#161C34]">
                            <UserAvatar
                              src={person.avatarUrl}
                              alt={person.displayName}
                              className="w-full h-full object-cover"
                            />
                          </div>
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
                          disabled={Boolean(busyUnblockIds[person.id])}
                          onClick={() => void handleUnblockClick(person.id)}
                          className="min-h-[34px] px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 dark:bg-white/[0.07] dark:hover:bg-white/12 dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                        >
                          {busyUnblockIds[person.id] ? 'Kaldırılıyor...' : 'Engeli Kaldır'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Section 2: Meetup Request Restrictions ("İsteği Engellenen") */}
              <section
                aria-label="İsteği Engellenenler"
                data-testid="blocked-meetup-requests-section"
                className="space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <BellOff
                      className="w-3.5 h-3.5 text-amber-600 dark:text-amber-300 shrink-0"
                      strokeWidth={2.2}
                    />
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] truncate">
                      İsteği Engellenen
                    </h3>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-400 dark:text-[#64748B] tabular-nums shrink-0">
                    {mutedMeetupRequesters.length}
                  </span>
                </div>

                {mutedMeetupRequesters.length === 0 ? (
                  <div className="rounded-2xl bg-slate-50/90 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] px-4 py-5 text-center space-y-1.5">
                    <p className="text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]">
                      İsteği engellenen kişi yok
                    </p>
                    <p className="text-[11.5px] text-slate-500 dark:text-[#94A3B8] leading-relaxed">
                      Sana tanışma isteği göndermesini kısıtladığın kişiler burada listelenir.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/80 dark:divide-white/[0.07] rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/10 overflow-hidden">
                    {mutedMeetupRequesters.map((person) => (
                      <div
                        key={person.id}
                        data-testid={`muted-requester-row-${person.id}`}
                        className="px-3.5 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-full overflow-hidden border border-slate-200 dark:border-white/12 shrink-0 bg-slate-200 dark:bg-[#161C34]">
                            <UserAvatar
                              src={person.avatarUrl}
                              alt={person.displayName}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0">
                            <p
                              data-testid="muted-requester-display-name"
                              className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC] truncate"
                            >
                              {person.displayName}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
                              {person.areaLabel || 'Tanışma istekleri kısıtlı'}
                            </p>
                          </div>
                        </div>
                        {onUnmuteMeetupRequester && (
                          <button
                            type="button"
                            data-testid={`unmute-requester-btn-${person.id}`}
                            disabled={Boolean(busyUnmuteIds[person.id])}
                            onClick={() => void handleUnmuteClick(person.id)}
                            className="min-h-[34px] px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 dark:bg-white/[0.07] dark:hover:bg-white/12 dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                          >
                            {busyUnmuteIds[person.id] ? 'Kaldırılıyor...' : 'Kısıtlamayı Kaldır'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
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
              {/* Single Unified Master Switch (App + Push Notifications) */}
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
                      <BellRing className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                          Bildirimler
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                            notificationPrefs.enabled && pushStatus !== 'denied'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-[#10B981]/14 dark:border-[#10B981]/35 dark:text-[#34D399]'
                              : pushStatus === 'denied'
                                ? 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-[#F59E0B]/14 dark:border-[#F59E0B]/35 dark:text-[#FBBF24]'
                                : 'bg-slate-100 border-slate-200 text-slate-600 dark:bg-white/[0.06] dark:border-white/10 dark:text-[#94A3B8]'
                          }`}
                        >
                          {pushBusy
                            ? 'İşleniyor...'
                            : !notificationPrefs.enabled
                              ? 'Kapalı'
                              : pushStatus === 'denied'
                                ? 'İzin Kapalı'
                                : 'Açık'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-snug mt-0.5">
                        {pushMeta?.description ??
                          'Yeni istek, eşleşme ve mesaj bildirimlerini tek yerden yönet.'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    data-testid="web-push-toggle"
                    aria-checked={notificationPrefs.enabled}
                    aria-label="Bildirimler"
                    disabled={pushBusy}
                    onClick={() => {
                      const turningOn = !notificationPrefs.enabled;
                      onUpdateNotificationPrefs({ ...notificationPrefs, enabled: turningOn });
                      if (
                        pushMeta?.canToggle &&
                        onToggleWebPush &&
                        turningOn !== pushMeta.checked
                      ) {
                        void onToggleWebPush();
                      }
                    }}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 shadow-none border-0 overflow-hidden ${
                      pushBusy
                        ? 'bg-slate-200 dark:bg-white/10 opacity-55 cursor-not-allowed'
                        : notificationPrefs.enabled
                          ? 'bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border cursor-pointer'
                          : 'bg-slate-300 dark:bg-white/15 cursor-pointer'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white border border-slate-200/80 dark:border-transparent shadow-none transition-transform ${
                        notificationPrefs.enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {pushMeta?.hint && (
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

              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-200/75 dark:divide-white/[0.06]">
                {(
                  [
                    {
                      key: 'soundEnabled',
                      title: 'Bildirim Sesi',
                      desc: 'Yeni istek, eşleşme ve mesaj geldiğinde hafif bildirim sesi çal.',
                      Icon: Volume2,
                    },
                    {
                      key: 'newMatches',
                      title: 'Tanışma İstekleri ve Eşleşmeler',
                      desc: 'Yeni tanışma isteği veya karşılıklı eşleşme olduğunda uyar.',
                      Icon: Bell,
                    },
                    {
                      key: 'messages',
                      title: 'Mesajlar',
                      desc: 'Aktif süreli sohbetlerden yeni mesaj geldiğinde uyar.',
                      Icon: Bell,
                    },
                    {
                      key: 'radarTimerReminder',
                      title: 'Sohbet Süre Uyarıları',
                      desc: 'Aktif sohbette son 2 dakika ve son 1 dakika kaldığında hatırlat.',
                      Icon: Clock,
                    },
                  ] as const
                ).map((item) => {
                  const enabled = notificationPrefs[item.key];
                  const isSubSettingDisabled = !notificationPrefs.enabled;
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
                    onChange={(e) => {
                      setFeedbackTopic(e.target.value as FeedbackTopicId);
                      setPreparedSupportDraft(null);
                      setSupportCopied(false);
                    }}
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
                    maxLength={254}
                    value={feedbackEmail}
                    onChange={(e) => {
                      setFeedbackEmail(e.target.value.slice(0, 254));
                      setPreparedSupportDraft(null);
                      setSupportCopied(false);
                    }}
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
                    maxLength={400}
                    value={feedbackDescription}
                    onChange={(e) => {
                      setFeedbackDescription(e.target.value.slice(0, 400));
                      setFeedbackError(null);
                      setPreparedSupportDraft(null);
                      setSupportCopied(false);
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
                  <span>E-posta Taslağını Hazırla</span>
                </button>
              </form>

              {preparedSupportDraft && (
                <div
                  data-testid="support-mailto-fallback"
                  role="status"
                  className="rounded-2xl bg-cyan-50/70 dark:bg-[#0B172A] border border-cyan-200/90 dark:border-[#00E5FF]/30 p-3.5 space-y-2.5 animate-toast-enter"
                >
                  <div className="flex items-start gap-2">
                    <Mail
                      className="w-4 h-4 text-cyan-700 dark:text-[#00E5FF] shrink-0 mt-0.5"
                      strokeWidth={2}
                    />
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                        E-posta uygulaman hazırlandı
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                        Talebin{' '}
                        <strong className="text-slate-900 dark:text-[#F8FAFC]">
                          {preparedSupportDraft.recipient}
                        </strong>{' '}
                        adresi için hazırlandı. Bildirimin, e-posta uygulaman üzerinden gönderdiğinde
                        ekibimize ulaşır.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <a
                      href={preparedSupportDraft.mailtoUrl}
                      rel="noopener noreferrer"
                      data-testid="support-open-mailto-btn"
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-neon-gradient hover:brightness-110 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all"
                    >
                      <Mail className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                      <span>E-posta Uygulamasını Aç</span>
                    </a>
                    <button
                      type="button"
                      data-testid="support-copy-fallback-btn"
                      onClick={() => void handleCopySupportFallback()}
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 dark:bg-white/[0.06] dark:hover:bg-white/12 dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      {supportCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300 shrink-0" />
                          <span>Kopyalandı</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 shrink-0" />
                          <span>Adresi ve Metni Kopyala</span>
                        </>
                      )}
                    </button>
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
              {/* 3 Clean Legal Tabs: KVKK, 5651 & Güvenlik, Künye & İletişim */}
              <div
                role="tablist"
                aria-label="Yasal bilgi sekmeleri"
                className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-slate-100 dark:bg-[#070913] border border-slate-200/80 dark:border-white/10"
              >
                {(
                  [
                    { id: 'kvkk', label: 'KVKK' },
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
                      className={`min-h-[34px] px-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer shadow-none transform-gpu truncate ${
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
                <div data-testid="legal-kvkk-content" className="space-y-2.5 text-[11.5px] text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                      KVKK Aydınlatma Metni
                    </span>
                    <span className="text-[10.5px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                      {KVKK_VERSION_BADGE}
                    </span>
                  </div>
                  {KVKK_SECTIONS.map((section) => (
                    <div
                      key={section.id}
                      className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.09] p-3 space-y-1.5"
                    >
                      <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                        {section.heading}
                      </h3>
                      {section.hasLegalHubLink ? (
                        <p>
                          Aydınlatma Metni, Kullanım Koşulları, Gizlilik Politikası, Çocuk Güvenliği
                          ve Künye bilgilerinin güncel metinlerine her zaman{' '}
                          <a
                            href={LEGAL_PAGE_PATHS.kvkk}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-cyan-700 dark:text-[#00E5FF] underline underline-offset-2 break-all"
                          >
                            {LEGAL_HUB_URLS.kvkk}
                          </a>{' '}
                          adresinden ulaşabilirsin.
                        </p>
                      ) : (
                        <p>{section.body}</p>
                      )}
                      {section.bullets && section.bullets.length > 0 && (
                        <ul className="space-y-1 pt-0.5">
                          {section.bullets.map((bullet) => (
                            <li key={bullet.label} className="flex items-start gap-1.5">
                              <span className="text-cyan-600 dark:text-[#00E5FF] font-bold shrink-0" aria-hidden="true">
                                •
                              </span>
                              <span>
                                <strong className="text-slate-900 dark:text-[#F8FAFC]">
                                  {bullet.label}
                                </strong>{' '}
                                {bullet.text}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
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
                        Sohbet Kapanışı, {CHAT_RETENTION_DAYS} Günlük Saklama ve Yedekler
                      </h3>
                      <p className="text-[11px] text-slate-600 dark:text-[#CBD5E1] mt-1 leading-relaxed">
                        Aktif sohbetler 10 dakika sonunda (karşılıklı tek seferlik +10 dakika
                        uzatmada toplam 20 dakika sonunda) yazışmaya kapanır. Kapanan sohbet
                        kayıtları, şikayete konu yasal delil kayıtları hariç en geç{' '}
                        <strong className="text-slate-900 dark:text-[#F8FAFC]">
                          {CHAT_RETENTION_DAYS} gün
                        </strong>{' '}
                        içinde silinir veya anonimleştirilir; hesap silindiğinde otomatik altyapı
                        yedeklerinden 7–30 gün içinde temizlenir.
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.09] p-3.5 flex items-start gap-3">
                    <div className="w-8 h-8 rounded-xl bg-red-50 dark:bg-[#EF4444]/14 border border-red-200 dark:border-[#EF4444]/35 flex items-center justify-center shrink-0">
                      <ShieldAlert className="w-4 h-4 text-red-600 dark:text-[#EF4444]" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                        Önleyici Güvenlik, 18+ Sınırı ve Öncelikli İnceleme
                      </h3>
                      <p className="text-[11px] text-slate-600 dark:text-[#CBD5E1] mt-1 leading-relaxed">
                        Karşılaş yalnızca 18 yaş ve üzeri kullanıcılara yöneliktir; doğum tarihi
                        beyanı ve sunucu tarafı kontrolü uygulanır. Sohbet içi otomatik güvenlik
                        filtresi ve anlık engelleme/şikayet araçları aktiftir. Şikayetler Karşılaş
                        yönetimi tarafından öncelik sırasına göre genellikle{' '}
                        <strong className="text-emerald-700 dark:text-emerald-300">24 saat içinde</strong>{' '}
                        (acil güvenlik ve çocuk güvenliği bildirimleri en yüksek öncelikle) incelenir;
                        ihlal tespitinde içerik kaldırılır ve hesap kalıcı olarak kapatılır.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2 pt-0.5">
                    <a
                      href={LEGAL_PAGE_PATHS.privacy}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="legal-ext-gizlilik"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/10 dark:hover:bg-[#00E5FF]/18 dark:border-[#00E5FF]/30 text-xs font-semibold dark:text-[#00E5FF] flex items-center justify-between gap-2 transition-colors"
                    >
                      <span>Gizlilik Politikası ve Hesap Silme</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                    </a>
                    <a
                      href={LEGAL_PAGE_PATHS.terms}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="legal-ext-kosullar"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 dark:bg-white/[0.05] dark:hover:bg-white/10 dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] flex items-center justify-between gap-2 transition-colors"
                    >
                      <span>Kullanım Koşulları</span>
                      <ExternalLink className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} />
                    </a>
                    <a
                      href={LEGAL_PAGE_PATHS.kvkk}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="legal-ext-kvkk"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 dark:bg-[#10B981]/10 dark:hover:bg-[#10B981]/18 dark:border-[#10B981]/30 text-xs font-semibold dark:text-[#34D399] flex items-center justify-between gap-2 transition-colors"
                    >
                      <span>KVKK Aydınlatma Metni ve Künye</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                    </a>
                    <a
                      href={LEGAL_PAGE_PATHS.childSafety}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="legal-ext-cocuk-guvenligi"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 dark:bg-[#EC4899]/10 dark:hover:bg-[#EC4899]/18 dark:border-[#EC4899]/30 text-xs font-semibold dark:text-[#F472B6] flex items-center justify-between gap-2 transition-colors"
                    >
                      <span>Çocuk Güvenliği Standartları (CSAE / CSAM)</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                    </a>
                  </div>
                </div>
              )}

              {legalTab === 'imprint' && (
                <div data-testid="legal-imprint-content" className="space-y-2.5">
                  <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.09] p-3.5 space-y-2.5 text-[11px] text-slate-600 dark:text-[#CBD5E1]">
                    <div className="flex items-center justify-between gap-2 text-slate-900 dark:text-[#F8FAFC] font-bold text-xs mb-1">
                      <span className="inline-flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" />
                        <span>Künye &amp; İletişim</span>
                      </span>
                      <span className="text-[10.5px] font-medium text-slate-500 dark:text-[#94A3B8]">
                        {KVKK_VERSION_BADGE}
                      </span>
                    </div>
                    {KUNYE_FIELDS.map((item) => (
                      <div
                        key={item.label}
                        className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-0.5 py-1.5 border-b border-slate-200/75 dark:border-white/[0.06] last:border-b-0"
                      >
                        <span className="text-slate-500 dark:text-[#94A3B8] shrink-0">
                          {item.label}
                        </span>
                        {item.href ? (
                          <a
                            href={item.href}
                            className="font-semibold text-cyan-700 dark:text-[#00E5FF] hover:underline sm:text-right break-all"
                          >
                            {item.value}
                          </a>
                        ) : (
                          <span className="font-semibold text-slate-900 dark:text-[#F8FAFC] sm:text-right">
                            {item.value}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={LEGAL_PAGE_PATHS.privacy}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 dark:bg-white/[0.05] dark:hover:bg-white/10 dark:border-white/12 text-[11.5px] font-semibold dark:text-[#F8FAFC] flex items-center justify-between gap-1.5 transition-colors"
                    >
                      <span className="truncate">Gizlilik Politikası</span>
                      <ExternalLink className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} />
                    </a>
                    <a
                      href={LEGAL_PAGE_PATHS.terms}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 dark:bg-white/[0.05] dark:hover:bg-white/10 dark:border-white/12 text-[11.5px] font-semibold dark:text-[#F8FAFC] flex items-center justify-between gap-1.5 transition-colors"
                    >
                      <span className="truncate">Kullanım Koşulları</span>
                      <ExternalLink className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} />
                    </a>
                    <a
                      href={LEGAL_PAGE_PATHS.kvkk}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="legal-ext-kunye"
                      className="min-h-[40px] px-3 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/10 dark:hover:bg-[#00E5FF]/18 dark:border-[#00E5FF]/30 text-[11.5px] font-semibold dark:text-[#00E5FF] flex items-center justify-between gap-1.5 transition-colors"
                    >
                      <span className="truncate">KVKK &amp; Künye</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                    </a>
                    <a
                      href={LEGAL_PAGE_PATHS.childSafety}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 dark:bg-white/[0.05] dark:hover:bg-white/10 dark:border-white/12 text-[11.5px] font-semibold dark:text-[#F8FAFC] flex items-center justify-between gap-1.5 transition-colors"
                    >
                      <span className="truncate">Çocuk Güvenliği</span>
                      <ExternalLink className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} />
                    </a>
                  </div>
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
                  disabled={deactivatingMode !== null}
                  onClick={() => void handleDeactivateClick('freeze')}
                  className="w-full min-h-[42px] rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 dark:bg-white/[0.07] dark:hover:bg-white/12 dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {deactivatingMode === 'freeze' ? 'Donduruluyor...' : 'Hesabı Geçici Dondur'}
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
                      <strong className="text-red-900 dark:text-white">Kalıcı İmha:</strong> Profil kaydın,
                      fotoğrafların, eşleşme ve mesaj geçmişin, ayarların ve aktif oturumların geri
                      döndürülemez biçimde silinir.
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
                    disabled={deactivatingMode !== null}
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="SİL"
                    autoComplete="off"
                    className="w-full max-w-full min-w-0 box-border min-h-[44px] rounded-xl bg-white dark:bg-[#070913] border border-red-300 dark:border-[#EF4444]/40 px-3 text-base font-bold tracking-wider text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/40 focus:outline-none focus:border-red-500 dark:focus:border-[#EF4444] disabled:opacity-50"
                  />
                </div>

                <button
                  type="button"
                  data-testid="account-hard-delete-btn"
                  disabled={!isHardDeleteConfirmed || deactivatingMode !== null}
                  onClick={() => void handleDeactivateClick('delete')}
                  className={`w-full min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all ${
                    isHardDeleteConfirmed && deactivatingMode === null
                      ? 'bg-[#EF4444] hover:bg-[#DC2626] text-white cursor-pointer'
                      : 'bg-slate-200 dark:bg-[#161B2E] border border-slate-300/70 dark:border-white/10 text-slate-500 dark:text-[#94A3B8] cursor-not-allowed'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>
                    {deactivatingMode === 'delete'
                      ? 'Siliniyor...'
                      : 'Hesabı ve Tüm Verileri Kalıcı Sil'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
