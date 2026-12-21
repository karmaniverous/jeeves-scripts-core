/**
 * @module config/schema
 *
 * The single instance config schema (Decision 3, Decision 19):
 * instance settings (the template's constants), `paths` overrides,
 * `integrations`, `pipeline` (the template's `pipeline-config.json`, same keys),
 * `siloRouting` (silo routing), `jobs` deltas and the instance's own
 * `local` block (validated by the instance plugin).
 *
 * Rejects any literal secret value anywhere in the raw tree (Decision
 * 19; see `config/secret-guard.ts`), checked against the *raw* parsed
 * JSON before `z.object()` strips unrecognized keys — otherwise an
 * unknown key holding a secret would be silently dropped instead of
 * rejected.
 */

import { z } from 'zod';

import { claudeSchema } from './claude-schema.js';
import { integrationsSchema } from './integrations-schema.js';
import { jobsSchema } from './jobs-schema.js';
import { librarySchema } from './library-schema.js';
import { pathsSchema } from './paths-schema.js';
import { peopleSchema } from './people-schema.js';
import { pipelineSchema } from './pipeline-schema.js';
import { punchListSchema } from './punch-list-schema.js';
import { findSecretLiterals } from './secret-guard.js';
import { siloRoutingSchema } from './silo-schema.js';
import {
  skillReviewReportDirIssue,
  skillReviewSchema,
} from './skill-review-schema.js';
import { reportDirIssue } from './slack-channel-meta-schema.js';
import { slackConfigSchema } from './slack-schema.js';
import { tokenMetricsSchema } from './token-metrics-schema.js';
import { transcriptsSchema } from './transcripts-schema.js';
import { webhooksSchema } from './webhooks-schema.js';

/** The `instance` block: who this instance is and where it lives. */
export const instanceSchema = z.object({
  /** Instance name (e.g. `acme`). */
  name: z.string().min(1),
  /** Base directory every default path derives from. */
  baseDir: z.string().min(1),
});

/**
 * The plain config shape, with no secret-literal scan. Exported
 * separately so JSON Schema generation (`config/json-schema.ts`) has a
 * concrete object schema to introspect; use {@link configSchema} to
 * validate.
 */
export const configObjectSchema = z.object({
  /** JSON Schema reference for editor completion. */
  $schema: z.string().optional(),
  /** Instance identity and base directory. */
  instance: instanceSchema,
  /** Path overrides. */
  paths: pathsSchema.default({}),
  /** External tools and services. */
  integrations: integrationsSchema.default({
    gh: {},
    qdrant: {},
    gog: {},
    notion: {},
    jira: {},
    linear: {},
    x: { accounts: {} },
  }),
  /** Mail, calendar and refs (the template's `pipeline-config.json`). */
  pipeline: pipelineSchema.optional(),
  /** Data silos (Decision 28). */
  siloRouting: siloRoutingSchema.default({ silos: {} }),
  /** What this instance decides about Slack channels (Decision 9). */
  slack: slackConfigSchema.default(() => slackConfigSchema.parse({})),
  /** Which accounts and emails belong to one person (Decision 34). */
  people: peopleSchema.default({}),
  /** Public repo subdirectories mirrored into the content tree (`library-sync-mirrors`). */
  library: librarySchema.default({ mirrors: [] }),
  /** Where `claude-drain` files Claude transcripts and records; absent: it skips. */
  claude: claudeSchema.optional(),
  /** The instance's daily punch list (`punch-list-*`); absent: both runnables skip. */
  punchList: punchListSchema.optional(),
  /** Where `transcripts-fetch-video` files and caches transcripts. */
  transcripts: transcriptsSchema.optional(),
  /** The daily Skill Workshop review (`admin-review-skill-proposals`); absent: it skips. */
  skillReview: skillReviewSchema.optional(),
  /** Retention and noise for webhook payloads no route matches (#69). */
  webhooks: webhooksSchema.optional(),
  /** Bedrock naming and pricing for token metrics (#124); absent: application profile ARNs stay as called and can't be priced. */
  tokenMetrics: tokenMetricsSchema.optional(),
  /** Per-job deltas. */
  jobs: jobsSchema,
  /**
   * The instance's own block: core never reads it; the instance plugin's
   * `configSchema` validates it and `localConfig()` returns it.
   */
  local: z.unknown().optional(),
});

/**
 * Scans the raw input for literal secret values, then validates it
 * against {@link configObjectSchema}. Scanning first (rather than via
 * `superRefine` on the object schema) means a secret under a key the
 * schema doesn't recognize is rejected instead of silently stripped.
 */
export const configSchema = z
  .unknown()
  .superRefine((data, ctx) => {
    for (const finding of findSecretLiterals(data)) {
      ctx.addIssue({
        code: 'custom',
        message: `"${finding.key}" must not hold a literal secret value; use { "secretRef": "<name>" } or a credential file path instead.`,
        path: finding.path,
      });
    }
  })
  // Cross-key rules run on a refined copy, so the exported object schemas
  // keep no refinement (`.pick()`/`.omit()` work on them).
  .pipe(
    configObjectSchema.superRefine((config, ctx) => {
      const slack = reportDirIssue(config.slack);
      const issues = [
        ...(slack === undefined
          ? []
          : [{ ...slack, path: ['slack', ...slack.path] }]),
        ...[skillReviewReportDirIssue(config)].filter((i) => i !== undefined),
      ];
      for (const issue of issues)
        ctx.addIssue({
          code: 'custom',
          path: issue.path,
          message: issue.message,
        });
    }),
  );

/** A validated instance config. */
export type Config = z.infer<typeof configSchema>;
/** Parsed `instance` block. */
export type InstanceConfig = z.infer<typeof instanceSchema>;

export {
  type IntegrationsConfig,
  type XAccountConfig,
} from './integrations-schema.js';
export { type JobDelta, type JobsConfig } from './jobs-schema.js';
export {
  type LibraryConfig,
  type LibraryMirror,
  type LibrarySiteLinks,
} from './library-schema.js';
export { type PathsConfigInput } from './paths-schema.js';
export {
  type AccountConfig,
  type BucketsConfig,
  type EmailConfig,
  type ImapConnection,
  type PipelineConfig,
} from './pipeline-schema.js';
export {
  type GitHubOrgEntry,
  type GitHubOrgSpec,
  type SiloConfig,
  type SiloRoutingConfig,
} from './silo-schema.js';
export {
  type SkillReviewBlock,
  skillReviewSchema,
} from './skill-review-schema.js';
