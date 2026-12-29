import { monthsBefore } from '../lib/provenance';

export interface FilingFlag {
  kind: string;
  statement: string;
  date: string | null;
  source_url: string;
}

export function buildFlags(d: {
  profile: any; officers: any; charges: any; insolvency: any; filings: any;
}, now: Date): { items: FilingFlag[]; unchecked: string[] } {
  const items: FilingFlag[] = [];
  const add = (kind: string, statement: string, date: string | null, s: any, url?: string) => {
    items.push({ kind, statement, date, source_url: url || s?.sources?.[0]?.source_url || '' });
  };
  const p = d.profile;
  const since = monthsBefore(now, 12);
  const today = now.toISOString().slice(0, 10);
  const recent = (date: any) => typeof date === 'string' && date >= since && date <= today;

  if (p.company_status && p.company_status !== 'active') {
    add('company_status', `Company status is ${p.company_status_description || p.company_status}${p.company_status_detail ? ` (${p.company_status_detail})` : ''}.`, p.date_of_cessation, p);
  } else if (p.company_status_detail) {
    add('company_status', `Company status detail: ${p.company_status_detail}.`, null, p);
  }
  if (p.has_insolvency_history) add('insolvency_history', 'The company profile records insolvency history.', null, p);
  for (const c of d.insolvency.items || []) {
    const dates = (c.dates || []).filter((x: any) => x.date);
    const started = dates.find((x: any) => /started|wound-up|petitioned|instrumented/.test(x.type || ''))?.date;
    const ended = dates.find((x: any) => /ended|concluded|dissolved-on|discharged/.test(x.type || '') && !/due-to/.test(x.type || ''))?.date;
    const when = [started && `started ${started}`, ended && `ended ${ended}`].filter(Boolean).join(', ');
    add('insolvency_case', `Insolvency case recorded: ${c.type_description || c.type || 'type not stated'}${when ? ` (${when})` : ''}.`, started ?? dates[0]?.date ?? null, d.insolvency);
  }
  if (p.accounts.overdue) add('accounts_overdue', `Accounts are overdue${p.accounts.next_due ? `; due date ${p.accounts.next_due}` : ''}.`, p.accounts.next_due, p);
  if (p.confirmation_statement.overdue) {
    add('confirmation_statement_overdue', `Confirmation statement is overdue${p.confirmation_statement.next_due ? `; due date ${p.confirmation_statement.next_due}` : ''}.`, p.confirmation_statement.next_due, p);
  }

  const referenceChanges: any[] = [];
  for (const f of d.filings.items || []) {
    const text = `${f.description_code || ''} ${f.description || ''}`;
    if (/^GAZ/i.test(String(f.type || '')) || /gazette/i.test(text)) {
      add('gazette', `Gazette notice: ${f.description}.`, f.date, d.filings, f.source_url);
    }
    if (/auditor.*resign|resign.*auditor/i.test(text) || f.type === 'AD02') {
      add('auditor_resignation', `Auditor notice: ${f.description}.`, f.date, d.filings, f.source_url);
    }
    if (f.type === 'AA01' || /change-account-reference-date|accounting-reference-date/i.test(text)) {
      referenceChanges.push(f);
    }
  }
  if (referenceChanges.length >= 2) {
    add('accounting_reference_changes',
      `${referenceChanges.length} accounting reference date changes are recorded: ${referenceChanges.map(f => f.date).join(', ')}.`,
      referenceChanges[0].date, d.filings, referenceChanges[0].source_url);
  }
  for (const o of d.officers.items || []) {
    if (!/director|member/.test(o.role)) continue;
    if (recent(o.appointed_on)) add('director_appointed', `${o.name} was appointed as ${o.role_description || o.role} on ${o.appointed_on}.`, o.appointed_on, d.officers);
    if (recent(o.resigned_on)) add('director_resigned', `${o.name} resigned as ${o.role_description || o.role} on ${o.resigned_on}.`, o.resigned_on, d.officers);
  }
  const outstanding = (d.charges.items || []).filter((c: any) => ['outstanding', 'part-satisfied'].includes(c.status));
  for (const c of d.charges.items || []) {
    if (recent(c.created_on)) {
      add('new_charge', `Charge created on ${c.created_on}${c.persons_entitled.length ? ` in favour of ${c.persons_entitled.join(', ')}` : ''}. A registered charge does not show the outstanding debt.`, c.created_on, d.charges);
    }
  }
  if (outstanding.length) {
    add('outstanding_charges', `${outstanding.length} registered charge${outstanding.length === 1 ? ' is' : 's are'} outstanding or partly satisfied. A registered charge does not show the outstanding debt.`, null, d.charges);
  }
  const unchecked = Object.entries({ officers: d.officers, charges: d.charges, insolvency: d.insolvency, filings: d.filings })
    .filter(([, s]) => s.coverage.status !== 'complete')
    .map(([k, s]) => `${k}: ${s.coverage.reason || s.coverage.status}`);
  return { items, unchecked };
}
