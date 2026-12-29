import { describe, expect, it } from 'vitest';

import { SyncEntrySchema } from './config.js';
import { fakeDrive, file } from './fake-drive.test-helper.js';
import { prepare } from './prepare.js';
import type { DriveFile, SnapshotFile } from './types.js';

const at = (f: DriveFile, folders: string[] = []): SnapshotFile => ({
  file: f,
  root: { kind: 'identity', label: 'o@example.com' },
  ancestors: folders.map((name) => ({ id: `id-${name}`, name })),
  pathResolved: true,
  shareIds: ['s'],
});

describe('prepare (§3, §5, §8)', () => {
  const snapshot = {
    shares: [],
    errors: [],
    files: [
      at(file({ id: 'keep', name: 'a.txt', md5Checksum: 'k' }), ['docs']),
      at(file({ id: 'lock', name: 'x.lock' }), ['docs']),
      at(
        file({
          id: 'big',
          name: 'big.pdf',
          mimeType: 'application/pdf',
          size: '999999999',
        }),
      ),
      at(file({ id: 'img', name: 'p.png', mimeType: 'image/png' })),
      at(
        file({
          id: 'gdoc',
          name: 'G/D',
          mimeType: 'application/vnd.google-apps.document',
          size: '1024',
        }),
      ),
    ],
  };

  it(
    'excludes by sanitized Drive path, classifies, and applies pre-download skips',
    {
      meta: {
        harm: 'access',
        catches: 'A Drive folder that the config excludes is mirrored anyway.',
      },
    },
    () => {
      const cfg = SyncEntrySchema.parse({
        account: 'a@example.com',
        exclude: ['**/*.lock'],
      });
      const out = prepare(
        snapshot,
        new Map(),
        fakeDrive({}),
        cfg,
        '/c/google-drive',
      );
      expect(out.excluded).toBe(1);
      const byId = new Map(out.items.map((i) => [i.id, i]));
      expect(byId.has('lock')).toBe(false);
      expect(byId.get('keep')).toMatchObject({
        preSkip: null,
        probeKey: 'md5:k',
      });
      expect(byId.get('keep')?.desiredPath).toMatch(
        /^o@example\.com\/docs - [a-z2-7]{8}\/a - [a-z2-7]{8}\.txt$/,
      );
      expect(byId.get('big')).toMatchObject({
        preSkip: 'oversize',
        desiredPath: null,
      });
      expect(byId.get('img')).toMatchObject({
        preSkip: 'non-convertible',
        kind: null,
      });
      // Google-native `size` is a placeholder and never triggers oversize.
      expect(byId.get('gdoc')).toMatchObject({ preSkip: null, kind: 'gdoc' });
    },
  );
});
