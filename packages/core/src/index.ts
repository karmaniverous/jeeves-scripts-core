/**
 * `@karmaniverous/jeeves-scripts-core`: shared Jeeves scripts domains,
 * runnable registry and CLI for `jeeves-scripts` instance repos.
 *
 * The root export is the only API instance code builds on (Decision 7,
 * design §3): the config API, `constants()`, `defineRunnable` (Decisions 4, 40,
 * 49), the plugin API (`definePlugin`, `override`, `localConfig`) and the
 * utilities (the task-file dispatcher and its date helpers,
 * worker dispatch with job-side Slack I/O, the readers for other
 * components' own config, the `gh` helpers, token-metrics queries, the
 * email address-list parser and Gmail DKIM check, the document converters, the runnable argument parser, the Slack Web API
 * client, retry and JSON file helpers). No other built module is exported; the CLI entry
 * point is the separate `@karmaniverous/jeeves-scripts-core/cli` export.
 *
 * @packageDocumentation
 */

export {
  getTokenMetrics,
  type TokenMetricsBound,
  type TokenMetricsOptions,
} from './admin/token-metrics.js';
export type {
  ChannelBucket,
  Channels,
  Costs,
  ModelBucket,
  Models,
  Ref,
  TokenBucket,
  TokenCategory,
  Tokens,
} from './admin/types/token-metrics.js';
export {
  instanceConfigCheck,
  type InstanceConfigCheckDeps,
} from './cli/config-check.js';
export type { LoadPluginDeps } from './cli/load-plugin.js';
export * from './config/index.js';
export { convertDocxToMd } from './convert/docx-to-md.js';
export type { ConvertResult } from './convert/lib/convert-files.js';
export { convertPdfToMd } from './convert/pdf-to-md.js';
export {
  type RenderedPdfPage,
  renderPdfPages,
  type RenderPdfPagesOptions,
} from './convert/pdf-to-png.js';
export * from './dispatchers/lib/briefing.js';
export {
  DIGEST_TIMEZONE_REF,
  digestTimeZone,
} from './dispatchers/lib/digest-timezone.js';
export * from './dispatchers/lib/task-file-dispatcher.js';
export {
  extractEmailAddress,
  parseAddressList,
  type ParsedAddress,
  parseFirstAddress,
  splitAddressList,
} from './email/google-workspace/respond/address.js';
export {
  checkDkim,
  type DkimCheckResult,
  type DkimClauseResult,
  isDkimDomainMatch,
  isGappssmtpAlias,
  parseAuthenticationResults,
  type ParsedAuthResults,
  TRUSTED_AUTHSERV_ID,
} from './email/google-workspace/respond/dkim.js';
export * from './lib/component-config.js';
export { type Constants, constants } from './lib/constants.js';
export { dateInZone, deliverReport, reportPath } from './lib/dated-report.js';
export {
  dayOfWeek,
  formatDate,
  relativeDays,
  requireTimeZone,
  withDateContext,
} from './lib/dates.js';
export {
  type DispatcherFlags,
  dispatcherFlags,
} from './lib/dispatcher-flags.js';
export { readStdinJson } from './lib/entity-store.js';
export {
  gh,
  ghApi,
  ghJson,
  type GhJsonOptions,
  type GhOptions,
  type GhResult,
  setupGhConfig,
} from './lib/gh.js';
export { type GogRunner, type GogRunOptions, gogWithRetry } from './lib/gog.js';
export { isTransientGogError } from './lib/gog-errors.js';
export { isRecord } from './lib/is-record.js';
export {
  readJsonFile,
  readJsonFileIfExists,
  writeJsonFile,
} from './lib/json-file.js';
export * from './lib/meta-config.js';
export * from './lib/openclaw-config.js';
export { pruneRuns, runId } from './lib/run-dirs.js';
export * from './lib/runner-config.js';
export {
  type Fetch,
  type FetchResponse,
  linkBeforeWorker,
  type LinkRequest,
  liveReportLink,
  readServerAccess,
  type ReportLink,
  resolvePublicUrl,
  type ServerAccess,
  serverAccessFrom,
  type ServerLinkConfig,
  slackLink,
} from './lib/server-link.js';
export {
  createSlackClient,
  SlackApiError,
  type SlackClient,
  type SlackClientOptions,
  type SlackFileUpload,
  type SlackPostedMessage,
  type SlackPostMessageOptions,
  type SlackResponse,
} from './lib/slack-client.js';
export { decodeSlack, escapeSlack } from './lib/slack-text.js';
export * from './lib/task-template.js';
export { dispatchWithSlack } from './lib/worker-slack/run.js';
export { normalizeSlackTarget } from './lib/worker-slack/slack-target.js';
export * from './lib/worker-slack/worker-slack-config.js';
export type { WorkerSlackResult } from './lib/worker-slack/worker-slack-job.js';
export { parsePunchList } from './punch-list/model/parse.js';
export { renderPunchList } from './punch-list/model/render.js';
export {
  type ListEntry,
  listEntrySchema,
  type Milestone,
  milestoneSchema,
  type PunchList,
  punchListModelSchema,
} from './punch-list/model/types.js';
export {
  defineRunnable,
  isJobModule,
  type JobCallContext,
  type JobConfigOf,
  type JobContext,
  jobContextSchema,
  type JobDeclaration,
  jobDeclarationSchema,
  type JobModule,
  type JobPrerequisite,
  type JobRun,
  type NoFlags,
  type RunnableConfigSchema,
} from './runnables/define-runnable.js';
export * from './runnables/deprecated.js';
export type { JobManifest, ManifestEntry } from './runnables/manifest.js';
export {
  definePlugin,
  isJobOverride,
  isPlugin,
  type JobOverride,
  type JobOverrideDeclaration,
  jobOverrideDeclarationSchema,
  localConfig,
  type LocalConfigSchema,
  override,
  type Plugin,
  type PluginDeclaration,
  pluginDeclarationSchema,
} from './runnables/plugin.js';
export type { RegistryEntry } from './runnables/registry.js';
export {
  argFlag,
  argOptional,
  type ArgSpec,
  argValue,
  type ArgValueOptions,
  exponentialBackoff,
  type FlagSpec,
  type OptionalSpec,
  type ParsedArgs,
  parseRunnableArgs,
  positionalArgs,
  retryAsync,
  type RetryPolicy,
  retrySync,
  unknownArgs,
  type ValueSpec,
} from '@karmaniverous/jeeves';
