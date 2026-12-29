import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeRunnerClient } from '../../lib/fake-runner-client.test-helper.js';
import { type DocFetchDeps, RATE_LIMIT_MS, runDocFetch } from './doc-fetch.js';

let dir: string;
let runner: ReturnType<typeof fakeRunnerClient>;
let logs: string[];
let sleeps: number[];

const meeting = (
  id: string,
  link: string,
  manifest: Record<string, unknown> = {
    meetingId: id,
    source: 'gemini',
    date: '2026-03-02',
    sortTimestampMs: 1,
    sortSource: 'email',
    sources: [{ account: 'me@example.com' }],
  },
) => {
  const mp = path.join(dir, id);
  fs.mkdirSync(mp, { recursive: true });
  fs.writeFileSync(path.join(mp, 'gemini_link.txt'), link);
  fs.writeFileSync(path.join(mp, 'meeting.json'), JSON.stringify(manifest));
  return mp;
};

const deps = (
  exportDoc: DocFetchDeps['exportDoc'] = () => ({ ok: true, content: 'notes' }),
): DocFetchDeps => ({
  meetingsDirs: () => [dir, path.join(dir, 'absent')],
  exportDoc,
  runner: () => runner.client,
  now: () => '2026-03-03T00:00:00.000Z',
  sleep: (ms) => {
    sleeps.push(ms);
    return Promise.resolve();
  },
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-fetch-'));
  runner = fakeRunnerClient();
  logs = [];
  sleeps = [];
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
    logs.push(a.map(String).join(' '));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('runDocFetch', () => {
  it(
    'writes transcripts, updates manifest and index, skips bad links and records failures',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A transcript could not be fetched, and nothing says so.',
      },
    },
    async () => {
      const ok = meeting('ok', 'https://docs.google.com/document/d/GOOD/edit');
      meeting('nolink', 'not a doc');
      meeting('noacct', 'https://docs.google.com/document/d/X/edit', {
        sources: [],
      });
      meeting('bad', 'https://docs.google.com/document/d/BAD/edit');
      fs.writeFileSync(
        path.join(dir, 'index.json'),
        JSON.stringify({
          meetings: { ok: { hasTranscript: false } },
          updatedAt: null,
        }),
      );
      await runDocFetch(
        {},
        deps((docId) =>
          docId === 'GOOD'
            ? { ok: true, content: 'the notes' }
            : { ok: false, error: 'denied' },
        ),
      );
      expect(fs.readFileSync(path.join(ok, 'transcript.txt'), 'utf8')).toBe(
        'the notes',
      );
      const manifest = JSON.parse(
        fs.readFileSync(path.join(ok, 'meeting.json'), 'utf8'),
      ) as Record<string, unknown>;
      expect(manifest).toMatchObject({
        hasTranscript: true,
        artifacts: ['transcript.txt'],
      });
      const index = JSON.parse(
        fs.readFileSync(path.join(dir, 'index.json'), 'utf8'),
      ) as {
        meetings: Record<string, { hasTranscript: boolean }>;
        updatedAt: string;
      };
      expect(index.meetings.ok?.hasTranscript).toBe(true);
      expect(index.updatedAt).toBe('2026-03-03T00:00:00.000Z');
      expect(logs).toContain('[doc-fetch] FAIL BAD: denied');
      expect(logs).toContain(
        '[doc-fetch] Done: 1 fetched, 1 failed, 2 skipped',
      );
      expect(sleeps).toEqual([RATE_LIMIT_MS, RATE_LIMIT_MS]);
      const state = JSON.parse(
        runner.client.getState('meetings', 'fetch-state') ?? '{}',
      ) as Record<string, unknown>;
      expect(state).toMatchObject({ fetched: 1, failed: 1, skipped: 2 });
    },
  );
});
