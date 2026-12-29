import { describe, expect, it } from 'vitest';

import { enumerate } from './enumerate.js';
import { fakeDrive, file } from './fake-drive.test-helper.js';
import { createPathResolver } from './resolve-path.js';
import { FOLDER_MIME } from './types.js';

const pathOpts = {
  impersonate: true,
  domains: ['example.com'],
  sharedDriveFallbackIdentity: null,
};
const ext = {
  owners: [{ emailAddress: 'ext@example.org' }],
  sharingUser: { emailAddress: 'ext@example.org' },
};

describe('enumerate', () => {
  // External owner shares folder F (with child folder G holding g.md) and,
  // separately, the file g.md itself.
  const F = file({ id: 'F', name: 'Project X', mimeType: FOLDER_MIME, ...ext });

  it(
    'records a non-fatal error when a folder listing fails',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A folder that could not be listed counts as empty, so its files are deleted from the mirror.',
      },
    },
    () => {
      const client = fakeDrive({ sharedWithMe: [F] });
      client.listChildren = () => {
        throw new Error('boom');
      };
      const snap = enumerate(client, createPathResolver(client, pathOpts));
      expect(snap.errors).toHaveLength(1);
    },
  );
});
