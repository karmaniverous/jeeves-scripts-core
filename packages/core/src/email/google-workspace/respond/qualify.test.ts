import { describe, expect, it } from 'vitest';

import { qualifyMessage } from './qualify.js';

const MAILBOX = 'aide@example.com';
const SENDER = 'jane@example.com';
const OPTS = { mailbox: MAILBOX, allowedSenders: [SENDER] };

const PASS_DKIM =
  'mx.google.com; dkim=pass header.i=@example-com.20251104.gappssmtp.com';

function headers(
  overrides: Partial<Parameters<typeof qualifyMessage>[0]> = {},
) {
  return {
    from: `Jane <${SENDER}>`,
    to: `Aide <${MAILBOX}>`,
    cc: '',
    bcc: '',
    authenticationResults: [PASS_DKIM],
    autoSubmitted: '',
    listId: '',
    precedence: '',
    ...overrides,
  };
}

describe('qualifyMessage', () => {
  it(
    'qualifies the real address, not an allowed one quoted in the display name',
    {
      meta: {
        harm: 'access',
        catches:
          'A stranger puts an allowed address into their display name and gives the assistant orders.',
      },
    },
    () => {
      const result = qualifyMessage(
        headers({ from: `"Jane <${SENDER}>" <eve@example.com>` }),
        OPTS,
      );
      expect(result).toEqual({
        qualifies: false,
        reason: 'sender eve@example.com is not in allowedSenders',
      });
    },
  );

  it.each([
    `Jane <${SENDER}> <eve@example.com>`,
    `Jane <${SENDER}>, Eve <eve@example.com>`,
  ])(
    'rejects a From with two addresses: %s',
    {
      meta: {
        harm: 'access',
        catches:
          'A stranger adds an allowed address to the sender line and gives the assistant orders.',
      },
    },
    (from) => {
      const result = qualifyMessage(headers({ from }), OPTS);
      expect(result).toEqual({
        qualifies: false,
        reason: 'From must contain exactly one address',
      });
    },
  );

  it(
    'rejects a message the mailbox sent itself',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'The assistant answers its own mail without end.',
      },
    },
    () => {
      const result = qualifyMessage(headers({ from: MAILBOX }), {
        ...OPTS,
        allowedSenders: [MAILBOX],
      });
      expect(result.qualifies).toBe(false);
    },
  );

  it(
    'rejects a sender not in allowedSenders',
    {
      meta: {
        harm: 'access',
        catches:
          'Anyone who writes to the mailbox can give the assistant orders.',
      },
    },
    () => {
      const result = qualifyMessage(
        headers({ from: 'stranger@example.com' }),
        OPTS,
      );
      expect(result).toEqual({
        qualifies: false,
        reason: 'sender stranger@example.com is not in allowedSenders',
      });
    },
  );

  it(
    'rejects on DKIM failure',
    {
      meta: {
        harm: 'access',
        catches:
          "A forged mail in an allowed person's name gives the assistant orders.",
      },
    },
    () => {
      const result = qualifyMessage(
        headers({ authenticationResults: [] }),
        OPTS,
      );
      if (result.qualifies) throw new Error('expected a rejection');
      expect(result.reason).toMatch(/^DKIM check failed/);
    },
  );

  it(
    'rejects automated/bulk mail',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'The assistant answers newsletters and automatic replies.',
      },
    },
    () => {
      const result = qualifyMessage(
        headers({ listId: '<list.example.com>' }),
        OPTS,
      );
      if (result.qualifies) throw new Error('expected a rejection');
      expect(result.reason).toMatch(/^looks automated/);
    },
  );

  it.each(['cc', 'bcc'])(
    'rejects a mail that has the mailbox only in %s',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'The assistant answers mail that was written to somebody else.',
      },
    },
    (field) => {
      const result = qualifyMessage(
        headers({ to: 'john@example.com', [field]: MAILBOX }),
        OPTS,
      );
      expect(result.qualifies).toBe(false);
    },
  );
});
