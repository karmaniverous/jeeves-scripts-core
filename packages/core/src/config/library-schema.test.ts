import { describe, expect, it } from 'vitest';

import { libraryMirrorSchema, librarySchema } from './library-schema.js';

const mirror = { id: 'docs', repo: 'acme/docs', dest: 'library/docs' };

describe('libraryMirrorSchema', () => {
  it(
    'does not adopt an existing folder unless told to',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A new mirror deletes the files a person keeps at its dest.',
      },
    },
    () => {
      expect(libraryMirrorSchema.parse(mirror).adopt).toBe(false);
    },
  );

  it.each([
    '/abs',
    'C:\\content',
    '../outside',
    './',
    'library/.meta/x',
    // Case-insensitive filesystems put `.Meta` at `.meta`.
    'library/.Meta/x',
  ])(
    'rejects dest %j',
    {
      meta: {
        harm: 'data-loss',
        catches:
          "A mirror overwrites and deletes files outside its own folder, or the watcher's metadata.",
      },
    },
    (dest) => {
      expect(libraryMirrorSchema.safeParse({ ...mirror, dest }).success).toBe(
        false,
      );
    },
  );
});

describe('librarySchema', () => {
  it.each([
    ['the same, written differently', './library//docs/'],
    ['inside', 'library/docs/sub'],
    ['around', 'library'],
  ])(
    'rejects two mirrors whose dests overlap: %s',
    {
      meta: {
        harm: 'data-loss',
        catches: "Two mirrors delete each other's files.",
      },
    },
    (_how, dest) => {
      const mirrors = [mirror, { ...mirror, id: 'b', dest }];
      expect(librarySchema.safeParse({ mirrors }).success).toBe(false);
    },
  );
});
