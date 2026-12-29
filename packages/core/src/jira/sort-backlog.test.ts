import fs from 'node:fs';

import { parseRunnableArgs } from '@karmaniverous/jeeves';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeFetch, type FetchCall } from '../lib/fake-fetch.test-helper.js';
import { jiraTempDir, jiraTestDeps } from './lib/jira-deps.test-helper.js';
import { sortJiraBacklog, sortJiraBacklogFlags } from './sort-backlog.js';

const flagsOf = (args: string[]) =>
  parseRunnableArgs(args, sortJiraBacklogFlags);

let dir: string;
let out: string[];

const issue = (key: string, priority?: string, type = 'Task') => ({
  key,
  fields: {
    summary: `s ${key}`,
    issuetype: { name: type },
    ...(priority ? { priority: { name: priority } } : {}),
  },
});

const board = (issues: unknown[]) => {
  const fake = fakeFetch((call: FetchCall) =>
    call.method === 'PUT'
      ? { body: {} }
      : { body: { total: issues.length, issues } },
  );
  return fake;
};

beforeEach(() => {
  dir = jiraTempDir();
  out = [];
  process.exitCode = undefined;
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
    out.push(a.map(String).join(' '));
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

const text = () => out.join('\n');

describe('sortJiraBacklog', () => {
  it(
    'previews the new order in a dry run without ranking',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'A dry run reorders the Jira backlog.',
      },
    },
    async () => {
      const fake = board([
        issue('A-1', 'Low'),
        issue('A-2', 'High'),
        issue('A-3', 'Weird'),
        issue('A-4'),
      ]);
      await sortJiraBacklog(flagsOf([]), jiraTestDeps(dir, fake));
      expect(text()).toContain('=== Jira Backlog Priority Sort (DRY-RUN) ===');
      expect(text()).toContain('Priority distribution:');
      expect(text()).toContain(
        'Weird: 1 (unknown \u2014 sorted just before Lowest)',
      );
      expect(text()).toContain(
        '3 of 4 issues will change position (first diff at rank 1).',
      );
      expect(text()).toContain('1. A-4 [(none)] s A-4');
      expect(text()).toContain(
        '[dry-run] Would make ~1 API call(s). Run with --live to apply.',
      );
      expect(fake.calls.filter((c) => c.method === 'PUT')).toEqual([]);
    },
  );
});
