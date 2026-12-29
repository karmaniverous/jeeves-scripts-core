import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeRunnerClient } from '../../lib/fake-runner-client.test-helper.js';
import { type LinearJobDeps, syncLinear } from './linear-sync.js';

let dir: string;
let runner: ReturnType<typeof fakeRunnerClient>;
let seen: unknown[][];

async function* gen(
  nodes: Record<string, unknown>[],
): AsyncGenerator<Record<string, unknown>> {
  await Promise.resolve();
  yield* nodes;
}

const issues = [
  { identifier: 'ACME-1', updatedAt: '2026-01-02' },
  { identifier: 'ACME-2', updatedAt: '2026-01-03' },
];
const comments = [
  { id: 'c1', updatedAt: '2026-01-05', issue: { identifier: 'ACME-1' } },
];

const deps = (over: Partial<LinearJobDeps> = {}): LinearJobDeps => ({
  configPath: path.join(dir, 'linear.json'),
  loadConfig: () => ({ apiKey: 'k', apiUrl: 'https://linear.test/graphql' }),
  paginate: {
    issue: (...a) => {
      seen.push(['issue', ...a.slice(1)]);
      return gen(issues);
    },
    comment: (...a) => {
      seen.push(['comment', ...a.slice(1)]);
      return gen(comments);
    },
  },
  domainDir: path.join(dir, 'linear'),
  maxHistory: 50,
  now: () => '2026-02-01T00:00:00.000Z',
  sleep: () => Promise.resolve(),
  runner: () => runner.client,
  ...over,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linear-sync-'));
  runner = fakeRunnerClient();
  seen = [];
  process.exitCode = undefined;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('syncLinear', () => {
  it(
    'counts entities without a key or with a failed write, keeps the cursor and sets exit code 1',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'An issue could not be saved, the read position moves on anyway, and the change is missing for good.',
      },
    },
    async () => {
      fs.mkdirSync(path.join(dir, 'linear'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'linear', 'issue'), '');
      const paginate = {
        issue: () => gen([{ title: 'no id' }, { identifier: 'ACME-9' }]),
        comment: () => gen([]),
      };
      await syncLinear('issue', deps({ paginate }));
      expect(console.error).toHaveBeenCalledWith(
        '[sync-issues] issue missing identifier, skipping',
      );
      expect(console.error).toHaveBeenCalledWith(
        expect.stringMatching(/^\[sync-issues\] error ACME-9: /),
      );
      expect(console.log).toHaveBeenCalledWith(
        '[sync-issues] end 2026-02-01T00:00:00.000Z \u2014 upserted=0 failed=2',
      );
      expect(runner.state.size).toBe(0);
      expect(process.exitCode).toBe(1);
      expect(runner.closed()).toBe(true);
    },
  );
});
