import { readLimited } from './provenance';

export const API = 'https://api.company-information.service.gov.uk';
export const DOC_HOSTS = new Set([
  'document-api.company-information.service.gov.uk',
  'document-api.companieshouse.gov.uk',
]);

export class CHError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryable = false,
    public retry_after_seconds: number | null = null,
  ) {
    super(message);
    this.name = 'CHError';
  }
}

export interface Fetched<T> {
  data: T;
  retrieved_at: string;
}

export interface ClientOptions {
  fetcher?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  now?: () => Date;
}

export function documentMetadataUrl(link: string): string {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    throw new CHError('Invalid Companies House document link.', 400);
  }
  const m = u.pathname.match(/^\/document\/([A-Za-z0-9_-]+)$/);
  if (
    u.protocol !== 'https:' || !DOC_HOSTS.has(u.hostname) ||
    u.username || u.password || u.port || u.search || u.hash || !m
  ) {
    throw new CHError('Untrusted Companies House document link.', 400);
  }
  return `https://document-api.company-information.service.gov.uk/document/${m[1]}`;
}

function allowedDocumentRedirect(u: URL): boolean {
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const h = u.hostname.toLowerCase();
  return (
    DOC_HOSTS.has(h) ||
    (h === 's3.eu-west-2.amazonaws.com' && u.pathname.startsWith('/document-api-images-live.ch.gov.uk/')) ||
    h === 'document-api-images-live.ch.gov.uk.s3.eu-west-2.amazonaws.com' ||
    h === 'document-api-images-prod.s3.eu-west-2.amazonaws.com'
  );
}

export class CHClient {
  private cache = new Map<string, Promise<Fetched<any>>>();
  private fetcher: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private timeoutMs: number;
  public now: () => Date;
  public requests = 0;
  private active = 0;
  private queue: (() => void)[] = [];

  constructor(private key: string | undefined, options: ClientOptions = {}) {
    this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.now = options.now ?? (() => new Date());
  }

  private async limited<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= 6) await new Promise<void>(r => this.queue.push(r));
    else this.active++;
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    }
  }

  private cached<T>(key: string, fn: () => Promise<T>): Promise<Fetched<T>> {
    if (!this.cache.has(key)) {
      const p = fn().then(data => ({ data, retrieved_at: this.now().toISOString() }));
      this.cache.set(key, p);
    }
    return this.cache.get(key)!;
  }

  json<T = any>(path: string): Promise<Fetched<T>> {
    if (!path.startsWith('/') || path.startsWith('//')) {
      return Promise.reject(new CHError('Invalid API path.', 400));
    }
    return this.cached(API + path, () => this.request<T>(API + path, 'application/json'));
  }

  metadata(link: string): Promise<Fetched<any>> {
    try {
      const url = documentMetadataUrl(link);
      return this.cached(url, () => this.request(url, 'application/json'));
    } catch (e) {
      return Promise.reject(e);
    }
  }

  xhtml(link: string): Promise<Fetched<string>> {
    try {
      const url = documentMetadataUrl(link) + '/content';
      return this.cached(url, () => this.request<string>(url, 'application/xhtml+xml', true));
    } catch (e) {
      return Promise.reject(e);
    }
  }

  private retryDelay(headers: Headers): number {
    const retry = headers.get('Retry-After');
    if (retry) {
      const seconds = Number(retry);
      if (Number.isFinite(seconds)) return Math.max(0, seconds);
      const date = Date.parse(retry);
      if (Number.isFinite(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000));
    }
    const reset = headers.get('X-Ratelimit-Reset');
    if (reset) {
      const n = Number(reset);
      if (Number.isFinite(n)) {
        const ms = n > 1e12 ? n : n * 1000;
        return Math.max(0, Math.ceil((ms - Date.now()) / 1000));
      }
    }
    return 5;
  }

  private async request<T>(url: string, accept: string, document = false): Promise<T> {
    if (!this.key) throw new CHError('COMPANIES_HOUSE_API_KEY is not configured.', 500);
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await this.limited(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
          this.requests++;
          let response = await this.fetcher(url, {
            headers: { Authorization: 'Basic ' + btoa(this.key + ':'), Accept: accept },
            redirect: 'manual',
            signal: controller.signal,
          });
          const remaining =
            response.headers.get('X-Ratelimit-Remain') ??
            response.headers.get('X-Ratelimit-Remaining');
          if (remaining !== null || response.status === 429) {
            console.log(JSON.stringify({
              event: 'companies_house_rate_limit',
              status: response.status,
              remaining,
              limit: response.headers.get('X-Ratelimit-Limit'),
              reset: response.headers.get('X-Ratelimit-Reset'),
            }));
          }
          if (response.status === 429) {
            const wait = this.retryDelay(response.headers);
            await response.body?.cancel();
            return { retry: wait, error: new CHError('Companies House rate limit reached.', 429, true, wait) };
          }
          if (response.status >= 500) {
            await response.body?.cancel();
            return { retry: 1, error: new CHError(`Companies House returned ${response.status}.`, response.status, true) };
          }
          if (document) {
            let redirects = 0;
            while ([301, 302, 303, 307, 308].includes(response.status)) {
              const location = response.headers.get('Location');
              await response.body?.cancel();
              if (!location || ++redirects > 3) throw new CHError('Invalid document redirect.', 502);
              const next = new URL(location, url);
              if (!allowedDocumentRedirect(next)) throw new CHError('Untrusted document redirect blocked.', 502);
              this.requests++;
              response = await this.fetcher(next.toString(), {
                headers: { Accept: accept },
                redirect: 'manual',
                signal: controller.signal,
              });
            }
          }
          if (!response.ok) {
            await response.body?.cancel();
            const message =
              response.status === 404 ? 'Companies House record not found.' :
              response.status === 401 || response.status === 403 ? 'Companies House rejected the API credentials.' :
              `Companies House returned ${response.status}.`;
            throw new CHError(message, response.status);
          }
          if (document) {
            const type = (response.headers.get('content-type') || '').toLowerCase();
            if (!type.includes('xhtml') && !type.includes('xml') && !type.includes('text/html')) {
              await response.body?.cancel();
              throw new CHError('Companies House did not return structured accounts.', 422);
            }
            return { data: await readLimited(response, 8_000_000) as T };
          }
          return { data: JSON.parse(await readLimited(response, 4_000_000)) as T };
        } catch (e) {
          if (e instanceof CHError) throw e;
          if (e instanceof Error && e.message.startsWith('Response exceeds')) {
            throw new CHError(e.message, 413);
          }
          return {
            retry: 1,
            error: new CHError(
              controller.signal.aborted ? 'Companies House request timed out.' : 'Companies House request failed.',
              502,
              true,
            ),
          };
        } finally {
          clearTimeout(timer);
        }
      });
      if ('data' in result) return result.data as T;
      if (attempt === 0 && result.retry <= 30) {
        await this.sleep(result.retry * 1000);
        continue;
      }
      throw result.error;
    }
    throw new CHError('Companies House request failed.', 502, true);
  }

  async list(path: string, options: { category?: string; pageSize?: number; maxPages?: number } = {}) {
    const pageSize = options.pageSize ?? 100;
    const maxPages = options.maxPages ?? 5;
    const items: any[] = [];
    let start = 0;
    let total: number | undefined;
    let complete = false;
    let reason = '';
    let retrieved_at = this.now().toISOString();
    let first: any = null;

    for (let page = 0; page < maxPages; page++) {
      const q = new URLSearchParams({ items_per_page: String(pageSize), start_index: String(start) });
      if (options.category) q.set('category', options.category);
      let r: Fetched<any>;
      try {
        r = await this.json(`${path}?${q}`);
      } catch (e) {
        if (page === 0) throw e;
        reason = 'A later page could not be retrieved.';
        break;
      }
      retrieved_at = r.retrieved_at;
      if (!first) first = r.data;
      const batch: any[] = Array.isArray(r.data.items) ? r.data.items : [];
      const reported = r.data.total_results ?? r.data.total_count;
      if (typeof reported === 'number' && (page === 0 || reported > 0)) total = reported;
      items.push(...batch);
      start += batch.length;
      if (total !== undefined && items.length >= total) {
        complete = true;
        break;
      }
      if (batch.length === 0) {
        complete = total === undefined || total === 0;
        if (!complete) reason = 'Companies House returned an empty page before the reported total.';
        break;
      }
      if (total === undefined && batch.length < pageSize) {
        complete = true;
        break;
      }
      if (page === maxPages - 1) reason = `Stopped after ${maxPages} pages.`;
    }
    return { items, total: total ?? items.length, complete, reason, retrieved_at, first };
  }
}

export function isNotFound(e: unknown): boolean {
  return e instanceof CHError && e.status === 404;
}

export function errorMessage(e: unknown): string {
  if (e instanceof CHError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Unknown error.';
}
