import { describe, expect, it, vi } from 'vitest';

import {
  chooseMirrorTarget,
  formatMirrorPost,
  type SlackDirectory,
} from './slack-mirror.js';

function dir(overrides: Partial<SlackDirectory> = {}): SlackDirectory {
  return {
    lookupUserByEmail: vi.fn(() => Promise.resolve('U123MARK')),
    resolveChannel: vi.fn(() =>
      Promise.resolve({ id: 'C123HARN', isMember: true }),
    ),
    isChannelMember: vi.fn(() => Promise.resolve(true)),
    ...overrides,
  };
}

describe('chooseMirrorTarget', () => {
  it(
    'falls back to the DM when the sender is not in the channel',
    {
      meta: {
        harm: 'access',
        catches:
          'A mail is posted in a channel that its sender has no access to.',
      },
    },
    async () => {
      const d = dir({ isChannelMember: vi.fn(() => Promise.resolve(false)) });
      const choice = await chooseMirrorTarget(
        d,
        'mark@example.com',
        '#harness',
      );
      expect(choice).toMatchObject({
        post: true,
        target: 'user:U123MARK',
        note: 'sender is not in #harness; posted to DM',
      });
    },
  );
});

describe('chooseMirrorTarget: verification errors', () => {
  it.each([
    [
      'channel resolution',
      { resolveChannel: vi.fn(() => Promise.reject(new Error('ratelimited'))) },
    ],
    [
      'the membership check',
      {
        isChannelMember: vi.fn(() => Promise.reject(new Error('ratelimited'))),
      },
    ],
  ])(
    'falls back to the DM when %s fails',
    {
      meta: {
        harm: 'access',
        catches:
          'A mail is posted in a channel although nobody could tell whether its sender has access.',
      },
    },
    async (_label, overrides) => {
      expect(
        await chooseMirrorTarget(
          dir(overrides),
          'mark@example.com',
          '#harness',
        ),
      ).toEqual({
        post: true,
        target: 'user:U123MARK',
        note: 'could not verify #harness (ratelimited); posted to DM',
      });
    },
  );
});

describe('formatMirrorPost', () => {
  const base = {
    subject: 'Harness',
    senderEmail: 'mark@example.com',
    recipients: {
      to: ['mark@example.com', 'john@example.com'],
      cc: ['jane@example.com'],
      bcc: ['secret@example.com'],
    },
    body: 'Here is the summary.',
  };

  it(
    'never reveals Bcc addressees',
    { meta: { harm: 'access', catches: 'Slack shows who was in blind copy.' } },
    () => {
      expect(formatMirrorPost(base)).not.toContain('secret@example.com');
    },
  );
});
