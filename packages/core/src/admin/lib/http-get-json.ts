/**
 * @module http-get-json
 *
 * The HTTP GET every price source uses (OpenRouter model lookups and the
 * AWS Price List download): global fetch with a per-request timeout,
 * returning the status and the parsed JSON body. Network IO only.
 */

/** Per-request timeout for every price-source request, in ms. */
export const HTTP_TIMEOUT_MS = 15_000;

/** HTTP GET returning status and parsed JSON body (null when not JSON). */
export type JsonFetcher = (
  url: string,
) => Promise<{ status: number; body: unknown }>;

/**
 * Production {@link JsonFetcher}: global fetch with
 * {@link HTTP_TIMEOUT_MS}.
 *
 * @param url - URL to GET.
 * @returns Status and parsed JSON body (null when the body is not JSON).
 */
export async function httpGetJson(
  url: string,
): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}
