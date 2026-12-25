import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_BIRTH_YEAR,
  TURKISH_MONTHS,
  clampDayForMonthYear,
  evaluateBirthDateSelection,
  formatBirthDateIso,
  getDaysInMonth,
  getEligibleBirthYears,
  parseIsoBirthDate,
} from './birthDatePicker';
import { computeAdultAgeFromBirthDate } from '../services/radarDiscoveryService';
import { validateBirthDate } from '../services/authService';

describe('birthDatePicker helpers', () => {
  it('provides all 12 Turkish months in calendar order', () => {
    assert.equal(TURKISH_MONTHS.length, 12);
    assert.equal(TURKISH_MONTHS[0].label, 'Ocak');
    assert.equal(TURKISH_MONTHS[1].label, 'Şubat');
    assert.equal(TURKISH_MONTHS[11].label, 'Aralık');
  });

  it('computes exact days in month including leap years', () => {
    assert.equal(getDaysInMonth(2000, 2), 29);
    assert.equal(getDaysInMonth(2001, 2), 28);
    assert.equal(getDaysInMonth(1900, 2), 28);
    assert.equal(getDaysInMonth(null, 2), 29);
    assert.equal(getDaysInMonth(1998, 4), 30);
    assert.equal(getDaysInMonth(1998, 1), 31);
  });

  it('returns eligible 18+ birth years from currentYear - 18 down to 1935', () => {
    const fixedNow = new Date(2026, 4, 15); // 15 May 2026
    const years = getEligibleBirthYears(fixedNow);
    assert.equal(years[0], 2008);
    assert.equal(years[years.length - 1], MIN_BIRTH_YEAR);
    assert.equal(years.length, 2008 - 1935 + 1);
  });

  it('clamps impossible days when switching month or year', () => {
    assert.equal(clampDayForMonthYear('31', '02', '2001'), '28');
    assert.equal(clampDayForMonthYear('31', '02', '2000'), '29');
    assert.equal(clampDayForMonthYear('31', '04', '1999'), '30');
    assert.equal(clampDayForMonthYear('15', '02', '2001'), '15');
    assert.equal(clampDayForMonthYear('', '02', '2001'), '');
  });

  it('parses valid ISO dates and rejects invalid calendar dates', () => {
    assert.deepEqual(parseIsoBirthDate('1996-07-04'), {
      year: '1996',
      month: '07',
      day: '04',
    });
    assert.deepEqual(parseIsoBirthDate('2001-02-29'), {
      year: '',
      month: '',
      day: '',
    });
    assert.deepEqual(parseIsoBirthDate(null), {
      year: '',
      month: '',
      day: '',
    });
  });

  it('formats strict YYYY-MM-DD and rejects invalid day/month combinations', () => {
    assert.equal(formatBirthDateIso({ year: '1995', month: '03', day: '09' }), '1995-03-09');
    assert.equal(formatBirthDateIso({ year: '2001', month: '02', day: '29' }), null);
    assert.equal(formatBirthDateIso({ year: '1995', month: '', day: '09' }), null);
  });

  it('enforces exact 18+ boundary including users turning 18 later in currentYear - 18', () => {
    const fixedNow = new Date(2026, 4, 15); // 15 May 2026

    // Exact 18th birthday today -> valid, age 18
    assert.deepEqual(
      evaluateBirthDateSelection({ year: '2008', month: '05', day: '15' }, fixedNow),
      { status: 'valid', iso: '2008-05-15', age: 18 }
    );

    // One day after 18th birthday -> underage, age 17
    assert.deepEqual(
      evaluateBirthDateSelection({ year: '2008', month: '05', day: '16' }, fixedNow),
      { status: 'underage', iso: '2008-05-16', age: 17 }
    );

    // Older adult -> valid
    assert.deepEqual(
      evaluateBirthDateSelection({ year: '1999', month: '08', day: '20' }, fixedNow),
      { status: 'valid', iso: '1999-08-20', age: 26 }
    );

    // Empty vs incomplete
    assert.deepEqual(
      evaluateBirthDateSelection({ year: '', month: '', day: '' }, fixedNow),
      { status: 'empty' }
    );
    assert.deepEqual(
      evaluateBirthDateSelection({ year: '1999', month: '08', day: '' }, fixedNow),
      { status: 'incomplete' }
    );
  });

  it('strictly validates 18+ age-gate, calendar dates, upper bound <= 120, and Europe/Istanbul date', () => {
    // 2026-05-14 22:30 UTC is already 2026-05-15 01:30 in Europe/Istanbul (UTC+3)
    const istanbulMidnightNow = new Date('2026-05-14T22:30:00Z');

    // Missing / malformed / impossible calendar dates -> undefined
    assert.equal(computeAdultAgeFromBirthDate(undefined, istanbulMidnightNow), undefined);
    assert.equal(computeAdultAgeFromBirthDate(null, istanbulMidnightNow), undefined);
    assert.equal(computeAdultAgeFromBirthDate('', istanbulMidnightNow), undefined);
    assert.equal(computeAdultAgeFromBirthDate('2000-02-31', istanbulMidnightNow), undefined);
    assert.equal(computeAdultAgeFromBirthDate('2000-99-99', istanbulMidnightNow), undefined);
    assert.equal(computeAdultAgeFromBirthDate('2023-02-29', istanbulMidnightNow), undefined);
    assert.equal(computeAdultAgeFromBirthDate('2000-05-15T00:00:00Z', istanbulMidnightNow), undefined);

    // Over upper bound (> 120) -> undefined & invalid
    assert.equal(computeAdultAgeFromBirthDate('1900-01-01', istanbulMidnightNow), undefined);
    assert.equal(validateBirthDate('1900-01-01', istanbulMidnightNow).valid, false);
    assert.equal(validateBirthDate('2000-02-31', istanbulMidnightNow).valid, false);

    // Underage (turns 18 tomorrow in Istanbul) -> undefined & invalid
    assert.equal(computeAdultAgeFromBirthDate('2008-05-16', istanbulMidnightNow), undefined);
    assert.equal(validateBirthDate('2008-05-16', istanbulMidnightNow).valid, false);

    // Exact 18th birthday in Europe/Istanbul -> 18 & valid
    assert.equal(computeAdultAgeFromBirthDate('2008-05-15', istanbulMidnightNow), 18);
    assert.equal(validateBirthDate('2008-05-15', istanbulMidnightNow).valid, true);

    // Valid leap-year birthday & standard 18+ adult
    assert.equal(computeAdultAgeFromBirthDate('2000-02-29', istanbulMidnightNow), 26);
    assert.equal(computeAdultAgeFromBirthDate('1998-05-14', istanbulMidnightNow), 28);
    assert.equal(validateBirthDate('1998-05-14', istanbulMidnightNow).valid, true);
  });
});
