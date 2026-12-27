/**
 * @module config/claude-schema
 *
 * Zod schema for the top-level `claude` block (spec §2.9.2): `root`, the
 * absolute folder `claude-drain` files the conversation in Claude Code
 * transcripts and Claude's records under. No default, so the drain is
 * opt-in: unset, it skips. It is the same folder as jeeves-server's
 * `claude.transcriptRoot`.
 */

import { z } from 'zod';

import { absolutePathSchema } from './absolute-path.js';

/** The `claude` block. */
export const claudeSchema = z.object({
  /** Where `claude-drain` files transcripts and records (no default). */
  root: absolutePathSchema('root').optional(),
});

/** The `claude` block as configured. */
export type ClaudeBlock = z.infer<typeof claudeSchema>;
