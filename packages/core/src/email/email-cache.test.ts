import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CONFIG_PATH_ENV, resetConfig } from '../config/loader.js';
import { type CacheMessage, createOrUpdateCache } from './email-cache.js';

let dir: string;
let savedEnv: string | undefined;

const message = (over: Partial<CacheMessage> = {}): CacheMessage => ({
  messageId: 'm1',
  from: 'a@acme.com',
  to: 'me@example.com',
  cc: '',
  date: null,
  internalDateMs: null,
  labels: ['INBOX'],
  snippet: 'hi',
  hasAttachments: false,
  attachments: [],
  ...over,
});

beforeEach(() => {
  savedEnv = process.env[CONFIG_PATH_ENV];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'email-cache-'));
  const configPath = path.join(dir, 'jeeves-scripts.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      instance: { name: 't', baseDir: dir },
      siloRouting: {
        silos: {
          acme: {
            basePath: path.join(dir, 'acme'),
            emailDomains: ['acme.com'],
          },
        },
      },
    }),
  );
  process.env[CONFIG_PATH_ENV] = configPath;
  resetConfig();
});

afterEach(() => {
  process.env[CONFIG_PATH_ENV] = savedEnv;
  resetConfig();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('createOrUpdateCache', () => {
  const base = {
    account: 'me@example.com',
    threadId: 't1',
    subject: 'Hello',
    participants: ['a@acme.com'],
  };

  it(
    'keeps the messages and provenance stored before',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A new message replaces what was stored about the thread before.',
      },
    },
    () => {
      const prov = {
        field: 'labels',
        messageId: 'm1',
        value: '+Work',
        by: 'human',
        at: '2026-01-01T00:00:00Z',
      };
      createOrUpdateCache({
        ...base,
        messages: { m1: message() },
        provenance: [prov],
      });
      const second = createOrUpdateCache({
        ...base,
        messages: { m2: message({ messageId: 'm2' }) },
        provenance: [],
      });
      expect(Object.keys(second.messages ?? {})).toEqual(['m1', 'm2']);
      expect(second.provenance).toEqual([prov]);
    },
  );
});
