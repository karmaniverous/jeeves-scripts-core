import { describe, expect, it, vi } from 'vitest';

vi.mock('@karmaniverous/jeeves', () => ({
  nowIso: () => '2026-10-04T00:00:00.000Z',
}));

import { meetingEmailActions } from './email-actions.js';

function ref(labels: string[]) {
  return {
    account: 'me@example.com',
    threadId: 't1',
    messageId: 'm1',
    labels,
  };
}

describe('meetingEmailActions', () => {
  it(
    'never archives a watched inbox message',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'A mail that somebody moved back to the inbox is archived again.',
      },
    },
    () => {
      expect(
        meetingEmailActions(ref(['INBOX', 'watch'])).map((a) => a.action),
      ).toEqual(['addLabel']);
    },
  );
});

describe('meetingEmailActions with archive off', () => {
  it(
    'labels an inbox message without archiving it',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'Meeting mails are archived although archiving is switched off.',
      },
    },
    () => {
      expect(
        meetingEmailActions(ref(['INBOX']), { archive: false }).map(
          (a) => a.action,
        ),
      ).toEqual(['addLabel']);
    },
  );
});
