import { beforeEach, describe, expect, it, vi } from 'vitest';

type ExecCallback = (err: Error | null, stdout: string, stderr: string) => void;

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  resolveOpenClawDist: vi.fn(() => '/npm/openclaw/dist'),
}));

vi.mock('node:child_process', () => ({ execFile: mocks.execFile }));
vi.mock('../admin/lib/resolve-openclaw-dist.js', () => ({
  resolveOpenClawDist: mocks.resolveOpenClawDist,
}));

import { gatewayRpc } from './gateway-rpc.js';

/** Make the next execFile call complete with these results. */
function nextExec(err: Error | null, stdout: string, stderr = ''): void {
  mocks.execFile.mockImplementationOnce(
    (_file: string, _args: string[], _opts: unknown, cb: ExecCallback) => {
      cb(err, stdout, stderr);
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('gatewayRpc', () => {
  it(
    'rejects with the gateway error message',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The gateway refuses a call, and it counts as done.',
      },
    },
    async () => {
      nextExec(
        new Error('Command failed'),
        JSON.stringify({
          ok: false,
          error: { message: 'at /maxChars: must be <= 500000' },
        }),
      );
      await expect(gatewayRpc('chat.history', {}, '/cli.mjs')).rejects.toThrow(
        'gateway chat.history failed: at /maxChars: must be <= 500000',
      );
    },
  );
});
