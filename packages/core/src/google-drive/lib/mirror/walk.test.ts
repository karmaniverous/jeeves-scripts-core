import { describe, expect, it } from 'vitest';

import { FOLDER_MIME } from '../types.js';
import { walkTree } from './walk.js';

const item = (
  id: string,
  name: string,
  parent: string,
  mimeType = 'text/plain',
) => ({
  id,
  name,
  mimeType,
  parents: [parent],
  modifiedTime: 't' as string | undefined,
});

describe('walkTree', () => {
  it('refuses unsafe ids and names, files without modifiedTime, and skips shortcuts', () => {
    const items = [
      item('-bad', 'x.txt', 'R'),
      item('ok1', '..', 'R'),
      { ...item('ok2', 'n.txt', 'R'), modifiedTime: undefined },
      item('ok3', 'link', 'R', 'application/vnd.google-apps.shortcut'),
      item('ok4', 'keep.txt', 'R'),
      { id: 'orphan', name: 'o', mimeType: 'text/plain' },
    ];
    const r = walkTree({ listChildren: () => items }, 'R');
    expect(r.files.map((f) => f.path)).toEqual(['keep.txt']);
    expect(r.refused).toEqual([
      'unsafe Drive file "x.txt" (id "-bad")',
      'unsafe Drive file ".." (id "ok1")',
      'Drive file "n.txt" has no modifiedTime',
    ]);
  });

  it('holds both colliding siblings and leaves a colliding folder unwalked', () => {
    const listed: string[][] = [];
    const r = walkTree(
      {
        listChildren: (ids) => {
          listed.push(ids);
          return ids[0] === 'R'
            ? [
                item('D1', 'Docs', 'R', FOLDER_MIME),
                item('D2', 'docs', 'R', FOLDER_MIME),
                item('S', 'Sub', 'R', FOLDER_MIME),
              ]
            : [item('F', 'f.txt', 'S')];
        },
      },
      'R',
      'base',
      'P',
    );
    expect(listed).toEqual([['R'], ['S']]);
    expect(r.held).toEqual(['base/Docs', 'base/docs']);
    expect(r.folders).toEqual({
      R: { parent: 'P', path: 'base' },
      S: { parent: 'R', path: 'base/Sub' },
    });
    expect(r.files).toEqual([
      {
        id: 'F',
        mime: 'text/plain',
        modifiedTime: 't',
        path: 'base/Sub/f.txt',
      },
    ]);
  });
});
