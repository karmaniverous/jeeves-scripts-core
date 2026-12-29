/**
 * Report-only policies for tests (`ReportOnlyPolicy` stand-ins for
 * `reportOnlyFor`).
 *
 * @module config/report-only.test-helper
 */

import type { ReportOnlyPolicy } from './report-only.js';

/** No account is report-only. */
export const noneReportOnly: ReportOnlyPolicy = () => false;
