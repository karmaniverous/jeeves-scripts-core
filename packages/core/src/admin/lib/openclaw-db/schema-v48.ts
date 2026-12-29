/**
 * @module openclaw-db/schema-v48
 *
 * OpenClaw agent-DB schema 48 (OpenClaw 2026.12.23). Of the tables that
 * token metrics reads, schemas 43 to 48 change one: `session_nodes` gets
 * `archive_undo_marker`, which isn't read here. What is new beside them
 * (trajectory archives, marks for the clean-up of archived transcripts)
 * isn't read either, and archives keep their format. So schema 48 reuses the
 * schema-42 reader. Two things did change in OpenClaw itself:
 *
 * - The calls that summarize a long chat are recorded, as events of a kind of
 *   their own (`usage-parser.ts`).
 * - With `session.maintenance.coldStorage.detachArchivedAfterDays`, which is
 *   unset by default, an archived chat leaves the database after that time.
 *   This reader doesn't find it any more.
 */

import { schemaV42 } from './schema-v42.js';
import type { OpenClawDbSchema } from './types.js';

/** The schema-48 reader: schema 42's, under version 48. */
export const schemaV48: OpenClawDbSchema = { ...schemaV42, version: 48 };
