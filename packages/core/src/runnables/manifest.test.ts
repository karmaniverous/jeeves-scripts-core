import { describe, expect, it } from 'vitest';

import { applyDelta, type JobManifest, readCoreManifests } from './manifest.js';

const base: JobManifest = {
  id: 'acme-poll',
  domain: 'acme',
  name: 'Acme Poll',
  description: 'Polls Acme.',
  schedule: { freq: 'minutely', interval: 5, timezone: 'UTC' },
  args: ['--quiet'],
  env: { A: '1', B: '2' },
  overlap_policy: 'skip',
  timeout_seconds: 300,
  enabled: true,
  prerequisite: null,
};

describe('readCoreManifests (shipped)', () => {
  it(
    'reads every core manifest: ids unique, no script paths',
    {
      meta: {
        harm: 'broken-upgrade',
        catches:
          'A shipped job description is invalid, and no job can be updated after the upgrade.',
      },
    },
    () => {
      const manifests = readCoreManifests();
      expect(new Set(manifests.map((m) => m.id)).size).toBe(manifests.length);
      for (const m of manifests) expect(m).not.toHaveProperty('script');
    },
  );
});

describe('applyDelta', () => {
  it(
    'replaces enabled, timeout and schedule; merges env; appends args',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'A job that the instance switched off keeps running.',
      },
    },
    () => {
      const schedule = { freq: 'daily', byhour: 6, timezone: 'UTC' };
      expect(
        applyDelta(base, {
          enabled: false,
          timeout_seconds: 60,
          schedule,
          env: { B: 'b', C: '3' },
          args: ['--live'],
        }),
      ).toEqual({
        ...base,
        enabled: false,
        timeout_seconds: 60,
        schedule,
        env: { A: '1', B: 'b', C: '3' },
        args: ['--quiet', '--live'],
      });
    },
  );
});
