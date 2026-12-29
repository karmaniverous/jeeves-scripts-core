import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readCoreManifests } from '../runnables/manifest.js';
import { row, turn } from './lib/session-refresh.fixtures.js';
import type * as LiveModule from './lib/session-refresh-live.js';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn<
    (method: string, params?: Record<string, unknown>) => Promise<unknown>
  >(),
  close: vi.fn(),
  usage: vi.fn(),
  settings: vi.fn(),
  doctor: vi.fn(() => Promise.resolve(true as const)),
  notice: vi.fn(() => Promise.resolve('none' as const)),
}));

vi.mock('./lib/session-refresh-notice.js', () => ({
  postResetNotice: mocks.notice,
}));

vi.mock(
  './lib/session-refresh-live.js',
  async (importOriginal: () => Promise<typeof LiveModule>) => ({
    ...(await importOriginal()),
    liveRpc: mocks.rpc,
    liveSettings: mocks.settings,
    openUsageReader: () => ({ usage: mocks.usage, close: mocks.close }),
    sessionRefreshDoctorCheck: mocks.doctor,
  }),
);

import job from './session-refresh.js';

const due = row({ key: 'agent:main:main', sessionId: 'm', channel: null });

beforeEach(() => {
  vi.clearAllMocks();
  process.exitCode = undefined;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.settings.mockReturnValue({
    contextThreshold: 100,
    idleMinutes: 60,
    excludedKeys: new Set<string>(),
  });
  mocks.usage.mockReturnValue(turn({ cacheRead: 500 }));
  mocks.rpc.mockImplementation((method, params) => {
    if (method === 'sessions.list')
      return Promise.resolve({ sessions: params?.activeOnly ? [] : [due] });
    if (method === 'sessions.describe')
      return Promise.resolve({ session: due });
    return Promise.reject(new Error('reset refused'));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe('admin-refresh-sessions', () => {
  it(
    'ships disabled',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'An update switches the job on, and it starts resetting chats.',
      },
    },
    () => {
      const manifest = readCoreManifests().find(
        (m) => m.id === 'admin-refresh-sessions',
      );
      expect(manifest?.enabled).toBe(false);
    },
  );

  it(
    'runs dry by default: lists, never resets, exits 0, closes the DBs',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'The job resets chats without having been told to with --live.',
      },
    },
    async () => {
      await job.run({ args: [] });
      expect(mocks.rpc.mock.calls.map((c) => c[0])).toEqual(['sessions.list']);
      expect(process.exitCode).toBeUndefined();
      expect(mocks.close).toHaveBeenCalled();
    },
  );

  it(
    'resets with --live, and sets exit code 1 after a failed reset',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A reset fails, but the job is recorded as ok.',
      },
    },
    async () => {
      await job.run({ args: ['--live'] });
      expect(mocks.rpc.mock.calls.map((c) => c[0])).toEqual([
        'sessions.list',
        'sessions.describe',
        'sessions.list',
        'sessions.reset',
      ]);
      expect(mocks.rpc.mock.calls[2]?.[1]).toMatchObject({ activeOnly: true });
      expect(process.exitCode).toBe(1);
    },
  );
});
