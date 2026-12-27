/**
 * The config lives outside the repo (#57): `jeeves-scripts.json` is only
 * the repo's pointer to it. So no shipped manifest prerequisite tells an
 * operator to put settings in `jeeves-scripts.json`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jobsDir = path.join(pkg, 'jobs');

/** Every shipped manifest's prerequisite, as `file:id`. */
const prerequisites = (): [string, string][] =>
  fs
    .readdirSync(jobsDir)
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) =>
      Object.entries(
        JSON.parse(fs.readFileSync(path.join(jobsDir, f), 'utf8')) as Record<
          string,
          { prerequisite?: string | null }
        >,
      ).flatMap(([id, j]): [string, string][] =>
        typeof j.prerequisite !== 'string'
          ? []
          : [[`${f}:${id}`, j.prerequisite]],
      ),
    );

describe('config wording after the config moved out of the repo', () => {
  it('no manifest prerequisite names jeeves-scripts.json as the config', () => {
    const all = prerequisites();
    expect(all.length).toBeGreaterThan(10);
    expect(
      all
        .filter(([, p]) => p.includes('jeeves-scripts.json'))
        .map(([id]) => id),
    ).toEqual([]);
  });
});
