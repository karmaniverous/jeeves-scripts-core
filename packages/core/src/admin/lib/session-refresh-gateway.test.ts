import { describe, expect, it, vi } from 'vitest';

import { resetSession } from './session-refresh-gateway.js';

/** A fake RPC answering each call in turn. */
const rpcOf = (...answers: unknown[]) => {
  const rpc =
    vi.fn<
      (method: string, params: Record<string, unknown>) => Promise<unknown>
    >();
  for (const a of answers)
    rpc.mockImplementationOnce(() =>
      a instanceof Error ? Promise.reject(a) : Promise.resolve(a),
    );
  return rpc;
};

describe('resetSession', () => {
  it(
    'resets with the key and the expected session id',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A chat that was started anew in the meantime is reset too, because the reset does not say which session it means.',
      },
    },
    async () => {
      const rpc = rpcOf({ ok: true, key: 'k' });
      await expect(resetSession(rpc, 'k', 'sid')).resolves.toBe('reset');
      expect(rpc).toHaveBeenCalledWith('sessions.reset', {
        key: 'k',
        expectedSessionId: 'sid',
      });
    },
  );
});
