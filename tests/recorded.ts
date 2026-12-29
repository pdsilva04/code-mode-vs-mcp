import recorded from './fixtures/recorded.json';
import { CHClient } from '../src/lib/ch-client';

const data = recorded as unknown as {
  recorded_at: string;
  responses: Record<string, { status: number; content_type: string; body: any }>;
};

export const RECORDED_AT = data.recorded_at;

export function recordedFetch() {
  const calls: string[] = [];
  const fetcher = (async (input: any) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    let r = data.responses[url];
    if (!r) {
      const u = new URL(url);
      if (u.pathname === '/search/companies') {
        const q = (u.searchParams.get('q') || '').trim().toLowerCase();
        for (const [key, value] of Object.entries(data.responses)) {
          const k = new URL(key);
          if (k.pathname === '/search/companies' && (k.searchParams.get('q') || '').trim().toLowerCase() === q) {
            r = value;
            break;
          }
        }
      }
    }
    if (!r) return new Response(JSON.stringify({ error: 'No recorded fixture for this request.' }), {
      status: 404, headers: { 'content-type': 'application/json' },
    });
    const body = r.body === null || r.body === undefined ? null
      : typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return new Response(body, { status: r.status, headers: { 'content-type': r.content_type || 'application/json' } });
  }) as typeof fetch;
  return { fetcher, calls };
}

export function recordedClient() {
  const r = recordedFetch();
  return {
    ...r,
    client: new CHClient('fixture-key', {
      fetcher: r.fetcher,
      sleep: async () => {},
      now: () => new Date('2026-12-28T12:00:00.000Z'),
    }),
  };
}
