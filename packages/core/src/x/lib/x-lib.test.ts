import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  readOAuthCredentials,
  refreshOAuth2Token,
  writeOAuthCredentials,
} from './x-oauth.js';

let dir: string;
const refresher = vi.fn();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x-lib-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe('x-oauth', () => {
  it(
    'refreshes and writes the new tokens back, keeping the old refresh token if none is returned',
    {
      meta: {
        harm: 'outage',
        catches:
          'The new sign-in is not saved, and X refuses every later call.',
      },
    },
    async () => {
      writeOAuthCredentials(dir, 'example', {
        provider: 'x',
        account: 'example',
        access_token: 'old',
        refresh_token: 'rt',
        clientId: 'id',
        clientSecret: 'secret',
      });
      refresher.mockResolvedValue({
        access_token: 'new',
        token_type: 'bearer',
        scope: 'tweet.read',
        expires_in: 7200,
      });
      const at = new Date('2026-01-01T00:00:00Z');
      await expect(
        refreshOAuth2Token(dir, 'example', refresher, () => at),
      ).resolves.toEqual({
        accessToken: 'new',
        refreshToken: 'rt',
        tokenType: 'bearer',
        scope: 'tweet.read',
        expiresIn: 7200,
      });
      expect(refresher).toHaveBeenCalledWith(
        { clientId: 'id', clientSecret: 'secret' },
        'rt',
      );
      expect(readOAuthCredentials(dir, 'example')).toMatchObject({
        access_token: 'new',
        refresh_token: 'rt',
        clientSecret: 'secret',
        expires_in: 7200,
        obtained_at: at.toISOString(),
      });

      refresher.mockResolvedValue({
        access_token: 'newer',
        refresh_token: 'rt2',
      });
      await refreshOAuth2Token(dir, 'example', refresher, () => at);
      expect(readOAuthCredentials(dir, 'example')).toMatchObject({
        access_token: 'newer',
        refresh_token: 'rt2',
      });
    },
  );
});
