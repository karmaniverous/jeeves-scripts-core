import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { BlockInput } from './fakes.test-helper.js';
import { refreshChannelMeta } from './refresh.js';
import { LIVE } from './refresh.test-helper.js';
import {
  fieldSections,
  scopeHarness,
  VC_COUNT,
  VC_TEXT,
} from './scope.test-helper.js';

let runsRoot = '';

beforeEach(() => {
  runsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'channel-meta-runs-'));
});

afterEach(() => {
  fs.rmSync(runsRoot, { recursive: true, force: true });
});

const harness = (reach: readonly string[], block: Partial<BlockInput> = {}) =>
  scopeHarness(runsRoot, reach, block);

describe('refreshChannelMeta: text stays in its workspace', () => {
  it(
    'names and quotes only the report workspace\u2019s channels in a live report, counting the rest, and still updates every workspace',
    {
      meta: {
        harm: 'access',
        catches:
          "The report shows one client's Slack channels to another client.",
      },
    },
    async () => {
      const h = harness(['default']);
      expect(await refreshChannelMeta(LIVE, h.deps)).toBe('posted');
      expect(h.apply.mock.calls.map((c) => [c[0].account, c[1], c[2]])).toEqual(
        [
          ['globex', 'CV1', 'description'],
          ['globex', 'CV1', 'topic'],
          ['globex', 'CV2', 'description'],
          ['globex', 'CV2', 'topic'],
          ['default', 'C1', 'description'],
          ['default', 'C1', 'topic'],
        ],
      );
      const report = h.delivered[0]?.text ?? '';
      const fields = fieldSections(report);
      expect(fields).toContain(
        '**Updated** (3):\n\n- #one (`C1`) \u2014 \u201cGenerated one text\u201d\n' +
          VC_COUNT,
      );
      expect(fields).toContain(
        '**Updated** (3):\n\n- #one (`C1`) \u2014 \u201cNow one\u201d\n' +
          VC_COUNT,
      );
      for (const s of [...VC_TEXT, 'alpha', 'beta', 'CV1', 'CV2'])
        expect(report).not.toContain(s);
      expect(h.posts).toEqual([
        expect.objectContaining({ target: 'D-default', account: 'default' }),
      ]);
    },
  );
});
