import { calculateAgeFromBirthDate } from './authService';

export const LAST_FIVE_MINUTES_MS = 5 * 60 * 1000;

export const CHAT_LAST_5_MIN_WARNING_TEXT =
  'Sohbetin bitmesine son 5 dakika kaldı. Süre dolduğunda mesajlar otomatik olarak silinecek.';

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
    id: 'ephemeral_30_min',
    icon: 'clock',
    title: '30 Dakikalık Geçici Sohbet',
    description:
      'Sohbetler 30 dakika sonunda otomatik olarak silinir; karşılıklı gizliliğe ve sınırlarına saygı göster.',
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
 * Returns true when an active 30-minute ephemeral chat has entered its final 5 minutes
 * (0 < remainingMs <= 300,000 ms).
 */
export function isWithinLastFiveMinutes(remainingMs: number): boolean {
  return Number.isFinite(remainingMs) && remainingMs > 0 && remainingMs <= LAST_FIVE_MINUTES_MS;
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
