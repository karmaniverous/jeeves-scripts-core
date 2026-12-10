/**
 * Tests for the worker TASK: the date line, the paths and proposals it
 * names, and that the report format it asks for passes validation.
 */

import { describe, expect, it } from 'vitest';

import { HOIST_TARGETS, validateReport } from './report.js';
import { buildTask } from './task.js';

describe('buildTask', () => {
  const task = buildTask({
    indexFile: '/run/INDEX.md',
    runDir: '/run',
    reportFile: '/run/report.md',
    deliveredReport: '/out/2026-10-20.md',
    proposalIds: ['a-1', 'b-2'],
    now: new Date('2026-10-20T12:00:00Z'),
    timeZone: 'UTC',
  });

  it('starts with the date in the configured zone', () => {
    expect(task.startsWith('> **Today is Tuesday, 2026-10-20 (UTC).**')).toBe(
      true,
    );
  });

  it('names the snapshot, the report file, the delivered report and every proposal, and forbids posting', () => {
    for (const text of [
      '`/run/INDEX.md`',
      'Run directory: `/run`',
      'to `/run/report.md`',
      '`/out/2026-10-20.md`',
      'Pending proposals (2):',
      '- `a-1`\n- `b-2`',
      'never post to Slack',
      'description too long (over 160 chars; the index gives the char count)',
    ])
      expect(task).toContain(text);
  });

  it('prefers folding a create into an existing skill unless the report gives a clear reason', () => {
    for (const text of [
      'Apply **Prefer extending an existing skill** below.',
      '## Prefer extending an existing skill',
      '- **Every create:** check the whole inventory (the live skill catalog) for an existing skill that covers the same class of work',
      'If one exists and this instance owns it (`workshop` or `local`), the disposition is **Approve with modifications**, not Reject or decline (the content is kept), and the recommendation is to fold the draft into that skill, named, as a section or a `references/` file, instead of applying this create as a new skill',
      'When a Jeeves package owns that skill, the disposition is **Hoist** to its package instead. When another package owns it, there is no hoist target: follow the Origins rule above (a separately named Workshop skill that builds on it, or **Reject or decline**).',
      "or it corrects or extends a Jeeves package's skill or guide, so it belongs in that package",
      'instead of applying this create as a new skill; keep it a separate new skill only when the recommendation states the clear reason one is needed: its trigger phrases are distinct and its work does not overlap',
    ])
      expect(task).toContain(text);
  });

  it('flags an update that would push a skill over 10,000 chars toward references/ files', () => {
    for (const text of [
      "- **Every update** (and any create): if the draft's SKILL.md is over 10,000 chars (the index says so for each proposal)",
      'flag **skill too large** and recommend moving whole sections into `references/` files',
      'duplicate drafts, skill too large; or "none"',
    ])
      expect(task).toContain(text);
  });

  it('sends a hoist to the package whose change would make it wrong, a guide edit by default', () => {
    for (const text of [
      "A change to a Jeeves package's skill (`jeeves`, `jeeves-tools`, `jeeves-scripts-core`, or the `plugin` skills `jeeves-runner`, `jeeves-watcher`, `jeeves-server` and `jeeves-meta`) is a **Hoist** to that package.",
      "Any other package's skill (`openclaw-bundled`, or another vendor's `plugin` skill) has no hoist target: recommend keeping the change as a separate Workshop skill with its own name that builds on it",
      '## Hoisting',
      'Choose the target by asking which change would make the content wrong',
      '`jeeves general` when it needs only a shell, git and GitHub',
      '`jeeves-scripts-core guide`. This is the usual target, and usually it is only a guide edit',
      "`jeeves-scripts-core runnable` (script, guide and thin skill), and only when the draft's procedure already runs on this instance",
      '- **Decline here** when it can wait, and always when it only changes a package-owned skill',
      '**Hoist to:** <Hoist only: one of `jeeves general`, `jeeves openclaw`, `jeeves-scripts-core guide`, `jeeves-scripts-core runnable`, `jeeves-runner skill`, `jeeves-watcher skill`, `jeeves-server skill`, `jeeves-meta skill`, `jeeves-tools`, then the file, section or skill>',
      '**Meanwhile:** <Hoist only: Apply here | Decline here, then why>',
      "so write these three lines, and a Hoist's `Hoist to:` and `Meanwhile:` lines, as if they will be read verbatim in Slack.",
    ])
      expect(task).toContain(text);
  });

  it('explains every hoist target in its Hoisting section', () => {
    const hoisting = /## Hoisting\n([\s\S]*?)\n## /.exec(task)?.[1] ?? '';
    for (const target of HOIST_TARGETS)
      expect(hoisting).toContain(`\`${target}\``);
  });

  it('asks for a hoist format that validateReport accepts', () => {
    const template = /````markdown\n([\s\S]*?)````/.exec(task)?.[1] ?? '';
    const [head = '', section = ''] = template.split(/(?=### <proposal id>)/);
    const report =
      head +
      section
        .replace('<proposal id>', 'a-1')
        .replace(/<Approve as is \| [^>]*>/, 'Hoist')
        .replace('<one line, plain language>', 'Does a thing.')
        .replace('<one line, stands alone>', 'Hoist it.')
        .replace(/<Hoist only: one of [^>]*>/, 'jeeves openclaw: a new skill')
        .replace(/<Hoist only: Apply[^>]*>/, 'Apply here, needed now');
    expect(validateReport(report, ['a-1']).entries['a-1']?.hoist).toEqual({
      target: 'jeeves openclaw',
      detail: 'a new skill',
      meanwhile: 'Apply here',
      meanwhileNote: 'needed now',
    });
  });

  it('asks for a report format that validateReport accepts', () => {
    const template = /````markdown\n([\s\S]*?)````/.exec(task)?.[1] ?? '';
    const [head = '', section = ''] = template.split(/(?=### <proposal id>)/);
    const report =
      head +
      ['a-1', 'b-2']
        .map((id) =>
          section
            .replace('<proposal id>', id)
            .replace(
              /<Approve as is \| Approve with modifications \| Hoist \| Reject or decline \| Not reviewed>/,
              'Approve with modifications',
            )
            .replace('<one line, plain language>', 'Does a thing.')
            .replace('<one line, stands alone>', 'Apply it.'),
        )
        .join('\n');
    expect(validateReport(report, ['a-1', 'b-2']).counts).toEqual({
      'Approve as is': 0,
      'Approve with modifications': 2,
      Hoist: 0,
      'Reject or decline': 0,
      'Not reviewed': 0,
    });
  });
});
