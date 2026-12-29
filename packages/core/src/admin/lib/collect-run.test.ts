import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  TOKEN_METRICS_CC_CURSOR_KEY,
  TOKEN_METRICS_DB_CURSOR_KEY,
} from '../../lib/constants.js';
import type { HourlyBucket } from '../types/token-metrics.js';
import type { CollectDeps } from './collect-run.js';

vi.mock('node:sqlite', () => {
  throw new Error('node:sqlite must not be imported on the legacy path');
});

const MODEL = 'anthropic/claude-opus-5-5';

function harness(useDb: boolean) {
  const log: string[] = [];
  const state = new Map<string, string>([[TOKEN_METRICS_DB_CURSOR_KEY, '{}']]);
  const addUsage = (b: Map<string, HourlyBucket>, seen: Set<string>) => {
    b.set('2026-09-28T10', { hour: '2026-09-28T10', channels: {} });
    seen.add(MODEL);
  };
  const collectOpenClawDb = vi.fn(
    (p: { buckets: Map<string, HourlyBucket>; seenModels: Set<string> }) => {
      log.push('db');
      addUsage(p.buckets, p.seenModels);
      return { 'session:s': { lastSeq: 3, lastTimestamp: 1 } };
    },
  );
  const deps = {
    agentDbPath: '/db',
    sessionsDir: '/sessions',
    useDb,
    cutoffMs: Date.parse('2026-09-28T11:00:00Z'),
    loadOpenClawCollector: vi.fn(() => {
      log.push('load-db');
      return Promise.resolve({ collectOpenClawDb });
    }),
    scanLegacy: vi.fn(() => {
      log.push('legacy');
      const buckets = new Map<string, HourlyBucket>();
      const seenModels = new Set<string>();
      addUsage(buckets, seenModels);
      return {
        buckets,
        seenModels,
        ocProcessed: 1,
        ocSkipped: 0,
        ccProcessed: 0,
        ccSkipped: 0,
      };
    }),
    scanClaudeCode: vi.fn<CollectDeps['scanClaudeCode']>(() => {
      log.push('cc');
      return { ccProcessed: 0, ccSkipped: 0 };
    }),
    ensureRateCard: vi.fn(),
    knownModels: vi.fn((): Record<string, unknown> => ({ [MODEL]: {} })),
    triggerRateCardRefresh: vi.fn(),
    nameDms: vi.fn(() => {
      log.push('names');
      return Promise.resolve();
    }),
    flush: vi.fn((b: Map<string, HourlyBucket>) => {
      log.push('flush');
      return b.size;
    }),
    hasOpenClawBuckets: vi.fn(() => false),
    openState: () => ({
      get: (k: string) => state.get(k) ?? null,
      set: (k: string, v: string) => {
        log.push(`set:${k}`);
        state.set(k, v);
      },
      close: () => undefined,
    }),
  };
  return {
    deps: deps as CollectDeps & typeof deps,
    log,
    state,
    collectOpenClawDb,
  };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('runCollect', () => {
  it(
    '2026.9 host: loads the DB collector lazily and saves its cursor after the flush',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The read position is saved before the metrics, so a failed write loses that usage for good.',
      },
    },
    async () => {
      const { runCollect } = await import('./collect-run.js');
      const h = harness(true);

      expect(await runCollect(h.deps)).toBe(0);

      expect(h.log).toEqual([
        'load-db',
        'db',
        'cc',
        'names',
        'flush',
        `set:${TOKEN_METRICS_DB_CURSOR_KEY}`,
        `set:${TOKEN_METRICS_CC_CURSOR_KEY}`,
      ]);
      expect(
        JSON.parse(h.state.get(TOKEN_METRICS_DB_CURSOR_KEY) ?? ''),
      ).toEqual({
        'session:s': { lastSeq: 3, lastTimestamp: 1 },
      });
    },
  );

  it(
    'refuses to write anything when a model is not on the rate card',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Usage of a model without a price is counted as free, and nothing says so.',
      },
    },
    async () => {
      const { runCollect } = await import('./collect-run.js');
      const h = harness(true);
      h.deps.knownModels.mockReturnValue({});

      expect(await runCollect(h.deps)).toBe(1);

      expect(h.deps.triggerRateCardRefresh).toHaveBeenCalledWith([MODEL]);
      expect(h.deps.flush).not.toHaveBeenCalled();
      expect(h.log.filter((l) => l.startsWith('set:'))).toEqual([]);
    },
  );
});
