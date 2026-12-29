import { describe, expect, it } from 'vitest';

import { plan } from './plan.js';
import { input } from './plan.test-helper.js';

describe('plan: mass-deletion guard (§6.5)', () => {
  const many = Array.from({ length: 40 }, (_, i) => `f${String(i)}.md`);

  it(
    'trips when both fraction and count are exceeded',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A mistake in Drive deletes most of the mirror at once.',
      },
    },
    () => {
      const p = plan(input({ diskFiles: many }));
      expect(p.guard).toEqual({
        tripped: true,
        reason: 'mass-deletion',
        blocked: 40,
      });
      expect(p.fileDeletes).toEqual([]);
    },
  );

  it(
    'enumeration errors block all deletions, even with --allow-mass-delete',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Files are deleted from the mirror although Drive could not be listed completely.',
      },
    },
    () => {
      const p = plan(
        input({
          diskFiles: ['a.md'],
          enumerationErrors: 1,
          allowMassDelete: true,
        }),
      );
      expect(p.guard.reason).toBe('enumeration-error');
      expect(p.fileDeletes).toEqual([]);
    },
  );
});
