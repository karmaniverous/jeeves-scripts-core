/**
 * The live refresh wiring with Bedrock configured (#124): a pending profile
 * ARN mapped after the collector recorded it is priced as its model from the
 * AWS Price List, and leaves the pending file.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { constants } from '../lib/constants.js';
import { useTempConfig } from '../lib/temp-config.test-helper.js';
import { priceListFixture } from './lib/aws-bedrock-pricing.fixtures.js';
import { writePendingModels } from './lib/rate-card-pending.js';
import { readRateCardFile } from './lib/rate-card-schema.js';
import { refreshTokenRatesMain } from './lib/refresh-rates-run.js';
import { refreshRatesDeps } from './refresh-token-rates.js';

const ARN =
  'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/mapped1';
const RESOLVED = 'amazon-bedrock/global.anthropic.claude-opus-5-5';

useTempConfig({
  tokenMetrics: {
    bedrock: {
      region: 'us-east-1',
      profiles: { [ARN]: 'global.anthropic.claude-opus-5-5' },
      priceListModels: { 'anthropic.claude-opus-5-5': 'Claude Opus 5.5' },
    },
  },
});

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('refresh-token-rates with Bedrock configured', () => {
  it('prices a pending ARN mapped since it was recorded, and clears it', async () => {
    const deps = refreshRatesDeps((url) =>
      Promise.resolve(
        url.includes('pricing.us-east-1.amazonaws.com')
          ? { status: 200, body: priceListFixture() }
          : { status: 404, body: null },
      ),
    );
    deps.ensure();
    // The seed card's own models are OpenRouter ids; price only the Bedrock one.
    const seeded = readRateCardFile(constants().TOKEN_RATES_PATH);
    deps.write({
      ...seeded,
      models: Object.fromEntries(
        Object.entries(seeded.models).map(([id, r]) => [
          id,
          { ...r, manual: true },
        ]),
      ),
    });
    writePendingModels(constants().TOKEN_RATES_PENDING_PATH, [
      `amazon-bedrock/${ARN}`,
    ]);

    await refreshTokenRatesMain({ dryRun: false }, deps);

    expect(
      readRateCardFile(constants().TOKEN_RATES_PATH).models[RESOLVED],
    ).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite: 5,
    });
    expect(deps.readPending()).toEqual([]);
  });
});
