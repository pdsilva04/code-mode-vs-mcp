import { CHClient, errorMessage } from '../lib/ch-client';
import { Coverage, Gap, Source, uniqueSources } from '../lib/provenance';
import { checkEligibility, Eligible, Refusal } from './size-gate';
import { failedSection, getCharges, getFilings, getInsolvency, getOfficers, getProfile, getPSCs } from '../adapters/companies-house';
import { getBankRate, getIndustryContext } from '../adapters/context-fixtures';
import { fetchWebsite } from '../adapters/optional-url';
import { describeSic } from '../adapters/sic';
import { FINANCIAL_FIELDS, FinancialPeriod } from '../adapters/ixbrl';
import { buildTimeline } from './timeline';
import { buildFlags } from './filing-flags';
import { buildSummary, shortMoney } from './summary';

export function employeeCount(e: Eligible): number | null {
  const p = e.accounts.periods.find(p => p.period_end === e.eligibility.period_end && p.basis === e.eligibility.basis);
  if (p?.employees != null) return p.employees;
  return e.accounts.periods.find(p => p.period_end === e.eligibility.period_end && p.employees != null)?.employees ?? null;
}

export async function describeBusiness(e: Eligible, website_url?: string) {
  const p = e.profile;
  const sic = (p.sic_codes || []).map((c: string) => describeSic(c));
  const gaps: Gap[] = [];
  const sources: Source[] = [{
    source_url: `https://find-and-update.company-information.service.gov.uk/company/${e.company_number}`,
    retrieved_at: e.profile_retrieved_at,
    as_of: null,
  }];
  const principal = e.accounts.principal_activities;
  if (principal && e.accounts.latest_filing) {
    const f = e.accounts.latest_filing;
    sources.push({ source_url: f.source_url, retrieved_at: f.retrieved_at, as_of: f.period_end });
  }
  let website: any = null;
  if (website_url) {
    try {
      website = await fetchWebsite(website_url, { company_number: e.company_number, company_name: p.company_name });
    } catch (err) {
      website = {
        url: website_url,
        coverage: { status: 'unavailable', reason: errorMessage(err) },
        sources: [],
        gaps: [{ field: 'website', reason: 'source_unavailable', message: errorMessage(err) }],
      };
    }
    sources.push(...(website.sources || []));
    gaps.push(...(website.gaps || []));
  } else {
    gaps.push({ field: 'website', reason: 'not_public', message: 'No company website URL was supplied.' });
  }

  const disagreements: string[] = [];
  const text = website?.untrusted_third_party_text;
  if (text && sic.length) {
    const stop = new Set(['other', 'activities', 'services', 'service', 'company', 'limited', 'business', 'businesses', 'general', 'related', 'which', 'their', 'about', 'with', 'from', 'this', 'that', 'have', 'products', 'sale', 'wholesale', 'retail']);
    const words = (s: string) => new Set((s.toLowerCase().match(/[a-z]{4,}/g) || []).filter(w => !stop.has(w)).map(w => w.slice(0, 5)));
    const registered = words(sic.map((s: any) => `${s.description} ${s.plain_description || ''} ${s.section_description || ''}`).join(' '));
    const site = words(`${website.title || ''} ${text}`);
    if (registered.size && ![...registered].some(w => site.has(w))) {
      disagreements.push('The supplied website text shares no distinctive activity terms with the registered SIC descriptions. This is a simple text comparison and may not indicate a real conflict.');
    }
    if (website.website_match !== 'confirmed') {
      disagreements.push('The supplied website could not be confirmed as belonging to this company.');
    }
  }

  const limited = !principal && !text;
  return {
    summary: sic.length
      ? `Registered activities: ${sic.map((s: any) => s.description).join('; ')}.`
      : 'No registered industry classification is available.',
    sic_codes: sic,
    principal_activities: principal,
    website,
    evidence: limited ? 'limited' : website?.website_match === 'confirmed' && principal ? 'multiple_sources' : 'moderate',
    evidence_note: limited
      ? 'This description is limited to registered SIC codes, which are broad classifications.'
      : 'This description combines the registered industry with the additional sources listed.',
    disagreements,
    coverage: {
      status: limited || gaps.some(g => g.field !== 'website' || website_url) ? 'partial' : 'complete',
      ...(limited ? { reason: 'Only registered SIC information is available.' } : {}),
    } as Coverage,
    sources: uniqueSources(sources),
    gaps,
  };
}

function compactSeries(s: any) {
  if (!s || !Array.isArray(s.observations)) return s;
  const observations = s.observations as any[];
  const compact = (rows: any[]) => {
    if (!rows.length) return { common: {} as Record<string, any>, rows: [] as any[] };
    const common: Record<string, any> = {};
    for (const k of ['indicator', 'geography', 'industry', 'unit', 'source_url', 'publication_date', 'published_at']) {
      if (rows.every(r => r[k] === rows[0][k]) && rows[0][k] !== undefined) common[k] = rows[0][k];
    }
    return { common, rows: rows.map(r => Object.fromEntries(Object.entries(r).filter(([k, v]) => !(k in common) && !(k === 'size_band' && v === null)))) };
  };
  const main = compact(observations);
  const out: any = { ...s, common: main.common, observations: main.rows };
  if (s.indicators) {
    out.indicators = Object.fromEntries(Object.entries(s.indicators).map(([k, v]: any) =>
      [k, typeof v === 'object' && v ? { label: v.label } : v]));
  }
  if (Array.isArray(s.size_band_observations)) {
    const size = compactSeries({ observations: s.size_band_observations });
    out.size_band_observations = size.observations;
    out.size_band_common = size.common;
  }
  return out;
}

export function industryFor(e: Eligible, now: Date) {
  try {
    const raw: any = getIndustryContext(e.profile.sic_codes || [], employeeCount(e), now);
    const out: any = {
      primary_sic: raw.primary_sic ?? e.profile.sic_codes?.[0] ?? null,
      company_size_band: raw.company_size_band ?? raw.size_band ?? null,
      coverage: raw.coverage,
      sources: raw.sources || [],
      gaps: raw.gaps || [],
      datasets: (raw.datasets || []).map((d: any) => ({
        id: d.id,
        name: d.name,
        status: d.status,
        published_at: d.published_at ?? d.publication_date ?? null,
        retrieved_at: d.retrieved_at,
        as_of: d.as_of,
        stale: d.stale,
        source_url: d.source_url,
      })),
    };
    const used = new Set<string>();
    for (const k of ['output', 'business_survey', 'business_population', 'insolvencies']) {
      const s = raw.details?.[k] ?? raw[k];
      out[k] = compactSeries(s);
      for (const o of [...(s?.observations || []), ...(s?.size_band_observations || [])]) used.add(o.indicator);
    }
    out.indicators = Object.fromEntries(Object.entries(raw.indicators || {})
      .filter(([k]) => used.has(k))
      .map(([k, v]: any) => [k, typeof v === 'object' && v ? { label: v.label } : v]));
    return out;
  } catch (err) {
    return failedSection('industry', err);
  }
}

export function bankRate(now: Date) {
  try {
    const raw: any = getBankRate(now);
    const observations = raw.observations ?? raw.series ?? [];
    const s = compactSeries({ observations });
    return {
      current: raw.current ?? raw.latest ?? null,
      ...s,
      coverage: raw.coverage,
      sources: raw.sources || [],
      gaps: raw.gaps || [],
      datasets: (raw.datasets || []).map((d: any) => ({
        id: d.id, name: d.name, status: d.status,
        published_at: d.published_at ?? d.publication_date ?? null,
        retrieved_at: d.retrieved_at, as_of: d.as_of, stale: d.stale, source_url: d.source_url,
      })),
    };
  } catch (err) {
    return failedSection('bank_rate', err);
  }
}

function chartData(e: Eligible) {
  const periods = [...e.accounts.periods].sort((a, b) => a.period_end.localeCompare(b.period_end));
  const bases = [...new Set(periods.map(p => p.basis))];
  return {
    primary_basis: e.accounts.primary_basis,
    financials: Object.fromEntries(FINANCIAL_FIELDS.map(f => [f, {
      unit: f === 'employees' ? 'employees' : 'GBP',
      series: bases.map(basis => ({
        basis,
        points: periods.filter(p => p.basis === basis).map((p: FinancialPeriod) => ({
          period: p.period_end,
          value: p[f],
          source_url: p.facts[f]?.source_url ?? p.sources?.[0]?.source_url ?? null,
        })),
      })),
    }])),
  };
}

export async function buildBrief(client: CHClient, company: string, website_url?: string, origin = 'http://127.0.0.1:8787'): Promise<any> {
  const e = await checkEligibility(client, company);
  if (e.refused) return e as Refusal;
  const n = e.company_number;
  const now = client.now();
  const profile = getProfile(n, e.profile, e.profile_retrieved_at);

  const tasks = {
    officers: getOfficers(client, n, e.profile),
    pscs: getPSCs(client, n),
    charges: getCharges(client, n, e.profile),
    filings: getFilings(client, n),
    insolvency: getInsolvency(client, n, e.profile),
    business: describeBusiness(e, website_url),
  };
  const keys = Object.keys(tasks) as (keyof typeof tasks)[];
  const settled = await Promise.allSettled(keys.map(k => tasks[k]));
  const r: any = {};
  settled.forEach((s, i) => {
    r[keys[i]] = s.status === 'fulfilled' ? s.value : failedSection(keys[i], s.reason);
  });

  const industry = industryFor(e, now);
  const bank = bankRate(now);
  const data = {
    profile,
    officers: r.officers,
    pscs: r.pscs,
    charges: r.charges,
    insolvency: r.insolvency,
    accounts: e.accounts,
    filings: r.filings,
  };
  const timeline = buildTimeline(data);
  const flags = buildFlags(data, now);
  const summary = buildSummary(e.accounts, flags.items, now, e.eligibility);
  const sections: Record<string, any> = {
    profile,
    business: r.business,
    officers: r.officers,
    persons_with_significant_control: r.pscs,
    charges: r.charges,
    filing_history: r.filings,
    insolvency: r.insolvency,
    financials: e.accounts,
    industry,
    bank_rate: bank,
  };
  const coverage = Object.fromEntries(Object.entries(sections).map(([k, s]) => [k, s.coverage]));
  const gaps: Gap[] = Object.entries(sections).flatMap(([k, s]) =>
    (s.gaps || []).map((g: Gap) => ({ ...g, field: g.field.includes('.') || g.field === k ? g.field : `${k}.${g.field}` })));
  const sources: Source[] = uniqueSources(Object.values(sections).flatMap(s => s.sources || []));

  const brief: any = {
    refused: false,
    company_number: n,
    company_name: profile.company_name,
    generated_at: now.toISOString(),
    eligibility: e.eligibility,
    summary,
    ...sections,
    timeline,
    flags: flags.items,
    unchecked_flags: flags.unchecked,
    coverage,
    gaps,
    sources,
    charts: chartData(e),
    limitations: [
      'This brief provides general business context from public information. It is not a credit decision.',
      'PDF content is not parsed. Missing financial values are unknown and are not treated as zero.',
      'A registered charge does not show the outstanding debt.',
      'PSC records identify significant control and are not a complete shareholder register.',
      'Company turnover is nominal. ONS industry output is adjusted for inflation.',
      'No forecast or UK-versus-Europe comparison is included in this version.',
    ],
  };
  brief.markdown = renderMarkdown(brief);
  return brief;
}

const md = (x: any) => String(x ?? 'Unknown').replace(/[<>]/g, c => c === '<' ? '&lt;' : '&gt;').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const money = (x: number | null) => x == null ? 'Unknown' : `£${x.toLocaleString('en-GB')}`;

export function renderMarkdown(b: any): string {
  const out: string[] = [];
  const p = b.profile;
  const f = b.financials.latest_filing;
  out.push(`# ${md(b.company_name)} (${b.company_number})`, '');
  out.push(`Status: ${md(p.company_status)}. Type: ${md(p.type_description || p.type)}. Incorporated: ${md(p.date_of_creation)}.`, '');
  if (f) out.push(`Latest accounts: period ending ${md(f.period_end)}, filed ${md(f.filed_on)}; ${b.financials.accounts_age_days ?? 'unknown'} days since period end. Format: ${f.format} (${f.accounts_type}, ${f.completeness}).`, '');
  out.push('## What stands out', '');
  for (const x of b.summary.findings) out.push(`- ${md(x.statement)}${x.source_url ? ` [Source](${x.source_url})` : ''}`);
  if (!b.summary.findings.length) out.push('Nothing crossed the fixed thresholds.');
  out.push('', '| Measure | Latest | Change on previous year | Change since first year shown |', '|---|---|---|---|');
  const pc = (n: number | null) => n === null ? 'Not calculated' : `${n > 0 ? '+' : ''}${n}%`;
  for (const m of b.summary.measures) {
    const v = m.latest === null ? 'Unknown' : m.unit === 'GBP' ? shortMoney(m.latest) : String(m.latest);
    out.push(`| ${m.field.replace(/_/g, ' ')} | ${v} | ${pc(m.change_on_previous_percent)} | ${pc(m.change_since_first_percent)}${m.first_period ? ` (${m.first_period.slice(0, 4)})` : ''} |`);
  }
  out.push('', md(b.summary.method), '');
  out.push('## Coverage', '', ...Object.entries(b.coverage).map(([k, c]: any) => `- ${k}: ${c.status}${c.reason ? ` — ${md(c.reason)}` : ''}`), '');
  out.push('## What the business does', '', md(b.business.summary), '');
  if (b.business.principal_activities) out.push(`Principal activities in the accounts: ${md(b.business.principal_activities)}`, '');
  out.push(md(b.business.evidence_note), '');
  if (b.business.website?.untrusted_third_party_text) {
    out.push(`Website extract (untrusted third-party text; match ${b.business.website.website_match}):`, '', `> ${md(b.business.website.untrusted_third_party_text)}`, '');
  }
  for (const d of b.business.disagreements || []) out.push(`- ${md(d)}`);
  out.push('', '## People and ownership', '');
  if (b.officers.note) out.push(md(b.officers.note), '');
  for (const o of (b.officers.items || []).filter((o: any) => !o.resigned_on)) {
    out.push(`- ${md(o.name)} — ${md(o.role_description || o.role)}, appointed ${md(o.appointed_on)}`);
  }
  if (b.officers.coverage.status === 'unavailable') out.push('Officer records are unavailable.');
  out.push('', 'Persons with significant control:', '');
  for (const x of (b.persons_with_significant_control.items || []).filter((x: any) => !x.ceased_on)) {
    out.push(`- ${md(x.name)} — ${x.natures_of_control.map((c: any) => md(c.description)).join('; ')}`);
  }
  if (b.persons_with_significant_control.note) out.push(md(b.persons_with_significant_control.note));
  if (b.persons_with_significant_control.coverage.status === 'unavailable') out.push('Ownership records are unavailable.');
  out.push('', '## Charges', '', 'A registered charge does not show the outstanding debt.', '');
  for (const c of b.charges.items || []) {
    out.push(`- ${md(c.status)}: created ${md(c.created_on)}${c.satisfied_on ? `, satisfied ${md(c.satisfied_on)}` : ''}; ${md((c.persons_entitled || []).join(', ') || 'person entitled not stated')}`);
  }
  if (!(b.charges.items || []).length) out.push(b.charges.coverage.status === 'complete' ? 'No charges are recorded.' : 'Charge records are unavailable or incomplete.');
  out.push('', '## Company timeline', '');
  for (const t of b.timeline) out.push(`- ${t.date}: ${md(t.description)}`);
  out.push('', '## Financial history', '');
  out.push(`| Period end | Basis | ${FINANCIAL_FIELDS.map(x => x.replace(/_/g, ' ')).join(' | ')} |`);
  out.push(`|---|---|${FINANCIAL_FIELDS.map(() => '---').join('|')}|`);
  for (const x of b.financials.periods) {
    out.push(`| ${x.period_end} | ${x.basis} | ${FINANCIAL_FIELDS.map(k => k === 'employees' ? (x[k] ?? 'Unknown') : money(x[k])).join(' | ')} |`);
  }
  out.push('', '## Filing and governance observations', '');
  for (const x of b.flags) out.push(`- ${md(x.statement)} [Source](${x.source_url})`);
  if (!b.flags.length) out.push('No observations were identified in the retrieved records.');
  for (const x of b.unchecked_flags) out.push(`- Could not fully check ${md(x)}`);
  out.push('', '## Industry and economy', '');
  for (const k of ['output', 'business_survey', 'business_population', 'insolvencies']) {
    const s = b.industry[k];
    if (!s) continue;
    out.push(`### ${md(s.title)}`, '', `${md(s.industry || 'Unmapped industry')} — ${md(s.mapping_note)}`, '');
    const obs = s.observations || [];
    const shown = k === 'output' ? obs.filter((_: any, i: number) => i === 0 || i === obs.length - 1) : obs.slice(-24);
    for (const o of shown) out.push(`- ${md(o.period)}${o.size_band ? ` (${md(o.size_band)})` : ''}: ${o.value ?? 'Unknown'} ${md(o.unit ?? s.common?.unit)}`);
    out.push('');
  }
  if (b.bank_rate.current) {
    const c = b.bank_rate.current;
    out.push(`Bank Rate: ${c.value}% (${md(c.period)}). [Bank of England](${c.source_url})`, '');
  }
  out.push('## Not public and limits', '', ...b.limitations.map((x: string) => `- ${x}`), '');
  for (const g of b.gaps) out.push(`- ${md(g.field)} (${g.reason}): ${md(g.message)}`);
  out.push('', '## Sources', '');
  const seen = new Set<string>();
  for (const s of b.sources) {
    if (seen.has(s.source_url)) continue;
    seen.add(s.source_url);
    out.push(`- <${s.source_url}> (retrieved ${s.retrieved_at}${s.as_of ? `; as of ${s.as_of}` : ''})`);
  }
  return out.join('\n');
}
