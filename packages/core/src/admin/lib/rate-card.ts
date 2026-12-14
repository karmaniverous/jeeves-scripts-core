/**
 * @module rate-card
 *
 * Token rate card — loads per-model pricing from a config file
 * and computes costs from token counts.
 *
 * Rates are in $/MTok (dollars per million tokens). The rate card
 * is the single source of truth for cost computation; OpenClaw's
 * per-message cost data is not used.
 *
 * Config dependencies: constants().TOKEN_RATES_PATH (`token-rates.json` under
 * `paths.tokenMetricsDir` in the instance config (or `TOKEN_METRICS_DIR`)).
 */

import { readJson } from '@karmaniverous/jeeves';

import { constants } from '../../lib/constants.js';
import type { TokenCategory } from '../types/token-metrics.js';
import { TOKEN_CATEGORIES } from '../types/token-metrics.js';
import { isInternalModel } from './internal-models.js';
import type { ModelRates, RateCardConfig } from './rate-card-schema.js';
import { parseRateCard } from './rate-card-schema.js';

/** Singleton cache. */
let _rateCard: RateCardConfig | null = null;

/**
 * Load the rate card from disk. Cached after first load.
 * Call `resetRateCard()` to force a reload.
 */
export function loadRateCard(): RateCardConfig {
  if (!_rateCard) {
    const raw = readJson<unknown>(constants().TOKEN_RATES_PATH, null);
    if (raw === null) {
      throw new Error(
        `Token rate card not found at ${constants().TOKEN_RATES_PATH}. ` +
          'Create it with per-model $/MTok rates.',
      );
    }
    _rateCard = parseRateCard(raw, constants().TOKEN_RATES_PATH);
  }
  return _rateCard;
}

/** Clear cached rate card (for testing or after config update). */
export function resetRateCard(): void {
  _rateCard = null;
}

/**
 * Get rates for a specific model. Returns zero rates if the
 * model is not in the rate card (with a console warning, except for an
 * internal id, which is zero by design).
 */
export function getModelRates(model: string): ModelRates {
  const card = loadRateCard();
  const rates = card.models[model];
  if (rates) return rates;

  // An internal id is zero by design; the collector logs it once per run.
  if (!isInternalModel(model))
    console.warn(`[rate-card] No rates for model "${model}", using zero`);
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
}

/**
 * Compute cost for a set of token counts using the rate card.
 *
 * @param model - Model key (e.g. "anthropic/claude-opus-4-6")
 * @param counts - Token counts per category
 * @returns Cost per category in dollars
 */
export function computeCosts(
  model: string,
  counts: Record<TokenCategory, number>,
): Record<TokenCategory, number> {
  const rates = getModelRates(model);
  const costs = {} as Record<TokenCategory, number>;

  for (const cat of TOKEN_CATEGORIES) {
    // rates are $/MTok, so divide by 1M to get per-token rate
    costs[cat] = (counts[cat] * rates[cat]) / 1_000_000;
  }

  return costs;
}
