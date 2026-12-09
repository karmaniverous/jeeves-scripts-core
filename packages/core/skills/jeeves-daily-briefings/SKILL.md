---
name: jeeves-daily-briefings
description: Recurring daily briefings to Slack - intelligence report, action items, end-of-day follow-up, market intel, stakeholder digest; set up or run on demand.
metadata: { 'openclaw': { 'requires': { 'env': ['JEEVES_SCRIPTS_DIR'] } } }
---

# Daily Briefings

A daily briefing is a task-file dispatcher job: the job script gives an LLM worker a TASK plus Slack context, the worker writes a dated Markdown report into the content tree, and the job script posts the worker's summary. Core ships the executive family's TASK templates (morning briefing, end-of-day follow-up, market intel). Read [Daily briefings]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/dispatchers.md#daily-briefings) for the reports, the shared rules, the summary's shape and an example, and [Setting up a briefing]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/dispatchers.md#setting-up-a-briefing) to add one.

## Operator rules

- **Workers have no `message` tool.** The job script reads and posts Slack; a TASK never tells the worker to use it.
- **Status or error notes go to the operator only,** never to a stakeholder's channel.
- **Standing orders are append-only:** feedback becomes a new dated entry in the report's `standing-orders.md`, never an edit. **Cleared Items** never resurface.
- **Customise a report only by copying its template** to the task-file path; never edit core's copy.
- **Use the dispatcher's date** in the principal's zone; never guess today's date.
- **On demand:** `run <id>` when the principal asks.

Briefings read email and calendars from the pipeline archives (watcher search), not Google directly; see `jeeves-email` and `jeeves-calendar`.
