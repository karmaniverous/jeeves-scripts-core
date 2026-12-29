import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  FakeDrive,
  FakeState,
  runOnce,
  tempRoot,
} from './fake-mirror.test-helper.js';

const setup = () => {
  const drive = new FakeDrive()
    .file('F1', 'one.txt', 'ROOT', 'v1')
    .file('F2', 'two.txt', 'ROOT');
  const state = new FakeState();
  const root = tempRoot();
  return { drive, state, root };
};

describe('runMirror: downloads', () => {
  it(
    'keeps the previous copy on a failed download, retries it, and parks it after maxAttempts',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A file that could not be downloaded is never tried again.',
      },
    },
    async () => {
      const { drive, state, root } = setup();
      await runOnce(drive, state, root);
      drive.update('F1', { content: 'v2' });
      drive.failing.add('F1');
      const settings = { maxAttempts: 2 };
      const first = await runOnce(drive, state, root, { settings });
      expect(first.summary).toMatchObject({ failed: 1, parked: 0, pending: 1 });
      expect(first.summary.firstErr).toBe('gog drive download (exit 1): boom');
      expect(fs.readFileSync(path.join(root, 'one.txt'), 'utf8')).toBe('v1');
      expect(fs.readdirSync(root).filter((f) => f.startsWith('.'))).toEqual([]);
      expect(first.lines).toContain(
        'FAILED one.txt: gog drive download (exit 1): boom',
      );
      const lastSync = state.getState('google-drive', 'mirror:job:lastSync');
      const second = await runOnce(drive, state, root, { settings });
      expect(second.summary).toMatchObject({
        failed: 0,
        parked: 1,
        pending: 1,
      });
      expect(second.lines.some((l) => l.startsWith('PARKED one.txt'))).toBe(
        true,
      );
      // Parked: not tried again until it changes.
      drive.calls.length = 0;
      await runOnce(drive, state, root, { settings, full: true });
      expect(drive.calls).not.toContain('download:F1');
      drive.failing.delete('F1');
      drive.update('F1', { content: 'v3' });
      expect(
        (await runOnce(drive, state, root, { settings })).summary,
      ).toMatchObject({
        updated: 1,
        pending: 0,
      });
      expect(fs.readFileSync(path.join(root, 'one.txt'), 'utf8')).toBe('v3');
      expect(lastSync).not.toBeNull();
    },
  );

  it(
    'does not advance lastSync after a failed download',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The mirror counts as up to date although a file is missing.',
      },
    },
    async () => {
      const { drive, state, root } = setup();
      drive.failing.add('F2');
      await runOnce(drive, state, root);
      expect(state.getState('google-drive', 'mirror:job:lastSync')).toBeNull();
    },
  );
});
