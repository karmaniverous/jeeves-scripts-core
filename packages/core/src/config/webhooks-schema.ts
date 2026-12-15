/**
 * @module config/webhooks-schema
 *
 * Zod schema for the top-level `webhooks` block (#69): how the Jira and
 * Linear webhook drains keep payloads no route matches. Every field is
 * optional; `webhooks()` (`config/webhooks.ts`) resolves the defaults. An
 * invalid value fails `config check` and every run (Decision 76).
 */

import { z } from 'zod';

const eventList = z.array(z.string().trim().min(1));

/** The `webhooks` block. */
export const webhooksSchema = z.object({
  /** Payloads no route matches, kept under `{stateDir}/webhooks/<domain>/_unmatched/`. */
  unmatched: z
    .object({
      /** Days an unmatched payload is kept (default 14). */
      retentionDays: z.number().int().positive().optional(),
      /** Most unmatched payloads kept per domain, newest first (default 5000). */
      maxCount: z.number().int().positive().optional(),
      /** Events dropped without being written, per domain. */
      noiseEvents: z
        .object({
          /** Jira `webhookEvent` values (default `issue_property_set`, `issue_property_deleted`). */
          jira: eventList.optional(),
          /** Linear payload `type` values (default none). */
          linear: eventList.optional(),
        })
        .optional(),
    })
    .optional(),
});

/** The `webhooks` block as configured (defaults unresolved). */
export type WebhooksBlock = z.infer<typeof webhooksSchema>;
