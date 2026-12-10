/**
 * @module admin/skill-review/task
 *
 * The worker's TASK, built at runtime: read the snapshot, judge every
 * pending proposal against the whole inventory, write the report to the
 * run directory in the exact format {@link validateReport} checks, and
 * stop. The worker only reports: it never posts to Slack (the script
 * builds the Slack summary itself from the validated report; see
 * `skill-review/slack-post`).
 */

import { withDateContext } from '../../lib/dates.js';
import { DESCRIPTION_MAX_CHARS, SKILL_MAX_CHARS } from './checks.js';
import {
  DISPOSITION_LABELS,
  HOIST_TARGETS,
  MEANWHILE_ACTIONS,
} from './report.js';

/** What the TASK names. */
export interface TaskInput {
  /** Snapshot `INDEX.md`. */
  indexFile: string;
  /** The run directory. */
  runDir: string;
  /** Where the worker writes its report. */
  reportFile: string;
  /** Where the script will deliver the report (named in the summary). */
  deliveredReport: string;
  /** Pending proposal ids, in review order. */
  proposalIds: readonly string[];
  /** The run's instant. */
  now: Date;
  /** IANA zone for the date line. */
  timeZone: string;
}

/**
 * Build the TASK.
 *
 * @param input - Paths, proposals, date.
 * @returns The TASK text (before core appends the Slack contract).
 */
export function buildTask(input: TaskInput): string {
  const ids = input.proposalIds.map((id) => `- \`${id}\``).join('\n');
  const dispositions = DISPOSITION_LABELS.join(' | ');
  const targets = HOIST_TARGETS.map((x) => `\`${x}\``).join(', ');
  const meanwhile = MEANWHILE_ACTIONS.join(' | ');
  const maxChars = String(DESCRIPTION_MAX_CHARS);
  const skillMaxChars = SKILL_MAX_CHARS.toLocaleString('en-US');
  const task = `# Daily Skill Workshop proposal review

You review the pending Skill Workshop proposals and report. **You only report.** Never call the \`skill_workshop\` tool, never apply, reject, revise or quarantine a proposal, never post to Slack, and never create, edit or delete any file except the one report file named below.

## Inputs

- Snapshot index: \`${input.indexFile}\`. Read it first: every pending proposal with the script's mechanical checks, and the full skill inventory (name, origin, size, description, snapshot file).
- Run directory: \`${input.runDir}\`. \`proposals/<id>/\` holds each draft (\`PROPOSAL.md\`, support files) and \`LIVE-SKILL.md\` (the live skill an update targets). \`inventory/<origin>/<name>.md\` holds every live skill's SKILL.md.

Origins: \`workshop\` = this instance's own Workshop skills; \`jeeves\`, \`jeeves-tools\`, \`jeeves-scripts-core\` = skills shipped by those packages (shared by every instance); \`openclaw-bundled\` = shipped with OpenClaw; \`plugin\` = installed by an OpenClaw plugin; \`local\` = hand-installed on this host. A package-owned skill (anything but \`workshop\` and \`local\`) is never changed through a Workshop draft. A change to a Jeeves package's skill (\`jeeves\`, \`jeeves-tools\`, \`jeeves-scripts-core\`, or the \`plugin\` skills \`jeeves-runner\`, \`jeeves-watcher\`, \`jeeves-server\` and \`jeeves-meta\`) is a **Hoist** to that package. Any other package's skill (\`openclaw-bundled\`, or another vendor's \`plugin\` skill) has no hoist target: recommend keeping the change as a separate Workshop skill with its own name that builds on it (**Approve with modifications**; a Workshop skill of the same name would hide it), or **Reject or decline** it as the wrong home.

Pending proposals (${String(input.proposalIds.length)}):

${ids}

## For each proposal

1. Read the draft, its support files and, for an update, \`LIVE-SKILL.md\`. Read every inventory skill whose name, description or subject overlaps it. Apply **Prefer extending an existing skill** below.
2. Write a one-line **short description** of what the proposal does (plain language, no jargon — this goes straight to Slack).
3. Decide a **disposition**, exactly one of: ${dispositions}.
   - **Approve as is**: apply it unchanged. Its content belongs on this instance only.
   - **Approve with modifications**: apply it, but say exactly what to change in the recommendation. Its content belongs on this instance only.
   - **Hoist**: its content is instance-independent, or it corrects or extends a Jeeves package's skill or guide, so it belongs in that package (**Hoisting** below). Add the \`**Hoist to:**\` and \`**Meanwhile:**\` lines, and say in the recommendation exactly what to write where and what to generalize (host paths, ids, people, instance names).
   - **Reject or decline**: say why in the recommendation: duplicate (of what), one-off record (belongs in memory or files), superseded (by what), wrong home (where it belongs), or another concrete reason.
   - **Not reviewed**: you ran out of room to judge it this run; say so in the recommendation.
4. Write a one-line **recommendation**: exactly what the operator should do next. This is the line that goes to Slack next to the short description, so make it stand on its own.
5. Note any **flags**, when true: revert risk (the draft would revert content or the description that is newer in the live skill — the index says whether the live skill changed after the draft was created), description too long (over ${maxChars} chars; the index gives the char count), \`child_process\` (a support script uses it; the Workshop scanner quarantines it), duplicate drafts (several pending drafts for the same skill; recommend which to keep or how to consolidate), skill too large (below).

## Prefer extending an existing skill

- **Every create:** check the whole inventory (the live skill catalog) for an existing skill that covers the same class of work, judged by subject and description, not just name. If one exists and this instance owns it (\`workshop\` or \`local\`), the disposition is **Approve with modifications**, not Reject or decline (the content is kept), and the recommendation is to fold the draft into that skill, named, as a section or a \`references/\` file, instead of applying this create as a new skill; keep it a separate new skill only when the recommendation states the clear reason one is needed: its trigger phrases are distinct and its work does not overlap the existing skill's. When a Jeeves package owns that skill, the disposition is **Hoist** to its package instead. When another package owns it, there is no hoist target: follow the Origins rule above (a separately named Workshop skill that builds on it, or **Reject or decline**).
- **Every update** (and any create): if the draft's SKILL.md is over ${skillMaxChars} chars (the index says so for each proposal), flag **skill too large** and recommend moving whole sections into \`references/\` files the skill links to.

## Hoisting

Choose the target by asking which change would make the content wrong:

- **A practice** (how to code, design, review or operate, tied to no package's interface): \`jeeves general\` when it needs only a shell, git and GitHub (it also ships in the Claude plugin), else \`jeeves openclaw\` (it needs an OpenClaw host: gateway, Workshop, sessions, workspace files).
- **How a jeeves-scripts-core runnable behaves, or a procedure for one** (setup steps, pitfalls, config, credentials): \`jeeves-scripts-core guide\`. This is the usual target, and usually it is only a guide edit: core's skills stay thin (when to use, operator rules and pointers; behaviour lives in \`guides/\`), so a skill line is added only for a new operator rule or trigger.
- **A new capability that runs as code**: \`jeeves-scripts-core runnable\` (script, guide and thin skill), and only when the draft's procedure already runs on this instance: core takes features proven on an instance. Otherwise approve it here and hoist it later.
- **A component plugin's tools**: that plugin's skill (\`jeeves-runner skill\`, \`jeeves-watcher skill\`, \`jeeves-server skill\`, \`jeeves-meta skill\`).
- **Fleet operations** (creating, deploying or destroying managed instances): \`jeeves-tools\`.

On the \`Hoist to:\` line, put the file, section or skill after the target, e.g. \`jeeves-scripts-core guide: email.md, Adding a mailbox\`.

\`Meanwhile:\` is what this instance does until the package releases the hoist:

- **Apply here** when the instance needs it now. A Workshop copy outranks the packaged skill, so the recommendation ends by saying to retire the Workshop copy once the package ships it.
- **Decline here** when it can wait, and always when it only changes a package-owned skill: a Workshop copy of that skill would hide the package's.

## Report

Write the whole report, in Markdown, to \`${input.reportFile}\` (overwrite it if it exists). Use exactly this structure:

\`\`\`\`markdown
# Skill Workshop review

## Summary

<one short paragraph: counts per disposition and anything urgent>

## Proposals

### <proposal id>

**Skill:** <skill name> (<create | update>)

**Disposition:** <${dispositions}>

**Short description:** <one line, plain language>

**Recommendation:** <one line, stands alone>

**Hoist to:** <Hoist only: one of ${targets}, then the file, section or skill>

**Meanwhile:** <Hoist only: ${meanwhile}, then why>

**Flags:** <revert risk, description too long, child_process, duplicate drafts, skill too large; or "none">
\`\`\`\`

One \`### <proposal id>\` section per proposal above, headed with the exact id, each with \`**Disposition:**\`, \`**Short description:**\` and \`**Recommendation:**\` lines, and for a Hoist also \`**Hoist to:**\` and \`**Meanwhile:**\` (leave both out for any other disposition). The job fails if a section or any required line is missing. The report is delivered to \`${input.deliveredReport}\`; the script posts the Slack summary from it, so write these three lines, and a Hoist's \`Hoist to:\` and \`Meanwhile:\` lines, as if they will be read verbatim in Slack.`;
  return withDateContext(task, input.now, input.timeZone);
}
