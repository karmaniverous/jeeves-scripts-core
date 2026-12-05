/**
 * Tests for the shared `siteLinks` template helpers: splitting around the
 * placeholder, escaping literal text, and the Markdown-link regex both
 * forms build on.
 */

import { describe, expect, it } from 'vitest';

import { around, literal, markdownLinkPattern } from './link-template.js';

describe('around', () => {
  it.each([
    ['/skill/{name}', '{name}', ['/skill/', '']],
    ['/docs/{path}/', '{path}', ['/docs/', '/']],
    ['{dir}/SKILL.md', '{dir}', ['', '/SKILL.md']],
  ])('splits %s around %s', (template, placeholder, parts) => {
    expect(around(template, placeholder)).toEqual(parts);
  });
});

describe('literal', () => {
  it('escapes every regex metacharacter and the slash', () => {
    const text = 'a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o/p';
    expect(new RegExp(`^${literal(text)}$`).test(text)).toBe(true);
    expect(new RegExp(`^${literal('a.b')}$`).test('axb')).toBe(false);
  });
});

describe('markdownLinkPattern', () => {
  const p = () => markdownLinkPattern('/v1.0/{x}', '{x}', '[a-z]+', 'g');

  it('captures the placeholder and the anchor, with an optional trailing slash', () => {
    expect(
      [...'](/v1.0/abc/#top) ](/v1.0/de)'.matchAll(p())].map((m) => [
        m[1],
        m[2],
      ]),
    ).toEqual([
      ['abc', '#top'],
      ['de', ''],
    ]);
  });

  it('matches the prefix literally and only as a link target', () => {
    expect('](/v1x0/abc)'.match(p())).toBeNull();
    expect('see /v1.0/abc'.match(p())).toBeNull();
  });

  it('takes the flags it is given', () => {
    const ci = markdownLinkPattern('/s/{x}', '{x}', '[a-z]+', 'gi');
    expect('](/S/abc)'.match(ci)).not.toBeNull();
    expect('](/S/abc)'.match(p())).toBeNull();
  });
});
