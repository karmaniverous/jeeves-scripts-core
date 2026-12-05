/**
 * Tests for route-style site links (#102) over a neutral docs tree: `.md`
 * hit, `.mdx` fallback, directory index, anchors and trailing slashes,
 * nested routes, a prefixed pattern, unresolved routes, untouched external
 * and relative links, and `../` paths from nested pages.
 */

import { describe, expect, it } from 'vitest';

import {
  type LibraryRouteLinks,
  resolveRoute,
  rewriteRoutes,
  routePattern,
} from './route-links.js';

const DOCS: LibraryRouteLinks = {
  pattern: '/{path}',
  resolve: ['{path}.md', '{path}.mdx', '{path}/index.md', '{path}/index.mdx'],
};

const FILES = new Set([
  'index.md',
  'quickstart.md',
  'gateway/configuration.md',
  'gateway/index.md',
  'gateway/auth/tokens.mdx',
  'gateway/auth/index.mdx',
  'channels/slack.md',
  'channels/slack.mdx',
]);

const rewrite = (
  text: string,
  file = 'quickstart.md',
  siteLinks: LibraryRouteLinks = DOCS,
) => rewriteRoutes(text, file, siteLinks, FILES);

describe('resolveRoute', () => {
  it.each([
    ['gateway/configuration', 'gateway/configuration.md'],
    ['gateway/auth/tokens', 'gateway/auth/tokens.mdx'],
    ['gateway', 'gateway/index.md'],
    ['gateway/auth', 'gateway/auth/index.mdx'],
    ['channels/slack', 'channels/slack.md'],
    ['missing/page', undefined],
  ])('resolves %s to %s', (route, file) => {
    expect(resolveRoute(route, DOCS.resolve, FILES)).toBe(file);
  });
});

describe('rewriteRoutes', () => {
  it('rewrites a route to the .md file, keeping the anchor', () => {
    expect(rewrite('See [Config](/gateway/configuration#auth).')).toEqual({
      text: 'See [Config](gateway/configuration.md#auth).',
      rewritten: 1,
    });
  });

  it('falls back to .mdx when there is no .md', () => {
    expect(rewrite('[Tokens](/gateway/auth/tokens)').text).toBe(
      '[Tokens](gateway/auth/tokens.mdx)',
    );
  });

  it('prefers the earlier template when several files exist', () => {
    expect(rewrite('[Slack](/channels/slack)').text).toBe(
      '[Slack](channels/slack.md)',
    );
  });

  it('resolves a directory route to its index, with or without a trailing slash', () => {
    expect(rewrite('[Gateway](/gateway) and [again](/gateway/#top)').text).toBe(
      '[Gateway](gateway/index.md) and [again](gateway/index.md#top)',
    );
  });

  it('drops a trailing slash on a page route', () => {
    expect(rewrite('[Config](/gateway/configuration/)').text).toBe(
      '[Config](gateway/configuration.md)',
    );
  });

  it('writes ../ paths from a nested page', () => {
    expect(
      rewrite(
        '[Start](/quickstart) [Slack](/channels/slack#setup) [Here](/gateway/auth/tokens)',
        'gateway/auth/tokens.mdx',
      ),
    ).toEqual({
      text: '[Start](../../quickstart.md) [Slack](../../channels/slack.md#setup) [Here](tokens.mdx)',
      rewritten: 3,
    });
  });

  it('leaves a route with no target unchanged', () => {
    expect(rewrite('[Gone](/missing/page#x)')).toEqual({
      text: '[Gone](/missing/page#x)',
      rewritten: 0,
    });
  });

  it.each([
    ['an external URL', '[Site](https://example.com/gateway/configuration)'],
    ['a protocol-relative URL', '[Site](//example.com/gateway)'],
    ['a relative link', '[Rel](gateway/configuration.md)'],
    ['a ./ relative link', '[Rel](./quickstart)'],
    ['an in-page anchor', '[Top](#top)'],
    ['a bare root link', '[Home](/)'],
    ['a path with ..', '[Up](/../secret)'],
    ['plain text, not a link target', 'Run /gateway/configuration now.'],
  ])('leaves %s untouched', (_name, text) => {
    expect(rewrite(text)).toEqual({ text, rewritten: 0 });
  });

  it('is case-sensitive, as routes and files are', () => {
    expect(rewrite('[Config](/Gateway/Configuration)').rewritten).toBe(0);
    const prefixed: LibraryRouteLinks = {
      pattern: '/docs/{path}',
      resolve: ['{path}.md'],
    };
    expect(
      rewrite('[A](/DOCS/gateway/configuration)', 'index.md', prefixed),
    ).toEqual({ text: '[A](/DOCS/gateway/configuration)', rewritten: 0 });
  });

  it('never binds a segment starting with a dot, even when such a file exists', () => {
    const files = new Set(['.hidden.md', 'a/.secret.md', 'index.md']);
    for (const text of ['[H](/.hidden)', '[S](/a/.secret)'])
      expect(rewriteRoutes(text, 'index.md', DOCS, files)).toEqual({
        text,
        rewritten: 0,
      });
  });

  it('only rewrites routes under a prefixed pattern', () => {
    const prefixed: LibraryRouteLinks = {
      pattern: '/docs/{path}',
      resolve: ['{path}.md', '{path}/index.md'],
    };
    expect(
      rewrite(
        '[A](/docs/gateway/configuration) [B](/gateway/configuration) [C](/docs/gateway)',
        'channels/slack.md',
        prefixed,
      ),
    ).toEqual({
      text: '[A](../gateway/configuration.md) [B](/gateway/configuration) [C](../gateway/index.md)',
      rewritten: 2,
    });
  });

  it('maps routes into a subdirectory through the templates', () => {
    const files = new Set(['site/docs/intro.md', 'README.md']);
    const sub: LibraryRouteLinks = {
      pattern: '/{path}',
      resolve: ['site/docs/{path}.md'],
    };
    expect(rewriteRoutes('[Intro](/intro)', 'README.md', sub, files).text).toBe(
      '[Intro](site/docs/intro.md)',
    );
  });

  it('rewrites every link in a file and counts them', () => {
    const text =
      '- [Config](/gateway/configuration)\n- [Gateway](/gateway/)\n- [Gone](/nope)\n';
    expect(rewrite(text, 'index.md')).toEqual({
      text: '- [Config](gateway/configuration.md)\n- [Gateway](gateway/index.md)\n- [Gone](/nope)\n',
      rewritten: 2,
    });
  });
});

describe('routePattern', () => {
  it('binds the whole multi-segment route and the anchor', () => {
    const m = routePattern('/{path}').exec('](/a/b-c/d_e.f#g-h)');
    expect(m?.slice(1)).toEqual(['a/b-c/d_e.f', '#g-h']);
  });

  it('escapes regex characters in the prefix', () => {
    const p = routePattern('/v1.0/{path}');
    expect(p.test('](/v1.0/intro)')).toBe(true);
    p.lastIndex = 0;
    expect(p.test('](/v1x0/intro)')).toBe(false);
  });
});
