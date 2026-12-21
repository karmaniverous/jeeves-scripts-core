/**
 * @module config/token-metrics-schema
 *
 * Zod schema for the optional top-level `tokenMetrics` block: how token
 * metrics name and price Amazon Bedrock usage. `bedrock.profiles` maps each
 * application inference profile ARN the instance calls to the system profile
 * or model id it copies (so usage is keyed by model, not by ARN), and
 * `bedrock.priceListModels` maps a Bedrock model id to its `model` name in
 * the AWS Price List, priced in `bedrock.region`. Written by whoever
 * provisions the instance's Bedrock profiles (jeeves-tools on a managed
 * instance).
 */

import { z } from 'zod';

/** The start of any Bedrock ARN: partition, service, region, account. */
export const BEDROCK_ARN_PREFIX = String.raw`^arn:aws[a-z-]*:bedrock:[a-z0-9-]+:\d{12}:`;

/** A Bedrock application inference profile ARN. */
export const PROFILE_ARN_PATTERN = new RegExp(
  String.raw`${BEDROCK_ARN_PREFIX}application-inference-profile\/[A-Za-z0-9]+$`,
);

const profileArnSchema = z
  .string()
  .regex(
    PROFILE_ARN_PATTERN,
    'must be a Bedrock application inference profile ARN',
  );

/** The `tokenMetrics.bedrock` block. */
export const bedrockPricingSchema = z.object({
  /** AWS region whose Price List prices this instance's Bedrock calls. */
  region: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'must be an AWS region'),
  /**
   * Application inference profile ARN → the system profile or model id it
   * copies (e.g. `global.anthropic.claude-opus-5-5`).
   */
  profiles: z.record(profileArnSchema, z.string().min(1)).default({}),
  /**
   * Bedrock model id, without a `global.`/geographic prefix → its `model`
   * name in the AWS Price List (e.g. `anthropic.claude-opus-5-5` →
   * `Claude Opus 5.5`).
   */
  priceListModels: z.record(z.string().min(1), z.string().min(1)).default({}),
});

/** The `tokenMetrics` block. */
export const tokenMetricsSchema = z.object({
  /**
   * Bedrock naming and pricing; absent: application profile ARNs keep their
   * ids and no Bedrock model can be priced.
   */
  bedrock: bedrockPricingSchema.optional(),
});

/** The `tokenMetrics.bedrock` block as configured. */
export type BedrockPricingConfig = z.infer<typeof bedrockPricingSchema>;
/** The `tokenMetrics` block as configured. */
export type TokenMetricsConfig = z.infer<typeof tokenMetricsSchema>;
