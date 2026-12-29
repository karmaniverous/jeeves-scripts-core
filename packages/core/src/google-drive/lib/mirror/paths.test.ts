import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { isDriveId, resolveInside } from './paths.js';

describe('isDriveId', () => {
  it.each([
    '',
    '--out=/etc/passwd',
    '-x',
    'a b',
    'a;rm -rf /',
    '$(id)',
    '`id`',
    'a|b',
    '../x',
    'a/b',
    'a\\b',
    'a\u0000b',
  ])(
    'rejects %j',
    {
      meta: {
        harm: 'access',
        catches:
          'An id that starts with a dash reaches the Google command line as an option.',
      },
    },
    (id) => {
      expect(isDriveId(id)).toBe(false);
    },
  );
});

describe('resolveInside', () => {
  const root = path.resolve('/base/dataroom');

  it.each([
    '',
    '.',
    '..',
    '../x',
    'a/../../x',
    path.resolve('/etc/passwd'),
    path.resolve('/base/dataroom-evil/x'),
    'a\u0000b',
  ])(
    'refuses %j',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A Drive name such as ../x leads out of the mirror.',
      },
    },
    (rel) => {
      expect(resolveInside(root, rel)).toBeUndefined();
    },
  );
});
