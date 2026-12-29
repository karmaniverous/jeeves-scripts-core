import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { requireGogCredentials } from './gog-credentials.js';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gog-creds-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('requireGogCredentials', () => {
  const none = { oauthClient: false, serviceAccount: false, any: false };

  it(
    'throws when accounts are configured but there are no credentials',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'The Google sign-in is missing, and mail and calendars are skipped without an error.',
      },
    },
    () => {
      expect(() => requireGogCredentials('email/poll', 2, none)).toThrow(
        /email\/poll: 2 Google account\(s\) configured but no gog credentials/,
      );
      expect(() => requireGogCredentials('email/poll', 2, none)).toThrow(
        / or /,
      );
    },
  );
});
