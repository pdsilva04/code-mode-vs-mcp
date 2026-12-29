import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';
import { createApp } from '../src/index';
import { mockClient, mockCompany, MockCompany } from './helpers';
import { TOOLS } from '../src/upstream';

const ctx: any = { waitUntil() {}, passOnException() {}, props: {} };

function setup(companies: MockCompany[] = [mockCompany()]) {
  const m = mockClient(companies);
  const app = createApp({ client: () => m.client });
  let id = 0;
  async function rpc(path: string, method: string, params: any = {}, headers: Record<string, string> = {}) {
    const response = await app.fetch(new Request(`http://127.0.0.1:8787${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    }), env as any, ctx);
    const text = await response.text();
    let body: any;
    try { body = JSON.parse(text); } catch {
      const line = text.split('\n').find(l => l.startsWith('data:'));
      body = line ? JSON.parse(line.slice(5)) : { raw: text };
    }
    return { response, body };
  }
  async function call(path: string, name: string, args: any = {}) {
    const r = await rpc(path, 'tools/call', { name, arguments: args });
    const text = r.body?.result?.content?.map((c: any) => c.text || '').join('') ?? '';
    let data: any;
    try { data = JSON.parse(text); } catch { data = text || r.body; }
    return { ...r, data, isError: !!r.body?.result?.isError || !!r.body?.error };
  }
  const code = (source: string, path = '/codemode') => call(path, 'code', { code: source });
  return { ...m, app, rpc, call, code };
}

describe('MCP endpoints', () => {
  it('lists standard tools and the single Code Mode tool', async () => {
    const s = setup();
    const a = await s.rpc('/mcp', 'tools/list');
    expect(a.body.result.tools.map((t: any) => t.name).sort()).toEqual(Object.keys(TOOLS).sort());
    const b = await s.rpc('/codemode', 'tools/list');
    expect(b.body.result.tools.map((t: any) => t.name)).toEqual(['code']);
    const c = await s.rpc('/mcp?brief=0', 'tools/list');
    expect(c.body.result.tools.some((t: any) => t.name === 'build_business_brief')).toBe(false);
  });

  it('returns eligible company data and removes personal fields', async () => {
    const s = setup();
    const search = await s.call('/mcp', 'search_company', { query: 'Example' });
    expect(search.data.items[0]).toEqual({
      company_name: 'EXAMPLE MANUFACTURING LIMITED',
      company_number: '01234567',
      company_status: 'active',
      locality: 'Leeds',
    });
    const officers = await s.call('/mcp', 'get_officers', { company_number: '1234567' });
    expect(officers.data.items).toHaveLength(3);
    const text = JSON.stringify(officers.data);
    expect(text).not.toContain('date_of_birth');
    expect(text).not.toContain('Private address');
    expect(text).not.toContain('appointments');
  });

  it.each([
    ['micro', { type: 'micro-entity' }],
    ['small', { turnover: 2_000_000 }],
    ['pdf', { format: 'pdf_only' as const }],
    ['unknown', { turnover: null }],
  ])('enforces the gate on both endpoints for %s companies', async (_name, options) => {
    const s = setup([mockCompany('01234567', options as any)]);
    const detailed = Object.keys(TOOLS).filter(n => n !== 'search_company' && n !== 'get_bank_rate');
    const expected = (await s.call('/mcp', detailed[0], { company_number: '01234567' })).data;
    expect(expected.refused).toBe(true);
    for (const name of detailed.slice(1)) {
      const r = await s.call('/mcp', name, { company_number: '01234567' });
      expect(r.data).toEqual(expected);
    }
    const c = await s.code(`async () => {
      const out = {};
      for (const name of ${JSON.stringify(detailed)}) out[name] = await codemode[name]({ company_number: "01234567" });
      return out;
    }`);
    expect(c.isError, JSON.stringify(c.data)).toBe(false);
    for (const name of detailed) expect(c.data[name]).toEqual(expected);
    const brief = await s.app.fetch(new Request('http://127.0.0.1:8787/api/brief?company=01234567'), env as any, ctx);
    expect(await brief.json()).toEqual(expected);
    expect(s.calls.some(c => c.url.includes('/officers'))).toBe(false);
  });

  it('executes Code Mode with a shared request cache', async () => {
    const s = setup();
    const r = await s.code(`async () => {
      const [a, b] = await Promise.all([
        codemode.get_company_profile({ company_number: "01234567" }),
        codemode.get_accounts_snapshot({ company_number: "01234567" })
      ]);
      return { name: a.company_name, turnover: b.periods[0].turnover };
    }`);
    expect(r.isError, JSON.stringify(r.data)).toBe(false);
    expect(r.data).toEqual({ name: 'EXAMPLE MANUFACTURING LIMITED', turnover: 12000000 });
    const profiles = s.calls.filter(c => c.url.endsWith('/company/01234567'));
    expect(profiles).toHaveLength(1);
  });

  it('isolates the sandbox from network and secrets', async () => {
    const s = setup();
    const r = await s.code(`async () => {
      const out = {};
      try { await fetch("https://example.com"); out.fetch = "allowed"; } catch { out.fetch = "blocked"; }
      try {
        const net = await import("cloudflare:sockets");
        const socket = net.connect("example.com:80");
        await socket.opened;
        await socket.writable.getWriter().write(new TextEncoder().encode("test"));
        out.connect = "allowed";
      } catch { out.connect = "blocked"; }
      out.env = typeof env === "undefined" ? null : Object.keys(env);
      out.process = typeof process === "undefined" ? null : (process.env?.COMPANIES_HOUSE_API_KEY ?? null);
      return out;
    }`);
    expect(r.isError, JSON.stringify(r.data)).toBe(false);
    expect(r.data.fetch).toBe('blocked');
    expect(r.data.connect).toBe('blocked');
    expect(r.data.process).toBeNull();
    expect(JSON.stringify(r.data)).not.toContain('test-key-not-real');
  });

  it('enforces the tool-call limit in Code Mode', async () => {
    const s = setup();
    const r = await s.code(`async () => {
      for (let i = 0; i < 31; i++) {
        try { await codemode.get_bank_rate({}); } catch {}
      }
      return { done: true };
    }`);
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.data)).toContain('30');
  });

  it('blocks foreign hosts and origins', async () => {
    const s = setup();
    for (const path of ['/mcp', '/codemode']) {
      const r = await s.rpc(path, 'tools/list', {}, { Origin: 'https://evil.example' });
      expect(r.response.status).toBe(403);
    }
    const host = await s.app.fetch(new Request('http://evil.example/api/brief'), env as any, ctx);
    expect(host.status).toBe(403);
  });

  it('returns structured errors for invalid input', async () => {
    const s = setup();
    const r = await s.call('/mcp', 'get_company_profile', { company_number: '../bad' });
    expect(r.isError).toBe(true);
    expect(r.data.error.code).toBe('invalid_request');
  });
});
