import { describe, expect, it } from 'vitest';

import {
  mirrorFolderConfigSchema,
  resolveLocalRoot,
  withDefaults,
} from './config.js';

const base = {
  rootFolderId: '1AbC',
  account: 'a@x.com',
  localRoot: '/srv/mirror',
};

describe('mirrorFolderConfigSchema', () => {
  it('accepts {} (not configured) and a full config', () => {
    expect(mirrorFolderConfigSchema.parse({})).toEqual({});
    expect(mirrorFolderConfigSchema.parse(base)).toEqual(base);
  });

  it.each<[string, unknown, RegExp]>([
    ['only rootFolderId', { rootFolderId: '1AbC' }, /account[\s\S]*localRoot/],
    ['only a default key', { maxAttempts: 3 }, /rootFolderId/],
    ['an unknown key', { ...base, stateNamespace: 'x' }, /stateNamespace/],
    ['an id with a leading dash', { ...base, rootFolderId: '-x' }, /Drive id/],
    ['a relative root', { ...base, localRoot: 'rel' }, /absolute/],
    ['a filesystem root', { ...base, localRoot: '/' }, /filesystem root/],
    ['a share over 1', { ...base, maxDeleteShare: 1.5 }, /maxDeleteShare/],
    ['zero days', { ...base, fullWalkEveryDays: 0 }, /fullWalkEveryDays/],
  ])('rejects %s', (_name, input, message) => {
    const r = mirrorFolderConfigSchema.safeParse(input);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(message);
  });
});

describe('withDefaults', () => {
  it('is undefined for an empty config, and fills every default', () => {
    expect(withDefaults({}, 'job')).toBeUndefined();
    expect(withDefaults(base, 'job')).toEqual({
      ...base,
      label: 'job',
      budgetMs: undefined,
      maxDeleteShare: 0.2,
      maxDeleteCount: null,
      incremental: true,
      fullWalkEveryDays: 7,
      maxAttempts: 5,
    });
    expect(
      withDefaults({ ...base, maxDeleteShare: null }, 'j')?.maxDeleteShare,
    ).toBeNull();
  });
});

describe('resolveLocalRoot', () => {
  it('keeps an absolute path and resolves a silo path', () => {
    expect(resolveLocalRoot('/srv/m')).toBe('/srv/m');
    expect(
      resolveLocalRoot(
        { silo: 'docs', path: ['a', 'b'] },
        (s, p) => `/${s}/${p.join('/')}`,
      ),
    ).toBe('/docs/a/b');
  });
});
