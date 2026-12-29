import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { trimJsonlFiles } from './trim-jsonl.js';

const NOW = Date.parse('2026-10-04T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trim-jsonl-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const line = (daysAgo: number) =>
  JSON.stringify({ at: new Date(NOW - daysAgo * DAY).toISOString() });

function write(name: string, lines: string[]): string {
  const p = path.join(dir, name);
  fs.writeFileSync(p, lines.join('\n') + '\n');
  return p;
}

describe('trimJsonlFiles', () => {
  it(
    'drops lines older than maxDays and keeps newer and unparseable lines',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The clean-up of the event log deletes lines that are not old.',
      },
    },
    () => {
      const p = write('account.jsonl', [
        line(10),
        line(6),
        'not json',
        '',
        line(0),
      ]);
      trimJsonlFiles(dir, 7, NOW);
      expect(fs.readFileSync(p, 'utf8')).toBe(
        [line(6), 'not json', line(0)].join('\n') + '\n',
      );
    },
  );
});
