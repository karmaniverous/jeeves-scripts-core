import { describe, expect, it } from 'vitest';

import { segment } from './names.js';

describe('names', () => {
  it.each([
    ['ann@example.com', 'ann@example.com'],
    ['../etc', '.._etc'],
    ['..', '_'],
    ['', '_'],
    ['a/b\\c d', 'a_b_c_d'],
  ])(
    'segment(%j) is %j',
    {
      meta: {
        harm: 'access',
        catches:
          "A name with dots and slashes leads out of the person's own folder.",
      },
    },
    (value, safe) => {
      expect(segment(value)).toBe(safe);
    },
  );
});
