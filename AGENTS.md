# AGENTS.md: jeeves-scripts-core

Read this before changing anything in this repository.

## Instance-agnostic additions (mandatory)

This package is public and shared by every Jeeves instance. Every addition must be generic: useful to any instance, and free of anything that identifies a particular one.

Before you add or change code, docs, skills, tests, fixtures or job manifests here, confirm for each addition that:

1. **Every instance would want it.** If only one instance needs it, it belongs in that instance's own repo (a local job, plugin or script), not here.
2. **It names no instance.** No instance, client, tenant, company, person or host names. No real Slack, Notion, Google Drive or other ids. No instance drive letters or paths. No one-off migration for a single host.
3. **Examples are neutral.** Use placeholders such as Jane Doe, `example.com`, `acme`, `/base`, `D:/` and ids that say what they are (`C000EXAMPLE1`).
4. **Instance values come from config.** Anything that differs between instances is read from `jeeves-scripts.json` or from the owning component's config, never hard-coded.

If you can't confirm all four, stop and ask the owner before writing it.

State the confirmation in the PR description (the PR template has the checkbox). A PR without it is not ready for review.

## Other rules

- Every skill in `packages/core/skills/` is named `jeeves-*`, in its folder name and its frontmatter `name` (`test/skills.test.ts` enforces it). A domain, guide or runnable keeps its own name (`punch-list` the domain, `jeeves-punch-list` the skill).
- Never disable lint or type checks (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`). Fix the code.
- `npm run verify` needs `git` and `rsync` on `PATH`. CI also runs `npm run test:init`: run it too after changing `init`, the template, the presets or what core packs.
- Releases use `release-it` through `repo-tools`' shared config. Don't change the release machinery without the owner's approval.

<!-- repo-tools: managed block start (do not edit) -->

## Shared gates

`npm run verify` is the one definition of green: run it before every push. It checks the synced files, formatting, lint, types and unused code, then tests and builds, and in a repository with workspaces runs each package's own `verify`. The scripts in `package.json` show exactly what it runs. Add this repository's own gates in `verify:repo`.

Every gate passes with zero errors and zero warnings. Never weaken a gate to pass it: fix the code. CI runs the commands that the repository's CI workflow lists.

Synced files are written by `npm run sync`. Edit only the lines outside a managed block; change shared content in `repo-tools` itself.

<!-- repo-tools: managed block end -->
