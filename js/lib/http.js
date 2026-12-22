const RETRY_DELAY_MS = 1500;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Fetches JSON and throws a readable error for HTTP failures and for the { error } bodies that
 * ArcGIS and NOAA send with a 200 status.
 *   retries    extra attempts when a free API is rate-limited or briefly down
 *   timeoutMs  cancels the request after this long
 *   other options go straight to fetch()
 */
export async function getJSON(url, { retries = 0, timeoutMs, ...options } = {}) {
  const { host } = new URL(url);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { ...options, signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined });
    if (res.ok) {
      const json = await res.json();
      if (json.error) throw new Error(json.error.message || `${host} returned an error`);
      return json;
    }
    const busy = res.status === 429 || res.status >= 500;
    if (!busy || attempt >= retries) throw new Error(`${host} returned ${res.status}`);
    await wait(RETRY_DELAY_MS * (attempt + 1));
  }
}
