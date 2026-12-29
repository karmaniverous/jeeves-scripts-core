import { describe, expect, it, vi } from 'vitest';

import type { SlackIo } from './slack-io.js';
import type { WorkerSlackConfig } from './worker-slack-config.js';
import { runWorkerSlackJob } from './worker-slack-job.js';

const CONFIG: WorkerSlackConfig = {
  reads: [{ target: 'C000EXAMPLE1', label: '#acme-ops', limit: 10 }],
  posts: [
    {
      target: 'C000EXAMPLE1',
      purpose: 'the agenda (pin it)',
      pin: true,
      editTs: ['1789000000.000100'],
    },
  ],
};

const FENCE = '`'.repeat(3);
const reply = (posts: unknown) =>
  `Done.\n\n${FENCE}slack-posts\n${JSON.stringify(posts)}\n${FENCE}`;

function mockSlack(): SlackIo & {
  read: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  pin: ReturnType<typeof vi.fn>;
  edit: ReturnType<typeof vi.fn>;
} {
  return {
    read: vi.fn().mockResolvedValue([
      {
        ts: '1790590000.000100',
        user: 'U1',
        text: 'Add hiring to the agenda',
      },
    ]),
    send: vi.fn().mockResolvedValue('1790600000.000200'),
    pin: vi.fn().mockResolvedValue(undefined),
    edit: vi.fn().mockResolvedValue(undefined),
  };
}

describe('runWorkerSlackJob', () => {
  it(
    '--dry-run reports and dispatches nothing (#15)',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'A dry run starts a paid worker or posts to Slack.',
      },
    },
    async () => {
      const slack = mockSlack();
      const dispatch = vi.fn();
      const print = vi.fn();
      const result = await runWorkerSlackJob('T', CONFIG, {
        slack,
        dispatch,
        print,
        dryRun: true,
        jobId: 'acme-ops-agenda',
      });

      expect(dispatch).not.toHaveBeenCalled();
      expect(slack.send).not.toHaveBeenCalled();
      expect(slack.pin).not.toHaveBeenCalled();
      expect(slack.edit).not.toHaveBeenCalled();
      expect(print).toHaveBeenCalledTimes(1);
      expect(print.mock.calls[0]?.[0]).toMatch(
        new RegExp(
          `^\\[slack dry-run\\] would dispatch job acme-ops-agenda with a ${String(result.task.length)}-character task; posts allowed to: channel:C000EXAMPLE1`,
        ),
      );
      expect(result).toMatchObject({ posted: 0, posts: [] });
    },
  );

  it(
    'posts nothing when any target is not allowed',
    {
      meta: {
        harm: 'access',
        catches: 'A worker posts in a channel that the job does not allow.',
      },
    },
    async () => {
      const slack = mockSlack();
      await expect(
        runWorkerSlackJob('T', CONFIG, {
          slack,
          print: vi.fn(),
          dispatch: vi.fn().mockResolvedValue({
            exitCode: 0,
            finalText: reply([
              { channel: 'C000EXAMPLE1', text: 'ok' },
              { channel: 'U0SOMEONE1', text: 'sneaky DM' },
            ]),
          }),
        }),
      ).rejects.toThrow(/not an allowed target/);
      expect(slack.send).not.toHaveBeenCalled();
    },
  );

  it(
    'fails when the worker returns no slack-posts block',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'The worker wrote nothing to post, and the job is recorded as ok.',
      },
    },
    async () => {
      await expect(
        runWorkerSlackJob('T', CONFIG, {
          slack: mockSlack(),
          print: vi.fn(),
          dispatch: vi.fn().mockResolvedValue({
            exitCode: 0,
            finalText: 'I had no Slack tool, sorry.',
          }),
        }),
      ).rejects.toThrow(/no `slack-posts` block/);
    },
  );

  it(
    'fails when the worker exits non-zero',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The worker failed, and the job is recorded as ok.',
      },
    },
    async () => {
      await expect(
        runWorkerSlackJob('T', CONFIG, {
          slack: mockSlack(),
          print: vi.fn(),
          dispatch: vi.fn().mockResolvedValue({ exitCode: 1, finalText: null }),
        }),
      ).rejects.toThrow(/exited with code 1/);
    },
  );
});
