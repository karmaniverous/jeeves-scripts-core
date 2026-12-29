import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { renderPunchList } from './model/render.js';
import { emptyPunchList } from './model/types.js';
import { dayFile, latestBefore, updateToday } from './store.js';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'punch-list-'));

const withTask = (date: string, checked: boolean): string =>
  renderPunchList({
    ...emptyPunchList(date),
    tasks: [{ id: 't-00000001', checked, text: '**A** — added 2026-10-01' }],
  });

describe('store', () => {
  it(
    'retries when the file changes between read and write',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A change somebody makes to the punch list at the same moment is overwritten.',
      },
    },
    () => {
      const dir = tmp();
      const opts = {
        dir,
        today: '2026-10-18',
        retentionDays: 30,
        lockFile: join(dir, '.lock'),
      };
      writeFileSync(dayFile(dir, '2026-10-18'), withTask('2026-10-18', false));
      let calls = 0;
      const res = updateToday(opts, (list) => {
        calls++;
        expect(existsSync(opts.lockFile)).toBe(true);
        if (calls === 1)
          writeFileSync(
            dayFile(dir, '2026-10-18'),
            withTask('2026-10-18', true),
          );
        return {
          list: {
            ...list,
            backlog: [{ id: 'b-00000002', checked: false, text: 'B' }],
          },
          result: calls,
        };
      });
      expect(res.result).toBe(2);
      expect(res.list.tasks[0]?.checked).toBe(true);
    },
  );

  it(
    'finds the latest earlier day',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A new day starts from an old list, and the changes since then are gone.',
      },
    },
    () => {
      const dir = tmp();
      for (const day of ['2026-10-16', '2026-10-17', '2026-10-18'])
        writeFileSync(dayFile(dir, day), withTask(day, false));
      expect(latestBefore(dir, '2026-10-18')).toBe(dayFile(dir, '2026-10-17'));
    },
  );
});
