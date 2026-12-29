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

## Tests

How this repository decides which tests to have. The [guide](https://github.com/karmaniverous/repo-tools/blob/main/guides/tests.md) has examples.

- A bug that another part of `npm run verify` catches needs no test. Where a stricter type or a schema could catch a whole kind of bug, make it instead of tests; where a lint rule could, propose the rule.
- Give the reason for every test: the harm it prevents, one of those under a "Harms" heading in this file, and the bug it catches, in one concrete sentence. If `eslint.config.ts` sets `justifyTests`, they go in the test's `meta`, or in that of a `describe` around it, as `harm` and `catches`. Otherwise they go in the pull request.
- If no harm fits and it is unclear whether we would mind the bug, look under "Harms we accept" in this file, then ask a person. Write the answer down in this file, outside this block, so that nobody is asked again. A yes goes under `## Harms`, in the form used below, with the bug that prompted it. A no goes under `## Harms we accept`.
- Add a harm, or a lint rule in `eslint.config.ts`, only after a person's yes, and list it separately in the pull request. A comment beside the rule says what happened that made it necessary.
- When several repositories have added the same harm or rule, propose moving it into `repo-tools`, for a person to approve as well. Propose removing one that hasn't earned its place.

### Harms

What goes wrong for someone if the bug ships:

- `access`: someone gets at what they shouldn't.
- `broken-upgrade`: a working installation stops working after an update.
- `data-loss`: data is lost, overwritten or damaged.
- `money`: something costs money that it shouldn't.
- `outage`: a running system stops working, for a reason other than an update.
- `secrets`: a password, key or token gets out.
- `silent-failure`: something doesn't work, and nothing says so.
- `unwanted-run`: something runs twice, or runs when it was switched off, such as a mail that goes out again. If all the extra run does is cost money, it is `money`.

<!-- repo-tools: managed block end -->
