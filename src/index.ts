import { createLegacyMcpHandler } from 'agents/mcp';
import { CHClient } from './lib/ch-client';
import { readLimited } from './lib/provenance';
import { createState, createUpstreamServer, MAX_TOOL_CALLS, structuredError } from './upstream';
import { createCodeServer } from './codemode';
import { checkEligibility } from './judgment/size-gate';
import { buildBrief } from './judgment/business-brief';

export interface Env {
  COMPANIES_HOUSE_API_KEY?: string;
  LOADER?: WorkerLoader;
}

export interface AppOptions {
  client?: () => CHClient;
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

function localHost(host: string): URL | null {
  try {
    const u = new URL(`http://${host}`);
    if (!LOCAL.has(u.hostname) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) return null;
    return u;
  } catch {
    return null;
  }
}

export function validateLocalRequest(request: Request): string | null {
  const url = new URL(request.url);
  if (!LOCAL.has(url.hostname)) return 'Only local requests are allowed.';
  const host = request.headers.get('Host');
  if (host !== null) {
    const h = localHost(host);
    if (!h || h.host !== url.host) return 'Invalid Host header.';
  }
  const origin = request.headers.get('Origin');
  if (origin !== null) {
    let o: URL;
    try { o = new URL(origin); } catch { return 'Invalid Origin header.'; }
    if (o.origin !== url.origin) return 'Cross-origin requests are not allowed.';
  }
  const site = request.headers.get('Sec-Fetch-Site');
  if (site === 'cross-site' && (url.pathname.startsWith('/api/') || url.pathname === '/mcp' || url.pathname === '/codemode')) {
    return 'Cross-site requests are not allowed.';
  }
  return null;
}

function secure(response: Response, extra: Record<string, string> = {}): Response {
  const headers = new Headers(response.headers);
  headers.delete('Access-Control-Allow-Origin');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function json(data: any, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

export function createApp(options: AppOptions = {}) {
  return {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const invalid = validateLocalRequest(request);
      if (invalid) return secure(json({ error: { code: 'forbidden', message: invalid } }, 403));
      const url = new URL(request.url);
      const started = Date.now();
      const client = options.client ? options.client() : new CHClient(env.COMPANIES_HOUSE_API_KEY);
      const includeBrief = url.searchParams.get('brief') !== '0';
      const state = createState(client, url.origin, includeBrief);
      const metrics = () => ({
        'X-Upstream-Requests': String(client.requests),
        'X-Tool-Calls': String(state.calls),
        'X-Intermediate-Bytes': String(state.intermediateBytes),
        'Server-Timing': `app;dur=${Date.now() - started}`,
      });

      try {
        if (url.pathname === '/mcp' || url.pathname === '/codemode') {
          let body: any;
          if (request.method === 'POST') {
            let text: string;
            try {
              text = await readLimited(new Response(request.body), 64_000);
            } catch {
              return secure(json({ error: { code: 'request_too_large', message: 'Request body is too large.' } }, 413));
            }
            try { body = JSON.parse(text); } catch {
              return secure(json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400));
            }
            const batch = Array.isArray(body) ? body : [body];
            if (batch.length > MAX_TOOL_CALLS) {
              return secure(json({ error: { code: 'tool_call_limit', message: 'Too many requests in one batch.' } }, 400));
            }
            request = new Request(request.url, { method: request.method, headers: request.headers, body: text });
          }
          const server = url.pathname === '/codemode'
            ? await createCodeServer(state, env.LOADER)
            : createUpstreamServer(state);
          const handler = createLegacyMcpHandler(server, {
            route: url.pathname,
            sessionIdGenerator: undefined,
            enableJsonResponse: true,
          } as any);
          const response = await handler(request, env, ctx);
          const text = await response.text();
          return secure(new Response(text, { status: response.status, headers: response.headers }), metrics());
        }

        if (request.method !== 'GET') return secure(json({ error: { code: 'method_not_allowed', message: 'This service is read-only.' } }, 405));

        // Used to build the answer key without a language model.
        if (url.pathname === '/api/brief') {
          const n = url.searchParams.get('company') || '';
          const website = url.searchParams.get('website') || undefined;
          if (website && website.length > 2048) return secure(json({ error: { code: 'invalid_request', message: 'Website URL is too long.' } }, 400));
          const gate = await checkEligibility(client, n);
          if (gate.refused) return secure(json(gate), metrics());
          return secure(json(await buildBrief(client, n, website, url.origin)), metrics());
        }
        return secure(json({ error: { code: 'not_found', message: 'Not found.' } }, 404));
      } catch (e) {
        const err = structuredError(e);
        const status = err.error.code === 'not_found' ? 404 : err.error.code === 'invalid_request' ? 400 : 502;
        return secure(json(err, status), metrics());
      }
    },
  };
}

export default createApp();
