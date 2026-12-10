---
name: jeeves-standing-meetings
description: Standing meeting automation - post-meeting notes and next-day agenda dispatcher jobs for a recurring standup, sync or review.
metadata: { 'openclaw': { 'requires': { 'env': ['JEEVES_SCRIPTS_DIR'] } } }
---

# Standing Meetings

Two task-file dispatcher jobs for a recurring meeting between known participants: a **notes** job that writes structured notes once the meeting's transcript is in, and an **agenda** job that writes the next agenda early on meeting days. Read [Standing meetings]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/dispatchers.md#standing-meetings) for how the jobs behave and [Setting up a standing meeting]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/dispatchers.md#setting-up-a-standing-meeting) to add one; transcripts come from the meetings pipeline ([meetings.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/meetings.md)).

## Operator rules

- **Workers have no `message` tool.** The job script reads, posts, pins and edits for the worker; a TASK file never tells the worker to use it.
- **A job that DMs someone is a dispatcher too,** registered by the instance plugin with a manifest. Never a hand-made inline `session` job in the runner: it has no Slack access.
- **A participant's override in the channel** ("that 2pm call was our standup") beats detection.
- **Standing orders are append-only** memory beside the notes and agendas; record each participant's time zone there.
- **Time zones:** give times in every participant's zone, and use the dispatcher's date in the meeting's zone (see `jeeves-dates`).
