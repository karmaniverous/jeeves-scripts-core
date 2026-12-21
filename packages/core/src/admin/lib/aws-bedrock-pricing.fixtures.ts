/**
 * @module admin/lib/aws-bedrock-pricing.fixtures
 *
 * A small AWS Price List file in the shape of `AmazonBedrockFoundationModels`
 * (us-east-1, checked 2026-12-21): an Anthropic model with standard, global,
 * long-context and 1-hour rows, an OpenAI model with only a 30-minute cache
 * write, a made-up model with both write tiers, an embedding model, and rows the index must skip.
 */

interface Row {
  model: string;
  usage: string;
  usd: string;
  unit?: string;
  feature?: string;
}

const ROWS: Row[] = [
  {
    model: 'Claude Opus 5.5',
    usage: 'input_tokens_standard',
    usd: '4.4000000000',
  },
  {
    model: 'Claude Opus 5.5',
    usage: 'input_tokens_global_standard',
    usd: '4.0000000000',
  },
  {
    model: 'Claude Opus 5.5',
    usage: 'output_tokens_standard',
    usd: '22.0000000000',
  },
  {
    model: 'Claude Opus 5.5',
    usage: 'output_tokens_global_standard',
    usd: '20.0000000000',
  },
  {
    model: 'Claude Opus 5.5',
    usage: 'cache_read_tokens_standard',
    usd: '0.2200000000',
  },
  {
    model: 'Claude Opus 5.5',
    usage: 'cache_read_tokens_global_standard',
    usd: '0.2000000000',
  },
  {
    model: 'Claude Opus 5.5',
    usage: 'cache_write_tokens_standard',
    usd: '5.5000000000',
  },
  {
    model: 'Claude Opus 5.5',
    usage: 'cache_write_tokens_global_standard',
    usd: '5.0000000000',
  },
  {
    model: 'Claude Opus 5.5',
    usage: 'cache_write_tokens_1h_global_standard',
    usd: '8.0000000000',
  },
  {
    model: 'Claude Opus 5.5',
    usage: 'input_tokens_long_ctx_global_standard',
    usd: '8.0000000000',
  },
  {
    model: 'OpenAI GPT-6.2 Sol',
    usage: 'input_tokens_global_standard',
    usd: '2.0000000000',
  },
  {
    model: 'OpenAI GPT-6.2 Sol',
    usage: 'output_tokens_global_standard',
    usd: '10.0000000000',
  },
  {
    model: 'OpenAI GPT-6.2 Sol',
    usage: 'cache_read_tokens_global_standard',
    usd: '0.1000000000',
  },
  {
    model: 'OpenAI GPT-6.2 Sol',
    usage: 'cache_write_tokens_30m_global_standard',
    usd: '2.5000000000',
  },
  {
    model: 'Two Write Tiers',
    usage: 'input_tokens_global_standard',
    usd: '1.0000000000',
  },
  {
    model: 'Two Write Tiers',
    usage: 'cache_write_tokens_global_standard',
    usd: '1.2500000000',
  },
  {
    model: 'Two Write Tiers',
    usage: 'cache_write_tokens_30m_global_standard',
    usd: '1.5000000000',
  },
  { model: 'Embed v4', usage: 'InputTokenCount', usd: '0.1200000000' },
  {
    model: 'Embed v4',
    usage: 'Cohere_Embed_V4',
    usd: '0.0000000200',
    unit: 'Embeddings',
  },
  {
    model: 'Claude Opus 5.5',
    usage: 'ProvisionedThroughput_NoCommit_ModelUnits_Usage',
    usd: '50.0000000000',
    feature: 'Provisioned Throughput Inference',
  },
];

/** The fixture file, as JSON.parse returns it. */
export function priceListFixture(): unknown {
  const products: Record<string, unknown> = {};
  const onDemand: Record<string, unknown> = {};
  ROWS.forEach((row, i) => {
    const sku = `SKU${String(i)}`;
    products[sku] = {
      sku,
      productFamily: 'Amazon Bedrock',
      attributes: {
        feature: row.feature ?? 'On-demand Inference',
        model: row.model,
        regionCode: 'us-east-1',
        usagetype: `USE1-MP:USE1_${row.usage}-Units`,
      },
    };
    onDemand[sku] = {
      [`${sku}.TERM`]: {
        priceDimensions: {
          [`${sku}.TERM.DIM`]: {
            unit: row.unit ?? '1M tokens',
            pricePerUnit: { USD: row.usd },
          },
        },
      },
    };
  });
  return { formatVersion: 'v1.0', products, terms: { OnDemand: onDemand } };
}
