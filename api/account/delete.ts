import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { enforceIpRateLimit } from '../../lib/ipRateLimit.js';
import { parseBoundedJsonBody, validateJsonRequestEnvelope } from '../../lib/apiBodyGuards.js';

export const MAX_DELETE_BODY_BYTES = 16 * 1024; // 16 KB raw JSON cap

export interface AccountDeleteRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string | null };
}

export interface AccountDeleteResponse {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => AccountDeleteResponse;
  json: (payload: unknown) => unknown;
}

export type AccountDeleteMode = 'full' | 'unregistered_only';

export const UNREGISTERED_MAX_AGE_MS = 15 * 60 * 1000;
export const ACCOUNT_STORAGE_BUCKETS = ['profile-photos', 'avatars', 'chat-photos'] as const;
export const DELETE_MATCH_LOOKUP_PAGE_SIZE = 500;
export const DELETE_MATCH_LOOKUP_MAX_PAGES = 100;
const STORAGE_LIST_PAGE_SIZE = 100;
const STORAGE_LIST_MAX_PAGES = 1000;
const STORAGE_REMOVE_BATCH_SIZE = 100;

export function extractBearerToken(
  headers?: Record<string, string | string[] | undefined>
): string | null {
  if (!headers) return null;
  const raw = headers.authorization ?? headers.Authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

export function parseDeleteMode(rawBody: unknown): {
  valid: boolean;
  mode: AccountDeleteMode;
} {
  if (rawBody === undefined || rawBody === null || rawBody === '') {
    return { valid: true, mode: 'full' };
  }

  let parsed: unknown = rawBody;
  if (typeof rawBody === 'string') {
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return { valid: false, mode: 'full' };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, mode: 'full' };
  }

  const modeVal = (parsed as { mode?: unknown }).mode;
  if (modeVal === undefined || modeVal === null || modeVal === 'full') {
    return { valid: true, mode: 'full' };
  }
  if (modeVal === 'unregistered_only') {
    return { valid: true, mode: 'unregistered_only' };
  }
  return { valid: false, mode: 'full' };
}

export interface UnregisteredEligibilityInput {
  user: Pick<User, 'id' | 'created_at' | 'app_metadata' | 'identities'>;
  profile: {
    onboarding_completed?: boolean | null;
    kvkk_accepted_at?: string | null;
    explicit_consent_at?: string | null;
  } | null;
  matchCount: number;
  messageCount: number;
  nowMs?: number;
}

/**
 * Strict server-side guard for `mode === 'unregistered_only'`.
 * ONLY allows automatic cleanup of freshly created OAuth accounts that have not completed
 * registration, have not recorded legal consents, and have zero social activity
 * (0 matches, 0 messages, no email/password identity).
 */
export function evaluateUnregisteredOnlyEligibility(input: UnregisteredEligibilityInput): {
  eligible: boolean;
  reason?: string;
} {
  const { user, profile, matchCount, messageCount } = input;
  const nowMs = input.nowMs ?? Date.now();

  if (profile && profile.onboarding_completed === true) {
    return { eligible: false, reason: 'onboarding_completed' };
  }

  const hasRecordedConsent = Boolean(
    (typeof profile?.kvkk_accepted_at === 'string' && profile.kvkk_accepted_at.trim()) ||
      (typeof profile?.explicit_consent_at === 'string' && profile.explicit_consent_at.trim())
  );
  if (hasRecordedConsent) {
    return { eligible: false, reason: 'consent_already_recorded' };
  }

  const providers = new Set<string>();
  if (typeof user.app_metadata?.provider === 'string') {
    providers.add(user.app_metadata.provider.toLowerCase());
  }
  if (Array.isArray(user.app_metadata?.providers)) {
    for (const p of user.app_metadata.providers) {
      if (typeof p === 'string') providers.add(p.toLowerCase());
    }
  }
  if (Array.isArray(user.identities)) {
    for (const identity of user.identities) {
      if (typeof identity?.provider === 'string') {
        providers.add(identity.provider.toLowerCase());
      }
    }
  }
  if (providers.has('email')) {
    return { eligible: false, reason: 'has_email_password_identity' };
  }

  const createdMs = user.created_at ? Date.parse(user.created_at) : NaN;
  if (!Number.isFinite(createdMs) || nowMs - createdMs > UNREGISTERED_MAX_AGE_MS || createdMs > nowMs + 60_000) {
    return { eligible: false, reason: 'account_too_old' };
  }

  if (matchCount > 0 || messageCount > 0) {
    return { eligible: false, reason: 'has_existing_activity' };
  }

  return { eligible: true };
}

async function listBucketPathsRecursive(
  adminClient: SupabaseClient,
  bucket: string,
  prefix: string,
  depth = 0
): Promise<string[]> {
  if (depth > 3) return [];
  const collected: string[] = [];
  const seenEntries = new Set<string>();
  let offset = 0;

  for (let page = 0; page < STORAGE_LIST_MAX_PAGES; page += 1) {
    const { data, error } = await adminClient.storage.from(bucket).list(prefix, {
      limit: STORAGE_LIST_PAGE_SIZE,
      offset,
    });
    if (error || !Array.isArray(data) || data.length === 0) {
      break;
    }

    let addedThisPage = 0;
    for (const entry of data) {
      if (!entry?.name) continue;
      const fullPath = `${prefix}/${entry.name}`;
      if (seenEntries.has(fullPath)) continue;
      seenEntries.add(fullPath);
      addedThisPage += 1;
      // Supabase Storage folder entries have `id === null` and no metadata
      if (entry.id === null && !entry.metadata) {
        const nested = await listBucketPathsRecursive(adminClient, bucket, fullPath, depth + 1);
        collected.push(...nested);
      } else {
        collected.push(fullPath);
      }
    }

    if (data.length < STORAGE_LIST_PAGE_SIZE || addedThisPage === 0) break;
    offset += STORAGE_LIST_PAGE_SIZE;
  }

  return collected;
}

export async function cleanupUserStorageBuckets(
  adminClient: SupabaseClient,
  userId: string,
  matchIds: readonly string[] = []
): Promise<void> {
  for (const bucket of ACCOUNT_STORAGE_BUCKETS) {
    try {
      const paths = await listBucketPathsRecursive(adminClient, bucket, userId);
      for (let i = 0; i < paths.length; i += STORAGE_REMOVE_BATCH_SIZE) {
        const batch = paths.slice(i, i + STORAGE_REMOVE_BATCH_SIZE);
        if (batch.length > 0) {
          const { error: removeError } = await adminClient.storage.from(bucket).remove(batch);
          if (removeError) {
            console.error(
              `[Karşılaş /api/account/delete] Storage remove failed for bucket "${bucket}":`,
              removeError.message ?? 'unknown'
            );
          }
        }
      }
    } catch (storageErr) {
      console.error(
        `[Karşılaş /api/account/delete] Storage cleanup error for bucket "${bucket}":`,
        storageErr instanceof Error ? storageErr.message : 'unknown'
      );
    }
  }

  // PRIV-02: Also remove user's chat photos stored under `${chatId}/${userId}-*` in `chat-photos`
  const safeUserId = userId.trim();
  const uniqueMatchIds = Array.from(
    new Set(
      matchIds
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter((id) => id.length > 0 && !id.includes('/') && !id.includes('..'))
    )
  );
  if (safeUserId && uniqueMatchIds.length > 0) {
    const filePrefix = `${safeUserId}-`;
    const chatPaths: string[] = [];
    for (const chatId of uniqueMatchIds) {
      try {
        const allUnderChat = await listBucketPathsRecursive(adminClient, 'chat-photos', chatId);
        for (const fullPath of allUnderChat) {
          const fileName = fullPath.slice(chatId.length + 1);
          if (fileName.startsWith(filePrefix)) {
            chatPaths.push(fullPath);
          }
        }
      } catch (chatErr) {
        console.error(
          '[Karşılaş /api/account/delete] Chat-photos list cleanup error:',
          chatErr instanceof Error ? chatErr.message : 'unknown'
        );
      }
    }
    for (let i = 0; i < chatPaths.length; i += STORAGE_REMOVE_BATCH_SIZE) {
      const batch = chatPaths.slice(i, i + STORAGE_REMOVE_BATCH_SIZE);
      if (batch.length > 0) {
        try {
          const { error: removeError } = await adminClient.storage.from('chat-photos').remove(batch);
          if (removeError) {
            console.error(
              '[Karşılaş /api/account/delete] Chat-photos remove failed:',
              removeError.message ?? 'unknown'
            );
          }
        } catch (removeErr) {
          console.error(
            '[Karşılaş /api/account/delete] Chat-photos remove error:',
            removeErr instanceof Error ? removeErr.message : 'unknown'
          );
        }
      }
    }
  }
}

export interface DeleteAccountHandlerDeps {
  env?: Record<string, string | undefined>;
  createAdminClient?: (url: string, serviceRoleKey: string) => SupabaseClient;
  createUserClient?: (url: string, anonKey: string, bearerToken: string) => SupabaseClient;
  cleanupStorage?: (
    adminClient: SupabaseClient,
    userId: string,
    matchIds?: readonly string[]
  ) => Promise<void>;
  nowMs?: () => number;
}

export function createDeleteAccountHandler(deps: DeleteAccountHandlerDeps = {}) {
  return async function handleAccountDelete(
    req: AccountDeleteRequest,
    res: AccountDeleteResponse
  ) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({
        deleted: false,
        error: 'Yalnızca POST isteği desteklenir.',
      });
    }

    // PRIV-01/UPL-01: Enforce Content-Type: application/json and 16 KB raw body limit BEFORE JSON.parse
    const envelopeCheck = validateJsonRequestEnvelope(req, {
      maxBytes: MAX_DELETE_BODY_BYTES,
      allowEmptyBody: true,
    });
    if (!envelopeCheck.ok) {
      return res.status(envelopeCheck.status).json({
        deleted: false,
        error: envelopeCheck.error,
      });
    }

    const token = extractBearerToken(req.headers);
    if (!token) {
      return res.status(401).json({
        deleted: false,
        error: 'Oturum doğrulaması gerekli. Lütfen tekrar giriş yap.',
      });
    }

    const env = deps.env ?? process.env;
    const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
    const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const anonKey = (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return res.status(500).json({
        deleted: false,
        error: 'Sunucu yapılandırması eksik. Hesap silme işlemi şu an gerçekleştirilemiyor.',
      });
    }

    const adminClient = deps.createAdminClient
      ? deps.createAdminClient(supabaseUrl, serviceRoleKey)
      : createClient(supabaseUrl, serviceRoleKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

    const parsedBody = parseBoundedJsonBody(req.body, {
      maxBytes: MAX_DELETE_BODY_BYTES,
      allowEmptyBody: true,
    });
    if (!parsedBody.ok) {
      return res.status(parsedBody.status).json({
        deleted: false,
        error: parsedBody.error,
      });
    }

    const modeParse = parseDeleteMode(parsedBody.data);
    if (!modeParse.valid) {
      return res.status(400).json({
        deleted: false,
        error: 'Geçersiz hesap silme isteği.',
      });
    }
    const mode = modeParse.mode;

    const ipRateAction =
      mode === 'unregistered_only' ? 'account_delete_unregistered_ip' : 'account_delete_ip';
    const ipRateMax = mode === 'unregistered_only' ? 60 : 10;
    const userRateAction =
      mode === 'unregistered_only' ? 'account_delete_unregistered' : 'account_delete';
    const userRateMax = mode === 'unregistered_only' ? 6 : 3;

    // PRIV-01/UPL-01/RL-02: Enforce fail-closed IP rate limit BEFORE auth.getUser and DB/Storage work
    const ipRate = await enforceIpRateLimit(adminClient, {
      headers: req.headers,
      remoteAddress: req.socket?.remoteAddress,
      action: ipRateAction,
      maxRequests: ipRateMax,
      windowSeconds: 600,
    });
    if (!ipRate.allowed) {
      if (ipRate.status === 503) {
        console.error(
          '[Karşılaş /api/account/delete] IP rate-limit check failed:',
          ipRate.errorMessage
        );
        return res.status(503).json({
          deleted: false,
          error: 'İşlem şu an doğrulanamıyor. Lütfen kısa süre sonra tekrar dene.',
        });
      }
      return res.status(429).json({
        deleted: false,
        error: 'Çok fazla hesap silme denemesi yapıldı. Lütfen birkaç dakika sonra tekrar dene.',
      });
    }

    const { data: userData, error: authError } = await adminClient.auth.getUser(token);
    const verifiedUser = userData?.user;
    if (authError || !verifiedUser?.id) {
      return res.status(401).json({
        deleted: false,
        error: 'Oturum geçersiz veya süresi dolmuş. Lütfen tekrar giriş yap.',
      });
    }

    const userId = verifiedUser.id;

    // RL-02: Fail-closed per-user RPC rate limit BEFORE DB/Storage work
    const { data: rateLimitAllowed, error: rateLimitError } = await adminClient.rpc(
      'check_rpc_rate_limit',
      {
        p_user_id: userId,
        p_action: userRateAction,
        p_max_requests: userRateMax,
        p_window_seconds: 600,
      }
    );

    if (rateLimitError) {
      console.error(
        '[Karşılaş /api/account/delete] RPC rate-limit check failed:',
        rateLimitError.message
      );
      return res.status(503).json({
        deleted: false,
        error: 'İşlem şu an doğrulanamıyor. Lütfen kısa süre sonra tekrar dene.',
      });
    }

    if (rateLimitAllowed !== true) {
      return res.status(429).json({
        deleted: false,
        error: 'Çok fazla hesap silme denemesi yapıldı. Lütfen birkaç dakika sonra tekrar dene.',
      });
    }

    if (mode === 'unregistered_only') {
      const [profileRes, matchesRes, messagesRes] = await Promise.all([
        adminClient
          .from('profiles')
          .select('id, onboarding_completed, kvkk_accepted_at, explicit_consent_at')
          .eq('id', userId)
          .maybeSingle(),
        adminClient
          .from('matches')
          .select('id', { count: 'exact', head: true })
          .or(`user_a.eq.${userId},user_b.eq.${userId}`),
        adminClient
          .from('messages')
          .select('id', { count: 'exact', head: true })
          .eq('sender_id', userId),
      ]);

      if (profileRes.error || matchesRes.error || messagesRes.error) {
        return res.status(500).json({
          deleted: false,
          error: 'Hesap durumu doğrulanamadı. Güvenlik nedeniyle silme işlemi iptal edildi.',
        });
      }

      const eligibility = evaluateUnregisteredOnlyEligibility({
        user: verifiedUser,
        profile: profileRes.data as {
          onboarding_completed?: boolean | null;
          kvkk_accepted_at?: string | null;
          explicit_consent_at?: string | null;
        } | null,
        matchCount: matchesRes.count ?? 0,
        messageCount: messagesRes.count ?? 0,
        nowMs: deps.nowMs ? deps.nowMs() : Date.now(),
      });

      if (!eligibility.eligible) {
        return res.status(403).json({
          deleted: false,
          error: 'Bu hesap otomatik kayıt temizleme koşullarına uymuyor.',
        });
      }
    }

    // PRIV-02: Paginate user's match IDs BEFORE `delete_my_account` cascades matches so
    // `cleanupUserStorageBuckets` removes all `${chatId}/${userId}-*` files in `chat-photos`.
    const userMatchIdSet = new Set<string>();
    if (typeof adminClient.from === 'function') {
      try {
        for (let page = 0; page < DELETE_MATCH_LOOKUP_MAX_PAGES; page += 1) {
          const from = page * DELETE_MATCH_LOOKUP_PAGE_SIZE;
          const to = from + DELETE_MATCH_LOOKUP_PAGE_SIZE - 1;
          const matchQuery = adminClient
            .from('matches')
            .select('id')
            .or(`user_a.eq.${userId},user_b.eq.${userId}`);

          const orderedMatchQuery =
            typeof (matchQuery as unknown as { order?: unknown }).order === 'function'
              ? matchQuery.order('id', { ascending: true })
              : matchQuery;
          const supportsRange =
            typeof (orderedMatchQuery as unknown as { range?: unknown }).range === 'function';
          const { data: matchRows, error: matchLookupErr } = supportsRange
            ? await orderedMatchQuery.range(from, to)
            : typeof (orderedMatchQuery as unknown as { limit?: unknown }).limit === 'function'
              ? await orderedMatchQuery.limit(DELETE_MATCH_LOOKUP_PAGE_SIZE)
              : await orderedMatchQuery;

          if (matchLookupErr || !Array.isArray(matchRows) || matchRows.length === 0) {
            break;
          }

          let addedThisPage = 0;
          for (const row of matchRows) {
            const idStr =
              row && typeof row === 'object' && 'id' in row && (row as { id?: unknown }).id != null
                ? String((row as { id: unknown }).id).trim()
                : '';
            if (idStr && !userMatchIdSet.has(idStr)) {
              userMatchIdSet.add(idStr);
              addedThisPage += 1;
            }
          }

          if (!supportsRange || matchRows.length < DELETE_MATCH_LOOKUP_PAGE_SIZE || addedThisPage === 0) {
            break;
          }
        }
      } catch (matchLookupErr) {
        console.error(
          '[Karşılaş /api/account/delete] Best-effort match ID lookup failed:',
          matchLookupErr instanceof Error ? matchLookupErr.message : 'unknown'
        );
      }
    }
    const userMatchIds = Array.from(userMatchIdSet);

    // Step 1: Delete public.* user data via user-scoped `delete_my_account` RPC.
    // Tolerate already-deleted / missing-profile responses in BOTH modes so retrying
    // after a partial failure (e.g., RPC succeeded previously, Auth deletion failed)
    // remains idempotent and never locks the user out.
    const userClient = deps.createUserClient
      ? deps.createUserClient(supabaseUrl, anonKey, token)
      : createClient(supabaseUrl, anonKey, {
          auth: { autoRefreshToken: false, persistSession: false },
          global: {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        });

    const { error: rpcError } = await userClient.rpc('delete_my_account');
    if (rpcError) {
      // RC-01 / IDOR-04: Never trust substring matching on RPC error text. Verify via DB
      // whether `public.profiles` is actually already gone from a prior partial attempt.
      const { data: remainingProfile, error: profileCheckError } = await adminClient
        .from('profiles')
        .select('id')
        .eq('id', userId)
        .maybeSingle();

      if (profileCheckError || remainingProfile) {
        return res.status(500).json({
          deleted: false,
          error: 'Hesap verileri temizlenirken bir hata oluştu. Lütfen tekrar dene.',
        });
      }
    }

    // Step 2: Best-effort Storage cleanup BEFORE deleting the Auth user (`profile-photos`,
    // `avatars`, `chat-photos` including `${chatId}/${userId}-*`)
    const runStorageCleanup = deps.cleanupStorage ?? cleanupUserStorageBuckets;
    try {
      await runStorageCleanup(adminClient, userId, userMatchIds);
    } catch (storageErr) {
      console.error(
        '[Karşılaş /api/account/delete] Best-effort storage cleanup failed during account deletion:',
        storageErr instanceof Error ? storageErr.message : 'unknown'
      );
    }

    // PRIV-02: Best-effort global session revocation before deleting `auth.users`
    try {
      const adminAuth = adminClient.auth.admin as unknown as {
        signOut?: (jwt: string, scope?: 'global' | 'local' | 'others') => Promise<unknown>;
      };
      if (typeof adminAuth.signOut === 'function') {
        await adminAuth.signOut(token, 'global');
      }
    } catch (signOutErr) {
      console.error(
        '[Karşılaş /api/account/delete] Best-effort global signOut failed:',
        signOutErr instanceof Error ? signOutErr.message : 'unknown'
      );
    }

    // Step 3: Permanently delete the Supabase Auth user (`auth.users`)
    const { error: deleteAuthError } = await adminClient.auth.admin.deleteUser(userId);
    if (deleteAuthError) {
      return res.status(500).json({
        deleted: false,
        error: 'Kimlik hesabı silinemedi. Lütfen tekrar dene veya destek ile iletişime geç.',
      });
    }

    return res.status(200).json({ deleted: true });
  };
}

export default createDeleteAccountHandler();
