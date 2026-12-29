import { describe, expect, it, vi } from 'vitest';

import {
  ACCOUNT,
  ORG,
  repo,
  TARGET,
  useSyncFilesWorld,
} from './lib/file-sync-gh.test-helper.js';
import { syncAll } from './sync-files.js';

const world = useSyncFilesWorld();

describe('github-sync-files', () => {
  it(
    'a dry run writes nothing, logs each ruleset and file once, and labels the counts it would write (#80)',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'A dry run writes to GitHub repos.',
      },
    },
    () => {
      const x = world();
      syncAll(x.settings({ live: false }), x.deps);
      expect(x.writes()).toEqual([]);
      const lines = vi.mocked(console.log).mock.calls.map(([l]) => String(l));
      expect(lines).toContain(
        '[github-sync-files] DRY RUN: pass --live to write',
      );
      expect(lines.filter((l) => l.startsWith('  [ruleset] '))).toEqual([
        `  [ruleset] would create for ${ACCOUNT}/new`,
      ]);
      expect(lines.filter((l) => l.startsWith('  [file] '))).toEqual([
        `  [file] would create ${TARGET} in ${ACCOUNT}/new`,
        `  [file] would update ${TARGET} in ${ORG}/stale`,
      ]);
      expect(lines).toContain(
        '[github-sync-files] done: rulesets would-created=1 failed=0 files would-created=1 would-updated=1 skipped=1 protected=0 failed=0',
      );
    },
  );

  it(
    'follows full pages of repos and stops on a short one',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'Only the first 100 repos get the files, and nothing says so.',
      },
    },
    () => {
      const page = Array.from({ length: 100 }, (_, i) =>
        repo(`${ORG}/r${String(i)}`, true),
      );
      const x = world((c) => {
        if (!c.includes(`/orgs/${ORG}/repos`)) return undefined;
        if (c.endsWith('&page=1') || c.endsWith('&page=2')) return page;
        return [repo(`${ORG}/last`, true)];
      });
      syncAll(x.settings(), x.deps);
      expect(x.calls().filter((c) => c.includes(`/orgs/${ORG}/repos`))).toEqual(
        [1, 2, 3].map(
          (n) =>
            `api -X GET /orgs/${ORG}/repos?per_page=100&sort=updated&direction=desc&page=${String(n)}`,
        ),
      );
      expect(console.log).toHaveBeenCalledWith(
        `[github-sync-files] ${ORG}: 0 repos`,
      );
    },
  );

  it(
    'narrows the repos by include and exclude globs on full_name',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'Files are written to repos that the config excludes.',
      },
    },
    () => {
      const x = world((c) =>
        c.includes(`/orgs/${ORG}/repos`)
          ? [
              repo(`${ORG}/web-app`),
              repo(`${ORG}/web-legacy`),
              repo(`${ORG}/API`),
              repo(`${ORG}/docs`),
            ]
          : undefined,
      );
      syncAll(
        x.settings({
          owners: [
            {
              owner: ORG,
              type: 'org',
              include: [`${ORG}/web-*`, `${ORG}/api`],
              exclude: ['*/*-legacy'],
            },
          ],
          ruleset: undefined,
        }),
        x.deps,
      );
      expect(console.log).toHaveBeenCalledWith(
        `[github-sync-files] ${ORG}: 2 repos`,
      );
      const touched = new Set(
        x
          .calls()
          .filter((c) => c.includes('/contents/'))
          .map((c) => c.split('/')[3]),
      );
      expect([...touched]).toEqual(['web-app', 'API']);
    },
  );
});
