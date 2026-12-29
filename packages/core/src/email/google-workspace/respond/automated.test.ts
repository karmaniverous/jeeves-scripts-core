import { describe, expect, it } from 'vitest';

import { checkNotAutomated } from './automated.js';

describe('checkNotAutomated', () => {
  it.each([
    [{ autoSubmitted: 'auto-replied' }],
    [{ listId: '<list.example.com>' }],
    [{ precedence: 'bulk' }],
  ])(
    'flags %o',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'The assistant answers automatic replies, which answer back without end, or a mailing list, in front of everyone on it.',
      },
    },
    (headers) => {
      expect(checkNotAutomated(headers).automated).toBe(true);
    },
  );
});
