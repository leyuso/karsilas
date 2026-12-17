import { Suspense, lazy } from 'react';
import {
  AlertCircle,
  Bell,
  BellOff,
  BellRing,
  ChevronLeft,
  ChevronRight,
  FileText,
  HelpCircle,
  KeyRound,
  Mail,
  Monitor,
  Moon,
  Palette,
  Send,
  Sun,
  Trash2,
  UserX,
} from 'lucide-react';
import type { CurrentUserProfile } from '../types/radar';
import { APP_VERSION } from '../constants/appVersion';
import { OFFICIAL_SOCIAL_LINKS, SUPPORT_EMAIL } from '../services/complianceService';
import type { ThemePreference } from '../services/themeService';
import type {
  BlockedUserSummary,
  NotificationPrefs,
  ProfileSettingsModalId,
} from '../utils/notificationPrefs';
import type { PushSubscriptionStatus } from '../utils/pushNotifications';

const ProfileSettingsModals = lazy(() =>
  import('./ProfileSettingsModals').then((m) => ({ default: m.ProfileSettingsModals }))
);

const THEME_OPTIONS: ReadonlyArray<{
  id: ThemePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { id: 'light', label: 'Aydınlık', Icon: Sun },
  { id: 'dark', label: 'Karanlık', Icon: Moon },
  { id: 'system', label: 'Sistem', Icon: Monitor },
];

export interface ProfileSettingsViewProps {
  user: CurrentUserProfile;
  displayName: string;
  accountEmail: string;
  hasPassword: boolean;
  blockedUsers: BlockedUserSummary[];
  mutedMeetupRequesters: BlockedUserSummary[];
  notificationPrefs: NotificationPrefs;
  themePreference: ThemePreference;
  pushStatus: PushSubscriptionStatus;
  pushBusy: boolean;
  pushMeta: {
    label: string;
    description: string;
    checked: boolean;
    canToggle: boolean;
    hint?: string;
  };
  activeModal: ProfileSettingsModalId;
  onSetActiveModal: (modal: ProfileSettingsModalId) => void;
  onCloseSettings: () => void;
  onChangeTheme: (next: ThemePreference) => void;
  onToggleWebPush: () => Promise<void> | void;
  onUnblockUser: (profileId: string) => void;
  onUnmuteMeetupRequester: (profileId: string) => Promise<void> | void;
  onUpdateNotificationPrefs: (next: NotificationPrefs) => void;
  onOpenEditProfile: () => void;
  onUpdateCity?: (city: string | null) => Promise<void> | void;
  onPasswordUpdated?: () => Promise<void> | void;
  onDeactivateAccount: (mode: 'freeze' | 'delete') => void;
  onNotify: (message: string) => void;
}

export function ProfileSettingsView({
  user,
  displayName,
  accountEmail,
  hasPassword,
  blockedUsers,
  mutedMeetupRequesters,
  notificationPrefs,
  themePreference,
  pushStatus,
  pushBusy,
  pushMeta,
  activeModal,
  onSetActiveModal,
  onCloseSettings,
  onChangeTheme,
  onToggleWebPush,
  onUnblockUser,
  onUnmuteMeetupRequester,
  onUpdateNotificationPrefs,
  onOpenEditProfile,
  onUpdateCity,
  onPasswordUpdated,
  onDeactivateAccount,
  onNotify,
}: ProfileSettingsViewProps) {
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
            onClick={onCloseSettings}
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
              onClick={() => onSetActiveModal('password')}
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
              onClick={() => onSetActiveModal('blocked')}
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
              data-testid="profile-muted-requests-row"
              onClick={() => onSetActiveModal('muted_requests')}
              className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-500/14 border border-amber-200 dark:border-amber-400/30 flex items-center justify-center shrink-0">
                  <BellOff className="w-4 h-4 text-amber-600 dark:text-amber-300" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <span className="block text-sm font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                    Tanışma İsteği Engellenenler
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
                    Sana istek gönderemeyen kişiler
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {mutedMeetupRequesters.length > 0 && (
                  <span className="text-xs font-semibold text-amber-600 dark:text-amber-300 tabular-nums">
                    {mutedMeetupRequesters.length}
                  </span>
                )}
                <ChevronRight className="w-4 h-4 text-slate-400 dark:text-[#94A3B8]" strokeWidth={2} />
              </div>
            </button>

            <button
              type="button"
              data-testid="profile-delete-row"
              onClick={() => onSetActiveModal('delete')}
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

        {/* SECTION 3: Bildirimler */}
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
                  onClick={() => void onToggleWebPush()}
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
              onClick={() => onSetActiveModal('notifications')}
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

        {/* SECTION 4: Destek & Sosyal Medya */}
        <section aria-label="Destek ve Sosyal Medya" data-testid="profile-section-privacy">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] mb-2.5 px-1">
            Destek &amp; Sosyal Medya
          </h2>

          <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-200/75 dark:divide-white/[0.08] overflow-hidden">
            <button
              type="button"
              data-testid="profile-legal-hub-row"
              onClick={() => onSetActiveModal('privacy')}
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
              onClick={() => onSetActiveModal('help')}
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

            <div
              data-testid="settings-contact-email-row"
              className="px-4 py-3.5 flex items-center justify-between gap-2"
            >
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                data-testid="contact-email-link"
                className="flex items-center gap-3 min-w-0 flex-1 hover:opacity-90 transition-opacity"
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
                className="min-h-[34px] px-2.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/14 dark:hover:bg-[#00E5FF]/22 dark:border-[#00E5FF]/35 dark:text-[#F8FAFC] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.1} aria-hidden="true" />
                <span>Mail Gönder</span>
              </a>
            </div>

            <div data-testid="settings-social-links" className="px-4 py-3.5 space-y-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8]">
                Bizi Takip Et
              </p>
              <div className="grid grid-cols-2 gap-2">
                {OFFICIAL_SOCIAL_LINKS.map((social) => (
                  <a
                    key={social.id}
                    href={social.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid={`settings-social-link-${social.id}`}
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] border border-slate-200/80 dark:border-white/[0.08] flex items-center gap-2 transition-colors"
                  >
                    <span className="w-6 h-6 rounded-lg bg-white dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/10 flex items-center justify-center shrink-0 text-slate-900 dark:text-[#F8FAFC]">
                      {social.id === 'x' && (
                        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                        </svg>
                      )}
                      {social.id === 'instagram' && (
                        <svg className="w-3.5 h-3.5 text-[#EC4899]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
                          <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                          <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
                        </svg>
                      )}
                      {social.id === 'youtube' && (
                        <svg className="w-3.5 h-3.5 text-[#EF4444]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M23.5 6.2a3.01 3.01 0 0 0-2.12-2.13C19.5 3.56 12 3.56 12 3.56s-7.5 0-9.38.51A3.01 3.01 0 0 0 .5 6.2C0 8.08 0 12 0 12s0 3.92.5 5.8a3.01 3.01 0 0 0 2.12 2.13c1.88.51 9.38.51 9.38.51s7.5 0 9.38-.51a3.01 3.01 0 0 0 2.12-2.13C24 15.92 24 12 24 12s0-3.92-.5-5.8ZM9.6 15.6V8.4l6.27 3.6-6.27 3.6Z" />
                        </svg>
                      )}
                      {social.id === 'tiktok' && (
                        <svg className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z" />
                        </svg>
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-[11.5px] font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">{social.label}</p>
                      <p className="text-[10px] text-slate-500 dark:text-[#94A3B8] truncate">{social.handle}</p>
                    </div>
                  </a>
                ))}
              </div>
            </div>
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
            onClose={() => onSetActiveModal(null)}
            onUnblockUser={onUnblockUser}
            onUnmuteMeetupRequester={onUnmuteMeetupRequester}
            onUpdateNotificationPrefs={onUpdateNotificationPrefs}
            onOpenEditProfile={onOpenEditProfile}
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
