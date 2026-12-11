---
name: jeeves-punch-list
description: The instance's punch list of platform work - capability, fix or change requests for the assistant; add, tick, read items and milestones; punch-list runnables.
metadata: { 'openclaw': { 'requires': { 'env': ['JEEVES_SCRIPTS_DIR'] } } }
---

# Punch List

One Markdown file per day, `{punchList.dir}/YYYY-MM-DD.md` (the instance config's `punchList.dir`; the newest file is the live one), kept by `punch-list-refresh-status` and `punch-list-harvest`. Read [punch-list.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/punch-list.md) for [the sections and how entries move]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/punch-list.md#the-daily-file), milestones, the runnables and the config.

## Adding an item (any session, any channel)

1. Open today's file (if today's doesn't exist yet, the newest; the next run rolls it over).
2. Append to Backlog: `- [ ] **<Title>** — <why> · requested by <name> · <link to the message or file> · added <YYYY-MM-DD>`, or to Tasks for work already agreed. One line, no id.
3. Save it. If the file changed under you, re-read it and add again; never overwrite someone else's edit.

## Operator rules

- **Don't edit the `- Issues:`, `- Releases:` or `- Installed:` lines** of a milestone; the status checker rewrites them. Tick and untick checkboxes instead.
- **A hand-added item meets the harvest standard:** platform work only, one item per need, nothing already on the list, and a cited source ([the harvest task]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/punch-list.md#the-harvest-task)).
- **A milestone's slug is its GitHub milestone's title**, prefixed with the instance name (`<instance>-<topic>`). Add the `### <slug> — Title` block to TODO once the GitHub milestone exists.
