import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ingestNotion, type IngestNotionDeps } from './ingest-notion.js';
import {
  type NotionInboxDeps,
  processNotionInboxMeeting,
} from './lib/notion-inbox-processor.js';

let dir: string;
let logs: string[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notion-'));
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
    logs.push(a.map(String).join(' '));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('processNotionInboxMeeting', () => {
  const page = {
    created_time: '2026-03-01T09:00:00.000Z',
    public_url: 'https://notion.site/x',
    properties: {},
  };
  const deps = (
    tabs: { summary?: string; notes?: string; transcript?: string },
    over: Partial<NotionInboxDeps> = {},
  ): NotionInboxDeps & { calls: [string, string, unknown][] } => {
    const calls: [string, string, unknown][] = [];
    return {
      calls,
      request: (method, p, body) => {
        calls.push([method, p, body]);
        if (method === 'GET') return Promise.resolve(page);
        if (method === 'POST') return Promise.resolve({ id: 'ARCH' });
        return Promise.resolve({});
      },
      extract: () =>
        Promise.resolve({
          h2: 'Weekly Sync @Jane',
          fullText: 'full text',
          tabs: {
            summary: tabs.summary ?? '',
            notes: tabs.notes ?? '',
            transcript: tabs.transcript ?? '',
          },
        }),
      meetingsDir: () => dir,
      archiveDatabaseId: () => 'DB1',
      now: () => '2026-03-03T00:00:00.000Z',
      ...over,
    };
  };

  it(
    'refuses an unpublished page and a page with no text, leaving it in the Inbox',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Notes that could not be read are removed from the Notion inbox.',
      },
    },
    async () => {
      const unpublished = deps(
        {},
        {
          request: () => Promise.resolve({ ...page, public_url: null }),
        },
      );
      await expect(processNotionInboxMeeting('P', unpublished)).rejects.toThrow(
        'Inbox page has no public_url',
      );
      const empty = deps(
        {},
        {
          extract: () =>
            Promise.resolve({
              h2: '',
              fullText: '',
              tabs: { summary: '', notes: '', transcript: '' },
            }),
        },
      );
      await expect(processNotionInboxMeeting('P', empty)).rejects.toThrow(
        'Extraction produced no text',
      );
      expect(empty.calls.map((c) => c[0])).toEqual(['GET']);
    },
  );
});

describe('ingestNotion', () => {
  const run = async (pageId: string | undefined, dryRun: boolean) => {
    const apiKeyPath = path.join(dir, 'key');
    fs.writeFileSync(apiKeyPath, 'x');
    const process = vi.fn<IngestNotionDeps['process']>(() => Promise.resolve());
    await ingestNotion(
      { pageId, meetingId: undefined, minAge: undefined, dryRun },
      {
        apiKeyPath,
        overridePath: path.join(dir, 'override.txt'),
        inboxDataSourceId: () => 'DS1',
        request: () => Promise.resolve({}),
        process,
        now: () => 0,
      },
    );
    return process;
  };

  it(
    'processes nothing in a dry run',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'A dry run takes a meeting in and removes its page from the Notion inbox.',
      },
    },
    async () => {
      expect(await run('P', true)).not.toHaveBeenCalled();
    },
  );

  it(
    'removes the override once its page is processed',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'The same page is taken in at every run, and the inbox is never read again.',
      },
    },
    async () => {
      const override = path.join(dir, 'override.txt');
      fs.writeFileSync(override, 'OVR\n');
      expect(await run(undefined, false)).toHaveBeenCalledWith('OVR');
      expect(fs.existsSync(override)).toBe(false);
    },
  );
});
