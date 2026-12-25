export const MIN_BIRTH_YEAR = 1935;
export const MIN_ADULT_AGE = 18;
export const MAX_ADULT_AGE = 120;

export interface CalendarDateParts {
  year: number;
  month: number;
  day: number;
}

/**
 * Resolves calendar `{ year, month, day }` in `Europe/Istanbul` using
 * `Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' })`, with a
 * safe fallback to the local Date fields if Intl timezone data is unavailable.
 */
export function getIstanbulDateParts(now: Date = new Date()): CalendarDateParts {
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Istanbul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(formatted.trim());
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      if (Number.isInteger(year) && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return { year, month, day };
      }
    }
  } catch {
    // fallback to local calendar parts below
  }
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

export interface TurkishMonthOption {
  value: string;
  number: number;
  label: string;
}

export const TURKISH_MONTHS: ReadonlyArray<TurkishMonthOption> = [
  { value: '01', number: 1, label: 'Ocak' },
  { value: '02', number: 2, label: 'Şubat' },
  { value: '03', number: 3, label: 'Mart' },
  { value: '04', number: 4, label: 'Nisan' },
  { value: '05', number: 5, label: 'Mayıs' },
  { value: '06', number: 6, label: 'Haziran' },
  { value: '07', number: 7, label: 'Temmuz' },
  { value: '08', number: 8, label: 'Ağustos' },
  { value: '09', number: 9, label: 'Eylül' },
  { value: '10', number: 10, label: 'Ekim' },
  { value: '11', number: 11, label: 'Kasım' },
  { value: '12', number: 12, label: 'Aralık' },
];

export interface BirthDateParts {
  year: string;
  month: string;
  day: string;
}

export type BirthDateSelectionEvaluation =
  | { status: 'empty' }
  | { status: 'incomplete' }
  | { status: 'invalid' }
  | { status: 'underage'; iso: string; age: number }
  | { status: 'valid'; iso: string; age: number };

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Returns the maximum valid day count for a given month (1..12) and optional year.
 * When month is not selected yet, defaults to 31.
 * When month is February and year is not selected yet, allows 29 so leap-day users
 * can pick day first and be clamped only if a non-leap year is later chosen.
 */
export function getDaysInMonth(
  year: number | string | null | undefined,
  month: number | string | null | undefined
): number {
  const m = typeof month === 'number' ? month : Number(month);
  if (!Number.isInteger(m) || m < 1 || m > 12) return 31;

  if (m === 2) {
    const y = typeof year === 'number' ? year : Number(year);
    if (!Number.isInteger(y) || y < 1900 || y > 2200) return 29;
    return isLeapYear(y) ? 29 : 28;
  }

  if (m === 4 || m === 6 || m === 9 || m === 11) return 30;
  return 31;
}

/**
 * Returns eligible 18+ birth years descending from (currentYear - 18) down to 1935.
 */
export function getEligibleBirthYears(now: Date = new Date()): number[] {
  const { year: currentYear } = getIstanbulDateParts(now);
  const maxYear = currentYear - MIN_ADULT_AGE;
  const years: number[] = [];
  for (let y = maxYear; y >= MIN_BIRTH_YEAR; y--) {
    years.push(y);
  }
  return years;
}

/**
 * Parses a valid ISO `YYYY-MM-DD` date string into zero-padded `{ year, month, day }`.
 * Returns empty strings for null, undefined, or invalid calendar dates.
 */
export function parseIsoBirthDate(iso?: string | null): BirthDateParts {
  if (typeof iso !== 'string') return { year: '', month: '', day: '' };
  const trimmed = iso.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return { year: '', month: '', day: '' };

  const yearNum = Number(match[1]);
  const monthNum = Number(match[2]);
  const dayNum = Number(match[3]);

  if (monthNum < 1 || monthNum > 12) return { year: '', month: '', day: '' };
  const maxDay = getDaysInMonth(yearNum, monthNum);
  if (dayNum < 1 || dayNum > maxDay) return { year: '', month: '', day: '' };

  return {
    year: match[1],
    month: match[2],
    day: match[3],
  };
}

/**
 * Clamps a zero-padded day value when month or year changes so impossible dates
 * (e.g., 31 Şubat or 29 Şubat in a non-leap year) are prevented automatically.
 */
export function clampDayForMonthYear(day: string, month: string, year: string): string {
  if (!day) return '';
  const dayNum = Number(day);
  if (!Number.isInteger(dayNum) || dayNum < 1) return '';
  const maxDay = getDaysInMonth(year || null, month || null);
  const clamped = Math.min(dayNum, maxDay);
  return String(clamped).padStart(2, '0');
}

/**
 * Formats `{ year, month, day }` into strict `YYYY-MM-DD` or `null` if incomplete/invalid.
 */
export function formatBirthDateIso(parts: BirthDateParts): string | null {
  const yearStr = parts.year.trim();
  const monthStr = parts.month.trim();
  const dayStr = parts.day.trim();
  if (!yearStr || !monthStr || !dayStr) return null;

  const yearNum = Number(yearStr);
  const monthNum = Number(monthStr);
  const dayNum = Number(dayStr);

  if (
    !Number.isInteger(yearNum) ||
    !Number.isInteger(monthNum) ||
    !Number.isInteger(dayNum) ||
    yearNum < 1900 ||
    yearNum > 2200 ||
    monthNum < 1 ||
    monthNum > 12
  ) {
    return null;
  }

  const maxDay = getDaysInMonth(yearNum, monthNum);
  if (dayNum < 1 || dayNum > maxDay) return null;

  return `${String(yearNum).padStart(4, '0')}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
}

/**
 * Computes exact integer age in years for a valid `YYYY-MM-DD` birth date relative to `now`.
 */
export function computeExactAgeYears(
  year: number,
  month: number,
  day: number,
  now: Date = new Date()
): number {
  const today = getIstanbulDateParts(now);
  let age = today.year - year;
  if (today.month < month || (today.month === month && today.day < day)) {
    age -= 1;
  }
  return age;
}

/**
 * Evaluates Day/Month/Year dropdown state for Edit Profile:
 * - distinguishes empty, partially filled, invalid calendar date, underage (<18), and valid adult (18+).
 */
export function evaluateBirthDateSelection(
  parts: BirthDateParts,
  now: Date = new Date()
): BirthDateSelectionEvaluation {
  const hasYear = parts.year.trim().length > 0;
  const hasMonth = parts.month.trim().length > 0;
  const hasDay = parts.day.trim().length > 0;

  if (!hasYear && !hasMonth && !hasDay) {
    return { status: 'empty' };
  }
  if (!hasYear || !hasMonth || !hasDay) {
    return { status: 'incomplete' };
  }

  const iso = formatBirthDateIso(parts);
  if (!iso) {
    return { status: 'invalid' };
  }

  const yearNum = Number(parts.year);
  const monthNum = Number(parts.month);
  const dayNum = Number(parts.day);
  const age = computeExactAgeYears(yearNum, monthNum, dayNum, now);

  if (age < MIN_ADULT_AGE) {
    return { status: 'underage', iso, age };
  }
  if (age > MAX_ADULT_AGE) {
    return { status: 'invalid' };
  }

  return { status: 'valid', iso, age };
}
