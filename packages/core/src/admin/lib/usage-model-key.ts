/**
 * @module admin/lib/usage-model-key
 *
 * The rate-card key for a usage record, with Bedrock application inference
 * profile ARNs resolved through `tokenMetrics.bedrock.profiles` in the
 * instance config (#124); a system profile ARN becomes the profile id it
 * names without config. Reads config only for an application profile ARN,
 * so nothing else needs it. See bedrock-model-key.ts for the pure rules.
 * {@link canonicalModelKey} applies the same resolution to a stored key.
 */

import { loadConfig } from '../../config/loader.js';
import {
  BEDROCK_KEY_PREFIX,
  BEDROCK_PROVIDER,
  isProfileArn,
  usageModelKey,
} from './bedrock-model-key.js';

/**
 * Rate-card key for one usage record (`provider/model`, a known application
 * profile ARN replaced by the id it copies, a system profile ARN by the
 * profile id it names).
 *
 * @param provider - Provider id from the usage record.
 * @param model - Model id from the usage record.
 */
export function modelKeyFor(provider: string, model: string): string {
  const profiles =
    provider === BEDROCK_PROVIDER && isProfileArn(model)
      ? loadConfig().tokenMetrics?.bedrock?.profiles
      : undefined;
  return usageModelKey(provider, model, profiles);
}

/**
 * A rate-card key with a Bedrock profile ARN resolved: a system profile ARN
 * to the profile id it names, an application profile ARN if it is now in
 * `tokenMetrics.bedrock.profiles`; any other key unchanged. Lets the rate
 * refresh price a pending `amazon-bedrock/<ARN>` once its profile is mapped,
 * instead of failing on the ARN forever.
 *
 * @param key - A rate-card or pending key.
 */
export function canonicalModelKey(key: string): string {
  return key.startsWith(BEDROCK_KEY_PREFIX)
    ? modelKeyFor(BEDROCK_PROVIDER, key.slice(BEDROCK_KEY_PREFIX.length))
    : key;
}
