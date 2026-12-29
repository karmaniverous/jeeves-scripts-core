import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { jiraDrain, type JiraDrainDeps } from './drain.js';

let dir: string;
let state: string;
let lines: string[];

const deps = (
  body: unknown,
  over: Partial<JiraDrainDeps> = {},
): JiraDrainDeps => ({
  domainDir: dir,
  fieldsFilename: '_fields.json',
  maxHistory: 2,
  unmatched: {
    dir: path.join(state, 'webhooks', 'jira'),
    retentionDays: 14,
    maxCount: 2,
    noiseEvents: ['issue_property_set'],
  },
  readBody: () => Promise.resolve(body as Record<string, unknown>),
  now: () => '2026-01-01T00:00:00.000Z',
  log: (line) => lines.push(line),
  ...over,
});

const result = (): Record<string, unknown> =>
  JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-drain-'));
  state = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-state-'));
  lines = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(state, { recursive: true, force: true });
});

describe('jiraDrain', () => {
  it(
    'writes an unknown event to _unmatched outside the domain directory, keeping at most maxCount',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A Jira event of an unknown kind is thrown away.',
      },
    },
    async () => {
      const unmatched = path.join(state, 'webhooks', 'jira', '_unmatched');
      await jiraDrain(deps({ webhookEvent: 'worklog_created', x: 1 }));
      expect(result()).toEqual({
        event: 'worklog_created',
        action: 'unmatched',
      });
      const files = fs.readdirSync(unmatched);
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/-worklog_created\.json$/);
      expect(fs.readdirSync(dir)).toEqual([]);
      for (const e of ['worklog_updated', 'worklog_deleted'])
        await jiraDrain(deps({ webhookEvent: e }));
      expect(fs.readdirSync(unmatched)).toHaveLength(2);
    },
  );

  it(
    'removes a deleted issue from the archive',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'An issue deleted in Jira stays in the archive and search for good.',
      },
    },
    async () => {
      const issue = { key: 'ACME-3' };
      const file = path.join(dir, 'issue', 'ACME-3.json');
      await jiraDrain(deps({ webhookEvent: 'jira:issue_created', issue }));
      expect(fs.existsSync(file)).toBe(true);
      await jiraDrain(deps({ webhookEvent: 'jira:issue_deleted', issue }));
      expect(fs.existsSync(file)).toBe(false);
    },
  );
});
