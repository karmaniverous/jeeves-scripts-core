import { describe, expect, it } from 'vitest';

import { hashId, resolveSiblingTags, TAG_SCHEME, tagFor } from './naming.js';

describe('naming: tag hashing', () => {
  // Golden value for a neutral id; real Drive ids hash the same way (the
  // tag is what appears as `… - <tag>.md` in the mirror). If this fails,
  // every synced path would be renamed: bump TAG_SCHEME deliberately instead.
  it(
    'is pinned: sha256 → RFC 4648 base32 (lowercase) → prefix',
    {
      meta: {
        harm: 'broken-upgrade',
        catches:
          'An update computes other name tags, so every mirrored file is renamed and fetched again.',
      },
    },
    () => {
      expect(TAG_SCHEME).toBe('sha256-b32-8');
      const id = 'example-drive-file-id-0001';
      expect(tagFor(id, 8)).toBe('z42msjmz');
      expect(tagFor(id, 12)).toBe('z42msjmzlrfq');
      expect(hashId(id)).toMatch(/^z42msjmzlrfq[a-z2-7]{40}$/);
    },
  );
});

describe('naming: sibling collision lengthening', () => {
  it(
    'lengthens only the colliding group to 12 chars',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Two Drive files get the same name in the mirror, and one overwrites the other.',
      },
    },
    () => {
      // Fake hash: ids "a1"/"a2" collide at 8 chars but differ at 12.
      const fake = (id: string, length: number): string => {
        const base = id.startsWith('a')
          ? 'aaaaaaaa'
          : `${id}zzzzzzzz`.slice(0, 8);
        return length === 8
          ? base
          : `${base}${id.padEnd(length - 8, 'q')}`.slice(0, length);
      };
      const tags = resolveSiblingTags(['a1', 'a2', 'b'], fake);
      expect(tags.get('a1')).toHaveLength(12);
      expect(tags.get('a2')).toHaveLength(12);
      expect(tags.get('b')).toHaveLength(8);
      expect(tags.get('a1')).not.toBe(tags.get('a2'));
    },
  );
});
