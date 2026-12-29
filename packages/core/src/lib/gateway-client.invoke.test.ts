import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { CONFIG_PATH_ENV, resetConfig } from '../config/loader.js';
import { gatewayInvoke } from './gateway-client.js';

interface Seen {
  url?: string;
  method?: string;
  auth?: string;
  body?: unknown;
}

let server: http.Server;
let dir: string;
let reply: { status: number; body: string } = { status: 200, body: '{}' };
const seen: Seen = {};
const saved = {
  config: process.env[CONFIG_PATH_ENV],
  token: process.env.CLAWDBOT_GATEWAY_TOKEN,
  home: process.env.USERPROFILE,
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c: Buffer) => (data += c.toString()));
    req.on('end', () => {
      seen.url = req.url;
      seen.method = req.method;
      seen.auth = req.headers.authorization;
      seen.body = JSON.parse(data) as unknown;
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      res.end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-invoke-'));
  const configPath = path.join(dir, 'jeeves-scripts.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      instance: { name: 't', baseDir: dir },
    }),
  );
  // The gateway port is OpenClaw's own setting: a temp ~/.openclaw/openclaw.json.
  fs.mkdirSync(path.join(dir, '.openclaw'));
  fs.writeFileSync(
    path.join(dir, '.openclaw', 'openclaw.json'),
    JSON.stringify({ gateway: { port } }),
  );
  process.env.USERPROFILE = dir;
  process.env[CONFIG_PATH_ENV] = configPath;
  process.env.CLAWDBOT_GATEWAY_TOKEN = 'test-token';
  resetConfig();
});

afterEach(() => {
  reply = { status: 200, body: '{}' };
});

afterAll(async () => {
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
  process.env[CONFIG_PATH_ENV] = saved.config;
  if (saved.home === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = saved.home;
  if (saved.token === undefined) delete process.env.CLAWDBOT_GATEWAY_TOKEN;
  else process.env.CLAWDBOT_GATEWAY_TOKEN = saved.token;
  resetConfig();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('gatewayInvoke', () => {
  it(
    'rejects a 200 whose body is not ok, with the raw body',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The gateway refuses a call, and it counts as done.',
      },
    },
    async () => {
      reply = { status: 200, body: JSON.stringify({ ok: false }) };
      await expect(gatewayInvoke('x', {})).rejects.toThrow('{"ok":false}');
    },
  );
});
