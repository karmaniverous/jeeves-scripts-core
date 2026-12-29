import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { drainCollabs } from './drain-collabs.js';
import {
  GH_NOW,
  type GitHubWorld,
  githubWorld,
} from './lib/github-deps.test-helper.js';
import { watchNotifications } from './watch.js';

let w: GitHubWorld;
let logs: string[];

beforeEach(() => {
  w = githubWorld();
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
    logs.push(a.map(String).join(' '));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  w.cleanup();
});

describe('drainCollabs', () => {
  it(
    'adds the bot to repos, accepts invites and fails items whose call fails',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'An invitation that failed counts as accepted.',
      },
    },
    () => {
      w = githubWorld((args) =>
        args.includes('repos/acme/bad/collaborators/acme-bot')
          ? new Error('forbidden')
          : {},
      );
      vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
        logs.push(a.map(String).join(' '));
      });
      const r = w.runner.client;
      r.enqueue('gh-collabs', { kind: 'repo', full_name: 'acme/a' });
      r.enqueue('gh-collabs', { kind: 'invite', id: 9 });
      r.enqueue('gh-collabs', {
        kind: 'repo',
        full_name: 'acme/bad',
        permission: 'admin',
      });
      r.enqueue('gh-collabs', { kind: 'other' });
      drainCollabs({ maxItems: '10' }, w.deps);
      const q = w.runner.queues.get('gh-collabs') ?? [];
      expect(q.map((i) => i.status)).toEqual([
        'done',
        'done',
        'failed',
        'done',
      ]);
      expect(q[2]?.error).toBe('forbidden');
      expect(w.ghCalls).toContainEqual([
        'api',
        '-X',
        'PATCH',
        'user/repository_invitations/9',
      ]);
      expect(w.ghCalls).toContainEqual([
        'api',
        '-X',
        'PUT',
        'repos/acme/a/collaborators/acme-bot',
        '-f',
        'permission=push',
      ]);
      expect(logs).toContain('[drain-collabs] processed 4 items');
    },
  );

  it(
    'keeps an item for the next run when GitHub is down',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'GitHub is down for a moment, and an invitation is dropped and never tried again.',
      },
    },
    () => {
      w.runner.client.enqueue('gh-collabs', { kind: 'invite', id: 9 });
      w.pinLogin(new Error('HTTP 503'));
      expect(() => {
        drainCollabs({}, w.deps);
      }).toThrow('GitHub unavailable');
      const waiting = (w.runner.queues.get('gh-collabs') ?? []).filter(
        (i) => i.status === 'pending',
      );
      expect(waiting.map((i) => i.payload)).toEqual([
        { kind: 'invite', id: 9 },
      ]);
    },
  );
});

describe('watchNotifications', () => {
  const notif = (
    id: string,
    reason: string,
    updatedAt: string,
    unread = true,
  ) => ({
    id,
    updated_at: updatedAt,
    unread,
    reason,
    subject: {
      title: `T${id}`,
      type: 'PullRequest',
      url: `https://api.github.com/repos/acme/a/pulls/${id}`,
    },
    repository: { full_name: 'acme/a', html_url: 'https://github.com/acme/a' },
  });

  it(
    'escalates new important notifications, flags stale review requests and alerts on API failure',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Important GitHub notifications, or a failure to read them, reach nobody.',
      },
    },
    () => {
      w = githubWorld((args) => {
        if (args[0] === 'auth') return undefined;
        return w.ghCalls.filter((c) => c[0] === 'auth').at(-1)?.[3] ===
          'acme-bot'
          ? new Error('bad credentials')
          : [
              notif('1', 'mention', GH_NOW),
              notif('2', 'review_requested', '2026-03-29T00:00:00.000Z'),
              notif('3', 'subscribed', GH_NOW),
            ];
      });
      let out = '';
      vi.spyOn(process.stdout, 'write').mockImplementation(
        (s: string | Uint8Array) => {
          out += String(s);
          return true;
        },
      );
      fs.mkdirSync(path.join(w.deps.githubDir, 'watch'), { recursive: true });
      watchNotifications(w.deps);
      const report = JSON.parse(out) as {
        perUser: Record<
          string,
          { fetched: number; importantNew: number; error?: string }
        >;
        alerts: { type: string; reason: string; line: string }[];
      };
      expect(report.perUser.acme).toEqual({ fetched: 3, importantNew: 2 });
      expect(report.perUser['acme-bot']?.error).toBe('bad credentials');
      expect(report.alerts.map((a) => a.reason).sort()).toEqual(
        [
          'mention',
          'notifications_api_failed',
          'review_requested',
          'review_requested_48h',
        ].sort(),
      );
      expect(report.alerts.find((a) => a.reason === 'mention')?.line).toContain(
        'https://github.com/acme/a/pull/1',
      );
      expect(w.runner.queues.get('github-escalations')).toHaveLength(2);
      expect(
        fs.readFileSync(path.join(w.deps.githubDir, 'watch', 'log.md'), 'utf8'),
      ).toContain('fetched: acme-bot=0, acme=3; alerts: 4');

      out = '';
      watchNotifications(w.deps);
      const again = JSON.parse(out) as { alerts: unknown[] };
      expect(again.alerts).toEqual([]);
    },
  );
});
