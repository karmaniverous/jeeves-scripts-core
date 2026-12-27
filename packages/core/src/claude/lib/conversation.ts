/**
 * @module claude/lib/conversation
 *
 * `conversationOf(row)`: what of a Claude Code log row belongs to the
 * conversation between a person and Claude. Kept: what the person writes,
 * Claude's text, Claude's posts, questions and plans (which are tool
 * calls), the person's answers to them (which are tool results), and
 * messages relayed from other sessions. Left out: every other tool call and
 * result, reasoning, subagents, and what Claude Code adds by itself. A row
 * it doesn't recognise is kept. Pure.
 */

import { isRecord } from '../../lib/is-record.js';
import {
  answersSchema,
  type Block,
  type Content,
  type MessageRow,
  messageRowSchema,
  queuedRowSchema,
} from './log-row.js';

/** Why a row, or a part of it, is not conversation. */
export type LeftOut =
  | 'subagent'
  | 'tool call'
  | 'tool result'
  | 'reasoning'
  | 'notice'
  | 'system row'
  | 'bookkeeping';

/** What `conversationOf` found. */
export type Conversation =
  | {
      keep: true;
      /** The row to file: the one given, or a copy with the rest left out. */
      row: Record<string, unknown>;
      /** False when the row is kept because its form is not known. */
      recognised: boolean;
    }
  | { keep: false; why: LeftOut };

/** The tools Claude speaks to the person through. */
const SPEAKS =
  /^(?:AskUserQuestion|ExitPlanMode|mcp__.+__(?:post_message|edit_message|post_widget|request_decision))$/;

/** The result of a tool call that a person refused, with their reason. */
const REFUSED_WITH_WORDS =
  /^\s*The user doesn't want to proceed with this tool use\.[\s\S]*the user said:/;

/** How text begins that Claude Code adds by itself. */
const ADDED =
  /^\s*(?:<task-notification\b|<local-command-(?:stdout|stderr|caveat)>|<bash-(?:stdout|stderr)>|\[Request interrupted by user)/;

/** A message passed on from a person or another session, in its envelope. */
const PASSED_ON = /<relay from=|<wake\b[^>]*>[\s\S]*<message\b/;

/** A subagent's final report, delivered as a message. */
const HANDED_BACK = '[Subagent hand-back]';

/** The origins Claude Code gives a row, as far as this function knows them. */
const ORIGINS = new Set(['human', 'peer', 'task-notification']);

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((b: unknown) =>
            isRecord(b) && typeof b.text === 'string' ? b.text : '',
          )
          .join('\n')
      : '';

/** Why a block is left out, or `undefined` to keep it. */
const leftOutBlock = (block: Block, row: MessageRow): LeftOut | undefined => {
  if (block.type.endsWith('thinking')) return 'reasoning';
  if (block.type.endsWith('tool_use'))
    return SPEAKS.test(block.name ?? '') ? undefined : 'tool call';
  if (block.type.endsWith('tool_result'))
    return answersSchema.safeParse(row.toolUseResult).success ||
      REFUSED_WITH_WORDS.test(textOf(block.content))
      ? undefined
      : 'tool result';
  return undefined;
};

/** Whether a user row's words were added by Claude Code or a subagent. */
const isNotice = (row: MessageRow): boolean => {
  if (row.isCompactSummary) return true;
  if (row.origin?.kind === 'human') return false;
  const text = textOf(row.message.content);
  if (ADDED.test(text) || text.includes(HANDED_BACK)) return true;
  if (PASSED_ON.test(text)) return false;
  return (
    row.origin?.kind === 'task-notification' ||
    (row.isMeta === true && row.origin?.kind !== 'peer')
  );
};

const known = (row: MessageRow): boolean =>
  row.type === 'assistant' || !row.origin || ORIGINS.has(row.origin.kind);

const fromMessage = (
  given: Record<string, unknown>,
  row: MessageRow,
): Conversation => {
  if (row.isSidechain) return { keep: false, why: 'subagent' };
  const { content } = row.message;
  let kept: Content = content;
  if (typeof content !== 'string') {
    const reasons = content.map((block) => leftOutBlock(block, row));
    const first = reasons.find((why) => why !== undefined);
    kept = content.filter((_block, i) => reasons[i] === undefined);
    if (first && kept.length === 0) return { keep: false, why: first };
  }
  const added =
    row.type === 'assistant'
      ? row.isApiErrorMessage === true || row.message.model === '<synthetic>'
      : isNotice(row);
  if (added) return { keep: false, why: 'notice' };
  if (kept.length === content.length)
    return { keep: true, row: given, recognised: known(row) };
  const { toolUseResult: _result, ...rest } = row;
  return {
    keep: true,
    row: { ...rest, message: { ...row.message, content: kept } },
    recognised: known(row),
  };
};

/** A message sent while Claude was at work, as the user row it stands for. */
const fromQueue = (row: Record<string, unknown>): MessageRow | undefined => {
  const read = queuedRowSchema.safeParse(row);
  if (!read.success) return undefined;
  const { attachment, ...rest } = read.data;
  const origin =
    attachment.origin ??
    (attachment.commandMode === 'task-notification'
      ? { kind: 'task-notification' }
      : undefined);
  return {
    ...rest,
    type: 'user',
    message: { role: 'user', content: attachment.prompt },
    ...(origin && { origin }),
    ...(attachment.isMeta !== undefined && { isMeta: attachment.isMeta }),
  };
};

/**
 * What of a log row belongs to the conversation.
 *
 * @param row - The row, as parsed from the log.
 * @returns The row to file, whole or in part, or why nothing of it is filed.
 */
export const conversationOf = (row: Record<string, unknown>): Conversation => {
  if (row.type === 'system') return { keep: false, why: 'system row' };
  const queued = fromQueue(row);
  if (queued) return fromMessage(queued, queued);
  if (row.type !== 'user' && row.type !== 'assistant')
    return { keep: false, why: 'bookkeeping' };
  const read = messageRowSchema.safeParse(row);
  if (!read.success) return { keep: true, row, recognised: false };
  return fromMessage(row, read.data);
};
