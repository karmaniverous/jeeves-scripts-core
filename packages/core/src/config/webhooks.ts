/**
 * @module config/webhooks
 *
 * `webhooks()`: the `webhooks` block with its defaults resolved, the way
 * `integrations()` resolves its blocks: unmatched payloads kept 14 days
 * and at most 5,000 per domain, and Jira's `issue_property_set` and
 * `issue_property_deleted` dropped as noise. `unmatchedFor(domain)`
 * adds where a drain keeps them: `{stateDir}/webhooks/<domain>`, outside
 * the content root. Reads the instance config only.
 */

import path from 'node:path';

import { loadConfig, type LoadConfigOptions } from './loader.js';
import { derivePaths } from './paths.js';
import type { Config } from './schema.js';

/** Which events each drain drops without writing them. */
export interface NoiseEvents {
  /** Jira `webhookEvent` values. */
  jira: string[];
  /** Linear payload `type` values. */
  linear: string[];
}

/** The resolved `webhooks` block. */
export interface ResolvedWebhooksConfig {
  /** Retention and noise for payloads no route matches. */
  unmatched: {
    /** Days an unmatched payload is kept. */
    retentionDays: number;
    /** Most unmatched payloads kept per domain. */
    maxCount: number;
    /** Events dropped without being written. */
    noiseEvents: NoiseEvents;
  };
}

/** The defaults of the `webhooks` block. */
export const WEBHOOKS_DEFAULTS: ResolvedWebhooksConfig = {
  unmatched: {
    retentionDays: 14,
    maxCount: 5000,
    noiseEvents: {
      jira: ['issue_property_set', 'issue_property_deleted'],
      linear: [],
    },
  },
};

/** Resolve a validated config's `webhooks` block (absent: all defaults). */
export const deriveWebhooks = (config: Config): ResolvedWebhooksConfig => {
  const u = config.webhooks?.unmatched ?? {};
  const d = WEBHOOKS_DEFAULTS.unmatched;
  return {
    unmatched: {
      retentionDays: u.retentionDays ?? d.retentionDays,
      maxCount: u.maxCount ?? d.maxCount,
      noiseEvents: {
        jira: u.noiseEvents?.jira ?? [...d.noiseEvents.jira],
        linear: u.noiseEvents?.linear ?? [...d.noiseEvents.linear],
      },
    },
  };
};

/** The loaded instance config's resolved `webhooks` block. */
export const webhooks = (
  options: LoadConfigOptions = {},
): ResolvedWebhooksConfig => deriveWebhooks(loadConfig(options));

/** What one drain needs to keep its unmatched payloads. */
export interface UnmatchedSettings {
  /** `{stateDir}/webhooks/<domain>`: payloads go to its `_unmatched/`. */
  dir: string;
  /** Days a payload is kept. */
  retentionDays: number;
  /** Most payloads kept. */
  maxCount: number;
  /** Events dropped without being written. */
  noiseEvents: string[];
}

/** The unmatched-payload settings of drain `domain`, from a validated config. */
export const deriveUnmatched = (
  config: Config,
  domain: keyof NoiseEvents,
): UnmatchedSettings => {
  const { unmatched } = deriveWebhooks(config);
  return {
    dir: path.join(derivePaths(config).stateDir, 'webhooks', domain),
    retentionDays: unmatched.retentionDays,
    maxCount: unmatched.maxCount,
    noiseEvents: unmatched.noiseEvents[domain],
  };
};

/** The loaded instance config's unmatched-payload settings for `domain`. */
export const unmatchedFor = (
  domain: keyof NoiseEvents,
  options: LoadConfigOptions = {},
): UnmatchedSettings => deriveUnmatched(loadConfig(options), domain);
