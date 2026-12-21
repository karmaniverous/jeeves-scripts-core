import { describe, expect, it } from 'vitest';

import { priceListFixture } from './aws-bedrock-pricing.fixtures.js';
import {
  indexPriceList,
  priceListUrl,
  ratesFor,
  usageSuffix,
} from './aws-bedrock-pricing.js';

describe('usageSuffix', () => {
  it.each([
    ['USE1-MP:USE1_input_tokens_standard-Units', 'input_tokens_standard'],
    [
      'EUW1-MP:EUW1_output_tokens_global_standard-Units',
      'output_tokens_global_standard',
    ],
    ['USE1-MP:USE1_InputTokenCount-Units', 'InputTokenCount'],
    ['no-colon-Units', null],
    ['USE1-MP:USE1_input_tokens', null],
  ])('%s → %s', (usage, suffix) => {
    expect(usageSuffix(usage)).toBe(suffix);
  });
});

describe('priceListUrl', () => {
  it('names the region file of the Bedrock foundation-models offer', () => {
    expect(priceListUrl('eu-west-1')).toBe(
      'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrockFoundationModels/current/eu-west-1/index.json',
    );
  });
});

describe('indexPriceList', () => {
  const index = indexPriceList(priceListFixture());

  it('indexes on-demand per-1M-token rows by model and usage suffix', () => {
    expect(index.get('Claude Opus 5.5')?.get('input_tokens_standard')).toBe(
      4.4,
    );
    expect(index.get('Embed v4')?.get('InputTokenCount')).toBe(0.12);
  });

  it('skips provisioned throughput and rows not priced per 1M tokens', () => {
    expect(
      index
        .get('Claude Opus 5.5')
        ?.has('ProvisionedThroughput_NoCommit_ModelUnits_Usage'),
    ).toBe(false);
    expect(index.get('Embed v4')?.has('Cohere_Embed_V4')).toBe(false);
  });

  it.each([null, {}, { products: {} }, { products: {}, terms: {} }])(
    'rejects a file without products or on-demand terms (%j)',
    (file) => {
      expect(() => indexPriceList(file)).toThrow(
        /no products or on-demand terms/,
      );
    },
  );

  it('skips malformed products and terms', () => {
    const file = {
      products: {
        A: 'not a record',
        B: {
          attributes: {
            feature: 'On-demand Inference',
            model: 1,
            usagetype: 'x',
          },
        },
        C: {
          attributes: {
            feature: 'On-demand Inference',
            model: 'M',
            usagetype: 'bad',
          },
        },
        D: {
          attributes: {
            feature: 'On-demand Inference',
            model: 'M',
            usagetype: 'R:R_input_tokens_standard-Units',
          },
        },
        E: {
          attributes: {
            feature: 'On-demand Inference',
            model: 'M',
            usagetype: 'R:R_output_tokens_standard-Units',
          },
        },
      },
      terms: {
        OnDemand: {
          D: {
            t: {
              priceDimensions: {
                d: { unit: '1M tokens', pricePerUnit: { USD: 'abc' } },
              },
            },
          },
          E: {
            t: 'not a record',
            u: { priceDimensions: { d: { unit: '1M tokens' } } },
          },
        },
      },
    };
    expect(indexPriceList(file).size).toBe(0);
  });
});

describe('ratesFor', () => {
  const index = indexPriceList(priceListFixture());
  const opus = index.get('Claude Opus 5.5')!;

  it('reads the standard rows for a geographic or in-region call', () => {
    expect(ratesFor(opus, 'standard')).toEqual({
      input: 4.4,
      output: 22,
      cacheRead: 0.22,
      cacheWrite: 5.5,
    });
  });

  it('reads the global rows for a global profile, ignoring long context and 1h writes', () => {
    expect(ratesFor(opus, 'global')).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite: 5,
    });
  });

  it('falls back to the 30-minute cache write when it is the only tier', () => {
    expect(ratesFor(index.get('OpenAI GPT-6.2 Sol')!, 'global')).toEqual({
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2.5,
    });
  });

  it('prefers the 5-minute cache write over the 30-minute one', () => {
    expect(ratesFor(index.get('Two Write Tiers')!, 'global')?.cacheWrite).toBe(
      1.25,
    );
  });

  it('prices an embedding model from InputTokenCount, the rest at 0', () => {
    expect(ratesFor(index.get('Embed v4')!, 'global')).toEqual({
      input: 0.12,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    });
  });

  it('returns null without an input price for the scope', () => {
    expect(ratesFor(index.get('OpenAI GPT-6.2 Sol')!, 'standard')).toBeNull();
  });
});
