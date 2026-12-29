import { describe, expect, it, vi } from 'vitest';

import { SlackApiError } from '../../lib/slack-client.js';
import { reportSafeCode, reportSafeError, UNEXPECTED } from './report-safe.js';

describe('errors in the report', () => {
  it.each([
    ['an error of any other kind', new Error('cannot read #secret-plan')],
    [
      'a Slack refusal whose code is free text',
      new SlackApiError('chat.postMessage', 'no such channel #secret-plan'),
    ],
  ])(
    'names nothing from %s, and logs it',
    {
      meta: {
        harm: 'access',
        catches:
          "An error that names one client's channel is shown in the report, which another client reads.",
      },
    },
    (_name, error) => {
      const warn = vi.fn();
      expect(reportSafeError(error, 'topic', warn)).toBe(UNEXPECTED);
      expect(reportSafeCode(error, 'topic', warn)).toBe(UNEXPECTED);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenLastCalledWith(
        expect.stringContaining('#secret-plan'),
      );
    },
  );
});
