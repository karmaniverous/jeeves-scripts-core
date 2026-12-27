/**
 * Tests for the daily-briefing family (#33): the core templates fill with
 * the briefing values, share the briefing rules and never post themselves,
 * and the Slack summary shape is job-script config.
 */

import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  coreTaskTemplatePath,
  fillTaskTemplate,
} from '../../lib/task-template.js';
import { slackPostTargetSchema } from '../../lib/worker-slack/worker-slack-config.js';
import {
  BRIEFING_NOT_ENABLED,
  BRIEFING_TEMPLATES,
  briefingSummaryPurpose,
  briefingVars,
} from './briefing.js';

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

const RULES = '{{> daily-briefings/briefing-rules.md}}';

/** A template filled as the dispatcher fills it (it adds `runMode`). */
const fill = (
  name: string,
  values: Readonly<Record<string, string>> = vars,
  runMode = 'scheduled',
): string => fillTaskTemplate(read(name), { runMode, ...values });

const withoutCompanions = briefingVars({
  org: 'Acme',
  principal: 'Ana',
  delegates: 'none',
  timeZone: 'UTC',
  deliveryChannel: '#b',
  briefingDir: '/c/b',
});

describe('briefingVars', () => {
  it('leaves unset companion directories out, and the morning briefing reads them as not enabled', () => {
    expect(withoutCompanions).toEqual({
      org: 'Acme',
      principal: 'Ana',
      delegates: 'none',
      timeZone: 'UTC',
      deliveryChannel: '#b',
      briefingDir: '/c/b',
      eodSource: BRIEFING_NOT_ENABLED,
      marketIntelSource: BRIEFING_NOT_ENABLED,
    });
    expect(BRIEFING_NOT_ENABLED).toBe('not enabled');
  });

  it('keeps configured companion directories and reads them as such', () => {
    expect(vars).toMatchObject({
      eodDir: '/c/eod',
      eodSource: '/c/eod',
      marketIntelDir: '/c/intel',
      marketIntelSource: '/c/intel',
    });
  });

  it.each(['briefingDir', 'eodDir', 'marketIntelDir'])(
    'requires %s to be absolute',
    (key) => {
      expect(() => briefingVars({ ...input, [key]: 'rel/dir' })).toThrow(
        `${key} must be an absolute path`,
      );
    },
  );

  it('rejects an unknown time zone and an empty value, naming both', () => {
    expect(() =>
      briefingVars({ ...input, timeZone: 'Mars/Base', org: ' ' }),
    ).toThrow(
      /^Invalid briefing values: [\s\S]*org[\s\S]*timeZone must be an IANA time zone/,
    );
  });
});

describe.each(Object.entries(BRIEFING_TEMPLATES))('%s template', (_, name) => {
  it('fills completely from the briefing values', () => {
    const task = fill(name);
    expect(task).not.toMatch(/\{\{/);
    expect(task).toContain('Acme');
    expect(task).toContain('Ana');
    expect(task).toContain('#brief');
    expect(task).toContain('America/Chicago');
  });

  it('never tells the worker to post, and sends status to the operator only', () => {
    const text = read(name);
    expect(text).toContain('you never post anything yourself');
    expect(text).toContain('go to the operator only');
    expect(text).not.toMatch(/message tool/i);
  });
});

describe('the briefing rules', () => {
  it.each([BRIEFING_TEMPLATES.morning, BRIEFING_TEMPLATES.eod])(
    '%s names the delegates',
    (name) => {
      expect(fill(name)).toContain('Bo (ops)');
    },
  );

  it('are shared by the morning briefing and the end-of-day list, not market intel', () => {
    expect(read(BRIEFING_TEMPLATES.morning)).toContain(RULES);
    expect(read(BRIEFING_TEMPLATES.eod)).toContain(RULES);
    expect(read(BRIEFING_TEMPLATES.marketIntel)).not.toContain(RULES);
  });
});

describe('the morning briefing', () => {
  it('reads the companion reports from their directories', () => {
    const task = fill(BRIEFING_TEMPLATES.morning);
    expect(task).toMatch(/end-of-day[^\n]*`\/c\/eod`/);
    expect(task).toMatch(/market intel[^\n]*`\/c\/intel`/);
  });

  it('says without companions that they are not enabled, in reading context only', () => {
    const task = fill(BRIEFING_TEMPLATES.morning, withoutCompanions);
    expect(task).toContain(`\`${BRIEFING_NOT_ENABLED}\``);
    expect(task).not.toContain('not enabled/');
  });

  it.each([BRIEFING_TEMPLATES.morning, BRIEFING_TEMPLATES.eod])(
    '%s tells the worker how it was started, so its on-demand rule applies',
    (name) => {
      expect(fill(name, vars, 'run-mode-value')).toContain('run-mode-value');
      expect(() => fillTaskTemplate(read(name), vars)).toThrow(
        'task template needs a value for {{runMode}}',
      );
    },
  );
});

describe('the end-of-day list and market intel', () => {
  it('write their own dated files, as the morning briefing does', () => {
    expect(fill(BRIEFING_TEMPLATES.morning)).toContain(
      '`/c/brief/YYYY-MM-DD-daily-briefing.md`',
    );
    expect(fill(BRIEFING_TEMPLATES.eod)).toContain(
      '`/c/eod/YYYY-MM-DD-eod-follow-up.md`',
    );
    expect(fill(BRIEFING_TEMPLATES.marketIntel)).toContain(
      '`/c/intel/YYYY-MM-DD-market-intel.md`',
    );
  });

  it.each([
    [BRIEFING_TEMPLATES.eod, 'eodDir'],
    [BRIEFING_TEMPLATES.marketIntel, 'marketIntelDir'],
  ])(
    '%s fails the run without its own directory, never writing to a made-up path',
    (name, key) => {
      expect(() => fill(name, withoutCompanions)).toThrow(
        `task template needs a value for {{${key}}}`,
      );
    },
  );

  it('market intel validates every URL and keeps internal items out', () => {
    const text = read(BRIEFING_TEMPLATES.marketIntel);
    expect(text).toContain('Validate every external URL before you cite it');
    expect(text).toContain('never include internal action items');
  });
});

describe('the standing-orders seed and the .meta steer', () => {
  it.each(['standing-orders.seed.md', 'meta-steer.md'])(
    'ships %s, which the dispatchers guide links to',
    (file) => {
      expect(
        fs.existsSync(coreTaskTemplatePath(`daily-briefings/${file}`)),
      ).toBe(true);
    },
  );
});

describe('briefingSummaryPurpose', () => {
  it('names the post by its emoji and title, with default bullets', () => {
    const purpose = briefingSummaryPurpose({
      emoji: '📋',
      title: 'Acme CEO Daily Briefing',
    });
    expect(purpose).toContain('📋 *Acme CEO Daily Briefing');
    expect(purpose).toContain('BLUF bullets');
  });

  it('posts a summary with a link, never the full document', () => {
    const purpose = briefingSummaryPurpose({ emoji: '📋', title: 'Acme' });
    expect(purpose).toContain('never the full document');
    expect(purpose).toContain('jeeves-server link');
  });

  it('takes other bullets and is a valid post purpose', () => {
    const purpose = briefingSummaryPurpose({
      emoji: '🌐',
      title: 'Acme Market Intel',
      bullets: '3-4 highlights',
    });
    expect(purpose).toContain('3-4 highlights');
    expect(
      slackPostTargetSchema.parse({ target: 'C000EXAMPLE1', purpose }).purpose,
    ).toBe(purpose);
  });
});
