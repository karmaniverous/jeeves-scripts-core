import { describe, expect, it } from 'vitest';

import { newTally, summaryLine } from './file-sync-tally.js';

const tally = () => {
  const t = newTally();
  t.rulesetsCreated = 2;
  t.files.created = 3;
  t.files.updated = 4;
  t.files.skipped = 5;
  t.files.protected = 1;
  return t;
};

describe('summaryLine', () => {
  it('labels a live run with what it did', () => {
    expect(summaryLine(tally(), true)).toBe(
      '[github-sync-files] done: rulesets created=2 failed=0 files created=3 updated=4 skipped=5 protected=1 failed=0',
    );
  });

  it('labels a dry run with what it would do; facts about the repos keep their names', () => {
    expect(summaryLine(tally(), false)).toBe(
      '[github-sync-files] done: rulesets would-created=2 failed=0 files would-created=3 would-updated=4 skipped=5 protected=1 failed=0',
    );
  });
});
