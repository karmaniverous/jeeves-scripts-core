import { describe, expect, it } from 'vitest';

import { mirrorFolderConfigSchema } from './config.js';

const base = {
  rootFolderId: '1AbC',
  account: 'a@x.com',
  localRoot: '/srv/mirror',
};

describe('mirrorFolderConfigSchema', () => {
  it.each(['/', 'rel'])(
    'rejects localRoot %j',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The mirror deletes files on the whole disk, or wherever it was started.',
      },
    },
    (localRoot) => {
      expect(mirrorFolderConfigSchema.safeParse(base).success).toBe(true);
      expect(
        mirrorFolderConfigSchema.safeParse({ ...base, localRoot }).success,
      ).toBe(false);
    },
  );
});
