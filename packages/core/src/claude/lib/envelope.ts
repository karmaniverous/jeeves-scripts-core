/**
 * @module claude/lib/envelope
 *
 * The filed envelope `{ v: 1, metadata, message }` (Claude plugin spec
 * §4.13, Decision 66): its metadata for a transcript chunk or a record,
 * and its text, built around the masked log line so `message` stays the
 * record byte for byte. Pure.
 */

import {
  type FiledEnvelope,
  filedEnvelopeSchema,
} from '@karmaniverous/jeeves-server-claude/contracts';

import type { RecordStdin, TranscriptStdin } from './events.js';

/** The envelope's metadata. */
export type EnvelopeMetadata = FiledEnvelope['metadata'];

/**
 * How the insider was known: from an app they connected, or an MCP key. For
 * a transcript sent with a pass, `via` is what the pass came from.
 */
const insiderRule = (
  via: RecordStdin['identity']['via'],
): EnvelopeMetadata['participantRule'] => (via === 'grant' ? 'grant' : 'key');

/**
 * A transcript chunk's metadata: the participant is the server's
 * `identity.participant` (rule `email`), else the insider (`grant` or `key`).
 */
export const transcriptMetadata = (ev: TranscriptStdin): EnvelopeMetadata => {
  const { identity } = ev;
  return {
    thread: ev.sessionId,
    agentId: ev.agentId,
    participant: identity.participant ?? identity.insider,
    participantRule: identity.participant ? 'email' : insiderRule(identity.via),
    credential: {
      insider: identity.insider,
      via: identity.via,
      keyVia: ev.keyVia,
    },
    ...(identity.client && { client: identity.client }),
    receivedAt: ev.receivedAt,
  };
};

/**
 * A record's metadata: filed under the insider; the rule follows the
 * credential (`grant`, or `key` for a record sent with an MCP key).
 */
export const recordMetadata = (ev: RecordStdin): EnvelopeMetadata => {
  const { identity } = ev;
  return {
    thread: ev.thread,
    agentId: null,
    participant: identity.insider,
    participantRule: insiderRule(identity.via),
    credential: { insider: identity.insider, via: identity.via },
    ...(identity.client && { client: identity.client }),
    receivedAt: ev.receivedAt,
  };
};

/**
 * The envelope's text around `messageJson` (a JSON object's text, kept as
 * is). Checked against the contract.
 *
 * @param metadata - The envelope's metadata.
 * @param messageJson - The message as JSON text.
 * @returns The file's content.
 * @throws When the result breaks the filed-envelope contract.
 */
export const envelopeText = (
  metadata: EnvelopeMetadata,
  messageJson: string,
): string => {
  const text = `{"v":1,"metadata":${JSON.stringify(metadata)},"message":${messageJson}}`;
  filedEnvelopeSchema.parse(JSON.parse(text));
  return text;
};
