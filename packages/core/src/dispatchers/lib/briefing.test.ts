import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  coreTaskTemplatePath,
  fillTaskTemplate,
} from '../../lib/task-template.js';
import { BRIEFING_TEMPLATES, briefingVars } from './briefing.js';

const read = (name: string): string =>
  fs.readFileSync(coreTaskTemplatePath(name), 'utf8');

const input = {
  org: 'Acme',
  principal: 'Ana',
  delegates: 'Bo (ops)',
  timeZone: 'America/Chicago',
  deliveryChannel: '#brief',
  briefingDir: '/c/brief',
  eodDir: '/c/eod',
  marketIntelDir: '/c/intel',
};
const vars = briefingVars(input);

/** A template filled as the dispatcher fills it (it adds `runMode`). */
const fill = (
  name: string,
  values: Readonly<Record<string, string>> = vars,
  runMode = 'scheduled',
): string => fillTaskTemplate(read(name), { runMode, ...values });

describe.each(Object.entries(BRIEFING_TEMPLATES))('%s template', (_, name) => {
  it(
    'fills completely from the briefing values',
    {
      meta: {
        harm: 'broken-upgrade',
        catches:
          'A shipped template names a value that nobody fills in, so the daily briefing fails after an update.',
      },
    },
    () => {
      const task = fill(name);
      expect(task).not.toMatch(/\{\{/);
      expect(task).toContain('Acme');
      expect(task).toContain('Ana');
      expect(task).toContain('#brief');
      expect(task).toContain('America/Chicago');
    },
  );
});
