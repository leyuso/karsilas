import { calculateAgeFromBirthDate } from './authService';

export const LAST_TWO_MINUTES_MS = 2 * 60 * 1000;
/** Alias kept for backwards compatibility; now reflects the 2-minute low-time warning for 10-minute chats */
export const LAST_FIVE_MINUTES_MS = LAST_TWO_MINUTES_MS;

export const CHAT_LAST_5_MIN_WARNING_TEXT =
  'Sohbetin bitmesine son 2 dakika kaldı. İstersen +10 dakika uzatma isteği gönderebilirsin; süre dolduğunda sohbet yazışmaya kapanır.';

export type ChatReportReasonId =
  | 'harassment'
  | 'spam_fake'
  | 'inappropriate_content'
  | 'other';

export interface ChatReportReasonOption {
  id: ChatReportReasonId;
  label: string;
}

export const CHAT_REPORT_REASONS: ChatReportReasonOption[] = [
  { id: 'harassment', label: 'Rahatsız edici davranış' },
  { id: 'spam_fake', label: 'Spam / Sahte profil' },
  { id: 'inappropriate_content', label: 'Uygunsuz içerik' },
  { id: 'other', label: 'Diğer' },
];

export type SafetyReminderIconKey = 'lock' | 'mapPin' | 'clock' | 'flag';

export interface SafetyReminderItem {
  id: string;
  icon: SafetyReminderIconKey;
  title: string;
  description: string;
}

export const CHAT_SAFETY_REMINDERS: SafetyReminderItem[] = [
  {
    id: 'protect_personal_info',
    icon: 'lock',
    title: 'Kişisel Bilgilerini Koru',
    description:
      'Telefon numaranı, açık adresini, iş yerini veya finansal bilgilerini tanımadığın kişilerle paylaşma.',
  },
  {
    id: 'meet_in_public',
    icon: 'mapPin',
    title: 'Halka Açık Alanlarda Görüş',
    description:
      'Yüz yüze buluşmaya karar verirsen kalabalık ve kamusal alanları tercih et; güvendiğin bir yakınına haber ver.',
  },
  {
    id: 'ephemeral_10_min',
    icon: 'clock',
    title: '10 Dakikalık Süreli Sohbet',
    description:
      'İkiniz de odaya katıldığında 10 dakikalık süre başlar, karşılıklı onayla tek seferlik +10 dakika uzatılabilir. Süre dolduğunda sohbet yazışmaya kapanır; karşılıklı gizliliğe ve sınırlarına saygı göster.',
  },
  {
    id: 'report_suspicious',
    icon: 'flag',
    title: 'Şüpheli Durumları Bildir',
    description:
      'Seni rahatsız eden, baskı kuran veya kurallara aykırı davranan kullanıcıları vakit kaybetmeden engelle ve bildir.',
  },
];

/**
 * Returns true when an active 10-minute ephemeral chat has entered its final 2 minutes
 * (0 < remainingMs <= 120,000 ms).
 */
export function isWithinLastFiveMinutes(remainingMs: number): boolean {
  return Number.isFinite(remainingMs) && remainingMs > 0 && remainingMs <= LAST_TWO_MINUTES_MS;
}

/**
 * Computes the user's age display value for "Hesap Bilgileri".
 * Prioritizes the saved birth date (`birth_date`), falling back to a valid numeric age if present,
 * or returning "Belirtilmedi" when neither is set.
 */
export function resolveAccountDisplayAge(
  birthDate?: string | null,
  fallbackAge?: number | null,
  referenceDate: Date = new Date()
): string {
  if (typeof birthDate === 'string' && birthDate.trim()) {
    const computed = calculateAgeFromBirthDate(birthDate.trim(), referenceDate);
    if (computed !== null && computed >= 18 && computed < 120) {
      return String(computed);
    }
  }

  if (
    typeof fallbackAge === 'number' &&
    Number.isFinite(fallbackAge) &&
    fallbackAge >= 18 &&
    fallbackAge < 120
  ) {
    return String(Math.round(fallbackAge));
  }

  return 'Belirtilmedi';
}

/**
 * Builds the normalized reason string persisted to `public.blocks_reports.reason`.
 */
export function formatReportReasonPayload(reasonId: ChatReportReasonId, note?: string): string {
  const matched = CHAT_REPORT_REASONS.find((item) => item.id === reasonId);
  const label = matched?.label ?? reasonId;
  const trimmedNote = (note ?? '').trim().slice(0, 280);
  return trimmedNote ? `${label} — ${trimmedNote}` : label;
}
