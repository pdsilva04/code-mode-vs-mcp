import { DynamicWorkerExecutor, Executor } from '@cloudflare/codemode';
import { codeMcpServer } from '@cloudflare/codemode/mcp';
import { byteLength, capResult, createUpstreamServer, INSTRUCTIONS, MAX_RESULT_BYTES, RequestState } from './upstream';

const OUTPUT_TYPES = `
type Source = { source_url: string; retrieved_at: string; as_of: string | null };
type Gap = { field: string; reason: string; message: string };
type Common = { coverage: { status: "complete" | "partial" | "unavailable" | "not_applicable"; reason?: string }; sources: Source[]; gaps: Gap[] };
type Refusal = { refused: true; company_number: string; company_name: string; status: "below_threshold" | "eligibility_unknown"; label: string; reason: string; latest_filing: object | null };
type Observation = { indicator: string; geography: string; industry: string | null; size_band: string | null; period: string; value: number | null; unit: string; source_url: string; publication_date: string | null };
type Series = { title: string; industry: string | null; mapping: string; mapping_note: string; observations: Observation[] };
type Change = { start_period: string; end_period: string; start_value: number | null; end_value: number | null; absolute_change: number | null; percent_change: number | null; basis: string };
type FinancialPeriod = {
  period_start: string | null; period_end: string; basis: "group" | "company";
  turnover: number | null; operating_profit: number | null; profit_loss: number | null;
  fixed_assets: number | null; current_assets: number | null; debtors: number | null; cash: number | null;
  creditors_within_one_year: number | null; creditors_after_one_year: number | null;
  net_assets: number | null; employees: number | null; sources?: Source[];
};
// Detailed results are either a Refusal or the corresponding result below.
type Outputs = {
  search_company: Common & { items: { company_name: string; company_number: string; company_status: string | null; locality: string | null }[] };
  get_company_profile: Common & { company_name: string; company_number: string; company_status: string; type: string; date_of_creation: string; sic_codes: { code: string; description: string; section: string; section_description: string }[]; previous_names: object[] };
  get_officers: Common & { items: { name: string; role: string; role_description: string; appointed_on: string | null; resigned_on: string | null }[]; note?: string };
  get_persons_with_significant_control: Common & { items: { name: string; kind: string; natures_of_control: { code: string; description: string }[]; notified_on: string | null; ceased_on: string | null }[]; note?: string };
  get_charges: Common & { items: { status: string; created_on: string | null; satisfied_on: string | null; persons_entitled: string[]; classification: string | null }[]; note: string };
  get_filing_history: Common & { items: { date: string; type: string; category: string; description: string; source_url: string }[] };
  get_insolvency: Common & { items: { type: string; dates: { type: string; date: string }[] }[] };
  get_accounts_snapshot: Common & { periods: FinancialPeriod[]; primary_basis: "group" | "company"; filings: object[]; latest_filing: object; accounts_age_days: number | null };
  describe_business: Common & { summary: string; sic_codes: object[]; principal_activities: string | null; website: object | null; evidence: string; disagreements: string[] };
  get_bank_rate: Common & { current: Observation | null; observations: Observation[] };
  get_industry_context: Common & { output: Series & { five_year_change: Change | null }; business_survey: Series; business_population: Series; insolvencies: Series; company_size_band: string | null };
};
`;

// Our own limit matches standard MCP. The Code Mode library also cuts every result at 24,000 characters, which cannot be changed.
export const CODE_RESULT_BYTES = MAX_RESULT_BYTES;

export async function createCodeServer(state: RequestState, loader: WorkerLoader | undefined) {
  if (!loader) throw new Error('The LOADER Worker Loader binding is not configured.');
  const base = new DynamicWorkerExecutor({
    loader,
    timeout: 60_000,
    globalOutbound: null,
    limits: { cpuMs: 10_000, subRequests: 0 },
  });

  const executor: Executor = {
    async execute(code, providers, options) {
      if (byteLength(code) > 30_000) return { result: null, error: 'Code exceeds the 30,000-byte limit.' };
      let active = true;
      const wrap = (fns: Record<string, (...args: unknown[]) => Promise<unknown>>) =>
        Object.fromEntries(Object.entries(fns).map(([name, fn]) => [name, async (...args: unknown[]) => {
          if (!active) throw new Error('Code execution has ended.');
          if (state.limitExceeded) throw new Error('Tool call limit exceeded.');
          const result: any = await fn(...args);
          if (state.limitExceeded) throw new Error('Tool call limit exceeded.');
          return result;
        }]));
      const wrapped = Array.isArray(providers)
        ? providers.map(p => ({ ...p, fns: wrap(p.fns) }))
        : wrap(providers);
      try {
        const result = await base.execute(code, wrapped, options);
        if (state.limitExceeded) return { result: null, error: 'Maximum of 30 tool calls per request exceeded.' };
        if (result.error !== undefined) return result;
        return { ...result, result: capResult(result.result ?? null, CODE_RESULT_BYTES) };
      } finally {
        active = false;
      }
    },
  };

  const server = await codeMcpServer({
    server: createUpstreamServer(state, true),
    executor,
    description:
      `Execute read-only JavaScript in an isolated sandbox. Write an async arrow function, for example async () => { ... }, and call codemode.<tool>(arguments).\n` +
      `${INSTRUCTIONS}\n` +
      `Select only the fields needed, preserve source links and gap information, and return a compact result. Return any refusal unchanged. Maximum 30 tool calls.\n\n` +
      `Available methods:\n{{types}}\n\nOutput types:\n${OUTPUT_TYPES}\n\n` +
      `Example:\nasync () => {\n  const r = await codemode.get_accounts_snapshot({ company_number: "99000001" });\n  if (r.refused) return r;\n  return { periods: r.periods.map(p => ({ period_end: p.period_end, basis: p.basis, turnover: p.turnover })), sources: r.sources, gaps: r.gaps };\n}`,
  });
  return server;
}
