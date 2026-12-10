/**
 * @module admin/skill-review/checks
 *
 * The mechanical checks the script runs on each pending proposal before
 * the worker sees it, so the worker confirms facts instead of hunting for
 * them: description length (over {@link DESCRIPTION_MAX_CHARS}), draft
 * size (over {@link SKILL_MAX_CHARS}), support files
 * that use `child_process` (the Workshop scanner quarantines them), other
 * pending drafts for the same skill, the live skill an update targets
 * and whether it changed after the draft was made (a revert risk), and
 * same-named skills elsewhere in the inventory. Pure.
 */

import { parseSkillFrontmatter } from './frontmatter.js';
import type { InventorySkill } from './inventory.js';
import { type PendingProposal, PROPOSAL_FILE } from './proposals.js';
import { pathKey } from './skill-fs.js';

/**
 * The longest skill description, in chars (UTF-16 code units, as the
 * catalog budget counts them). A Jeeves convention that keeps the skills
 * catalog small, not an OpenClaw limit.
 */
export const DESCRIPTION_MAX_CHARS = 160;

/**
 * The largest SKILL.md, in chars (UTF-16 code units), before whole
 * sections should move into `references/` files. A Jeeves convention that
 * keeps each skill quick to load, not an OpenClaw limit.
 */
export const SKILL_MAX_CHARS = 10_000;

/** The checks' findings for one proposal. */
export interface ProposalChecks {
  /** The draft's frontmatter description (else the listed one). */
  draftDescription: string;
  /** Its length in chars (UTF-16 code units). */
  draftDescriptionChars: number;
  /** Whether it exceeds {@link DESCRIPTION_MAX_CHARS}. */
  descriptionTooLong: boolean;
  /** The draft SKILL.md's length in chars, when its text was read. */
  draftChars?: number;
  /** Whether the draft SKILL.md exceeds {@link SKILL_MAX_CHARS}. */
  skillTooLarge: boolean;
  /** Support files that mention `child_process`. */
  childProcessFiles: string[];
  /** Other pending proposals for the same skill. */
  duplicateDrafts: string[];
  /** The live SKILL.md the draft targets, when it exists. */
  liveSkillFile?: string;
  /** The live skill's description. */
  liveDescription?: string;
  /** The live skill changed after the draft was created. */
  liveChangedAfterDraft: boolean;
  /** Same-named skills elsewhere (`origin: file`). */
  sameNameElsewhere: string[];
  /** Artifacts whose text could not be read. */
  missingArtifacts: string[];
}

const skillKeyOf = (p: PendingProposal): string => p.skillKey ?? p.skillName;

/**
 * Run the checks for one proposal.
 *
 * @param proposal - The proposal.
 * @param all - Every pending proposal (for duplicates).
 * @param inventory - The skill inventory.
 * @returns The findings.
 */
export function checkProposal(
  proposal: PendingProposal,
  all: readonly PendingProposal[],
  inventory: readonly InventorySkill[],
): ProposalChecks {
  const draft = proposal.artifacts.find((a) => a.path === PROPOSAL_FILE);
  const draftDescription =
    parseSkillFrontmatter(draft?.content ?? '').description ??
    proposal.description;
  const draftDescriptionChars = draftDescription.length;
  const draftChars = draft?.content?.length;
  const target = proposal.targetSkillFile;
  // The exact path first; a case-folded match only where paths fold
  // (Windows), never over an exact one.
  const live =
    target === undefined
      ? undefined
      : (inventory.find((s) => s.file === target) ??
        inventory.find((s) => pathKey(s.file) === pathKey(target)));
  const created = Date.parse(proposal.createdAt);
  return {
    draftDescription,
    draftDescriptionChars,
    descriptionTooLong: draftDescriptionChars > DESCRIPTION_MAX_CHARS,
    ...(draftChars === undefined ? {} : { draftChars }),
    skillTooLarge: (draftChars ?? 0) > SKILL_MAX_CHARS,
    childProcessFiles: proposal.artifacts
      .filter((a) => a.path !== PROPOSAL_FILE)
      .filter((a) => a.content?.includes('child_process'))
      .map((a) => a.path),
    duplicateDrafts: all
      .filter((p) => p.id !== proposal.id)
      .filter((p) => skillKeyOf(p) === skillKeyOf(proposal))
      .map((p) => p.id),
    ...(live
      ? { liveSkillFile: live.file, liveDescription: live.description }
      : {}),
    // An unparseable createdAt is NaN, which no mtime exceeds.
    liveChangedAfterDraft:
      live?.mtimeMs !== undefined && live.mtimeMs > created,
    sameNameElsewhere: inventory
      .filter((s) => s.name === proposal.skillName && s !== live)
      .map((s) => `${s.origin}: ${s.file}`),
    missingArtifacts: proposal.artifacts
      .filter((a) => a.source === 'missing')
      .map((a) => a.path),
  };
}

/**
 * How the Apply-here warning names an owner whose origin label is not a
 * package name. A `plugin` skill is read from OpenClaw's `plugin-skills`
 * folder, which doesn't record the plugin's package.
 */
const OWNER_LABELS: Partial<Record<InventorySkill['origin'], string>> = {
  'openclaw-bundled': 'OpenClaw',
  plugin: 'an OpenClaw plugin',
};

/**
 * For each proposal whose skill name a package also ships (any inventory
 * origin but `workshop` and `local`), the package that ships it (one of
 * them, when several do): its origin, read as a name ({@link OWNER_LABELS}).
 * Applying a Workshop
 * skill of that name would hide the packaged one, which ranks below
 * Workshop skills.
 *
 * @param proposals - The pending proposals.
 * @param inventory - The skill inventory.
 * @returns Proposal id to the shipping package.
 */
export function packagedOrigins(
  proposals: readonly PendingProposal[],
  inventory: readonly InventorySkill[],
): Map<string, string> {
  const shipped = new Map<string, string>();
  for (const s of inventory)
    if (s.origin !== 'workshop' && s.origin !== 'local')
      shipped.set(s.name, OWNER_LABELS[s.origin] ?? s.origin);
  const owners = new Map<string, string>();
  for (const p of proposals) {
    const origin = shipped.get(p.skillName);
    if (origin !== undefined) owners.set(p.id, origin);
  }
  return owners;
}
