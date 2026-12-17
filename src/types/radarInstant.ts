import type { Gender, RadarScope } from './radar';

export type RadarInstantScope = RadarScope; // 'near_500m' | 'near_5km' | 'turkey'

export interface RawRadarInstantRow {
  id?: string | null;
  instant_id?: string | null;
  user_id?: string | null;
  author_id?: string | null;
  image_url?: string | null;
  caption?: string | null;
  scope?: string | null;
  location_label?: string | null;
  is_live_capture?: boolean | null;
  created_at?: string | null;
  expires_at?: string | null;
  view_count?: number | string | null;
  views_count?: number | string | null;
  reaction_count?: number | string | null;
  has_viewed?: boolean | null;
  is_viewed?: boolean | null;
  viewed_by_me?: boolean | null;
  has_reacted?: boolean | null;
  reacted_by_me?: boolean | null;
  is_mine?: boolean | null;
  is_own?: boolean | null;
  distance_meters?: number | string | null;
  author_name?: string | null;
  display_name?: string | null;
  full_name?: string | null;
  nickname?: string | null;
  author_age?: number | string | null;
  age?: number | string | null;
  author_gender?: string | null;
  gender?: string | null;
  author_avatar_url?: string | null;
  avatar_url?: string | null;
  author_avatar_id?: string | null;
  avatar_id?: string | null;
  author_profession?: string | null;
  profession?: string | null;
  city?: string | null;
  district?: string | null;
  neighborhood?: string | null;
}

export interface RadarInstant {
  id: string;
  userId: string;
  imageUrl: string;
  caption: string | null;
  scope: RadarInstantScope;
  locationLabel: string | null;
  isLiveCapture: boolean;
  createdAt: string;
  expiresAt: string;
  viewCount: number;
  reactionCount: number;
  hasViewed: boolean;
  hasReacted: boolean;
  isMine: boolean;
  distanceMeters: number | null;
  authorName: string;
  authorAge?: number;
  authorGender?: Gender;
  authorAvatarUrl: string | null;
  authorAvatarId: string | null;
  authorProfession?: string;
  city: string | null;
  district: string | null;
  neighborhood: string | null;
}

export interface CreateRadarInstantInput {
  imageUrl: string;
  caption?: string | null;
  scope: RadarInstantScope;
  lat?: number | null;
  lng?: number | null;
  locationLabel?: string | null;
  isLiveCapture?: boolean;
  /** Optional explicit authenticated user UUID (falls back to active Supabase session). */
  userId?: string | null;
}

export interface GetRadarInstantsInput {
  scope: RadarInstantScope;
  lat?: number | null;
  lng?: number | null;
  currentUserId?: string | null;
}

export interface ReactToRadarInstantInput {
  instantId: string;
  note?: string | null;
}

export interface DeleteRadarInstantInput {
  instantId: string;
  /** Optional public URL or storage path for best-effort cleanup in `instant-photos`. */
  imageUrl?: string | null;
  storagePath?: string | null;
  userId?: string | null;
}

export type InstantTextOverlayStyle = 'clean' | 'dark_pill' | 'neon_emerald';

export interface InstantTextOverlayOptions {
  text: string;
  /** Vertical position ratio within the photo (clamped to 0.16–0.84). */
  yPercent: number;
  style: InstantTextOverlayStyle;
}

export interface ProcessedRadarInstantImage {
  blob: Blob;
  width: number;
  height: number;
  sizeBytes: number;
  qualityUsed: number;
}

export interface UploadRadarInstantPhotoResult {
  ok: boolean;
  publicUrl?: string;
  storagePath?: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
  error?: string;
}

export interface RadarInstantServiceResult<T = void> {
  ok: boolean;
  data?: T;
  error?: string;
  errorCode?: string;
}

export interface MarkRadarInstantViewedResult {
  instantId: string;
  deduplicated: boolean;
}

export interface ReactToRadarInstantResult {
  instantId: string;
  matched?: boolean;
  matchId?: string | null;
  raw?: unknown;
}

export interface DeleteRadarInstantResult {
  instantId: string;
  storageRemoved: boolean;
}

export interface RadarInstantActivityProfile {
  user_id: string;
  display_name: string;
  age: number | null;
  gender: Gender | null;
  avatar_url: string | null;
  avatar_id: string | null;
  photos: string[];
  city: string | null;
  category: string | null;
  bio: string | null;
  status_note: string | null;
  is_online: boolean;
  active_match_id: string | null;
  has_pending_request: boolean;
  has_incoming_request: boolean;
}

export interface RadarInstantViewerEntry extends RadarInstantActivityProfile {
  viewed_at: string;
  has_reacted: boolean;
  reaction_note: string | null;
}

export interface RadarInstantReactionEntry extends RadarInstantActivityProfile {
  reacted_at: string;
  note: string | null;
}

export interface RadarInstantActivityData {
  view_count: number;
  reaction_count: number;
  viewers: RadarInstantViewerEntry[];
  reactions: RadarInstantReactionEntry[];
}

