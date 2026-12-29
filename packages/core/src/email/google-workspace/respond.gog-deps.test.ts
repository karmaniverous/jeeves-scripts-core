import fs from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { gogRespondDeps } from './respond.js';

const MAILBOX = 'aide@example.com';

describe('gogRespondDeps', () => {
  it(
    'sends with explicit recipients, never --reply-all, and cleans up the body file',
    {
      meta: {
        harm: 'access',
        catches: 'A reply goes to people it was not meant for.',
      },
    },
    () => {
      const calls: string[][] = [];
      let body = '';
      const gog = vi.fn((args: string[], _opts?: { retries?: number }) => {
        calls.push(args);
        const file = args[args.indexOf('--body-file') + 1] ?? '';
        body = fs.readFileSync(file, 'utf8');
        return '{}';
      });
      gogRespondDeps(gog, MAILBOX).sendReply({
        to: ['a@x.com', 'b@x.com'],
        cc: ['c@x.com'],
        bcc: ['d@x.com'],
        replyToMessageId: 'm1',
        body: 'Hello',
      });
      const args = calls[0] ?? [];
      expect(args).toEqual(
        expect.arrayContaining([
          '--to',
          'a@x.com,b@x.com',
          '--cc',
          'c@x.com',
          '--bcc',
          'd@x.com',
          '--reply-to-message-id',
          'm1',
        ]),
      );
      expect(args).not.toContain('--reply-all');
      // A send is never repeated within a run (#98).
      expect(gog.mock.calls[0]?.[1]).toEqual({ retries: 0 });
      expect(body).toBe('Hello');
      expect(fs.existsSync(args[args.indexOf('--body-file') + 1] ?? '')).toBe(
        false,
      );
    },
  );
});
