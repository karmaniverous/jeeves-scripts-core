import { describe, expect, it } from 'vitest';

import { buildReplyRecipients } from './recipients.js';

const MAILBOX = 'aide@example.com';

describe('buildReplyRecipients', () => {
  it(
    'keeps blind copies blind',
    {
      meta: {
        harm: 'access',
        catches: 'Everyone in the reply sees who was in blind copy.',
      },
    },
    () => {
      expect(
        buildReplyRecipients(
          { to: MAILBOX, cc: 'dan@example.com', bcc: 'eve@example.com' },
          'mark@example.com',
          MAILBOX,
        ),
      ).toEqual({
        to: ['mark@example.com'],
        cc: ['dan@example.com'],
        bcc: ['eve@example.com'],
      });
    },
  );
});
