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
  it.each(['not json', '{"version":1}'])(
    'fails on the damaged state %s',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          "A damaged state file counts as empty, so every channel's description and topic is written again.",
      },
    },
    (text) => {
      const file = path.join(root, 'state.json');
      fs.writeFileSync(file, text);
      expect(() => loadState(file)).toThrow(
        'is not valid slack-refresh-channel-meta state',
      );
    },
  );
});
