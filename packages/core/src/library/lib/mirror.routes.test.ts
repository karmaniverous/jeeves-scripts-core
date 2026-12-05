/**
 * `mirrorTree` with route-style site links (#102) against the real `rsync`
 * in temp dirs: a neutral docs-site tree is mirrored with its route links
 * rewritten to relative file links, excluded locale and asset directories
 * stay out, and an unchanged second run writes, touches and deletes
 * nothing.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { mirrorFixture, snapshot, writeTree } from './library.test-helper.js';
import { type MirrorOptions, mirrorTree } from './mirror.js';
import { listFiles } from './stage.js';

const UPSTREAM = {
  'index.md': 'Start with [Quickstart](/quickstart) or [Gateway](/gateway/).',
  'quickstart.md': 'Configure [auth](/gateway/configuration#auth).',
  'gateway/index.md': 'See [tokens](/gateway/auth/tokens) and [home](/).',
  'gateway/configuration.md': '# Configuration\n\n[Back](/quickstart)',
  'gateway/auth/tokens.mdx': 'Read [config](/gateway/configuration).',
  'zh-CN/quickstart.md': '[配置](/zh-CN/gateway/configuration)',
  'images/logo.svg': '<svg/>',
};

const read = (opts: MirrorOptions, rel: string) =>
  fs.readFileSync(path.join(opts.paths.dest, rel), 'utf8');

describe('mirrorTree with route site links (#102)', () => {
  let root: string;
  let opts: MirrorOptions;
  let lines: string[];

  beforeEach(() => {
    ({ root, opts, lines } = mirrorFixture('library-routes-', UPSTREAM, {
      subdir: 'docs',
      dest: 'docs-site',
      exclude: ['/zh-CN/', '/images/'],
      siteLinks: {
        pattern: '/{path}',
        resolve: ['{path}.md', '{path}.mdx', '{path}/index.md'],
      },
    }));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('rewrites route links to relative file links, leaving unresolved ones', () => {
    const r = mirrorTree(opts);
    expect(listFiles(opts.paths.dest).sort()).toEqual([
      'gateway/auth/tokens.mdx',
      'gateway/configuration.md',
      'gateway/index.md',
      'index.md',
      'quickstart.md',
    ]);
    expect(read(opts, 'index.md')).toBe(
      'Start with [Quickstart](quickstart.md) or [Gateway](gateway/index.md).',
    );
    expect(read(opts, 'quickstart.md')).toBe(
      'Configure [auth](gateway/configuration.md#auth).',
    );
    // `/` is not a route; it stays as written.
    expect(read(opts, 'gateway/index.md')).toBe(
      'See [tokens](auth/tokens.mdx) and [home](/).',
    );
    expect(read(opts, 'gateway/auth/tokens.mdx')).toBe(
      'Read [config](../configuration.md).',
    );
    expect(r).toMatchObject({ created: true, files: 5, links: 6 });
    expect(lines).toContain('LINKS index.md: 2 rewritten');
  });

  it('an unchanged second run writes, touches and deletes nothing', () => {
    mirrorTree(opts);
    const before = snapshot(opts.paths.dest);
    const r = mirrorTree(opts);
    expect(snapshot(opts.paths.dest)).toEqual(before);
    expect(r).toMatchObject({ written: 0, touched: 0, deleted: 0, links: 6 });
  });

  it('rewrites a link to a page added upstream on the next run', () => {
    writeTree(opts.paths.source, {
      'quickstart.md':
        'Configure [auth](/gateway/configuration#auth). See [new](/gateway/new).',
    });
    mirrorTree(opts);
    expect(read(opts, 'quickstart.md')).toContain('[new](/gateway/new)');
    writeTree(opts.paths.source, { 'gateway/new.md': '# New' });
    const r = mirrorTree(opts);
    expect(read(opts, 'quickstart.md')).toContain('[new](gateway/new.md)');
    expect(r.written).toBe(2);
  });
});
