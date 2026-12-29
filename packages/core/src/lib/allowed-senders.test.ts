import { describe, expect, it } from 'vitest';

import { isAllowedSender } from './allowed-senders.js';

describe('isAllowedSender', () => {
  it(
    'an exact entry matches only the whole address',
    {
      meta: {
        harm: 'access',
        catches:
          'A stranger whose address contains an allowed one can give the assistant orders.',
      },
    },
    () => {
      const entries = ['jane@example.com'];
      expect(isAllowedSender('xjane@example.com', entries)).toBe(false);
      expect(isAllowedSender('jane@example.com.evil.test', entries)).toBe(
        false,
      );
      expect(isAllowedSender('jane@sub.example.com', entries)).toBe(false);
    },
  );

  it(
    '*@domain matches exactly that domain, not a subdomain',
    {
      meta: {
        harm: 'access',
        catches:
          'Senders from a subdomain that others control can give the assistant orders.',
      },
    },
    () => {
      const entries = ['*@example.com'];
      expect(isAllowedSender('anyone@example.com', entries)).toBe(true);
      expect(isAllowedSender('ANYONE@EXAMPLE.COM', entries)).toBe(true);
      expect(isAllowedSender('a@sub.example.com', entries)).toBe(false);
      expect(isAllowedSender('a@deep.sub.example.com', entries)).toBe(false);
    },
  );

  // Look-alikes of corp.example.
  it.each([
    'a@evil-corp.example',
    'a@notcorp.example',
    'a@sub-corp.example',
    'a@corp.example.evil.test',
    'a@sub.corp.example',
    'a@sub.corp.example.invalid',
    'a@corp.example.test',
    'corp.example@evil.test',
  ])(
    'does not match the look-alike %j',
    {
      meta: {
        harm: 'access',
        catches:
          'A sender from a look-alike domain can give the assistant orders.',
      },
    },
    (sender) => {
      expect(isAllowedSender(sender, ['*@corp.example'])).toBe(false);
    },
  );
});
