import { describe, expect, it } from 'vitest';

import { configSchema } from './schema.js';

const MINIMAL_CONFIG = {
  instance: { name: 'test', baseDir: '/base' },
};

describe('configSchema', () => {
  it(
    'rejects a literal secret value anywhere in the tree',
    {
      meta: {
        harm: 'secrets',
        catches:
          'A key written into the config is accepted, and the config is shared and backed up.',
      },
    },
    () => {
      expect(() =>
        configSchema.parse({
          ...MINIMAL_CONFIG,
          integrations: { jira: { apiKey: 'literal-secret' } },
        }),
      ).toThrow(/must not hold a literal secret value/);
      expect(() =>
        configSchema.parse({
          ...MINIMAL_CONFIG,
          pipeline: { accounts: [{ token: 'literal-secret' }] },
        }),
      ).toThrow(/must not hold a literal secret value/);
    },
  );
});
