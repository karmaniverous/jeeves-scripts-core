import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { isSamePath } from './same-path.js';

let root: string;
let live: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'same-path-'));
  live = path.join(root, 'state', 'token-metrics');
  fs.mkdirSync(live, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** A directory link (a junction on Windows, which needs no privilege). */
function linkDir(target: string, link: string): void {
  fs.symlinkSync(target, link, 'junction');
}

describe('isSamePath', () => {
  it(
    'matches an empty live store reached through a symlink',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A trial rebuild writes over the live metrics because the path leads there through a link.',
      },
    },
    () => {
      const alias = path.join(root, 'alias');
      linkDir(live, alias);
      expect(isSamePath(alias, live)).toBe(true);
    },
  );
});
