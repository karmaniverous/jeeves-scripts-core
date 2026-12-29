import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { isWithin } from './path-within.js';

describe('isWithin', () => {
  const root = path.resolve('/base/root');

  it(
    'refuses the parent, siblings and other roots',
    {
      meta: {
        harm: 'access',
        catches: 'A path beside the allowed folder counts as inside it.',
      },
    },
    () => {
      expect(isWithin(root, path.dirname(root))).toBe(false);
      expect(isWithin(root, path.resolve('/base/rooted'))).toBe(false);
      expect(isWithin(root, path.join(root, '..', 'x'))).toBe(false);
    },
  );
});
