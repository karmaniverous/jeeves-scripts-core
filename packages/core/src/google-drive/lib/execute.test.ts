import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BudgetConfigSchema, SheetsConversionSchema } from './config.js';
import type { DriveClient } from './drive-client.js';
import { createRunBudget, type QueueContext, runQueue } from './execute.js';
import { fakeDrive, file } from './fake-drive.test-helper.js';
import { fakeRunner } from './fake-runner.test-helper.js';
import { createLedgerStore, emptyRecord } from './ledger.js';
import { item } from './plan.test-helper.js';
import type { SnapshotFile } from './types.js';

const sheets = SheetsConversionSchema.parse({});
let dir: string;
let staging: string;
let target: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdrive-exec-'));
  staging = path.join(dir, 'staging');
  target = path.join(dir, 'target');
  fs.mkdirSync(staging);
  fs.mkdirSync(target);
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Downloads write `bodies[id]`; exports swap the extension like gog does. */
function client(bodies: Record<string, string | Buffer | Error>): DriveClient {
  const c = fakeDrive({});
  const write = (id: string, out: string): string => {
    const body = bodies[id];
    if (body instanceof Error) throw body;
    if (body === undefined) throw new Error(`no body for ${id}`);
    fs.writeFileSync(out, body);
    return out;
  };
  c.downloadTo = (id, out) => write(id, out);
  c.exportTo = (id, format, out) =>
    write(id, out.replace(/\.[^.]+$/, `.${format}`));
  c.sheetTabs = () => ['One', 'Two'];
  c.sheetValues = (_id, tab) => [['h'], [tab]];
  return c;
}

describe('runQueue (§6.4)', () => {
  const ids = ['a', 'b', 'c'];
  function ctx(
    bodies: Record<string, string | Buffer | Error>,
    over: Partial<QueueContext> = {},
  ): QueueContext {
    const files = new Map<string, SnapshotFile>(
      ids.map((id) => [
        id,
        {
          file: file({ id, md5Checksum: id }),
          root: { kind: 'identity', label: 'o@example.com' },
          ancestors: [],
          pathResolved: true,
          shareIds: [id],
        },
      ]),
    );
    return {
      queue: ids.map((id) => ({ id, isUpdate: false })),
      items: new Map(
        ids.map((id) => [
          id,
          item(id, `o/${id}.txt`, { probeKey: `md5:${id}` }),
        ]),
      ),
      files,
      kinds: new Map(
        ids.map((id) => [
          id,
          { kind: 'text' as const, namingClass: 'native-text' as const },
        ]),
      ),
      records: new Map(ids.map((id) => [id, emptyRecord()])),
      store: createLedgerStore(fakeRunner().client, 'x@example.com', true),
      client: client(bodies),
      targetDir: target,
      stagingDir: staging,
      budget: createRunBudget(BudgetConfigSchema.parse({}), Date.now()),
      sheets,
      shouldStop: () => false,
      now: () => new Date('2026-10-05T12:00:00Z'),
      ...over,
    };
  }

  it(
    'reads the content key before exporting, so a mid-export edit is caught next run',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'An edit made during the export is never picked up.',
      },
    },
    async () => {
      const c = ctx({});
      const native = file({
        id: 'a',
        mimeType: 'application/vnd.google-apps.document',
        modifiedTime: 't1',
      });
      const base = c.files.get('a');
      if (!base) throw new Error('fixture: ctx() seeds file a');
      c.files.set('a', { ...base, file: native });
      c.kinds.set('a', { kind: 'gdoc', namingClass: 'google-native' });
      c.queue = [{ id: 'a', isUpdate: false }];
      let rev = '7';
      c.client.latestRevisionId = () => rev;
      c.client.exportTo = (_id, format, out) => {
        rev = '8'; // edited while we export
        const p = out.replace(/\.[^.]+$/, `.${format}`);
        fs.writeFileSync(p, 'old body');
        return p;
      };
      await runQueue(c);
      expect(c.records.get('a')?.written?.contentKey).toBe('rev:7');
    },
  );

  it(
    'records permanent skips, and backs off then parks on failures',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A file that could not be fetched counts as done.',
      },
    },
    async () => {
      const c = ctx({ a: 'A', b: Buffer.from([0xff]), c: new Error('boom') });
      c.records.set('c', { ...emptyRecord(), attempts: 4 });
      expect(await runQueue(c)).toMatchObject({
        processed: 1,
        skipped: 1,
        failed: 1,
      });
      expect(c.records.get('b')?.skipped).toEqual({
        reason: 'invalid-utf8',
        key: 'md5:b',
      });
      expect(c.records.get('c')).toMatchObject({
        attempts: 5,
        lastError: 'boom',
        parked: { key: 'md5:c' },
      });
    },
  );
});
