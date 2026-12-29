import { describe, expect, it } from 'vitest';

import { samplePunchList } from '../punch-list.test-helper.js';
import { parsePunchList } from './parse.js';
import { renderPunchList } from './render.js';
import { PunchListParseError } from './types.js';

describe('parse/render', () => {
  it(
    'round-trips',
    {
      meta: {
        harm: 'data-loss',
        catches: 'Reading and saving the punch list drops part of an entry.',
      },
    },
    () => {
      expect(parsePunchList(renderPunchList(samplePunchList))).toEqual(
        samplePunchList,
      );
    },
  );

  it.each([
    ['no title', '## Tasks\n'],
    ['unknown section', '# Punch List — 2026-10-18\n\n## Ideas\n'],
    ['bad entry', '# Punch List — 2026-10-18\n\n## Tasks\n\nfree text\n'],
    [
      'wrong id prefix',
      '# Punch List — 2026-10-18\n\n## Tasks\n\n- [ ] x · `b-00000000`\n',
    ],
    [
      'integrated without date',
      '# Punch List — 2026-10-18\n\n## Integrated\n\n### acme-x — X\n',
    ],
  ])(
    'rejects %s',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A part of the punch list that cannot be read is dropped when the list is saved.',
      },
    },
    (_, text) => {
      expect(() => parsePunchList(text)).toThrow(PunchListParseError);
    },
  );
});
