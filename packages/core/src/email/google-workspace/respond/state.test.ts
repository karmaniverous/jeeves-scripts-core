import { describe, expect, it, vi } from 'vitest';

import { getMessageState, isPermanentlyHandled } from './state.js';

function fakeClient() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: vi.fn((ns: string, key: string, itemKey: string) => {
      return store.get(`${ns}|${key}|${itemKey}`) ?? null;
    }),
    setItem: vi.fn(
      (ns: string, key: string, itemKey: string, value?: string) => {
        store.set(`${ns}|${key}|${itemKey}`, value ?? '');
      },
    ),
  };
}

describe('getMessageState validation', () => {
  it(
    'throws on malformed stored state instead of treating it as unhandled',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'A damaged record counts as no record, so the same mail is answered again.',
      },
    },
    () => {
      const client = fakeClient();
      client.store.set(
        'email-respond|messages|m1',
        JSON.stringify({ status: 'sent', attempts: 'x' }),
      );
      expect(() => getMessageState(client, 'm1')).toThrow(
        'email-respond state for message m1: unexpected shape',
      );
    },
  );
});

describe('isPermanentlyHandled', () => {
  it.each([
    ['replied', 1],
    ['skipped', 1],
    ['failed', 2],
  ] as const)(
    'is done with a message that was %s (attempts: %d)',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'A mail that was answered, turned down or given up starts a paid worker again at every run.',
      },
    },
    (status, attempts) => {
      expect(
        isPermanentlyHandled({ status, attempts, at: 'x', threadId: 't1' }),
      ).toBe(true);
    },
  );
});
