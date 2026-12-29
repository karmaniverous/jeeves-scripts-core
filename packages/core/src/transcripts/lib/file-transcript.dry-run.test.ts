/**
 * `fileTranscript` without `live` (owner decision on #64): the response is
 * cached, so a following live run spends no second credit, and nothing
 * else is ever written.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { fileTranscript } from './file-transcript.js';
import {
  json,
  report,
  transcriptHarness,
} from './file-transcript.test-helper.js';
import {
  PROTOTYPE_KEPT_NAME,
  PROTOTYPE_MARKDOWN,
  PROTOTYPE_RESPONSE,
} from './render-markdown.fixtures.js';

const { h, deps, req } = transcriptHarness();

describe('fileTranscript without --live', () => {
  it(
    'lets a following --live run use the cache with no API call',
    {
      meta: {
        harm: 'money',
        catches: 'Each run pays for the same transcript again.',
      },
    },
    async () => {
      h.fetchMock.mockResolvedValue(json(200, PROTOTYPE_RESPONSE));
      await fileTranscript(req({ keep: true, live: false }), deps());
      h.fetchMock.mockClear();
      const out = await fileTranscript(
        req({ keep: true }),
        deps({ apiKey: undefined }),
      );
      const path = join(h.dirs.libraryDir, PROTOTYPE_KEPT_NAME);
      expect(out).toEqual({
        code: 0,
        report: report(path, true, { kept: true }),
      });
      expect(h.fetchMock).not.toHaveBeenCalled();
      expect(readFileSync(path, 'utf8')).toBe(PROTOTYPE_MARKDOWN);
    },
  );
});
