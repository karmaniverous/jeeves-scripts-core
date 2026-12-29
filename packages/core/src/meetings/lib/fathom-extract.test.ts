import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runFathomExtract } from './fathom-extract.js';

describe('runFathomExtract', () => {
  const manifest = (id: string, extra: Record<string, unknown> = {}) => ({
    meetingId: id,
    source: 'fathom',
    date: '2026-03-02',
    sortTimestampMs: 1,
    sortSource: 'email',
    ...extra,
  });
  let dir: string;
  const pkg = (
    id: string,
    files: Record<string, string>,
    meta: Record<string, unknown> = {},
  ) => {
    const mp = path.join(dir, id);
    fs.mkdirSync(mp, { recursive: true });
    fs.writeFileSync(
      path.join(mp, 'meeting.json'),
      JSON.stringify(manifest(id, meta)),
    );
    for (const [f, body] of Object.entries(files))
      fs.writeFileSync(path.join(mp, f), body);
    return mp;
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fathom-extract-'));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    process.exitCode = undefined;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it(
    'fails a meeting without a hidden div and sets exit code 1',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'No transcript was found in a recording, but the job is recorded as ok.',
      },
    },
    () => {
      pkg('bad', { 'fathom-a.html': '<p>nothing hidden</p>' });
      runFathomExtract({}, [dir]);
      expect(console.error).toHaveBeenCalledWith(
        '[fathom-extract] FAIL bad: Could not locate hidden transcript div',
      );
      expect(process.exitCode).toBe(1);
    },
  );
});
