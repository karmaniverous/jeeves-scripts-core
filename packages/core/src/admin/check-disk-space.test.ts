import { expect, it } from 'vitest';

import { checkDisks, disksOf } from './check-disk-space.js';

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

it(
  'fails on a disk that reports no size',
  {
    meta: {
      harm: 'silent-failure',
      catches:
        'The share of a disk of size 0 is not a number, so a disk that nobody measures passes every run.',
    },
  },
  () => {
    expect(() => {
      checkDisks([{ dir: '/base/content', size: 0, free: 0 }], 85);
    }).toThrow('reports no size');
  },
);

it(
  'looks at every disk, not only at the first',
  {
    meta: {
      harm: 'silent-failure',
      catches:
        'A separate disk for the state or scripts directory is left out, and fills up unnoticed.',
    },
  },
  () => {
    const devices: Record<string, number> = {
      content: 1,
      state: 1,
      scripts: 2,
    };
    const disks = disksOf(Object.keys(devices), (dir) => ({
      dir,
      device: devices[dir] ?? 0,
      size: 100,
      free: 50,
    }));
    expect(disks.map(({ dir }) => dir)).toEqual(['content', 'scripts']);
  },
);
