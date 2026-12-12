import type {
  NearbyProfileRecord,
  ProfileReport,
  ReportCategoryId,
} from '../types/radar';

export const AUTO_SUSPEND_UNIQUE_REPORT_THRESHOLD = 3;
export const EARLY_CHAT_ANOMALY_WINDOW_MS = 10 * 60 * 1000;

export const REPORT_CONFIRMATION_TOAST =
  'Bildirimin alındı ve kullanıcı engellendi. Topluluğu güvenli tuttuğun için teşekkürler.';

export const ANOMALY_WARNING_MESSAGE =
  'Güvenlik Uyarısı: Yeni tanıştığın kişilerin ani mekân davetlerine, giriş ücreti taleplerine ve harici uygulama yönlendirmelerine karşı dikkatli ol.';

export const SCAM_SAFETY_WARNING_TEXT =
  'Güvenlik Uyarısı: Yeni tanıştığın kişilerle IBAN, para, şifre veya telefon numarası paylaşma.';

export interface BehavioralRiskAssessment {
  riskScore: number;
  shouldDemote: boolean;
  isNewAccount: boolean;
  hasSameSpotWaveStreak: boolean;
}

export function calculateBehavioralRisk(
  profile: NearbyProfileRecord
): BehavioralRiskAssessment {
  const isNewAccount = profile.behavioral.accountAgeDays < 7;
  const hasSameSpotWaveStreak = profile.behavioral.sameSpotWaveStreak >= 6;
  const venueTrapDemo = Boolean(profile.behavioral.venueTrapDemoEnabled);

  let riskScore = 0;
  if (isNewAccount) riskScore += 30;
  if (hasSameSpotWaveStreak) riskScore += 35;
  if (venueTrapDemo) riskScore += 20;
  riskScore += Math.min(profile.uniqueReporterIds.length * 15, 30);

  return {
    riskScore: Math.min(100, riskScore),
    shouldDemote: riskScore >= 50,
    isNewAccount,
    hasSameSpotWaveStreak,
  };
}

export interface ReportSubmissionResult {
  profiles: NearbyProfileRecord[];
  uniqueReportCount: number;
  autoSuspended: boolean;
  wasDuplicateReporter: boolean;
}

export function submitProfileReport(
  profiles: NearbyProfileRecord[],
  targetProfileId: string,
  reporterId: string,
  category: ReportCategoryId,
  now = Date.now()
): ReportSubmissionResult {
  let uniqueReportCount = 0;
  let autoSuspended = false;
  let wasDuplicateReporter = false;

  const updatedProfiles = profiles.map((profile) => {
    if (profile.id !== targetProfileId) {
      return profile;
    }

    wasDuplicateReporter = profile.uniqueReporterIds.includes(reporterId);
    const nextUniqueReporters = wasDuplicateReporter
      ? profile.uniqueReporterIds
      : [...profile.uniqueReporterIds, reporterId];

    const newReport: ProfileReport = {
      id: `rep_${now}_${Math.random().toString(36).slice(2, 7)}`,
      reporterId,
      category,
      createdAt: now,
    };

    uniqueReportCount = nextUniqueReporters.length;
    const reachedThreshold =
      category === 'underage_or_urgent_safety' ||
      uniqueReportCount >= AUTO_SUSPEND_UNIQUE_REPORT_THRESHOLD;
    autoSuspended = reachedThreshold && profile.status !== 'suspended';

    return {
      ...profile,
      uniqueReporterIds: nextUniqueReporters,
      reports: [...profile.reports, newReport],
      status: reachedThreshold ? ('suspended' as const) : profile.status,
    };
  });

  return {
    profiles: updatedProfiles,
    uniqueReportCount,
    autoSuspended,
    wasDuplicateReporter,
  };
}

const ANOMALY_TRIGGER_RULES: readonly { label: string; pattern: RegExp }[] = [
  {
    label: 'Harici uygulama yönlendirmesi',
    pattern: /\b(telegram|whatsapp|wp|insta|instagram|t\.me|wa\.me)\b/i,
  },
  {
    label: 'Acil mekân / kulüp yönlendirmesi',
    pattern: /\b(hemen gel|bizim mekan|bizim mek[aâ]n|kulüp|kulup|barıma|mekana gel|mekâna gel)\b/i,
  },
  {
    label: 'Konum / lokasyon talebi',
    pattern: /\b(lokasyon at|konum at|konum gönder|adres at|adres ver)\b/i,
  },
  {
    label: 'Ücret / ödeme iması',
    pattern: /\b(giriş ücreti|giris ucreti|hesap|ücret var|ucret var|iban|kapora|ön ödeme)\b/i,
  },
];

export interface AnomalyScanResult {
  triggered: boolean;
  matchedTriggers: string[];
  warningText?: string;
}

export function scanMessageForAnomaly(
  text: string,
  matchCreatedAt: number,
  messageTimestamp = Date.now()
): AnomalyScanResult {
  const elapsed = messageTimestamp - matchCreatedAt;
  if (elapsed > EARLY_CHAT_ANOMALY_WINDOW_MS) {
    return { triggered: false, matchedTriggers: [] };
  }

  const normalized = text.trim();
  if (!normalized) {
    return { triggered: false, matchedTriggers: [] };
  }

  const matchedTriggers = ANOMALY_TRIGGER_RULES.filter((rule) =>
    rule.pattern.test(normalized)
  ).map((rule) => rule.label);

  if (matchedTriggers.length === 0) {
    return { triggered: false, matchedTriggers: [] };
  }

  return {
    triggered: true,
    matchedTriggers,
    warningText: ANOMALY_WARNING_MESSAGE,
  };
}

export interface ScamDetectionResult {
  detected: boolean;
  reasons: string[];
  warningText?: string;
}

const SCAM_DETECTION_RULES: readonly { label: string; pattern: RegExp }[] = [
  {
    label: 'IBAN / Finansal bilgi',
    pattern: /\b(iban|tr\s?\d{2}[\s\d]{10,}|havale|eft|papara|kripto|usdt|binance|borç|borc|para gönder|para gonder|para at|ücret|ucret|kapora|şifre|sifre)\b/i,
  },
  {
    label: 'Telefon numarası',
    pattern: /(?:\+?90\s?)?0?\s?5\d{2}[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}/,
  },
  {
    label: 'Harici uygulama veya bağlantı',
    pattern: /\b(telegram|whatsapp|t\.me|wa\.me|https?:\/\/|www\.)\S*/i,
  },
];

export function detectScamOrOffPlatformContent(text: string): ScamDetectionResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { detected: false, reasons: [] };
  }

  const reasons = SCAM_DETECTION_RULES.filter((rule) => rule.pattern.test(trimmed)).map(
    (rule) => rule.label
  );

  if (reasons.length === 0) {
    return { detected: false, reasons: [] };
  }

  return {
    detected: true,
    reasons,
    warningText: SCAM_SAFETY_WARNING_TEXT,
  };
}
