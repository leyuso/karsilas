export const DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE =
  'Bu kullanıcı senden tanışma isteği almak istemiyor.';

const REJECTED_MEETUP_STATUSES = new Set([
  'rejected',
  'muted',
  'blocked',
  'request_blocked',
  'meetup_blocked',
  'sender_blocked',
  'sender_muted',
  'sender_rejected',
  'meetup_request_rejected',
  'meetup_request_blocked',
  'requests_blocked',
]);

const TECHNICAL_SQL_NOISE_RE =
  /\b(?:p0001|pgrst\d*|23505|42501|violates|constraint|row-level security|permission denied|relation\s+"|function\s+[a-z0-9_]+\(|syntax error|statement timeout|null value in column)\b/i;

function extractRawErrorText(error: unknown): string {
  if (typeof error === 'string') return error.trim();
  if (!error || typeof error !== 'object') return '';
  const obj = error as Record<string, unknown>;
  return [obj.message, obj.details, obj.hint, obj.code]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ')
    .trim();
}

export function isMeetupRequestRejectedStatus(status: unknown): boolean {
  if (typeof status !== 'string') return false;
  const normalized = status.trim().toLowerCase();
  if (!normalized) return false;
  return REJECTED_MEETUP_STATUSES.has(normalized);
}

export function isMeetupRequestRejectedErrorText(error: unknown): boolean {
  const text = extractRawErrorText(error);
  if (!text) return false;
  const lower = text.toLocaleLowerCase('tr-TR');

  if (
    lower.includes('meetup_request_rejections') ||
    lower.includes('meetup_request_rejected') ||
    lower.includes('meetup_request_blocked') ||
    lower.includes('request_rejected') ||
    lower.includes('request_blocked') ||
    lower.includes('meetup_blocked') ||
    lower.includes('requests_blocked') ||
    lower.includes('sender_rejected') ||
    lower.includes('sender_muted') ||
    lower.includes('sender_blocked') ||
    lower.includes('rejected_sender') ||
    lower.includes('muted_sender') ||
    lower.includes('muted_requester') ||
    lower.includes('blocked_meetup_requests') ||
    lower.includes('tanışma isteği almak istemiyor') ||
    lower.includes('tanisma istegi almak istemiyor') ||
    lower.includes('tanışma isteği gönderemezsin') ||
    lower.includes('tanisma istegi gonderemezsin') ||
    lower.includes('tanışma isteklerini engell') ||
    lower.includes('tanisma isteklerini engell') ||
    lower.includes('tanışma isteğini engell') ||
    lower.includes('istek almak istemiyor') ||
    lower.includes('istek kabul etmiyor') ||
    lower.includes('istekleri engelledi') ||
    lower.includes('istek göndermen engellendi')
  ) {
    return true;
  }

  // Catch concise English backend errors mentioning muted / rejected / blocked meetup requests
  if (
    (lower.includes('meetup') || lower.includes('request') || lower.includes('sender')) &&
    (lower.includes('rejected') || lower.includes('muted') || lower.includes('blocked'))
  ) {
    return true;
  }

  return false;
}

/**
 * Returns the backend's Turkish message if it is natural and user-facing,
 * otherwise falls back to the clear Turkish warning copy.
 */
export function resolveMeetupRequestRejectedMessage(serverMessage?: string | null): string {
  const trimmed = typeof serverMessage === 'string' ? serverMessage.trim() : '';
  if (!trimmed) return DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE;

  if (TECHNICAL_SQL_NOISE_RE.test(trimmed)) {
    return DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE;
  }

  const lower = trimmed.toLocaleLowerCase('tr-TR');
  const looksTurkish =
    /[çğıöşüÇĞİÖŞÜ]/.test(trimmed) ||
    lower.includes('kullanici') ||
    lower.includes('tanisma') ||
    lower.includes('istek') ||
    lower.includes('engell');

  if (looksTurkish && trimmed.length >= 12 && trimmed.length <= 220) {
    return trimmed;
  }

  return DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE;
}

export interface ParsedMeetupRequestPayload {
  isRejected: boolean;
  isLimitReached: boolean;
  isAlreadySent: boolean;
  isFailure: boolean;
  matched: boolean;
  matchId?: string;
  message: string | null;
}

/**
 * Parses structured JSON / row responses returned by `send_meetup_request`,
 * `swipe_user`, or `react_to_radar_instant`.
 */
export function parseMeetupRequestRpcPayload(data: unknown): ParsedMeetupRequestPayload {
  const row = Array.isArray(data) ? data[0] : data;
  const record =
    row && typeof row === 'object' ? (row as Record<string, unknown>) : null;

  if (!record) {
    return {
      isRejected: false,
      isLimitReached: false,
      isAlreadySent: false,
      isFailure: false,
      matched: false,
      message: null,
    };
  }

  const status = typeof record.status === 'string' ? record.status.trim().toLowerCase() : '';
  const code = typeof record.code === 'string' ? record.code.trim().toLowerCase() : '';
  const rawMessage =
    typeof record.message === 'string' && record.message.trim()
      ? record.message.trim()
      : typeof record.error === 'string' && record.error.trim()
        ? record.error.trim()
        : null;

  const explicitFailure = record.ok === false || record.success === false;
  const isLimitReached =
    status === 'limit_reached' ||
    code === 'limit_reached' ||
    record.limit_reached === true;

  const isRejected =
    !isLimitReached &&
    (isMeetupRequestRejectedStatus(status) ||
      isMeetupRequestRejectedStatus(code) ||
      record.rejected === true ||
      record.muted === true ||
      record.blocked === true ||
      (explicitFailure && isMeetupRequestRejectedErrorText(rawMessage)));

  const isAlreadySent =
    !isRejected &&
    !isLimitReached &&
    !explicitFailure &&
    (status === 'already_sent' || record.already_sent === true);

  const matched = Boolean(
    !isRejected &&
      !isLimitReached &&
      !explicitFailure &&
      (record.matched === true || record.is_match === true || status === 'matched')
  );

  const rawMatchId = record.match_id ?? record.matchId;
  const matchId =
    typeof rawMatchId === 'string' && rawMatchId.trim() ? rawMatchId.trim() : undefined;

  return {
    isRejected,
    isLimitReached,
    isAlreadySent,
    isFailure: explicitFailure || isRejected || isLimitReached,
    matched,
    matchId,
    message: rawMessage,
  };
}
