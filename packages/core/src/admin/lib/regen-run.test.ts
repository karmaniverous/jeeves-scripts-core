import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  TOKEN_METRICS_CC_CURSOR_KEY,
  TOKEN_METRICS_DB_CURSOR_KEY,
} from '../../lib/constants.js';
import {
  args,
  CC_CURSOR,
  CUTOFF,
  DB_CURSOR,
  FROM_MS,
  harness,
} from './regen-run.fixtures.js';
import { runRegen } from './regen-run.js';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('runRegen (live)', () => {
  it(
    'backs up, deletes, flushes, then replaces the DB and CC cursors',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Rebuilding the metrics deletes the old files without a backup.',
      },
    },
    async () => {
      const h = harness({
        [TOKEN_METRICS_DB_CURSOR_KEY]: DB_CURSOR,
        [TOKEN_METRICS_CC_CURSOR_KEY]: CC_CURSOR,
      });

      expect(await runRegen(args(), h.deps)).toBe(0);

      expect(h.log).toEqual([
        'scan-oc',
        'scan-cc',
        'names:false',
        'backup:false',
        'remove:false',
        'flush:live',
        `set:${TOKEN_METRICS_DB_CURSOR_KEY}`,
        `set:${TOKEN_METRICS_CC_CURSOR_KEY}`,
        'close',
      ]);
      const hours = h.deps.backup.mock.calls[0]![0];
      expect(hours[0]).toBe('2026-09-24T09');
      expect(hours.at(-1)).toBe('2026-09-28T11');
      expect(h.deps.scanOpenClaw.mock.calls[0]![1]).toEqual({
        fromMs: FROM_MS,
        toMs: CUTOFF,
        countedOnly: false,
      });
      // Fresh scan from seq 0: the stored DB cursor is replaced, not extended.
      expect(
        JSON.parse(h.state.get(TOKEN_METRICS_DB_CURSOR_KEY) ?? ''),
      ).toEqual({
        'session:new': { lastSeq: 9, lastTimestamp: 1 },
      });
      expect(
        JSON.parse(h.state.get(TOKEN_METRICS_CC_CURSOR_KEY) ?? ''),
      ).toEqual({
        'cc:file': { byteOffset: 999, lastTimestamp: 2 },
        'cc:old': { byteOffset: 10, lastTimestamp: FROM_MS - 1 },
      });
    },
  );

  it(
    'dry run scans and reports but mutates nothing',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A dry run of the rebuild deletes the stored metrics.',
      },
    },
    async () => {
      const h = harness({ [TOKEN_METRICS_DB_CURSOR_KEY]: DB_CURSOR });
      expect(await runRegen(args({ dryRun: true }), h.deps)).toBe(0);
      expect(h.log).toEqual([
        'scan-oc',
        'scan-cc',
        'names:true',
        'backup:true',
        'remove:true',
        'close',
      ]);
      expect(h.state.get(TOKEN_METRICS_DB_CURSOR_KEY)).toBe(DB_CURSOR);
    },
  );

  it(
    'a backup failure aborts before any bucket is deleted',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The rebuild deletes the stored metrics although their backup failed.',
      },
    },
    async () => {
      const h = harness();
      h.deps.backup.mockImplementation(() => {
        throw new Error('EPERM');
      });
      await expect(runRegen(args(), h.deps)).rejects.toThrow('EPERM');
      expect(h.deps.remove).not.toHaveBeenCalled();
      expect(h.deps.flush).not.toHaveBeenCalled();
      expect(h.log).toContain('close');
    },
  );

  it(
    'refuses unknown models before touching buckets or state',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The rebuild deletes the stored metrics, then stops at an unknown model and writes nothing back.',
      },
    },
    async () => {
      const h = harness();
      h.deps.knownModels = () => ({});
      expect(await runRegen(args(), h.deps)).toBe(1);
      expect(h.deps.backup).not.toHaveBeenCalled();
      expect(h.log.filter((l) => l.startsWith('set:'))).toEqual([]);
    },
  );

  it(
    'refuses a pre-upgrade --from, and any --from when the upgrade is not set',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The rebuild deletes metrics from before the OpenClaw upgrade, which it can no longer compute.',
      },
    },
    async () => {
      const h = harness();
      expect(
        await runRegen(args({ from: '2026-09-20T00:00:00Z' }), h.deps),
      ).toBe(1);
      h.deps.upgradeCutoff = undefined;
      expect(await runRegen(args(), h.deps)).toBe(1);
      expect(h.deps.scanOpenClaw).not.toHaveBeenCalled();
    },
  );
});
