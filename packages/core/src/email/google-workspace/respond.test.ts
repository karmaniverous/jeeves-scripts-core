import type * as Runner from '@karmaniverous/jeeves-runner';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RespondConfig } from '../../config/pipeline-email-schema.js';
import { fakeRunnerClient } from '../../lib/fake-runner-client.test-helper.js';
import type { RunSummary } from './respond/orchestrate.js';

const mocks = vi.hoisted(() => ({
  runEmailRespond: vi.fn(),
  dispatchSession: vi.fn(() => Promise.resolve({ exitCode: 0, stdout: '' })),
}));
vi.mock('@karmaniverous/jeeves-runner', async (importOriginal) => ({
  ...(await importOriginal<typeof Runner>()),
  dispatchSession: mocks.dispatchSession,
}));
vi.mock('./respond/orchestrate.js', () => ({
  runEmailRespond: mocks.runEmailRespond,
}));

import { emailRespond, type EmailRespondEnv } from './respond.js';

const EMAIL_CONFIG = {
  reportOnly: false,
  digest: { slackChannelId: 'C000EXAMPLE1' },
};
const MAILBOX = 'aide@example.com';

const summary = (over: Partial<RunSummary> = {}): RunSummary => ({
  discovered: 0,
  alreadyHandled: 0,
  skipped: 0,
  capped: 0,
  attempted: 0,
  replied: 0,
  declined: 0,
  failedPermanently: [],
  failedRetrying: [],
  ...over,
});

const env = (
  respond: RespondConfig | undefined,
  over: Partial<EmailRespondEnv> = {},
): EmailRespondEnv & { lines: string[] } => {
  const lines: string[] = [];
  return {
    lines,
    pipeline: () => ({
      accounts: [],
      emailConfig: { ...EMAIL_CONFIG, respond },
    }),
    gog: vi.fn(() => JSON.stringify({ threads: [] })),
    runnerClient: () => fakeRunnerClient().client,
    dispatch: vi.fn(),
    readFinalText: vi.fn(),
    slackDirectory: () => null,
    slackSend: vi.fn(),
    now: () => '2026-10-18T00:00:00.000Z',
    log: (line) => lines.push(line),
    ...over,
  };
};

const RESPOND: RespondConfig = {
  mailbox: MAILBOX,
  allowedSenders: ['owner@example.com'],
  maxRepliesPerThreadPerHour: 3,
  maxPerRun: 3,
  label: 'assistant-replied',
  slackMirror: false,
};

beforeEach(() => {
  mocks.runEmailRespond.mockReset();
  mocks.runEmailRespond.mockResolvedValue(summary());
});

describe('emailRespond', () => {
  it(
    'does nothing when emailConfig.respond is not configured',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'The assistant answers mail although that was never set up.',
      },
    },
    async () => {
      const e = env(undefined);
      await emailRespond({ dryRun: false }, e);
      expect(e.lines).toEqual([
        '[email-respond] emailConfig.respond is not configured; nothing to do',
      ]);
      expect(mocks.runEmailRespond).not.toHaveBeenCalled();
    },
  );

  it(
    'discovers, runs and logs the summary; --dry-run is passed on',
    { meta: { harm: 'unwanted-run', catches: 'A dry run sends replies.' } },
    async () => {
      const e = env(RESPOND);
      await emailRespond({ dryRun: true }, e);
      expect(mocks.runEmailRespond).toHaveBeenCalledWith(
        RESPOND,
        [],
        expect.objectContaining({ now: e.now, dispatch: e.dispatch }),
        { dryRun: true, mailbox: MAILBOX, label: 'assistant-replied' },
      );
      expect(e.lines.at(-1)).toBe(
        `[email-respond] ${JSON.stringify(summary())}`,
      );
    },
  );

  it.each([
    [MAILBOX, true],
    ['other@example.com', false],
  ])(
    'with %s report-only (global flag off) the run is a dry run: %s',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'Replies are sent from an account that is set to be left alone.',
      },
    },
    async (account, dryRun) => {
      const e = env(RESPOND, {
        pipeline: () => ({
          accounts: [
            {
              email: account,
              type: 'gmail',
              emailPolling: true,
              reportOnly: true,
            },
          ],
          emailConfig: { ...EMAIL_CONFIG, respond: RESPOND },
        }),
      });
      await emailRespond({ dryRun: false }, e);
      expect(mocks.runEmailRespond).toHaveBeenCalledWith(
        RESPOND,
        [],
        expect.anything(),
        { dryRun, mailbox: MAILBOX, label: 'assistant-replied' },
      );
    },
  );

  it(
    'throws when a message failed permanently',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'A mail is given up without an answer, and the job is recorded as ok.',
      },
    },
    async () => {
      mocks.runEmailRespond.mockResolvedValue(
        summary({ failedPermanently: ['m1', 'm2'] }),
      );
      await expect(
        emailRespond({ dryRun: false }, env(RESPOND)),
      ).rejects.toThrow(
        'email-respond: 2 message(s) failed permanently: m1, m2',
      );
    },
  );
});
