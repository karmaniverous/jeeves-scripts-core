import { describe, expect, it } from 'vitest';

import { cut } from './cut.js';

describe('cut', () => {
  it.each<[string, number, string]>([
    ['abc', 3, 'abc'],
    ['abcd', 3, 'ab…'],
    ['', 1, ''],
  ])('cut(%j, %d) → %j', (text, max, out) => {
    expect(cut(text, max)).toBe(out);
  });
});
