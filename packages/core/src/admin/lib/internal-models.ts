/**
 * @module admin/lib/internal-models
 *
 * OpenClaw's internal model ids (`openclaw/*`, `clawdbot/*`): routing
 * entries with no provider price. They are priced at zero and never block
 * token-metrics collection or a rate-card refresh (#108). Pure.
 */

/** Model-id prefixes for internal routing entries (always priced at 0). */
const INTERNAL_PREFIXES = ['openclaw/', 'clawdbot/'];

/**
 * Whether a model id is an internal routing entry with no provider price
 * (e.g. `openclaw/delivery-mirror`, `openclaw/automation-result`).
 */
export function isInternalModel(modelId: string): boolean {
  return INTERNAL_PREFIXES.some((p) => modelId.startsWith(p));
}

/** The models seen in a scan that aren't on the rate card, by kind. */
export interface OffCardModels {
  /** Internal ids, priced at zero. */
  internal: string[];
  /** Provider models: collection stops until the card prices them. */
  unknown: string[];
}

/**
 * Split the models a scan saw that aren't on the rate card into internal
 * ids (priced at zero) and unknown provider models (which block a write).
 */
export function offCardModels(
  seen: Iterable<string>,
  known: Readonly<Record<string, unknown>>,
): OffCardModels {
  const off = [...seen].filter((m) => !(m in known));
  return {
    internal: off.filter(isInternalModel),
    unknown: off.filter((m) => !isInternalModel(m)),
  };
}

/** The info line for each internal id priced at zero, once per run. */
export const internalModelLine = (id: string): string =>
  `[token-metrics] internal model ${id} priced at zero`;
