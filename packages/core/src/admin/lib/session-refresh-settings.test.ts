import { describe, expect, it } from 'vitest';

import { refreshSettings } from './session-refresh-settings.js';

describe('refreshSettings', () => {
  it.each([
    ['CACHE_READ_THRESHOLD', 'contextThreshold'],
    ['IDLE_MINUTES', 'idleMinutes'],
    ['EXCLUDED_SESSION_KEYS', 'excludedKeys'],
  ])(
    'fails while %s is set, naming %s',
    {
      meta: {
        harm: 'broken-upgrade',
        catches:
          'After an update the old environment setting is ignored without a word, and the default applies.',
      },
    },
    (name, field) => {
      expect(() => refreshSettings({}, { [name]: '' })).toThrow(
        `move ${name} to jobs.admin-refresh-sessions.${field}`,
      );
    },
  );
});
