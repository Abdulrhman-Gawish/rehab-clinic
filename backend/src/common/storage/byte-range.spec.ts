import { parseByteRange, UNSATISFIABLE } from './byte-range.js';

describe('parseByteRange', () => {
  const size = 1000;

  it('serves the whole file without a usable header', () => {
    for (const header of [
      undefined,
      '',
      'bytes=-',
      'items=0-10',
      'bytes=0-10,20-30',
      'bytes=abc-',
      'bytes=10-5',
      'bytes = 0-10',
    ]) {
      expect(parseByteRange(header, size)).toBeUndefined();
    }
  });

  it('reads a closed range, clamped to the end', () => {
    expect(parseByteRange('bytes=0-0', size)).toEqual({ start: 0, end: 0 });
    expect(parseByteRange('bytes=100-199', size)).toEqual({
      start: 100,
      end: 199,
    });
    expect(parseByteRange('bytes=900-5000', size)).toEqual({
      start: 900,
      end: 999,
    });
  });

  it('reads an open range to the end (what browsers send for video)', () => {
    expect(parseByteRange('bytes=0-', size)).toEqual({ start: 0, end: 999 });
    expect(parseByteRange(' bytes=999- ', size)).toEqual({
      start: 999,
      end: 999,
    });
  });

  it('reads a suffix range', () => {
    expect(parseByteRange('bytes=-100', size)).toEqual({
      start: 900,
      end: 999,
    });
    expect(parseByteRange('bytes=-5000', size)).toEqual({
      start: 0,
      end: 999,
    });
  });

  it('refuses a range past the end', () => {
    expect(parseByteRange('bytes=1000-', size)).toBe(UNSATISFIABLE);
    expect(parseByteRange('bytes=1000-1001', size)).toBe(UNSATISFIABLE);
    expect(parseByteRange('bytes=-0', size)).toBe(UNSATISFIABLE);
    expect(parseByteRange('bytes=-10', 0)).toBe(UNSATISFIABLE);
  });
});
