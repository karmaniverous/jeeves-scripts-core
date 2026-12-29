import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { writeMeetingMeta } from './meeting-schema.js';

describe('writeMeetingMeta', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meeting-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it(
    'preserves extra fields not in schema',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Updating a meeting drops what others have stored in its file.',
      },
    },
    () => {
      const meta = writeMeetingMeta(tmpDir, {
        meetingId: 'test123',
        source: 'fathom',
        date: '2026-04-09',
        sortTimestampMs: null,
        sortSource: 'fallback',
        hasTranscript: false,
        transcriptExtractedAt: '2026-04-09T12:00:00Z',
      });

      // Schema strips unknown fields from returned data
      expect(meta.meetingId).toBe('test123');

      // But the file on disk keeps extra fields
      const written = JSON.parse(
        fs.readFileSync(path.join(tmpDir, 'meeting.json'), 'utf8'),
      ) as Record<string, unknown>;
      expect(written.transcriptExtractedAt).toBe('2026-04-09T12:00:00Z');
    },
  );
});
