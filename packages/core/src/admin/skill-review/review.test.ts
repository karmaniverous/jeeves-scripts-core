import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { reviewWorkshop } from './review.js';
import {
  DRY_RUN,
  LIVE,
  PRINT_TASK,
  proposal,
  useReviewFlow,
  validReport,
} from './review-flow.test-helper.js';

const { root, deps } = useReviewFlow();

describe('reviewWorkshop', () => {
  it.each([
    ['dry run', DRY_RUN],
    ['print task', PRINT_TASK],
  ])(
    'previews on a %s: snapshot written, nothing delivered, no Slack post',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'A preview delivers the report or posts to Slack.',
      },
    },
    async (_label, flags) => {
      const { d, lines, posts } = deps([proposal('a')], validReport);
      await expect(reviewWorkshop(flags, d)).resolves.toBe('previewed');
      const [task, passed] = vi.mocked(d.dispatch).mock.calls[0] ?? [];
      // Exactly these, so the runnable's own flags never reach the dispatch.
      expect(passed).toStrictEqual({
        dryRun: true,
        printTask: flags.printTask,
      });
      expect(task).toContain('2026-10-21');
      expect(fs.readdirSync(d.runsRoot)).toEqual(['20261020-233000']);
      expect(fs.existsSync(path.join(root(), 'out'))).toBe(false);
      expect(posts).toEqual([]);
      expect(lines.at(-1)).toContain(
        `the report would go to ${path.join(root(), 'out', '2026-10-21.md')} (homeDir)`,
      );
    },
  );

  it(
    'builds the report link before dispatching: a live run fails without spending a worker',
    {
      meta: {
        harm: 'money',
        catches:
          'A worker is paid for although the report could never have been delivered.',
      },
    },
    async () => {
      const { d, posts } = deps([proposal('a')], validReport, {
        reportLink: () =>
          Promise.reject(
            new Error('jeeves-server could not resolve /abs/x.md (HTTP 404)'),
          ),
      });
      await expect(reviewWorkshop(LIVE, d)).rejects.toThrow(
        'jeeves-server could not resolve /abs/x.md',
      );
      expect(d.dispatch).not.toHaveBeenCalled();
      expect(posts).toEqual([]);
    },
  );

  it(
    'fails when the worker wrote no report',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The worker wrote nothing, but the review is recorded as ok.',
      },
    },
    async () => {
      const { d } = deps([proposal('a')]);
      await expect(reviewWorkshop(LIVE, d)).rejects.toThrow(
        'The worker wrote no report',
      );
    },
  );

  it(
    'fails on an invalid report without delivering it or posting',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'A report without the proposals it was asked about is delivered as if it were complete.',
      },
    },
    async () => {
      const { d, posts } = deps([proposal('a'), proposal('b')], (ids) =>
        validReport(ids.slice(1)),
      );
      await expect(reviewWorkshop(LIVE, d)).rejects.toThrow(
        'no "### a" section',
      );
      expect(fs.existsSync(path.join(root(), 'out'))).toBe(false);
      expect(posts).toEqual([]);
    },
  );
});
