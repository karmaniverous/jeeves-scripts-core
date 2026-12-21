/**
 * @module admin/lib/usage-model-key
 *
 * The rate-card key for a usage record, with Bedrock application inference
 * profile ARNs resolved through `tokenMetrics.bedrock.profiles` in the
 * instance config (#124). Reads config only for a Bedrock ARN, so other
 * providers never need it. See bedrock-model-key.ts for the pure rules.
 */

import { loadConfig } from '../../config/loader.js';
import {
  BEDROCK_PROVIDER,
  isProfileArn,
  usageModelKey,
} from './bedrock-model-key.js';

/**
 * Rate-card key for one usage record (`provider/model`, a known profile ARN
 * replaced by the id it copies).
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
