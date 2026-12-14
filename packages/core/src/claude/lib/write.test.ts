/**
 * writeAtomic: writes through a temp file, and leaves no temp file behind
 * when the rename fails.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { writeAtomic } from './write.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-write-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('writeAtomic', () => {
  it('creates the folder and writes the file', () => {
    const file = path.join(dir, 'a', 'b.json');
    writeAtomic(file, '{}');
    writeAtomic(file, '{"x":1}');
    expect(fs.readFileSync(file, 'utf8')).toBe('{"x":1}');
    expect(fs.readdirSync(path.dirname(file))).toEqual(['b.json']);
  });

  it('removes the temp file and throws when the rename fails', () => {
    const file = path.join(dir, 'taken');
    fs.mkdirSync(path.join(file, 'inside'), { recursive: true });
    expect(() => {
      writeAtomic(file, 'x');
    }).toThrow();
    expect(fs.readdirSync(dir)).toEqual(['taken']);
  });
});
