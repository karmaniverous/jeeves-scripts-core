import { describe, expect, it, vi } from 'vitest';

import {
  candidate,
  MAILBOX,
  makeDeps,
  PLANNED,
} from './orchestrate.fixtures.js';
import { processCandidate } from './process.js';
import { NO_REPLY_FENCE_INFO } from './task.js';

describe('processCandidate', () => {
  it(
    'shared To: a worker decline records skipped and sends nothing',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'A reply is sent although the assistant decided not to answer.',
      },
    },
    async () => {
      const deps = makeDeps({
        readFinalText: vi.fn(() =>
          Promise.resolve(`\`\`\`${NO_REPLY_FENCE_INFO}\nNot for me.\n\`\`\``),
        ),
      });
      const shared = {
        ...PLANNED,
        candidate: candidate({
          headers: {
            ...candidate().headers,
            to: `john@example.com, ${MAILBOX}`,
          },
        }),
      };
      expect(
        await processCandidate(shared, MAILBOX, 'assistant-replied', deps),
      ).toBe('declined');
      expect(deps.sendReply).not.toHaveBeenCalled();
      expect(deps.applyLabel).not.toHaveBeenCalled();
      expect(deps.recordThreadReply).not.toHaveBeenCalled();
      expect(deps.setMessageState).toHaveBeenCalledWith('m1', {
        status: 'skipped',
        attempts: 1,
        at: '2026-10-13T00:00:00.000Z',
        threadId: 't1',
        reason: 'worker declined: Not for me.',
      });
    },
  );

  it(
    'treats a missing/invalid worker contract as a failure, never sending',
    {
      meta: {
        harm: 'access',
        catches:
          "A worker's error text or notes are sent to the client as the reply.",
      },
    },
    async () => {
      const deps = makeDeps({
        readFinalText: vi.fn(() => Promise.resolve('no fence here')),
      });
      const outcome = await processCandidate(
        PLANNED,
        MAILBOX,
        'assistant-replied',
        deps,
      );
      expect(outcome).toBe('failed-retry');
      expect(deps.sendReply).not.toHaveBeenCalled();
    },
  );

  it(
    'treats a send failure as a failure, without recording replied',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A reply that could not be sent counts as sent.',
      },
    },
    async () => {
      const deps = makeDeps({
        sendReply: vi.fn(() => {
          throw new Error('gog send failed');
        }),
      });
      const outcome = await processCandidate(
        PLANNED,
        MAILBOX,
        'assistant-replied',
        deps,
      );
      expect(outcome).toBe('failed-retry');
      expect(deps.setMessageState).toHaveBeenCalledWith(
        'm1',
        expect.objectContaining({ status: 'failed' }),
      );
    },
  );

  it(
    'still records replied if labeling fails after a successful send',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'The reply went out but only its label failed, so the same reply goes out again.',
      },
    },
    async () => {
      const deps = makeDeps({
        applyLabel: vi.fn(() => {
          throw new Error('label api down');
        }),
      });
      const outcome = await processCandidate(
        PLANNED,
        MAILBOX,
        'assistant-replied',
        deps,
      );
      expect(outcome).toBe('replied');
      expect(deps.sendReply).toHaveBeenCalled();
      expect(deps.setMessageState).toHaveBeenLastCalledWith(
        'm1',
        expect.objectContaining({ status: 'replied' }),
      );
      expect(deps.recordThreadReply).toHaveBeenCalled();
    },
  );
});
