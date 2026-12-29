import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BudgetConfigSchema } from './config.js';
import { createRunBudget } from './execute.js';
import { fakeRunner } from './fake-runner.test-helper.js';
import { stagingDirFor, syncOne } from './run-sync.js';
import {
  cfg,
  drive,
  opts,
  sandboxDir,
  target,
  tree,
  useSandbox,
} from './run-sync.test-helper.js';

useSandbox();

describe('stagingDirFor', () => {
  it(
    'refuses anything that would resolve elsewhere (the dir is wiped)',
    {
      meta: {
        harm: 'data-loss',
        catches: 'The temporary folder that the job empties is not its own.',
      },
    },
    () => {
      for (const bad of ['../../content', '..', '.', 'a/b', 'a\\b', '']) {
        expect(() => stagingDirFor(path.resolve('/s'), bad)).toThrow(
          /not a safe staging directory name/,
        );
      }
    },
  );
});

describe('syncOne end to end', () => {
  it(
    'dry run writes nothing anywhere',
    {
      meta: { harm: 'unwanted-run', catches: 'A dry run changes the mirror.' },
    },
    async () => {
      const r = fakeRunner();
      const log: string[] = [];
      const s = await syncOne(cfg, r.client, opts(drive(true), false, log));
      expect(s.queueNew).toBe(1);
      expect(
        log.some((l) => l.startsWith('NEW ext@example.org/Project - ')),
      ).toBe(true);
      expect(tree()).toEqual([]);
      expect(r.items.size + r.state.size).toBe(0);
    },
  );

  it(
    'survives a failed enumeration: nothing deleted, and the recovery run keeps copies even with no budget',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Google does not answer, and the files it did not list are deleted from the mirror.',
      },
    },
    async () => {
      const r = fakeRunner();
      await syncOne(cfg, r.client, opts(drive(true), true));
      const before = tree();

      const broken = drive(true);
      broken.listChildren = () => {
        throw new Error('503');
      };
      const failed = await syncOne(cfg, r.client, opts(broken, true));
      expect(failed.guard).toMatchObject({
        tripped: true,
        reason: 'enumeration-error',
      });
      expect(tree()).toEqual(before);

      const recovery = await syncOne(cfg, r.client, {
        ...opts(drive(true), true),
        budget: createRunBudget(BudgetConfigSchema.parse({}), 0), // spent
      });
      expect(recovery).toMatchObject({
        fileDeletes: 0,
        queueNew: 0,
        guard: { tripped: false },
      });
      expect(tree()).toEqual(before);
    },
  );

  it(
    'refuses a target dir that is a symlink, leaving the outside tree alone',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The mirror folder is a link, and the files behind it are deleted.',
      },
    },
    async () => {
      const outside = path.join(sandboxDir(), 'outside');
      fs.mkdirSync(outside);
      fs.writeFileSync(path.join(outside, 'sentinel'), 'keep');
      fs.mkdirSync(path.join(sandboxDir(), 'content'));
      // 'junction' needs no symlink privilege on Windows; ignored elsewhere.
      fs.symlinkSync(outside, target(), 'junction');
      await expect(
        syncOne(cfg, fakeRunner().client, opts(drive(false), true)),
      ).rejects.toThrow(/symlink/);
      expect(fs.readdirSync(outside)).toEqual(['sentinel']);
    },
  );
});
