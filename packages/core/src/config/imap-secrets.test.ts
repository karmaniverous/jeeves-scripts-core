import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resolveImapPassword } from './imap-secrets.js';
import { resetConfig } from './loader.js';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imap-secrets-'));
});

afterEach(() => {
  resetConfig();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('resolveImapPassword', () => {
  it(
    'never reads a file outside the secrets directory',
    {
      meta: {
        harm: 'secrets',
        catches:
          "A mail account's config names another file, and its content is sent to the mail server as the password.",
      },
    },
    () => {
      // A readable file one level up: a path-joining resolver would return it.
      const secrets = path.join(dir, 'imap');
      fs.mkdirSync(secrets);
      fs.writeFileSync(path.join(dir, 'outside'), 'stolen');
      expect(() =>
        resolveImapPassword({ secretRef: '../outside' }, secrets),
      ).toThrow(/plain file name/);
    },
  );
});
