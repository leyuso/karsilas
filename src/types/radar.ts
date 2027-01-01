export type IntentId = 'coffee' | 'cowork' | 'event' | 'social';

export type IntentFilter = 'all' | IntentId;

export type DistanceBand = 'very_close' | 'nearby' | 'area';

export type RadarScope = 'near_500m' | 'near_5km' | 'turkey';

export const RADAR_SCOPE_OPTIONS: readonly {
  id: RadarScope;
  label: string;
  radiusMeters: number;
}[] = [
  { id: 'turkey', label: 'Türkiye genelinde', radiusMeters: 2000000 },
  { id: 'near_5km', label: 'Yakın çevrende', radiusMeters: 5000 },
  { id: 'near_500m', label: 'Çok yakınında', radiusMeters: 500 },
];

export type AccountGateState =
  | 'VERIFYING'
  | 'STATUS_UNAVAILABLE'
  | 'UNAUTHENTICATED'
  | 'NOT_REGISTERED'
  | 'FROZEN'
  | 'ONBOARDING_REQUIRED'
  | 'ACTIVE';

export interface AccountStatusResult {
  authenticated: boolean;
  account_state: AccountGateState;
  has_profile: boolean;
  onboarding_completed: boolean;
  is_frozen: boolean;
  radar_scope: RadarScope;
  has_kvkk: boolean;
  has_password: boolean;
  providers: string[];
}

export type VisibilityDurationHours = 1 | 2 | 4;

/** Legacy meter union kept only for auth/session backward compatibility */
export type RadiusMeters = 50 | 150 | 300 | 500 | 1000;

export const DISTANCE_BAND_OPTIONS: readonly {
  id: DistanceBand;
  label: string;
  hint: string;
}[] = [
  { id: 'very_close', label: 'Çok yakında', hint: '500 m çevrende (~50 m yaklaşık mesafe)' },
  { id: 'nearby', label: 'Yakın çevrede', hint: 'Yürüme mesafesi' },
  { id: 'area', label: 'Türkiye Geneli', hint: 'Türkiye geneli' },
];

export const VISIBILITY_DURATION_OPTIONS: readonly {
  hours: VisibilityDurationHours;
  label: string;
  badge?: string;
}[] = [
  { hours: 1, label: '1 saat' },
  { hours: 2, label: '2 saat', badge: 'Varsayılan' },
  { hours: 4, label: '4 saat' },
];

export type AppTab = 'radar' | 'chat' | 'notifications' | 'profile';

export type NotificationType = 'meetup_request' | 'match' | 'message' | 'countdown_warning';

export type NotificationStatus = 'pending' | 'accepted' | 'rejected' | 'info';

export interface AppNotification {
  id: string;
  userId: string;
  actorId?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  status: NotificationStatus;
  referenceId?: string | null;
  isRead: boolean;
  createdAt: string;
  actorName?: string;
  actorAge?: number;
  actorProfession?: string;
  actorGender?: Gender;
  actorAvatarId?: string | null;
  actorAvatarUrl?: string | null;
}

export interface TopBannerNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  avatarUrl?: string | null;
  referenceId?: string | null;
  notificationId?: string;
}

export type Gender = 'male' | 'female' | 'prefer_not_to_say';

export const GENDER_LABELS: Record<Gender, string> = {
  male: 'Erkek',
  female: 'Kadın',
  prefer_not_to_say: 'Belirtmek istemiyorum',
};

export type AccountStatus = 'active' | 'suspended';

export type ReportCategoryId =
  | 'underage_or_urgent_safety'
  | 'venue_trap_suspicion'
  | 'commercial_marketing'
  | 'fake_account'
  | 'harassment';

export interface ProfilePhoto {
  id: string;
  src: string;
  alt: string;
  objectPosition?: string;
  caption?: string;
}

export interface BlindZone {
  id: string;
  label: string;
  category: 'home' | 'work' | 'other';
  radiusMeters: number;
  enabled: boolean;
  simulatedInside: boolean;
  centerWkt?: string;
}

export interface LiveGpsCoordinate {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp: number;
  source: 'gps' | 'fallback';
}

export interface ProfileReport {
  id: string;
  reporterId: string;
  category: ReportCategoryId;
  createdAt: number;
}

export interface BehavioralSignals {
  accountAgeDays: number;
  sameSpotWaveStreak: number;
  venueTrapDemoEnabled?: boolean;
}

export interface CurrentUserProfile {
  id: string;
  /** Unique lowercase username (@handle) */
  username?: string | null;
  /** Display name shown on cards & profile */
  firstName: string;
  lastInitial: string;
  /** Verified adult age derived from birth date */
  age?: number;
  birthDate?: string;
  gender?: Gender;
  occupation?: string;
  city?: string | null;
  district?: string | null;
  neighborhood?: string | null;
  countryCode?: string | null;
  photos: ProfilePhoto[];
  selectedAvatarId?: string | null;
  intent: IntentId;
  liveNote: string;
  isVerified: boolean;
  verifiedAt?: number;
  onboardingCompleted: boolean;
  locationPermissionGranted: boolean;
  kvkkVersion?: string | null;
  kvkkAcceptedAt?: string | null;
  explicitConsentAt?: string | null;
  showInNationwide?: boolean;
}

export interface NearbyProfileRecord {
  id: string;
  /** Display name */
  firstName: string;
  lastInitial: string;
  age?: number;
  gender?: Gender;
  occupation?: string;
  avatarId?: string | null;
  photos: ProfilePhoto[];
  intent: IntentId;
  liveNote: string;
  isVerified: boolean;
  verifiedAt?: number;
  status: AccountStatus;
  /** Coarse server-assigned distance band — never exact coordinates */
  distanceBand?: DistanceBand;
  /** Numeric distance in meters returned by get_nearby_radar_profiles (null in Türkiye Geneli mode) */
  distanceMeters?: number | null;
  /** Cleanly formatted distance or district label (e.g., "320 m", "1.8 km", "Kadıköy") */
  formattedDistanceLabel?: string;
  /** Approximate sort order bucket derived from distanceBand or distanceMeters */
  serverDistanceMeters: number;
  /** True when the row came directly from get_nearby_radar_profiles / get_nearby_profiles RPC */
  fromNearbyRpc?: boolean;
  /** False when the RPC row did not specify a category */
  hasExplicitCategory?: boolean;
  /** Broad city (il) label returned by backend */
  city?: string | null;
  /** Broad district (ilçe) label — never exact coordinates */
  district?: string | null;
  /** Neighborhood (mahalle) label returned by backend */
  neighborhood?: string | null;
  /** Broad neighborhood/city label — never exact coordinates */
  areaLabel: string;
  isOnline?: boolean;
  lastSeenAt?: string | null;
  /** True when current user has previously matched & chatted with this profile */
  hasChattedBefore?: boolean;
  /** Optional server-provided Turkish notice for prior chat */
  previousChatNotice?: string | null;
  sessionExpiresAt: number;
  willMutualMatch: boolean;
  icebreakers: string[];
  demoIncomingReply?: string;
  behavioral: BehavioralSignals;
  uniqueReporterIds: string[];
  reports: ProfileReport[];
}

export interface DiscoveryCardProfile {
  id: string;
  displayName: string;
  age?: number;
  gender?: Gender;
  occupation?: string;
  avatarId?: string | null;
  photos: ProfilePhoto[];
  intent: IntentId;
  hasExplicitCategory?: boolean;
  liveNote: string;
  city?: string | null;
  district?: string | null;
  neighborhood?: string | null;
  areaLabel: string;
  distanceBand?: DistanceBand;
  distanceMeters?: number | null;
  formattedDistanceLabel?: string;
  distanceBandLabel?: string;
  /** Formatted distance ("320 m", "1.8 km") or district name — never raw coordinates */
  distanceLabel?: string;
  isOnline?: boolean;
  lastSeenAt?: string | null;
  hasChattedBefore?: boolean;
  previousChatNotice?: string | null;
  sessionExpiresAt: number;
  status: AccountStatus;
  priorityBadgeText?: string;
}

export type ChatThemeKey = 'default' | 'midnight' | 'ocean' | 'sunset' | 'forest' | 'rose';

export interface ChatMessage {
  id: string;
  senderId: string;
  text: string;
  imageUrl?: string | null;
  createdAt: number;
  deliveredAt?: string | null;
  isRead?: boolean;
  readAt?: string | null;
  editedAt?: string | null;
  isDeleted?: boolean;
  isPinned?: boolean;
  replyToId?: string | null;
  anomalyTriggered?: boolean;
  anomalyTriggers?: string[];
  scamWarningTriggered?: boolean;
}

export interface MatchThread {
  id: string;
  profileId: string;
  displayName: string;
  avatarSrc: string;
  peerGender?: Gender;
  peerAvatarId?: string | null;
  intent: IntentId;
  quotedLiveNote: string;
  createdAt: number;
  /** Server-controlled timer start timestamp (null while waiting for partner to join) */
  timerStartedAt?: number | null;
  /** Server-controlled expiry timestamp (null for new/reopened matches until both users join) */
  expiresAt: number | null;
  /** Server match status (e.g. 'active' | 'ended' | 'expired') */
  status?: 'active' | 'ended' | 'expired' | string | null;
  /** True once the mutual +10 min extension has been used */
  extendedOnce?: boolean;
  /** UUID of the user who requested the +10 min extension (null if none pending) */
  extensionRequestedBy?: string | null;
  /** True when the signed-in user is user_a on the matches row */
  isCurrentUserA?: boolean;
  /** Participant UUID for user_a on public.matches */
  userAId?: string | null;
  /** Participant UUID for user_b on public.matches */
  userBId?: string | null;
  /** UUID of the participant who permanently ended the chat via end_match_chat */
  endedBy?: string | null;
  /** Epoch ms timestamp when the chat was permanently ended via end_match_chat */
  endedAt?: number | null;
  /** Epoch ms timestamp when user_a cleared their own chat history via clear_match_for_user */
  clearedByAAt?: number | null;
  /** Epoch ms timestamp when user_b cleared their own chat history via clear_match_for_user */
  clearedByBAt?: number | null;
  /** True when the current user has blocked this match peer (from get_my_match_block_states) */
  blockedByMe?: boolean;
  /** True when the match peer has blocked the current user (from get_my_match_block_states) */
  blockedByOther?: boolean;
  chatThemeA?: ChatThemeKey;
  chatThemeB?: ChatThemeKey;
  /** Caller's own active chat theme (strictly independent from partner's theme) */
  chatTheme?: ChatThemeKey;
  unreadCount: number;
  messages: ChatMessage[];
  anomalyWarningActive: boolean;
  anomalyWarningText?: string;
  isSupabaseMatch?: boolean;
  partnerIsOnline?: boolean;
  partnerLastSeenAt?: string | null;
}

export interface IntentMeta {
  id: IntentId;
  label: string;
  shortLabel: string;
  placeholderNote: string;
}

export const INTENT_OPTIONS: readonly IntentMeta[] = [
  {
    id: 'coffee',
    label: 'Kahve & Sohbet',
    shortLabel: 'Kahve',
    placeholderNote: 'Cam kenarında filtre kahve molasındayım',
  },
  {
    id: 'cowork',
    label: 'Ortak Çalışma',
    shortLabel: 'Çalışma',
    placeholderNote: 'Sessiz bir masada 1 saatlik odaklanmadayım',
  },
  {
    id: 'event',
    label: 'Etkinlik',
    shortLabel: 'Etkinlik',
    placeholderNote: 'Etkinlik öncesi bahçede kısa bir sohbet',
  },
  {
    id: 'social',
    label: 'Sosyalleşme',
    shortLabel: 'Sosyalleşme',
    placeholderNote: 'Yeni insanlarla samimi bir sohbete açığım',
  },
];

export const REPORT_CATEGORIES: readonly {
  id: ReportCategoryId;
  label: string;
  description: string;
  highPriority?: boolean;
}[] = [
  {
    id: 'underage_or_urgent_safety',
    label: 'Acil Güvenlik / 18 Yaş Altı Şüphesi (Öncelikli)',
    description: '18 yaş altı şüphesi, fiziksel tehdit veya acil güvenlik ihlali — öncelikli inceleme',
    highPriority: true,
  },
  {
    id: 'venue_trap_suspicion',
    label: 'Mekân Tuzağı / Hesap Şüphesi',
    description: 'Belirli bir mekana acil çekme, giriş ücreti veya ticari yönlendirme',
  },
  {
    id: 'commercial_marketing',
    label: 'Ticari Amaç / Dolandırıcılık Şüphesi',
    description: 'IBAN/para talebi, tanıtım, organizatör veya harici uygulama yönlendirmesi',
  },
  {
    id: 'fake_account',
    label: 'Sahte Hesap / Profil',
    description: 'Başkasına ait fotoğraf veya yanıltıcı profil bilgisi',
  },
  {
    id: 'harassment',
    label: 'Rahatsız Edici Davranış',
    description: 'İstenmeyen ısrarcı mesaj veya saygısız üslup',
  },
];

export function getIntentMeta(intent: IntentId): IntentMeta {
  return INTENT_OPTIONS.find((item) => item.id === intent) ?? INTENT_OPTIONS[0];
}
