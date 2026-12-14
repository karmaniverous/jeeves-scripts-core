/**
 * The drain's names: timestamps as stamps, id prefixes, the sha256
 * fallback and safe path segments.
 */

import { describe, expect, it } from 'vitest';

import {
  fileStamp,
  hexPrefix,
  lineHash,
  receivedStamp,
  segment,
} from './names.js';

describe('names', () => {
  it.each([
    ['2026-12-14T05:29:59.001Z', '20261214T052959001Z'],
    ['2026-12-14T05:29:59Z', '20261214T052959000Z'],
    ['2026-12-14T07:29:59.001+02:00', '20261214T052959001Z'],
    ['not a time', undefined],
    [42, undefined],
    [undefined, undefined],
  ])('fileStamp(%j) is %j', (value, stamp) => {
    expect(fileStamp(value)).toBe(stamp);
  });

  it('receivedStamp keeps the server time as a stamp', () => {
    expect(receivedStamp('2026-12-14T05:30:00.123Z')).toBe(
      '20261214T053000123Z',
    );
  });

  it.each([
    ['3C4D5E6F-7a8b-4c9d', '3c4d5e6f'],
    ['ab-cd', undefined],
    [undefined, undefined],
  ])('hexPrefix(%j) is %j', (id, prefix) => {
    expect(hexPrefix(id)).toBe(prefix);
  });

  it('lineHash is the first 8 hex characters of the sha256', () => {
    expect(lineHash('abc')).toBe('ba7816bf');
  });

  it.each([
    ['ann@example.com', 'ann@example.com'],
    ['../etc', '.._etc'],
    ['..', '_'],
    ['', '_'],
    ['a/b\\c d', 'a_b_c_d'],
  ])('segment(%j) is %j', (value, safe) => {
    expect(segment(value)).toBe(safe);
  });
});
