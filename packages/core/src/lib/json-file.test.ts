import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { readJsonFile, readJsonFileIfExists } from './json-file.js';

const schema = z.object({ n: z.number() });
let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'json-file-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('json-file', () => {
  it(
    'throws on a schema mismatch and falls back only for a missing file',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A damaged state file counts as empty and is overwritten.',
      },
    },
    () => {
      const file = path.join(dir, 'b.json');
      fs.writeFileSync(file, '{"n":"x"}');
      expect(() => readJsonFile(file, schema)).toThrow();
      expect(() => readJsonFileIfExists(file, schema, { n: 0 })).toThrow();
      expect(
        readJsonFileIfExists(path.join(dir, 'none.json'), schema, { n: 0 }),
      ).toEqual({ n: 0 });
    },
  );
});
