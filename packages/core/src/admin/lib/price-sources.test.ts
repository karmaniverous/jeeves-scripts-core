import { describe, expect, it, vi } from 'vitest';

import type { BedrockPricingConfig } from '../../config/token-metrics-schema.js';
import { priceListFixture } from './aws-bedrock-pricing.fixtures.js';
import type { JsonFetcher } from './openrouter-pricing.js';
import { priceSources } from './price-sources.js';

const BEDROCK: BedrockPricingConfig = {
  region: 'us-east-1',
  profiles: {},
  priceListModels: {
    'anthropic.claude-opus-5-5': 'Claude Opus 5.5',
    'openai.gpt-6-2-sol': 'OpenAI GPT-6.2 Sol',
    'acme.missing': 'Missing Model',
  },
};

const ARN =
  'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc123';

function fetcher(): ReturnType<typeof vi.fn<JsonFetcher>> {
  return vi.fn<JsonFetcher>((url) =>
    Promise.resolve(
      url.includes('pricing.us-east-1.amazonaws.com')
        ? { status: 200, body: priceListFixture() }
        : url.endsWith('/vendor/model')
          ? {
              status: 200,
              body: {
                data: {
                  id: 'vendor/model',
                  pricing: { prompt: '0.000001', completion: '0.000002' },
                },
              },
            }
          : { status: 404, body: null },
    ),
  );
}

describe('priceSources', () => {
  it('prices Bedrock keys from the AWS Price List, fetched once per region', async () => {
    const get = fetcher();
    const rates = priceSources(get, BEDROCK);
    await expect(
      rates('amazon-bedrock/global.anthropic.claude-opus-5-5'),
    ).resolves.toEqual({ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
    await expect(
      rates('amazon-bedrock/us.anthropic.claude-opus-5-5'),
    ).resolves.toMatchObject({
      input: 4.4,
    });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('shares one Price List download between concurrent lookups, success or failure', async () => {
    const get = fetcher();
    const rates = priceSources(get, BEDROCK);
    await Promise.all([
      rates('amazon-bedrock/global.anthropic.claude-opus-5-5'),
      rates('amazon-bedrock/global.openai.gpt-6-2-sol'),
    ]);
    expect(get).toHaveBeenCalledTimes(1);

    const failing = vi.fn<JsonFetcher>(() =>
      Promise.resolve({ status: 500, body: null }),
    );
    const broken = priceSources(failing, BEDROCK);
    const results = await Promise.allSettled([
      broken('amazon-bedrock/global.anthropic.claude-opus-5-5'),
      broken('amazon-bedrock/global.openai.gpt-6-2-sol'),
    ]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it('prices other models from OpenRouter, null when it has none', async () => {
    const rates = priceSources(fetcher(), BEDROCK);
    await expect(rates('vendor/model')).resolves.toEqual({
      input: 1,
      output: 2,
      cacheRead: 0,
      cacheWrite: 0,
    });
    await expect(rates('vendor/none')).resolves.toBeNull();
  });

  it.each([
    [
      `amazon-bedrock/${ARN}`,
      BEDROCK,
      /profile ARN not in tokenMetrics.bedrock.profiles/,
    ],
    [
      'amazon-bedrock/global.anthropic.claude-opus-5-5',
      undefined,
      /tokenMetrics.bedrock is not configured/,
    ],
    [
      'amazon-bedrock/global.acme.unknown',
      BEDROCK,
      /no tokenMetrics.bedrock.priceListModels entry for acme.unknown/,
    ],
    [
      'amazon-bedrock/global.acme.missing',
      BEDROCK,
      /"Missing Model" is not in the AWS Price List for us-east-1/,
    ],
    [
      'amazon-bedrock/us.openai.gpt-6-2-sol',
      BEDROCK,
      /has no standard on-demand input price/,
    ],
  ])('explains why %s cannot be priced', async (key, config, message) => {
    await expect(priceSources(fetcher(), config)(key)).rejects.toThrow(message);
  });

  it('reports a failed Price List fetch', async () => {
    const rates = priceSources(
      () => Promise.resolve({ status: 503, body: null }),
      BEDROCK,
    );
    await expect(
      rates('amazon-bedrock/global.anthropic.claude-opus-5-5'),
    ).rejects.toThrow(/AWS Price List returned HTTP 503 for us-east-1/);
  });
});
