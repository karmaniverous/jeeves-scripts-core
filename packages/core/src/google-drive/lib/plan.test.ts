import { describe, expect, it } from 'vitest';

import { plan } from './plan.js';
import { input, item, written } from './plan.test-helper.js';

describe('plan: change detection (§6.2)', () => {
  it(
    're-queues on content-key change and keeps the old copy meanwhile',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A file changed in Drive is never fetched again.',
      },
    },
    () => {
      const p = plan(
        input({
          items: [item('a', 'r/a.md', { probeKey: 'md5:new' })],
          ledger: new Map([['a', written('r/a.md', 'md5:old')]]),
          diskFiles: ['r/a.md'],
        }),
      );
      expect(p.queue).toEqual([{ id: 'a', isUpdate: true }]);
      expect(p.fileDeletes).toEqual([]);
    },
  );
});

describe('plan: un-shares and the owned tree (§6.2.1, §6.5)', () => {
  it(
    'deletes files whose items left the snapshot, and drops their records',
    {
      meta: {
        harm: 'access',
        catches:
          'A file that is no longer shared stays readable in the mirror.',
      },
    },
    () => {
      const p = plan(
        input({
          items: [item('keep', 'r/keep.md')],
          ledger: new Map([
            ['keep', written('r/keep.md', 'md5:keep')],
            ['gone', written('r/gone.md', 'md5:gone')],
          ]),
          diskFiles: ['r/keep.md', 'r/gone.md'],
        }),
      );
      expect(p.fileDeletes).toEqual(['r/gone.md']);
      expect(p.ledgerRemovals).toEqual(['gone']);
    },
  );
});
