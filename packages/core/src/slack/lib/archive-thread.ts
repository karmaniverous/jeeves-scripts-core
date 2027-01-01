/**
 * @module slack/lib/archive-thread
 *
 * Archive one Slack message, or every reply in a thread, with the token
 * that reads the channel (calls Slack, writes message files). A message
 * already in the archive is left alone and its files aren't downloaded
 * again. Shared by the channel reader (read-channel) and the look for late
 * replies (late-replies).
 */

import { SlackApiError } from '../../lib/slack-client.js';
import type { ChannelInfo } from './channel-info.js';
import { enrichFileContent } from './file-content.js';
import { isArchived, writeMessage } from './message-writer.js';
import { fetchReplies, type SlackMessage } from './slack-api.js';

/** The channel messages come from, and what writing them needs. */
export interface ChannelSource {
  channelId: string;
  channelInfo: ChannelInfo;
  token: string;
  /** Display names by user id. */
  userMap: Record<string, string>;
}

/** Enrich a message's text-extractable files, then write it; true when new. */
export async function archiveMessage(
  source: ChannelSource,
  channelDir: string,
  msg: SlackMessage,
): Promise<boolean> {
  if (isArchived(channelDir, msg.ts)) return false;
  if (msg.files && msg.files.length > 0)
    await enrichFileContent(msg, source.token);
  return writeMessage(
    channelDir,
    source.channelId,
    source.channelInfo,
    msg,
    source.userMap,
  );
}

/**
 * Archive every reply in the thread `threadTs`, oldest first, so a thread
 * whose newest reply is in the archive was read to the end. A thread Slack
 * no longer has is logged and passed over, so it can't hold up the
 * messages after it.
 *
 * @returns The number of new replies.
 */
export async function archiveThread(
  source: ChannelSource,
  channelDir: string,
  threadTs: string,
): Promise<number> {
  const { channelId, token } = source;
  let replies: SlackMessage[];
  try {
    replies = await fetchReplies(channelId, threadTs, token);
  } catch (err) {
    if (!(err instanceof SlackApiError) || err.code !== 'thread_not_found')
      throw err;
    console.warn(`SKIP ${channelId}: thread ${threadTs}: ${err.message}`);
    return 0;
  }
  let written = 0;
  for (const reply of replies)
    if (await archiveMessage(source, channelDir, reply)) written++;
  return written;
}
