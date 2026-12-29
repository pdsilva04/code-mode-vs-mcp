import { CHClient, errorMessage } from '../lib/ch-client';
import { companyUrl, Gap, Source, uniqueSources } from '../lib/provenance';
import { FINANCIAL_FIELDS, FinancialField, FinancialPeriod, parseIxbrl } from './ixbrl';

export interface FilingDocument {
  transaction_id: string | null;
  filing_type: string | null;
  accounts_type: string;
  period_end: string | null;
  filed_on: string | null;
  format: 'ixbrl' | 'pdf_only' | 'missing_document' | 'unreadable';
  available_formats: string[];
  source_url: string;
  retrieved_at: string;
  extracted_fields: FinancialField[];
  missing_fields: FinancialField[];
  completeness: 'complete' | 'partial' | 'unavailable';
  issues: string[];
}

export interface AccountsSnapshot {
  refused?: boolean;
  periods: FinancialPeriod[];
  filings: FilingDocument[];
  latest_filing: FilingDocument | null;
  primary_basis: 'group' | 'company' | null;
  restatements: { period_end: string; basis: string; field: FinancialField; previous: number; current: number; source_url: string }[];
  principal_activities: string | null;
  accounts_age_days: number | null;
  coverage: { status: 'complete' | 'partial' | 'unavailable'; reason?: string };
  sources: Source[];
  gaps: Gap[];
}

function accountsType(item: any, profile: any, latest: boolean): string {
  const d = String(item?.description || '').toLowerCase();
  const m = d.match(/accounts-type-(.+)$/);
  let type = m ? m[1] : String(item?.description_values?.account_type || '');
  if (!type && latest) type = String(profile?.accounts?.last_accounts?.type || '');
  if (!type) type = 'unknown';
  if (type.includes('micro')) return 'micro-entity';
  return type;
}

export function publicFilingUrl(n: string, item: any, format: 'xhtml' | 'pdf' = 'pdf'): string {
  if (!item?.transaction_id) return `${companyUrl(n)}/filing-history?category=accounts`;
  return `${companyUrl(n)}/filing-history/${encodeURIComponent(item.transaction_id)}/document?format=${format}&download=0`;
}

export async function getAccounts(client: CHClient, n: string, profile: any, historyCount = 3): Promise<AccountsSnapshot> {
  const path = `/company/${n}/filing-history`;
  const q = new URLSearchParams({ category: 'accounts', items_per_page: '25', start_index: '0' });
  const first = await client.json(`${path}?${q}`);
  let items: any[] = [...(first.data.items || [])];
  const annual = () => items.filter(i =>
    ['AA', 'AAMD', 'AC(NI)'].includes(i.type) ||
    (/^accounts-with-/.test(String(i.description || '')) && !String(i.type || '').startsWith('AA0'))
  );
  let start = items.length;
  for (let page = 1; page < 5 && annual().length < historyCount && start < (first.data.total_count ?? 0); page++) {
    q.set('start_index', String(start));
    const next = await client.json(`${path}?${q}`);
    const batch = next.data.items || [];
    if (!batch.length) break;
    items.push(...batch);
    start += batch.length;
  }

  const byPeriod = new Map<string, any>();
  for (const item of annual()) {
    const end = item.description_values?.made_up_date || item.action_date || null;
    const key = end || `unknown-${item.transaction_id}`;
    const prev = byPeriod.get(key);
    if (!prev || String(item.date || '') > String(prev.date || '') ||
        (String(item.date || '') === String(prev.date || '') && item.type === 'AAMD' && prev.type !== 'AAMD')) {
      byPeriod.set(key, item);
    }
  }
  const selected = [...byPeriod.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, historyCount)
    .map(e => e[1]);

  const merged = new Map<string, FinancialPeriod>();
  const restatements: AccountsSnapshot['restatements'] = [];
  const sources: Source[] = [{
    source_url: `${companyUrl(n)}/filing-history?category=accounts`,
    retrieved_at: first.retrieved_at,
    as_of: selected[0]?.date ?? null,
  }];
  const gaps: Gap[] = [];

  const results = await Promise.all(selected.map(async (item, index) => {
    const end = item.description_values?.made_up_date || item.action_date || null;
    const doc: FilingDocument = {
      transaction_id: item.transaction_id ?? null,
      filing_type: item.type ?? null,
      accounts_type: accountsType(item, profile, index === 0),
      period_end: end,
      filed_on: item.date ?? null,
      format: 'missing_document',
      available_formats: [],
      source_url: publicFilingUrl(n, item),
      retrieved_at: first.retrieved_at,
      extracted_fields: [],
      missing_fields: [...FINANCIAL_FIELDS],
      completeness: 'unavailable',
      issues: [],
    };
    let periods: FinancialPeriod[] = [];
    let principal: string | null = null;
    const link = item.links?.document_metadata;
    if (!link) {
      doc.issues.push('No document is linked to this filing.');
      return { doc, periods, principal };
    }
    try {
      const meta = await client.metadata(link);
      doc.retrieved_at = meta.retrieved_at;
      doc.available_formats = Object.keys(meta.data.resources || {});
      const structured = ['application/xhtml+xml', 'application/xml'].find(f => doc.available_formats.includes(f));
      if (!structured) {
        if (doc.available_formats.includes('application/pdf')) {
          doc.format = 'pdf_only';
          doc.issues.push('Only PDF is available. PDF content is not parsed in this version.');
        } else {
          doc.issues.push('No supported accounts document is available.');
        }
        return { doc, periods, principal };
      }
      doc.source_url = publicFilingUrl(n, item, 'xhtml');
      // The content endpoint uses application/xhtml+xml for iXBRL.
      if (structured !== 'application/xhtml+xml') {
        doc.format = 'unreadable';
        doc.issues.push('The filing provides XML accounts, which this version does not parse.');
        return { doc, periods, principal };
      }
      const content = await client.xhtml(link);
      doc.retrieved_at = content.retrieved_at;
      const parsed = parseIxbrl(content.data, n);
      periods = parsed.periods;
      principal = parsed.principal_activities;
      doc.issues.push(...parsed.issues);
      if (!periods.length) {
        doc.format = 'unreadable';
        doc.issues.push('No supported financial values were found in the structured document.');
        return { doc, periods, principal };
      }
      doc.format = 'ixbrl';
      const currentEnd = end || periods[0].period_end;
      const current = periods.filter(p => p.period_end === currentEnd);
      doc.extracted_fields = FINANCIAL_FIELDS.filter(f => current.some(p => p[f] !== null));
      doc.missing_fields = FINANCIAL_FIELDS.filter(f => !doc.extracted_fields.includes(f));
      doc.completeness = doc.missing_fields.length ? 'partial' : 'complete';
      for (const p of periods) {
        const source = { source_url: doc.source_url, retrieved_at: doc.retrieved_at, as_of: p.period_end };
        p.sources = [source];
        for (const f of FINANCIAL_FIELDS) if (p.facts[f]) p.facts[f]!.source_url = doc.source_url;
      }
    } catch (e) {
      doc.format = 'unreadable';
      doc.issues.push(errorMessage(e));
    }
    return { doc, periods, principal };
  }));

  // Newest filings take precedence; older filings fill only missing values.
  for (const { doc, periods } of results) {
    sources.push({ source_url: doc.source_url, retrieved_at: doc.retrieved_at, as_of: doc.period_end });
    for (const p of periods) {
      const key = `${p.period_end}|${p.basis}`;
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { ...p, facts: { ...p.facts }, sources: [...(p.sources || [])] });
        continue;
      }
      for (const f of FINANCIAL_FIELDS) {
        const old = p[f];
        if (old === null) continue;
        if (existing[f] === null) {
          existing[f] = old;
          existing.facts[f] = p.facts[f];
          existing.sources = uniqueSources([...(existing.sources || []), ...(p.sources || [])]);
        } else if (existing[f] !== old) {
          restatements.push({
            period_end: p.period_end,
            basis: p.basis,
            field: f,
            previous: old,
            current: existing[f]!,
            source_url: existing.facts[f]?.source_url || doc.source_url,
          });
        }
      }
      if (!existing.period_start) existing.period_start = p.period_start;
    }
    if (doc.format !== 'ixbrl') {
      gaps.push({
        field: `accounts.${doc.period_end || 'unknown'}`,
        reason: doc.format === 'pdf_only' ? 'pdf_only' : doc.format === 'missing_document' ? 'not_filed' : 'could_not_parse',
        message: doc.issues.join(' '),
      });
    }
  }

  const periods = dropOpeningBalances([...merged.values()]).sort((a, b) =>
    b.period_end.localeCompare(a.period_end) || (a.basis === b.basis ? 0 : a.basis === 'group' ? -1 : 1));
  const latest = results[0]?.doc ?? null;
  const latestPeriods = results[0]?.periods.filter(p => !latest?.period_end || p.period_end === latest.period_end) ?? [];
  const primary =
    latestPeriods.find(p => p.basis === 'group' && p.turnover !== null) ??
    latestPeriods.find(p => p.basis === 'company' && p.turnover !== null) ??
    latestPeriods[0] ?? null;

  if (!latest) gaps.push({ field: 'accounts', reason: 'not_filed', message: 'No annual accounts filing was found.' });
  if (latest?.format === 'ixbrl') {
    for (const f of latest.missing_fields) {
      gaps.push({ field: `financials.${f}`, reason: 'not_filed', message: `${f} is not tagged in the latest accounts.` });
    }
  }

  // Keep eligibility tied strictly to the latest filing itself.
  const end = latest?.period_end;
  const age = end ? Math.floor((client.now().getTime() - Date.parse(end)) / 86400000) : null;
  const snapshot: AccountsSnapshot = {
    periods,
    filings: results.map(r => r.doc),
    latest_filing: latest,
    primary_basis: primary?.basis ?? null,
    restatements,
    principal_activities: results[0]?.principal ?? null,
    accounts_age_days: Number.isFinite(age) ? age : null,
    coverage: {
      status: !periods.length ? 'unavailable' : gaps.length ? 'partial' : 'complete',
      ...(gaps.length ? { reason: 'Some accounts or financial fields are unavailable.' } : {}),
    },
    sources: uniqueSources(sources),
    gaps,
  };
  eligibilityValues.set(snapshot, primary);
  return snapshot;
}

const eligibilityValues = new WeakMap<AccountsSnapshot, FinancialPeriod | null>();

export function latestEligibilityPeriod(snapshot: AccountsSnapshot): FinancialPeriod | null {
  return eligibilityValues.get(snapshot) ?? null;
}

// Some filings date the opening balance one day after the previous year end.
// Drop that near-empty duplicate when the real year end is already present.
export function dropOpeningBalances(periods: FinancialPeriod[]): FinancialPeriod[] {
  const day = 86_400_000;
  const known = (p: FinancialPeriod) => FINANCIAL_FIELDS.filter(f => p[f] != null).length;
  return periods.filter(p => !periods.some(q => {
    const gap = (Date.parse(p.period_end) - Date.parse(q.period_end)) / day;
    return q.basis === p.basis && gap > 0 && gap <= 7 && known(p) <= 1 && known(q) > known(p);
  }));
}
