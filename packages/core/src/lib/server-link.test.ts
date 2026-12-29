import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  readComponentConfig: vi.fn<(name: string, schema: unknown) => unknown>(),
}));

vi.mock('./component-config.js', () => ({
  readComponentConfig: mocks.readComponentConfig,
}));

const { resolvePublicUrl } = await import('./server-link.js');

type Fetch = Parameters<typeof resolvePublicUrl>[0];

const ACCESS = { apiUrl: 'http://127.0.0.1:1934', insiderKey: 'abc123' };

describe('resolvePublicUrl', () => {
  it(
    'gives up on a hung server after the timeout, naming the path but not the key',
    {
      meta: {
        harm: 'secrets',
        catches:
          "The server's key is written to the job log when the server does not answer.",
      },
    },
    async () => {
      // Like fetch, the fake rejects only when its signal aborts.
      const hung = vi.fn<Fetch>(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(init.signal?.reason as Error);
            });
          }),
      );
      const error = await resolvePublicUrl(hung, ACCESS, '/srv/x.md', 20).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        'jeeves-server did not answer within 20 ms resolving /srv/x.md',
      );
      expect((error as Error).message).not.toContain('abc123');
    },
  );
});
