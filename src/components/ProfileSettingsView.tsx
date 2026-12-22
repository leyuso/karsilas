import { Suspense, lazy } from 'react';
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  FileText,
  Globe,
  HelpCircle,
  KeyRound,
  Monitor,
  Moon,
  Palette,
  Share2,
  Sun,
  Trash2,
  UserX,
} from 'lucide-react';
import type { CurrentUserProfile } from '../types/radar';
import type { ThemePreference } from '../services/themeService';
import type {
  BlockedUserSummary,
  NotificationPrefs,
  ProfileSettingsModalId,
} from '../utils/notificationPrefs';
import type { PushSubscriptionStatus } from '../utils/pushNotifications';
import { shareInviteLink } from '../utils/inviteShare';
import { KVKK_VERSION_BADGE, LEGAL_PAGE_PATHS } from '../constants/legal';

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
  mutedMeetupRequesters?: BlockedUserSummary[];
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
  onUnmuteMeetupRequester?: (profileId: string) => Promise<void> | void;
  onUpdateNotificationPrefs: (next: NotificationPrefs) => void;
  onOpenEditProfile: () => void;
  onUpdateCity?: (city: string | null) => Promise<void> | void;
  onPasswordUpdated?: () => Promise<void> | void;
  showInNationwide?: boolean;
  savingShowInNationwide?: boolean;
  onToggleShowInNationwide?: (next: boolean) => Promise<void> | void;
  onDeactivateAccount: (mode: 'freeze' | 'delete') => void;
  onNotify: (message: string) => void;
}

export function ProfileSettingsView({
  user,
  displayName,
  accountEmail,
  hasPassword,
  blockedUsers,
  mutedMeetupRequesters = [],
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
  showInNationwide = true,
  savingShowInNationwide = false,
  onToggleShowInNationwide,
  onDeactivateAccount,
  onNotify,
}: ProfileSettingsViewProps) {
  const totalBlockedAndRestrictedCount = blockedUsers.length + mutedMeetupRequesters.length;
  const unifiedNotificationStatusLabel = pushBusy
    ? 'İşleniyor...'
    : !notificationPrefs.enabled
      ? 'Kapalı'
      : pushStatus === 'denied'
        ? 'İzin Kapalı'
        : 'Açık';
  const unifiedNotificationActive = notificationPrefs.enabled && pushStatus !== 'denied';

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

            {/* Nationwide Visibility Toggle ("Türkiye genelinde görün") */}
            <div className="w-full min-h-[60px] px-4 py-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <span className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC] block">
                    Türkiye genelinde görün
                  </span>
                  <span className="text-[11px] leading-snug text-slate-500 dark:text-[#94A3B8] block">
                    Kapatırsan yalnızca yakın çevrendeki aramalarda görünürsün.
                  </span>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showInNationwide}
                aria-label="Türkiye genelinde görün"
                data-testid="profile-nationwide-toggle"
                disabled={savingShowInNationwide || !onToggleShowInNationwide}
                onClick={() => void onToggleShowInNationwide?.(!showInNationwide)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/70 dark:focus-visible:ring-[#00E5FF]/70 ${
                  showInNationwide
                    ? 'bg-cyan-500 dark:bg-[#00E5FF] border-cyan-500 dark:border-[#00E5FF]'
                    : 'bg-slate-200 dark:bg-white/15 border-slate-300 dark:border-white/15'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-4 w-4 rounded-full bg-white dark:bg-[#070913] shadow-sm transition-transform ${
                    showInNationwide ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {/* Blocked Users & Meetup Request Restrictions ("Engellenenler") */}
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
                <div className="min-w-0">
                  <span className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC] truncate block">
                    Engellenenler
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate block">
                    Engellenen kişiler ve isteği engellenenler
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {totalBlockedAndRestrictedCount > 0 && (
                  <span
                    data-testid="profile-blocked-total-count"
                    className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8] tabular-nums"
                  >
                    {totalBlockedAndRestrictedCount}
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

        {/* SECTION 3: Bildirimler (Single Unified Setting) */}
        <section aria-label="Bildirimler" data-testid="profile-section-web-push">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] mb-2.5 px-1">
            Bildirimler
          </h2>

          <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] overflow-hidden">
            <button
              type="button"
              data-testid="profile-notifications-row"
              onClick={() => onSetActiveModal('notifications')}
              className="w-full min-h-[58px] px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                      Bildirim Ayarları
                    </p>
                    <span
                      data-testid="web-push-status-label"
                      className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full border shadow-none ${
                        unifiedNotificationActive
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-[#10B981]/14 dark:border-[#10B981]/35 dark:text-[#34D399]'
                          : pushStatus === 'denied'
                            ? 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-[#F59E0B]/14 dark:border-[#F59E0B]/35 dark:text-[#FBBF24]'
                            : 'bg-slate-100 border-slate-200 text-slate-600 dark:bg-white/[0.06] dark:border-white/10 dark:text-[#94A3B8]'
                      }`}
                    >
                      {unifiedNotificationStatusLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate mt-0.5">
                    Bildirim tercihleri, ses ve sohbet uyarıları
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
            </button>
          </div>
        </section>

        {/* SECTION 4: Destek */}
        <section aria-label="Destek" data-testid="profile-section-privacy">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8] mb-2.5 px-1">
            Destek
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
                    Güvenlik, kullanım koşulları ve künye
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
            </button>

            <button
              type="button"
              data-testid="settings-invite-friend-row"
              onClick={async () => {
                const outcome = await shareInviteLink(user.id);
                if (outcome.method === 'copy') {
                  onNotify('Davet bağlantısı kopyalandı.');
                }
              }}
              className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
                  <Share2 className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                    Arkadaşını Davet Et
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
                    Karşılaş davet bağlantını paylaş veya kopyala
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
                    Tavsiye / Öneri ve Destek
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
                    Geri bildirim, öneri, sorun bildirimi veya güvenlik talebi
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
            </button>
          </div>
        </section>

        {/* Direct Static Legal Page Links */}
        <footer
          data-testid="settings-legal-footer"
          className="pt-1 pb-2 flex flex-col items-center gap-1.5 text-center"
        >
          <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-[#94A3B8]">
            <a
              href={LEGAL_PAGE_PATHS.privacy}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-cyan-700 dark:hover:text-[#00E5FF] underline-offset-2 hover:underline transition-colors"
            >
              Gizlilik Politikası
            </a>
            <span aria-hidden="true" className="opacity-45">
              ·
            </span>
            <a
              href={LEGAL_PAGE_PATHS.terms}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-cyan-700 dark:hover:text-[#00E5FF] underline-offset-2 hover:underline transition-colors"
            >
              Kullanım Koşulları
            </a>
            <span aria-hidden="true" className="opacity-45">
              ·
            </span>
            <a
              href={LEGAL_PAGE_PATHS.kvkk}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-cyan-700 dark:hover:text-[#00E5FF] underline-offset-2 hover:underline transition-colors"
            >
              KVKK &amp; Künye
            </a>
            <span aria-hidden="true" className="opacity-45">
              ·
            </span>
            <a
              href={LEGAL_PAGE_PATHS.childSafety}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-cyan-700 dark:hover:text-[#00E5FF] underline-offset-2 hover:underline transition-colors"
            >
              Çocuk Güvenliği
            </a>
          </div>
          <p className="text-[10.5px] text-slate-400 dark:text-[#64748B]">{KVKK_VERSION_BADGE}</p>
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
            pushStatus={pushStatus}
            pushBusy={pushBusy}
            pushMeta={pushMeta}
            onToggleWebPush={onToggleWebPush}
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
