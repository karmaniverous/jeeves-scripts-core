/**
 * `syncMirrors` end to end against the real `git` and `rsync`, with local
 * repos standing in for GitHub.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { run } from '@karmaniverous/jeeves';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { libraryMirrorSchema } from '../../config/library-schema.js';
import { makeRepo } from './library.test-helper.js';
import {
  type LibraryDeps,
  type LibrarySettings,
  syncMirrors,
} from './sync-mirror.js';

/** A token-shaped string, assembled so no scanner sees a literal one. */
const TOKEN = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');

describe('syncMirrors', () => {
  let root: string;
  let settings: LibrarySettings;
  let deps: LibraryDeps;
  const urls = new Map<string, string>();
  const lines: string[] = [];
  let logged: string[];

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'library-sync-'));
    settings = {
      live: true,
      stateDir: path.join(root, 'state'),
      contentDir: path.join(root, 'content'),
    };
    urls.clear();
    urls.set(
      'acme/docs',
      makeRepo(path.join(root, 'up', 'docs'), {
        'guides/a.md': `# A\n\ntoken: ${TOKEN}\n`,
        'guides/b/README.md': '# B',
        'other.md': 'not mirrored',
      }),
    );
    urls.set(
      'acme/empty',
      makeRepo(path.join(root, 'up', 'empty'), {
        'skills/.system/tool.md': 'excluded',
      }),
    );
    lines.length = 0;
    deps = {
      run,
      cloneUrl: (repo) => urls.get(repo) ?? '',
      log: (l) => lines.push(l),
    };
    logged = [];
    vi.spyOn(console, 'log').mockImplementation((l: string) => {
      logged.push(l);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const docs = libraryMirrorSchema.parse({
    id: 'docs',
    repo: 'acme/docs',
    subdir: 'guides',
    dest: 'library/docs',
  });
  const empty = libraryMirrorSchema.parse({
    id: 'empty',
    repo: 'acme/empty',
    subdir: 'skills',
    dest: 'library/empty',
    exclude: ['.system/'],
  });
  const result = () =>
    JSON.parse(
      (logged.find((l) => l.startsWith('JR_RESULT:')) ?? '').slice(10),
    ) as { meta: string; mirrors: { id: string }[]; failed: object };

  it(
    'finishes the other mirrors when one fails its guard, then fails the run',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'One mirror fails, and the others are skipped or the job is recorded as ok.',
      },
    },
    () => {
      expect(() => syncMirrors([empty, docs], settings, deps)).toThrow(
        /library-sync-mirrors: 1 of 2 mirrors failed: empty \(no files to mirror/,
      );
      expect(
        fs.existsSync(path.join(root, 'content', 'library', 'docs', 'a.md')),
      ).toBe(true);
      expect(
        fs.existsSync(path.join(root, 'content', 'library', 'empty')),
      ).toBe(false);
      expect(lines.some((l) => l.startsWith('empty: FAILED: no files'))).toBe(
        true,
      );
      const jr = result();
      expect(jr.mirrors.map((m) => m.id)).toEqual(['docs']);
      expect(Object.keys(jr.failed)).toEqual(['empty']);
      expect(jr.meta).toMatch(/^docs: live .*; empty: FAILED$/);
    },
  );
});
