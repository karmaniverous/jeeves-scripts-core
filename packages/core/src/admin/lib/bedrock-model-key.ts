/**
 * @module admin/lib/bedrock-model-key
 *
 * Rate-card keys for Amazon Bedrock usage (#124). Pure. OpenClaw reports
 * Bedrock usage under provider `amazon-bedrock` with the id it called: an
 * application or system inference profile ARN, a system inference profile
 * id (`global.anthropic.claude-opus-5-5`, `us.openai.gpt-6-2-sol`) or a bare
 * model id. {@link usageModelKey} turns an application profile ARN into the
 * id the profile copies (from `tokenMetrics.bedrock.profiles`) and a system
 * profile ARN into the profile id it names, so usage is bucketed and priced
 * by model; {@link parseBedrockKey} reads a key back into the Price List
 * lookup it needs (profile scope and base model id).
 */

import {
  BEDROCK_ARN_PREFIX,
  PROFILE_ARN_PATTERN,
} from '../../config/token-metrics-schema.js';

/** The provider id OpenClaw reports Bedrock usage under. */
export const BEDROCK_PROVIDER = 'amazon-bedrock';

/** Rate-card key prefix for Bedrock models. */
export const BEDROCK_KEY_PREFIX = `${BEDROCK_PROVIDER}/`;

/** Cross-region system profile prefixes: `global.` and the geographic ones. */
const PREFIXES = 'global|us-gov|us|eu|apac|jp|au|ca';

/** A system profile prefix at the start of an id, captured. */
const PROFILE_PREFIX = new RegExp(`^(${PREFIXES})\\.`);

/** A cross-region system profile id: prefix, vendor, then the model. */
const PROFILE_ID = new RegExp(`^(${PREFIXES})\\.[a-z0-9-]+\\.`);

/** A system inference profile ARN; captures the profile id it names. */
const SYSTEM_PROFILE_ARN = new RegExp(
  String.raw`${BEDROCK_ARN_PREFIX}inference-profile\/([a-z0-9.:-]+)$`,
);

/**
 * Price List scope of a Bedrock call: `global` for a `global.` profile,
 * `standard` for a geographic profile or an in-region model.
 */
export type BedrockScope = 'global' | 'standard';

/** What a Bedrock rate-card key prices. */
export interface BedrockKey {
  /** The id after `amazon-bedrock/`, as called (e.g. `global.anthropic.x`). */
  id: string;
  /** The model id without its profile prefix (e.g. `anthropic.x`). */
  baseModel: string;
  /** Price List scope. */
  scope: BedrockScope;
}

/** Whether a rate-card key is a Bedrock model. */
export function isBedrockKey(key: string): boolean {
  return key.startsWith(BEDROCK_KEY_PREFIX);
}

/**
 * Whether a bare model id (one logged without a provider, as Claude Code
 * logs them) is a Bedrock id: an application or system inference profile
 * ARN, a cross-region profile id (`global.anthropic.claude-opus-5-5`) or an
 * Anthropic Bedrock model id (`anthropic.claude-opus-5-5`).
 */
export function isBedrockModelId(id: string): boolean {
  return (
    isProfileArn(id) ||
    SYSTEM_PROFILE_ARN.test(id) ||
    PROFILE_ID.test(id) ||
    id.startsWith('anthropic.')
  );
}

/** Whether a Bedrock id is an application inference profile ARN. */
export function isProfileArn(id: string): boolean {
  return PROFILE_ARN_PATTERN.test(id);
}

/**
 * The rate-card key for one usage record: `provider/model`, except for two
 * Bedrock ARNs. A system inference profile ARN is keyed by the profile id
 * it names (`amazon-bedrock/us.anthropic.x`). An application inference
 * profile ARN found in `profiles` is keyed by the id the profile copies;
 * one not in `profiles` keeps its ARN, so the collector's unknown-model
 * gate stops on it.
 *
 * @param provider - Provider id from the usage record.
 * @param model - Model id from the usage record.
 * @param profiles - Profile ARN → copied id (`tokenMetrics.bedrock.profiles`).
 */
export function usageModelKey(
  provider: string,
  model: string,
  profiles: Readonly<Record<string, string>> = {},
): string {
  if (provider === BEDROCK_PROVIDER) {
    const system = SYSTEM_PROFILE_ARN.exec(model)?.[1];
    if (system) return BEDROCK_KEY_PREFIX + system;
    const copied = isProfileArn(model) ? profiles[model] : undefined;
    if (copied) return BEDROCK_KEY_PREFIX + copied;
  }
  return `${provider}/${model}`;
}

/**
 * Read a Bedrock rate-card key back into its Price List lookup.
 *
 * @param key - A rate-card key.
 * @returns The lookup, or null when the key is not a Bedrock model key or
 *   still names a profile ARN (it has no model to price).
 */
export function parseBedrockKey(key: string): BedrockKey | null {
  if (!isBedrockKey(key)) return null;
  const id = key.slice(BEDROCK_KEY_PREFIX.length);
  if (!id || isProfileArn(id)) return null;
  const prefix = PROFILE_PREFIX.exec(id)?.[1];
  return {
    id,
    baseModel: prefix ? id.slice(prefix.length + 1) : id,
    scope: prefix === 'global' ? 'global' : 'standard',
  };
}
