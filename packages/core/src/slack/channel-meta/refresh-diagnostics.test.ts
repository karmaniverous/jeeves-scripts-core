import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';

import type { BlockInput } from './fakes.test-helper.js';
import { refreshChannelMeta } from './refresh.js';
import { DRY, LIVE } from './refresh.test-helper.js';
import {
  onlyRunDir,
  readPreview,
  scopeHarness,
  VC_TEXT,
} from './scope.test-helper.js';
import { WORKER_PROBLEM_FILE } from './worker-batch.js';

let runsRoot = '';
let stderr: MockInstance<typeof console.error>;

beforeEach(() => {
  runsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'channel-meta-runs-'));
  stderr = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  stderr.mockRestore();
  fs.rmSync(runsRoot, { recursive: true, force: true });
});

/** What must never reach a report or summary: every channel's text, and
 * the hidden channels' ids and names. */
const HIDDEN = [
  ...VC_TEXT,
  'Generated one text',
  'Now one',
  'CV1',
  'CV2',
  'alpha',
  'beta',
];

/** Worker results that break the contract, each quoting hidden text. */
const BAD_RESULTS: [string, string | undefined, string, string][] = [
  [
    'not JSON',
    'Now alpha',
    "the worker's result is not valid JSON",
    '"Now alpha" is not valid JSON',
  ],
  [
    'off the contract',
    JSON.stringify({ channels: { CV1: 'Now alpha', CV2: 7, C1: 'Now one' } }),
    "the worker's result does not match the contract (3 issues)",
    'channels.CV1',
  ],
  [
    'missing',
    undefined,
    'the worker wrote no result',
    'the worker wrote no result',
  ],
];

const RUNS: [string, typeof LIVE, Partial<BlockInput>][] = [
  ['live', LIVE, {}],
  ['live, reportTextAccounts []', LIVE, { reportTextAccounts: [] }],
  ['preview', DRY, {}],
  ['preview, reportTextAccounts []', DRY, { reportTextAccounts: [] }],
];

const expectNoHidden = (text: string): void => {
  for (const s of HIDDEN) expect(text).not.toContain(s);
};

describe('refreshChannelMeta: worker diagnostics stay out of the report', () => {
  describe.each(BAD_RESULTS)(
    'a result %s',
    (_name, result, summary, detail) => {
      it.each(RUNS)(
        '%s',
        {
          meta: {
            harm: 'access',
            catches:
              "A worker's raw output, which can quote any client's channel, ends up in the report.",
          },
        },
        async (_run, flags, block) => {
          const h = scopeHarness(runsRoot, ['default'], block, {
            result: () => result,
          });
          const outcome = await refreshChannelMeta(flags, h.deps);
          expect(outcome).toBe('partial');
          const report = !flags.live
            ? readPreview(runsRoot)
            : (h.delivered[0]?.text ?? '');
          const run = path.basename(onlyRunDir(runsRoot));
          expect(report).toContain(
            `## Worker\n\nNo values set: ${summary}; details in ${WORKER_PROBLEM_FILE} in run directory ${run}`,
          );
          expectNoHidden(report);
          expectNoHidden(h.posts.map((p) => p.text).join('\n'));
          expectNoHidden(h.logs.join('\n'));
          expect(h.apply).not.toHaveBeenCalled();
          const file = path.join(onlyRunDir(runsRoot), WORKER_PROBLEM_FILE);
          expect(fs.readFileSync(file, 'utf8')).toContain(detail);
          expect(stderr).toHaveBeenCalledWith(expect.stringContaining(detail));
        },
      );
    },
  );
});
