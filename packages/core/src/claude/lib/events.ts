/**
 * @module claude/lib/events
 *
 * The event `claude-drain` reads on stdin (a transcript chunk or a record,
 * with the server's `identity` and `receivedAt`), checked against the
 * contract jeeves-server-claude publishes. An event the contract refuses
 * (unknown `type` or `v`, no `identity`, no `receivedAt`) is refused, not
 * retried. Pure.
 */

import type {
  recordStdinSchema,
  transcriptStdinSchema,
} from '@karmaniverous/jeeves-server-claude/contracts';
import {
  type StdinEvent,
  stdinEventSchema,
  TRANSCRIPT_TYPE,
} from '@karmaniverous/jeeves-server-claude/contracts';
import type { z } from 'zod';

/** A transcript chunk as the drain reads it. */
export type TranscriptStdin = z.infer<typeof transcriptStdinSchema>;

/** A record event as the drain reads it. */
export type RecordStdin = z.infer<typeof recordStdinSchema>;

/** A parsed event, or why it was refused. */
export type ReadEvent =
  { ok: true; event: StdinEvent } | { ok: false; reason: string };

/** Whether an accepted event is a transcript chunk. */
export const isTranscript = (event: StdinEvent): event is TranscriptStdin =>
  event.type === TRANSCRIPT_TYPE;

/**
 * Check one stdin event against the contract.
 *
 * @param body - The parsed stdin JSON.
 * @returns The event, or the reason it is refused.
 */
export const readEvent = (body: unknown): ReadEvent => {
  const parsed = stdinEventSchema.safeParse(body);
  if (parsed.success) return { ok: true, event: parsed.data };
  return {
    ok: false,
    reason: parsed.error.issues
      .map((i) => [...i.path, i.message].join(': '))
      .join('; '),
  };
};
