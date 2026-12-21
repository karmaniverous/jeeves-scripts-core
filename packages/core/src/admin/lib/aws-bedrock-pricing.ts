/**
 * @module admin/lib/aws-bedrock-pricing
 *
 * Bedrock token prices from the public AWS Price List bulk file
 * (`AmazonBedrockFoundationModels`, no credentials), converted to rate-card
 * rates in $/MTok (#124). Pure apart from the injected fetcher.
 *
 * The file lists one product per model, usage type and region, named by the
 * model's Price List name (`Claude Opus 5.5`), which `priceListModels` maps
 * from the Bedrock model id. Only on-demand token rows priced per 1M tokens
 * are read. As with OpenRouter, only the base tier is used: long-context
 * rows and the 1-hour cache write are ignored. A `global.` profile reads the
 * `*_global_standard` rows; a geographic profile or an in-region model reads
 * `*_standard`. Cache write is the 5-minute tier (`cache_write_tokens_*`),
 * or the 30-minute one where that is the only tier (OpenAI). An embedding
 * model lists only `InputTokenCount`, read as its input rate. Absent cache
 * and output rows mean the model has none and map to 0.
 */

import type { ModelRates } from './rate-card-schema.js';

/** Price List bulk file for one region. */
export const priceListUrl = (region: string): string =>
  `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrockFoundationModels/current/${region}/index.json`;

/** One on-demand token price: usage-type suffix → $/MTok. */
export type TokenPrices = ReadonlyMap<string, number>;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** `USE1-MP:USE1_input_tokens_standard-Units` → `input_tokens_standard`. */
export function usageSuffix(usagetype: string): string | null {
  return /^[^:]*:[A-Za-z0-9]+_(.+)-Units$/.exec(usagetype)?.[1] ?? null;
}

/** The first per-1M-token USD price among a SKU's on-demand terms. */
function skuPrice(terms: unknown): number | null {
  if (!isRecord(terms)) return null;
  for (const term of Object.values(terms)) {
    if (!isRecord(term) || !isRecord(term.priceDimensions)) continue;
    for (const dim of Object.values(term.priceDimensions)) {
      if (!isRecord(dim) || dim.unit !== '1M tokens') continue;
      const usd = isRecord(dim.pricePerUnit) ? dim.pricePerUnit.USD : null;
      const n = typeof usd === 'string' ? Number(usd) : Number.NaN;
      if (Number.isFinite(n) && n >= 0) return Math.round(n * 1e6) / 1e6;
    }
  }
  return null;
}

/**
 * Index a parsed Price List file: model name → usage-type suffix → $/MTok,
 * for on-demand rows priced per 1M tokens.
 *
 * @throws Error when the file has no `products` or `terms.OnDemand`.
 */
export function indexPriceList(file: unknown): Map<string, TokenPrices> {
  const products = isRecord(file) ? file.products : null;
  const terms = isRecord(file) && isRecord(file.terms) ? file.terms : null;
  const onDemand = terms?.OnDemand;
  if (!isRecord(products) || !isRecord(onDemand))
    throw new Error('AWS Price List file has no products or on-demand terms');
  const index = new Map<string, Map<string, number>>();
  for (const [sku, product] of Object.entries(products)) {
    const a = isRecord(product) ? product.attributes : null;
    if (!isRecord(a) || a.feature !== 'On-demand Inference') continue;
    if (typeof a.model !== 'string' || typeof a.usagetype !== 'string')
      continue;
    const suffix = usageSuffix(a.usagetype);
    const price = skuPrice(onDemand[sku]);
    if (suffix === null || price === null) continue;
    let prices = index.get(a.model);
    if (!prices) index.set(a.model, (prices = new Map<string, number>()));
    prices.set(suffix, price);
  }
  return index;
}

/**
 * Rate-card rates for one model and scope.
 *
 * @param prices - The model's prices from {@link indexPriceList}.
 * @param scope - `global` or `standard`.
 * @returns The rates, or null when the model has no input price.
 */
export function ratesFor(
  prices: TokenPrices,
  scope: 'global' | 'standard',
): ModelRates | null {
  const s = scope === 'global' ? 'global_standard' : 'standard';
  const input =
    prices.get(`input_tokens_${s}`) ?? prices.get('InputTokenCount');
  if (input === undefined) return null;
  return {
    input,
    output: prices.get(`output_tokens_${s}`) ?? 0,
    cacheRead: prices.get(`cache_read_tokens_${s}`) ?? 0,
    cacheWrite:
      prices.get(`cache_write_tokens_${s}`) ??
      prices.get(`cache_write_tokens_30m_${s}`) ??
      0,
  };
}
