/**
 * @module admin/lib/price-sources
 *
 * Picks the price source for each rate-card model in refresh-token-rates
 * (#124): Bedrock keys (`amazon-bedrock/…`) from the AWS Price List, for the
 * region and Price List names in `tokenMetrics.bedrock`; every other model
 * from OpenRouter. The Price List file is fetched once per region per run.
 * A Bedrock model that can't be priced throws with the reason, which the
 * refresh reports as that model's problem.
 */

import type { BedrockPricingConfig } from '../../config/token-metrics-schema.js';
import type { TokenPrices } from './aws-bedrock-pricing.js';
import {
  indexPriceList,
  priceListUrl,
  ratesFor,
} from './aws-bedrock-pricing.js';
import { isBedrockKey, parseBedrockKey } from './bedrock-model-key.js';
import type { JsonFetcher } from './http-get-json.js';
import { fetchOpenRouterRates } from './openrouter-pricing.js';
import type { ModelRates } from './rate-card-schema.js';

/** Fetch rates for one rate-card model; null when OpenRouter has no such model. */
export type RatesFetcher = (modelId: string) => Promise<ModelRates | null>;

/**
 * Build the per-model rates fetcher for one refresh run.
 *
 * @param fetchJson - HTTP GET (injected for tests).
 * @param bedrock - `tokenMetrics.bedrock`, when configured.
 */
export function priceSources(
  fetchJson: JsonFetcher,
  bedrock: BedrockPricingConfig | undefined,
): RatesFetcher {
  const lists = new Map<string, Promise<Map<string, TokenPrices>>>();

  const priceList = (region: string): Promise<Map<string, TokenPrices>> => {
    let list = lists.get(region);
    if (!list) {
      list = fetchJson(priceListUrl(region)).then(({ status, body }) => {
        if (status !== 200)
          throw new Error(
            `AWS Price List returned HTTP ${String(status)} for ${region}`,
          );
        return indexPriceList(body);
      });
      lists.set(region, list);
    }
    return list;
  };

  const fromAws = async (modelId: string): Promise<ModelRates> => {
    const key = parseBedrockKey(modelId);
    if (!key)
      throw new Error(
        'profile ARN not in tokenMetrics.bedrock.profiles (no model to price)',
      );
    if (!bedrock) throw new Error('tokenMetrics.bedrock is not configured');
    const name = bedrock.priceListModels[key.baseModel];
    if (!name)
      throw new Error(
        `no tokenMetrics.bedrock.priceListModels entry for ${key.baseModel}`,
      );
    const prices = (await priceList(bedrock.region)).get(name);
    if (!prices)
      throw new Error(
        `"${name}" is not in the AWS Price List for ${bedrock.region}`,
      );
    const rates = ratesFor(prices, key.scope);
    if (!rates)
      throw new Error(
        `"${name}" has no ${key.scope} on-demand input price in ${bedrock.region}`,
      );
    return rates;
  };

  return async (modelId) =>
    isBedrockKey(modelId)
      ? fromAws(modelId)
      : ((await fetchOpenRouterRates(modelId, fetchJson))?.rates ?? null);
}
