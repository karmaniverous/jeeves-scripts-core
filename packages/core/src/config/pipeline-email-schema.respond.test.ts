import { describe, expect, it } from 'vitest';

import { pipelineSchema } from './pipeline-schema.js';

const gmail = { email: 'Aide@example.com', type: 'gmail', emailPolling: true };

const parse = (allowedSender: string, accounts: unknown[] = [gmail]) =>
  pipelineSchema.safeParse({
    accounts,
    buckets: { domains: [], priority: [] },
    refs: {},
    emailConfig: {
      reportOnly: false,
      digest: { slackChannelId: '' },
      respond: {
        mailbox: 'aide@example.com',
        allowedSenders: [allowedSender],
      },
    },
  });

describe('emailConfig.respond', () => {
  it.each(['*', '*@*', '*@com', '*@*.example.com', '*@gmail.com'])(
    'rejects the allowed sender %j',
    {
      meta: {
        harm: 'access',
        catches:
          'A pattern that lets in strangers is accepted, and they can give the assistant orders.',
      },
    },
    (pattern) => {
      expect(parse('*@example.com').success).toBe(true);
      expect(parse(pattern).success).toBe(false);
    },
  );

  it(
    'rejects a mailbox that is not a configured account',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A mistyped mailbox is accepted, and mail is never answered.',
      },
    },
    () => {
      expect(parse('jane@example.com', []).success).toBe(false);
    },
  );
});
