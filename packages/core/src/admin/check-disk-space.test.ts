import { expect, it } from 'vitest';

import { checkDisks } from './check-disk-space.js';

it(
  'fails on a nearly full disk, and only then',
  {
    meta: {
      harm: 'silent-failure',
      catches:
        'The used share is computed wrongly, so a disk fills up while every run succeeds.',
    },
  },
  () => {
    const disk = { dir: '/base/content', size: 100e9, free: 15e9 };
    expect(() => {
      checkDisks([{ ...disk, free: 16e9 }], 85);
    }).not.toThrow();
    expect(() => {
      checkDisks([{ ...disk, free: 60e9 }, disk], 85);
    }).toThrow('85.0% used, 15.0 GB of 100.0 GB free');
  },
);
