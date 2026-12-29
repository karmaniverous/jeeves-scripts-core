import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { fileTranscript } from './file-transcript.js';
import { json, transcriptHarness } from './file-transcript.test-helper.js';
import {
  PROTOTYPE_KEPT_NAME,
  PROTOTYPE_RESPONSE,
} from './render-markdown.fixtures.js';

const { h, deps, req } = transcriptHarness();

describe('fileTranscript exists and force', () => {
  it(
    'refuses an existing --out before any fetch',
    {
      meta: {
        harm: 'data-loss',
        catches: 'An existing file is overwritten by the transcript.',
      },
    },
    async () => {
      const out = join(h.root, 'x.md');
      writeFileSync(out, 'old');
      await expect(fileTranscript(req({ out }), deps())).resolves.toEqual({
        code: 5,
        report: {
          ok: false,
          error: 'file exists; pass --force to overwrite or choose --out',
          path: out,
        },
      });
      expect(h.fetchMock).not.toHaveBeenCalled();
    },
  );

  it(
    'refuses an existing kept file after the fetch',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A transcript that was kept, and perhaps edited, is overwritten.',
      },
    },
    async () => {
      const kept = join(h.dirs.libraryDir, PROTOTYPE_KEPT_NAME);
      mkdirSync(h.dirs.libraryDir, { recursive: true });
      writeFileSync(kept, 'old');
      h.fetchMock.mockResolvedValue(json(200, PROTOTYPE_RESPONSE));
      await expect(
        fileTranscript(req({ keep: true }), deps()),
      ).resolves.toEqual({
        code: 5,
        report: {
          ok: false,
          error: 'file exists; pass --force to overwrite or choose --out',
          path: kept,
        },
      });
      expect(h.fetchMock).toHaveBeenCalledTimes(1);
      expect(readFileSync(kept, 'utf8')).toBe('old');
    },
  );
});
