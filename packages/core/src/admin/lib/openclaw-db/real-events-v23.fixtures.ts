/**
 * @module openclaw-db/real-events-v23.fixtures
 *
 * Test-only builders shaped like real OpenClaw 2026.9.6 agent-DB rows: a
 * session header event and a Slack channel's session entry.
 */

/** Session header event (first row of every transcript). */
export const sessionHeader = (id: string): string =>
  JSON.stringify({
    type: 'session',
    version: 4,
    id,
    timestamp: '2026-09-24T18:13:30.953Z',
    cwd: '/opt/jeeves/workspace',
  });

/** A real-shaped session_nodes.entry_json for a Slack channel session. */
export const slackChannelEntry = (channelId: string, name: string) => ({
  displayName: `slack:t000example2#${name}`,
  chatType: 'channel',
  groupChannel: `#${name}`,
  delivery: {
    kind: 'external',
    route: { channel: 'slack', target: { to: `channel:${channelId}` } },
    origin: {
      label: `slack:channel:${channelId}`,
      provider: 'slack',
      chatType: 'channel',
    },
  },
});
