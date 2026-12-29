/**
 * Session-refresh fixtures: builders for the gateway session rows that
 * OpenClaw 2026.9.6 returns from `sessions.list` and `sessions.describe`,
 * and for a session's last turn.
 */

import type { LastTurnUsage } from './openclaw-db/types.js';
import type { SessionRow } from './session-refresh-gateway.js';

/** The fixture clock: 2026-11-03 12:00 UTC. */
export const NOW = Date.UTC(2026, 10, 3, 12, 0, 0);

/** `n` minutes before {@link NOW}. */
export const minutesAgo = (n: number): number => NOW - n * 60_000;

/** A test row: an idle, local, top-level session listed with `overrides`. */
export const row = (overrides: Partial<SessionRow> = {}): SessionRow => ({
  key: 'agent:main:slack:channel:c0000000009',
  sessionId: 'sid-9',
  agentId: 'main',
  hasActiveRun: false,
  activeRunIds: [],
  lastInteractionAt: minutesAgo(120),
  placement: { state: 'local' },
  ...overrides,
});

/** A last turn: `context` tokens split as given (default all cache read), at `ts`. */
export const turn = (
  split: Partial<LastTurnUsage> = {},
  tsMs = minutesAgo(120),
): LastTurnUsage => ({
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  tsMs,
  ...split,
});
