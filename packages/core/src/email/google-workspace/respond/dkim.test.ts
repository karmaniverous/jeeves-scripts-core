import { describe, expect, it } from 'vitest';

import { checkDkim, isDkimDomainMatch, isGappssmtpAlias } from './dkim.js';

const REAL_HEADER =
  'mx.google.com;       dkim=pass header.i=@example-com.20251104.gappssmtp.com header.s=20251104 header.b=AsjEvrZZ;       arc=pass (i=1);       spf=none (google.com: aide@example.com does not designate permitted sender hosts) smtp.mailfrom=aide@example.com;       dara=neutral header.i=@example.com';

describe('isDkimDomainMatch', () => {
  // Dots become dashes in the alias, so a 3+-label domain collides with a
  // separately registrable one (foo.acme.test / foo-acme.test).
  it.each([
    ['foo-acme-test.20230601.gappssmtp.com', 'foo.acme.test'],
    ['sub-example-com.1.gappssmtp.com', 'sub.example.com'],
    ['example-co-uk.1.gappssmtp.com', 'example.co.uk'],
    ['a-b-c-d.1.gappssmtp.com', 'A.b.c.d'],
  ])(
    'rejects the alias %s for the 3+-label sender %s',
    {
      meta: {
        harm: 'access',
        catches:
          "Someone else's Google Workspace passes as the sender's own, so a forged mail gives the assistant orders.",
      },
    },
    (identity, sender) => {
      expect(isGappssmtpAlias(identity, sender)).toBe(true);
      expect(isDkimDomainMatch(identity, sender)).toBe(false);
    },
  );
});

describe('checkDkim', () => {
  it.each([
    ["Google's alias of the sender domain", REAL_HEADER],
    [
      'the sender domain itself',
      'mx.google.com; dkim=pass header.i=@example.com',
    ],
  ])(
    'passes mail signed by %s',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Genuine mail fails the signature check, so it is never answered.',
      },
    },
    (_name, header) => {
      expect(checkDkim([header], 'example.com')).toEqual({ ok: true });
    },
  );

  it.each(['evil.com', 'notexample.com'])(
    'fails when the signing domain %s is not the sender domain',
    {
      meta: {
        harm: 'access',
        catches:
          'A forged mail that is signed by any other domain gives the assistant orders.',
      },
    },
    (domain) => {
      const result = checkDkim(
        [`mx.google.com; dkim=pass header.i=@${domain}`],
        'example.com',
      );
      expect(result.ok).toBe(false);
      expect(result.reason).toMatch(/no dkim=pass/);
    },
  );

  it(
    'fails on dkim=fail',
    {
      meta: {
        harm: 'access',
        catches:
          'A forged mail whose signature failed gives the assistant orders.',
      },
    },
    () => {
      const result = checkDkim(
        ['mx.google.com; dkim=fail header.i=@example.com'],
        'example.com',
      );
      expect(result.ok).toBe(false);
    },
  );

  it(
    'fails when there is no Authentication-Results header',
    {
      meta: {
        harm: 'access',
        catches:
          'A forged mail without a signature check gives the assistant orders.',
      },
    },
    () => {
      expect(checkDkim([], 'example.com')).toEqual({
        ok: false,
        reason: 'missing Authentication-Results header',
      });
    },
  );

  it.each([
    [
      'from another server',
      ['relay.example.com; dkim=pass header.i=@example.com'],
    ],
    [
      "below Google's own",
      [
        'mx.google.com; dkim=fail header.i=@example.com',
        'mx.google.com; dkim=pass header.i=@example.com',
      ],
    ],
  ])(
    'never trusts a header %s',
    {
      meta: {
        harm: 'access',
        catches:
          'A forged mail brings its own "signature is fine" header and gives the assistant orders.',
      },
    },
    (_name, values) => {
      // Google adds its header last, on top; the sender can forge any other.
      expect(checkDkim(values, 'example.com').ok).toBe(false);
    },
  );
});
