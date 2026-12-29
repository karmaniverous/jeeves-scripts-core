import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadState } from './state.js';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'channel-meta-state-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('loadState', () => {
  it(
    'fails on a state file that is damaged or cannot be read',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          "A state file that can't be read counts as empty, so every channel's description and topic is written again.",
      },
    },
    () => {
      const file = path.join(root, 'state.json');
      for (const text of ['not json', '{"version":1}']) {
        fs.writeFileSync(file, text);
        expect(() => loadState(file)).toThrow(
          'is not valid slack-refresh-channel-meta state',
        );
      }
      expect(() => loadState(root)).toThrow('EISDIR');
    },
  );
});
