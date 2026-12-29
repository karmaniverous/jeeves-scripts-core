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

import convertPdfJob from './convert-pdf-to-md.js';
import { buildPdf } from './lib/pdf-fixture.test-helper.js';

/** The frontmatter block of a converted file. */
const frontmatter = (file: string) =>
  /^---\n([\s\S]*?)\n---\n/.exec(fs.readFileSync(file, 'utf8'))?.[1] ?? '';

let dir: string;
let warn: MockInstance<typeof console.warn>;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-to-md-'));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('text-less pages', () => {
  it(
    'convert-pdf-to-md flags the page, warns, and still succeeds',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A scanned PDF turns into an empty text, and nothing says so.',
      },
    },
    async () => {
      const input = path.join(dir, 'in.pdf');
      fs.writeFileSync(
        input,
        buildPdf(['Text on page one, long enough to extract.', null]),
      );
      const output = path.join(dir, 'out.md');

      await convertPdfJob.run({ args: [input, output] });

      expect(frontmatter(output)).toContain('textlessPages: [2]');
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(`WARN ${input}: text-less page 2 `),
      );
    },
  );
});
