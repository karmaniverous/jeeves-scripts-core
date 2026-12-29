import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parsePunchList } from '../model/parse.js';
import { dayFile } from '../store.js';
import { readCursor, writeCursor } from './input.js';
import { runHarvest } from './run.js';
import { reply, setup } from './run.test-helper.js';

describe('runHarvest', () => {
  it(
    'skips the worker when nothing is new, but still rolls over and pins',
    {
      meta: {
        harm: 'money',
        catches: 'A paid worker is started although there is nothing to read.',
      },
    },
    async () => {
      const s = setup();
      writeCursor(s.config.cursorFile, new Date('2026-10-19T00:00:00Z'));
      await runHarvest(
        s.config,
        { live: true, printTask: false },
        s.deps('unused'),
      );
      expect(s.calls.tasks).toEqual([]);
      expect(s.calls.updates).toEqual([
        expect.stringContaining('/browse/t/punch-list/2026-10-18.md'),
      ]);
      expect(
        parsePunchList(readFileSync(dayFile(s.listDir, '2026-10-18'), 'utf8'))
          .date,
      ).toBe('2026-10-18');
    },
  );

  it(
    'fails on a bad report without advancing the cursor or posting',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          "A worker's answer is unusable, the read position moves on anyway, and that period's items are lost.",
      },
    },
    async () => {
      const s = setup();
      await expect(
        runHarvest(
          s.config,
          { live: true, printTask: false },
          s.deps('no json'),
        ),
      ).rejects.toThrow('harvest worker reply holds no JSON object');
      expect(readCursor(s.config.cursorFile)?.toISOString()).toBe(
        '2026-10-17T21:47:00.000Z',
      );
      expect(s.calls.posts).toEqual([]);
    },
  );

  it(
    'finishes an undelivered harvest without dispatching it again',
    {
      meta: {
        harm: 'money',
        catches: 'Only the Slack post failed, and the paid worker runs again.',
      },
    },
    async () => {
      const s = setup();
      const slackDown = {
        ...s.deps(reply([join(s.input, 'new.json')])),
        slack: () => ({
          post: () => Promise.reject(new Error('slack down')),
          update: () => Promise.resolve(),
        }),
      };
      await expect(
        runHarvest(s.config, { live: true, printTask: false }, slackDown),
      ).rejects.toThrow('slack down');
      const record = join(s.listDir, 'harvest', '2026-10-18T21-47-00Z.json');
      expect(JSON.parse(readFileSync(record, 'utf8'))).toMatchObject({
        delivered: false,
      });
      const dispatched = [...s.calls.tasks];
      expect(dispatched.length).toBe(1);
      writeCursor(s.config.cursorFile, new Date('2026-10-19T00:00:00Z'));
      await runHarvest(
        s.config,
        { live: true, printTask: false },
        s.deps('unused'),
      );
      expect(s.calls.tasks).toEqual(dispatched);
      expect(s.calls.posts[0]).toContain('1 new backlog item(s)');
      expect(JSON.parse(readFileSync(record, 'utf8'))).toMatchObject({
        delivered: true,
      });
      const list = parsePunchList(
        readFileSync(dayFile(s.listDir, '2026-10-18'), 'utf8'),
      );
      expect(list.backlog.map((e) => e.text.split(' \u2014 ')[0])).toEqual([
        '**Ignore .meta lock files**',
      ]);
    },
  );
});
