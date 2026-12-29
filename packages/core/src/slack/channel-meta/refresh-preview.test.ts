import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { channel } from './fakes.test-helper.js';
import { PREVIEW_FILE, refreshChannelMeta } from './refresh.js';
import {
  DRY,
  GOOD,
  harness as runHarness,
  LINK,
  REPORT_FILE,
} from './refresh.test-helper.js';
import { WORKER_FLAGS } from './worker-batch.js';

let runsRoot = '';

beforeEach(() => {
  runsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'channel-meta-runs-'));
  // An unusable worker result's diagnostic goes to stderr.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(runsRoot, { recursive: true, force: true });
});

const harness = (over?: Parameters<typeof runHarness>[1]) =>
  runHarness(runsRoot, over);

/** The only run directory. */
const runDir = (): string => {
  const runs = fs.readdirSync(runsRoot);
  expect(runs).toHaveLength(1);
  return path.join(runsRoot, runs[0] ?? '');
};

const readPreview = (): string =>
  fs.readFileSync(path.join(runDir(), PREVIEW_FILE), 'utf8');

/** C1 already has a description, and a topic equal to the worker's. */
const described = [
  channel('C1', { name: 'one', purpose: 'Old purpose', topic: 'Now: one' }),
  channel('C2', { name: 'two' }),
];

const expectNothingDelivered = (h: ReturnType<typeof harness>): void => {
  expect(h.apply).not.toHaveBeenCalled();
  expect(h.posts).toEqual([]);
  expect(h.delivered).toEqual([]);
  expect(h.saved).toEqual([]);
};

describe('refreshChannelMeta: without --live', () => {
  it(
    'dispatches the worker for real and writes current vs proposed to the run directory, setting nothing',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'A preview changes channel topics in Slack.',
      },
    },
    async () => {
      const h = harness({ channels: described, result: () => GOOD });
      expect(await refreshChannelMeta(DRY, h.deps)).toBe('previewed');
      expect(h.dispatch).toHaveBeenCalledTimes(1);
      expect(h.dispatch.mock.calls[0]?.[0]).toContain('- `C1`');
      expect(h.dispatch.mock.calls[0]?.[1]).toEqual(WORKER_FLAGS);
      expectNothingDelivered(h);
      const file = path.join(runDir(), PREVIEW_FILE);
      expect(h.logs[1]).toBe(
        `slack/refresh-channel-meta: preview: nothing set; report ${file} (a live run writes ${REPORT_FILE}, config); this summary would go to U0OWNER (config; channel text shown for: default):`,
      );
      const summary = h.logs[2] ?? '';
      expect(summary).toContain('(2027-01-14) \u2014 preview: nothing set');
      expect(summary).toContain(
        'Descriptions: 1 proposed, 0 unchanged, 0 pending, 0 failed',
      );
      expect(summary).toContain(
        'Topics: 0 proposed, 1 unchanged, 0 pending, 0 failed',
      );
      expect(summary).toContain(`Report: ${LINK}`);
      expect(h.logs).toHaveLength(3);
      const report = readPreview();
      expect(report).toContain('(2027-01-14)');
      expect(report).toContain(
        "node bin/jeeves-scripts.js config set slack.channels.C2.homeDir '/home/c2'",
      );
      expect(report).toContain(
        '**Proposed (preview: not set)** (1):\n\n- #one (`C1`): new\n  - current: \u201cOld purpose\u201d\n  - proposed: \u201cAbout one\u201d',
      );
      expect(report).toContain(
        '**Generated, already current (not written)** (1):\n\n- #one (`C1`) \u2014 \u201cNow: one\u201d',
      );
    },
  );
});
