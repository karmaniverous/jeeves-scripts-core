import fs from 'node:fs';
import path from 'node:path';

import { parseRunnableArgs } from '@karmaniverous/jeeves';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeFetch } from '../lib/fake-fetch.test-helper.js';
import { jiraBackfill, jiraBackfillFlags } from './backfill.js';
import { jiraTempDir, jiraTestDeps } from './lib/jira-deps.test-helper.js';

const flagsOf = (args: string[]) => parseRunnableArgs(args, jiraBackfillFlags);

let dir: string;
const issues = [
  { id: '1', key: 'ACME-1', fields: { summary: 'one' } },
  { id: '2', key: 'ACME-2', fields: { summary: 'two' } },
];
const search = () => fakeFetch(() => ({ body: { issues, isLast: true } }));

beforeEach(() => {
  dir = jiraTempDir();
  process.exitCode = undefined;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('jiraBackfill', () => {
  it(
    'counts a failed write and sets exit code 1',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'Issues could not be saved, but the job is recorded as ok.',
      },
    },
    async () => {
      // A file where the issue directory belongs makes every write fail.
      fs.mkdirSync(path.join(dir, 'jira'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'jira', 'issue'), '');
      await jiraBackfill(
        flagsOf(['--project', 'ACME', '--live']),
        jiraTestDeps(dir, search()),
      );
      expect(console.error).toHaveBeenCalledWith(
        expect.stringMatching(/^\[backfill\] error ACME-1: /),
      );
      expect(process.exitCode).toBe(1);
    },
  );
});
