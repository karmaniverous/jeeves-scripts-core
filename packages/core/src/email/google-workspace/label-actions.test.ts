import { expect, it } from 'vitest';

import { fakeRunnerClient } from '../../lib/fake-runner-client.test-helper.js';
import { EMAIL_UPDATES_QUEUE, enqueueEmailUpdates } from './label-actions.js';

it(
  'queues no Gmail change for a report-only account',
  {
    meta: {
      harm: 'unwanted-run',
      catches:
        'Changes to a mailbox set to report-only wait in the queue, and all of them are made the day the setting is turned off.',
    },
  },
  () => {
    const { client, queues } = fakeRunnerClient();
    const archive = (account: string) => ({
      account,
      threadId: 't1',
      messageId: 'm1',
      source: 'test',
      reason: 'test',
      action: 'archive' as const,
    });
    enqueueEmailUpdates(
      client,
      [archive('jane@example.com'), archive('john@example.com')],
      (account) => account === 'jane@example.com',
    );
    expect(queues.get(EMAIL_UPDATES_QUEUE)?.map((i) => i.payload)).toEqual([
      expect.objectContaining({ account: 'john@example.com' }),
    ]);
  },
);
