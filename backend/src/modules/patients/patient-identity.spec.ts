import { Gender } from '../../common/enums/gender.enum.js';
import {
  codeDigits,
  formatPatientCode,
  PATIENT_CODE_PATTERN,
  normalizeNationalId,
  normalizePassport,
  parseNationalId,
} from './patient-identity.js';

const TODAY = '2026-11-14';

describe('patient identity', () => {
  it('normalizes a National ID typed with Arabic digits, spaces or dashes', () => {
    expect(normalizeNationalId('٢٩٠٠١٠١ 0112-345 6')).toBe(
      '29001010112345' + '6',
    );
  });

  it('reads the birth date and gender of a valid National ID', () => {
    // 2 = 1900s, 90-01-01, governorate 01, sequence 1234 (4: even -> female).
    expect(parseNationalId('29001010112348', TODAY)).toEqual({
      dateOfBirth: '1990-01-01',
      gender: Gender.FEMALE,
    });
    // 3 = 2000s, 2005-12-31, sequence ending in 5 (odd -> male).
    expect(parseNationalId('30512312101257', TODAY)).toEqual({
      dateOfBirth: '2005-12-31',
      gender: Gender.MALE,
    });
  });

  it('rejects a malformed or impossible National ID', () => {
    for (const bad of [
      '2900101011234', // 13 digits
      '290010101123456', // 15 digits
      '19001010112345', // century 1
      '49001010112345', // century 4
      '29013010112345', // month 13
      '29002300112345', // 30 February
      '2900101011234a',
      '32701010112345', // 2027: after today
    ]) {
      expect(parseNationalId(bad, TODAY)).toBeNull();
    }
    // Born today is valid; tomorrow is not.
    expect(parseNationalId('32611140112345', TODAY)).not.toBeNull();
    expect(parseNationalId('32611150112345', TODAY)).toBeNull();
  });

  it('normalizes a passport number', () => {
    expect(normalizePassport(' a12 34-567 ')).toBe('A1234567');
  });

  it('builds the RH code from the first 6 digits (000000 for a passport) and a 4-digit sequence', () => {
    expect(codeDigits('29004121234567')).toBe('290041');
    expect(codeDigits(null)).toBe('000000');
    expect(formatPatientCode('290041', 1)).toBe('RH2900410001');
    expect(formatPatientCode('305123', 9999)).toBe('RH3051239999');
    expect(formatPatientCode('000000', 42)).toBe('RH0000000042');
    expect(() => formatPatientCode('290041', 0)).toThrow();
    expect(() => formatPatientCode('290041', 10000)).toThrow();
    expect(() => formatPatientCode('2900', 1)).toThrow();
    expect(() => formatPatientCode('29004a', 1)).toThrow();
  });

  it('recognizes both code forms: RH + 6 + 4, and the first RH + 4 + 4', () => {
    for (const code of ['RH2900410001', 'RH29000001']) {
      expect(PATIENT_CODE_PATTERN.test(code)).toBe(true);
    }
    for (const code of [
      'RH290041001',
      'RH290041000011',
      'R2900410001',
      'RH29004100O1',
    ]) {
      expect(PATIENT_CODE_PATTERN.test(code)).toBe(false);
    }
  });
});
