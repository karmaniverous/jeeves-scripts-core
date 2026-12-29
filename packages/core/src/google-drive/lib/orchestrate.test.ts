import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertDisjointTargets,
  GoogleDriveConfigSchema,
  resolveTargetDir,
  SyncEntrySchema,
} from './config.js';

const a = SyncEntrySchema.parse({ account: 'a@example.com' });
const b = SyncEntrySchema.parse({ account: 'b@example.com' });

describe('config', () => {
  it(
    'resolves targetDir under the content dir and rejects escapes',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The mirror is pointed at a folder outside the content folder and deletes what is there.',
      },
    },
    () => {
      // Native paths: the same assertions hold on POSIX and Windows.
      const c = path.resolve('/c');
      expect(resolveTargetDir('google-drive', c)).toBe(
        path.join(c, 'google-drive'),
      );
      expect(resolveTargetDir(path.join(c, 'x', 'y'), c)).toBe(
        path.join(c, 'x', 'y'),
      );
      expect(resolveTargetDir('..dots', c)).toBe(path.join(c, '..dots'));
      const bad = [
        path.resolve('/elsewhere'),
        path.join(c, '..', 'd'),
        '../d',
        '.',
        c,
      ];
      for (const b of bad) {
        expect(() => resolveTargetDir(b, c)).toThrow(
          /subdirectory of CONTENT_DIR/,
        );
      }
    },
  );

  it(
    'rejects duplicate accounts and equal or nested targets',
    {
      meta: {
        harm: 'data-loss',
        catches:
          "Two accounts write to the same folder and delete each other's files.",
      },
    },
    () => {
      expect(() =>
        GoogleDriveConfigSchema.parse({
          syncs: [
            { account: 'a@x.example' },
            { account: 'A@x.example', targetDir: 'other' },
          ],
        }),
      ).toThrow(/duplicate/);
      const at = (account: string, targetDir: string) =>
        SyncEntrySchema.parse({ account, targetDir });
      expect(() => {
        assertDisjointTargets([a, b], '/c');
      }).toThrow(/overlapping/); // both default to google-drive
      expect(() => {
        assertDisjointTargets(
          [at('a@x.example', 'g'), at('b@x.example', 'g/b')],
          '/c',
        );
      }).toThrow(/overlapping/);
      expect(() => {
        assertDisjointTargets(
          [
            at('a@x.example', 'g/a'),
            at('b@x.example', 'g/b'),
            at('c@x.example', 'ga'),
          ],
          '/c',
        );
      }).not.toThrow();
    },
  );

  it(
    'requires the account to be a plain mailbox (it names a wiped staging dir)',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'An account name with slashes makes the job empty another folder.',
      },
    },
    () => {
      for (const ok of ['assistant@example.com', 'a.b+c_d-e@x.example']) {
        expect(SyncEntrySchema.parse({ account: ok }).account).toBe(ok);
      }
      for (const bad of [
        '../../content',
        'a/b@x.example',
        'a\\b@x.example',
        '.hidden@x.example',
        'no-domain',
        'a@localhost',
        '',
      ]) {
        expect(() => SyncEntrySchema.parse({ account: bad })).toThrow(
          /must be a mailbox address/,
        );
      }
    },
  );
});
