import { describe, expect, it } from 'vitest';

import { autoTransform } from './key-resolver.js';

describe('autoTransform', () => {
  it(
    'converts a large decimal integer to hex without precision loss',
    {
      meta: {
        harm: 'data-loss',
        catches: 'Two messages get the same id, and one overwrites the other.',
      },
    },
    () => {
      const bigDecimal = '18446744073709551615'; // 2^64 - 1
      const result = autoTransform(bigDecimal);
      expect(result).toBe('ffffffffffffffff');
    },
  );
});
