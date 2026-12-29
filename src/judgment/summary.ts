import { FinancialPeriod } from '../adapters/ixbrl';
import { monthsBefore } from '../lib/provenance';
import type { FilingFlag } from './filing-flags';

// Fixed, published thresholds. They pick out changes worth reading, not good or bad companies.
export const THRESHOLDS = {
  turnover_change_percent: 10,
  margin_change_points: 3,
  profit_change_percent: 50,
  cash_change_percent: 50,
  old_accounts_days: 548,
  auditor_notice_months: 36,
};

export const MEASURES = ['turnover', 'operating_profit', 'profit_loss', 'cash', 'net_assets', 'employees'] as const;
export type Measure = typeof MEASURES[number];

export interface SummaryPoint { period_end: string; value: number | null }
export interface SummaryMeasure {
  field: Measure;
  unit: 'GBP' | 'employees';
  latest: number | null;
  previous: number | null;
  first: number | null;
  first_period: string | null;
  // Null when a value is missing or the starting value is not positive, where a percentage would mislead.
  change_on_previous_percent: number | null;
  change_since_first_percent: number | null;
  points: SummaryPoint[];
}
export interface Finding {
  kind: string;
  group: 'financial' | 'record' | 'data';
  statement: string;
  source_url: string | null;
}
export interface CompanySummary {
  basis: string | null;
  period_end: string | null;
  measures: SummaryMeasure[];
  findings: Finding[];
  not_shown: string[];
  method: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function percentChange(from: number | null | undefined, to: number | null | undefined): number | null {
  if (from == null || to == null || from <= 0) return null;
  return round1((to - from) / from * 100);
}

export function shortMoney(n: number): string {
  const a = Math.abs(n);
  const trim = (x: number, d: number) => x.toFixed(d).replace(/\.0+$/, '');
  const s = a >= 999_500 ? `£${trim(a / 1e6, a >= 9_995_000 ? 1 : 2)}m`
    : a >= 1000 ? `£${trim(a / 1000, 0)}k`
    : `£${a}`;
  return n < 0 ? `-${s}` : s;
}

const year = (d: string) => d.slice(0, 4);
const moved = (n: number) => n < 0 ? 'fell' : 'rose';

const RECORD_FLAGS = [
  'company_status', 'insolvency_history', 'insolvency_case', 'accounts_overdue',
  'confirmation_statement_overdue', 'auditor_resignation', 'new_charge',
  'director_appointed', 'director_resigned', 'outstanding_charges',
];

export function buildSummary(accounts: any, flags: FilingFlag[], now: Date, eligiblePeriod?: { period_end: string; basis: string }): CompanySummary {
  const all: FinancialPeriod[] = accounts.periods || [];
  const basis = eligiblePeriod?.basis ?? accounts.primary_basis ?? all[0]?.basis ?? null;
  const rows = all.filter(p => p.basis === basis).sort((a, b) => a.period_end.localeCompare(b.period_end));
  const latest = rows.at(-1);
  const previous = rows.at(-2);
  const findings: Finding[] = [];
  const source = (p: FinancialPeriod | undefined, f: string): string | null =>
    (p as any)?.facts?.[f]?.source_url ?? (p as any)?.sources?.[0]?.source_url ?? null;
  const add = (group: Finding['group'], kind: string, statement: string, source_url: string | null) =>
    findings.push({ kind, group, statement, source_url });

  const measures: SummaryMeasure[] = MEASURES.map(field => {
    const known = rows.filter(r => r[field] != null);
    const first = known[0];
    const distinct = !!first && first !== latest;
    return {
      field,
      unit: field === 'employees' ? 'employees' : 'GBP',
      latest: latest?.[field] ?? null,
      previous: previous?.[field] ?? null,
      first: distinct ? first[field] : null,
      first_period: distinct ? first.period_end : null,
      change_on_previous_percent: percentChange(previous?.[field], latest?.[field]),
      change_since_first_percent: distinct ? percentChange(first[field], latest?.[field]) : null,
      points: rows.map(r => ({ period_end: r.period_end, value: r[field] ?? null })),
    };
  });

  if (latest) {
    const both = rows.filter(r => r.turnover != null && r.turnover > 0 && r.operating_profit != null);
    const a = both[0];
    const z = both.at(-1);
    let profitCovered = false;
    if (a && z && a !== z && z === latest) {
      const ma = a.operating_profit! / a.turnover! * 100;
      const mz = z.operating_profit! / z.turnover! * 100;
      if (Math.abs(mz - ma) >= THRESHOLDS.margin_change_points) {
        const t = percentChange(a.turnover, z.turnover)!;
        profitCovered = true;
        const turnover = Math.abs(t) < 1 ? 'Turnover was almost unchanged.' : `Turnover ${moved(t)} ${Math.abs(t)}%.`;
        add('financial', 'margin_change',
          `Operating profit went from ${shortMoney(a.operating_profit!)} to ${shortMoney(z.operating_profit!)} between ${year(a.period_end)} and ${year(z.period_end)}, taking the operating margin from ${round1(ma)}% to ${round1(mz)}%. ${turnover}`,
          source(z, 'operating_profit'));
      }
    }
    if (latest.operating_profit != null && latest.operating_profit < 0 && !profitCovered) {
      add('financial', 'operating_loss', `The latest accounts show an operating loss of ${shortMoney(-latest.operating_profit)}.`, source(latest, 'operating_profit'));
    }
    const op = percentChange(previous?.operating_profit, latest.operating_profit);
    if (op !== null && latest.operating_profit! >= 0 && Math.abs(op) >= THRESHOLDS.profit_change_percent && !profitCovered) {
      add('financial', 'profit_change', `Operating profit ${moved(op)} ${Math.abs(op)}% in the latest year, from ${shortMoney(previous!.operating_profit!)} to ${shortMoney(latest.operating_profit!)}.`, source(latest, 'operating_profit'));
    }
    const t = percentChange(previous?.turnover, latest.turnover);
    if (t !== null && Math.abs(t) >= THRESHOLDS.turnover_change_percent) {
      add('financial', 'turnover_change', `Turnover ${moved(t)} ${Math.abs(t)}% in the latest year, from ${shortMoney(previous!.turnover!)} to ${shortMoney(latest.turnover!)}.`, source(latest, 'turnover'));
    }
    if (latest.net_assets != null && latest.net_assets < 0) {
      add('financial', 'negative_net_assets', `Liabilities exceed assets by ${shortMoney(-latest.net_assets)}.`, source(latest, 'net_assets'));
    }
    if (latest.current_assets != null && latest.creditors_within_one_year != null) {
      const due = Math.abs(latest.creditors_within_one_year);
      if (due > latest.current_assets) {
        add('financial', 'short_term_gap', `Amounts due within one year (${shortMoney(due)}) are higher than current assets (${shortMoney(latest.current_assets)}).`, source(latest, 'creditors_within_one_year'));
      }
    }
    const c = percentChange(previous?.cash, latest.cash);
    if (c !== null && Math.abs(c) >= THRESHOLDS.cash_change_percent) {
      add('financial', 'cash_change', `Cash went from ${shortMoney(previous!.cash!)} to ${shortMoney(latest.cash!)} in the latest year.`, source(latest, 'cash'));
    }
  }

  for (const kind of RECORD_FLAGS) {
    // The case itself, with its dates, says more than the profile's general marker.
    if (kind === 'insolvency_history' && flags.some(x => x.kind === 'insolvency_case')) continue;
    for (const f of flags.filter(x => x.kind === kind)) {
      if (kind === 'auditor_resignation') {
        if (!f.date || f.date < monthsBefore(now, THRESHOLDS.auditor_notice_months)) continue;
        add('record', kind, `An auditor resignation was filed on ${f.date}.`, f.source_url || null);
      } else add('record', kind, f.statement, f.source_url || null);
    }
  }

  const age = accounts.accounts_age_days;
  if (typeof age === 'number' && age > THRESHOLDS.old_accounts_days) {
    add('data', 'old_accounts', `The latest accounts are about ${Math.floor(age / 30.4375)} months old, so the current position may differ.`, accounts.latest_filing?.source_url ?? null);
  }

  return {
    basis,
    period_end: latest?.period_end ?? null,
    measures,
    findings,
    not_shown: accounts.latest_filing?.missing_fields ?? [],
    method: `Findings use fixed rules: an operating margin change of ${THRESHOLDS.margin_change_points} percentage points or more over the available years, a turnover change of ${THRESHOLDS.turnover_change_percent}%, an operating profit change of ${THRESHOLDS.profit_change_percent}% or a cash change of ${THRESHOLDS.cash_change_percent}% in the latest year, an operating loss, negative net assets, or short-term creditors above current assets. They describe the filings and are not a judgement on the company.`,
  };
}
