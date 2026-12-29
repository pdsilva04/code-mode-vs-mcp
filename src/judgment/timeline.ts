export type TimelineCategory = 'company' | 'directors' | 'ownership' | 'charges' | 'accounts' | 'insolvency';

export interface TimelineEvent {
  date: string;
  category: TimelineCategory;
  description: string;
  source_url: string;
}

const src = (s: any): string => s?.sources?.[0]?.source_url || '';

export function buildTimeline(d: {
  profile: any; officers: any; pscs: any; charges: any; insolvency: any; accounts: any; filings: any;
}): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  const add = (date: any, category: TimelineCategory, description: string, source_url: string) => {
    if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(date)) {
      events.push({ date: date.slice(0, 10), category, description, source_url });
    }
  };
  const p = d.profile;
  add(p.date_of_creation, 'company', 'Company incorporated', src(p));
  add(p.date_of_cessation, 'company', 'Company ceased', src(p));
  for (const x of p.previous_names || []) {
    add(x.ceased_on, 'company', `Previous name ceased: ${x.name}`, src(p));
  }
  for (const o of d.officers.items || []) {
    const role = o.role_description || o.role;
    add(o.appointed_on, 'directors', `${o.name} appointed as ${role}`, src(d.officers));
    add(o.resigned_on, 'directors', `${o.name} resigned as ${role}`, src(d.officers));
  }
  for (const x of d.pscs.items || []) {
    add(x.notified_on, 'ownership', `${x.name} notified as a person with significant control`, src(d.pscs));
    add(x.ceased_on, 'ownership', `${x.name} ceased to have significant control`, src(d.pscs));
  }
  for (const c of d.charges.items || []) {
    const who = c.persons_entitled?.length ? ` in favour of ${c.persons_entitled.join(', ')}` : '';
    add(c.created_on || c.delivered_on, 'charges', `Charge created${who}`, src(d.charges));
    add(c.satisfied_on, 'charges', `Charge satisfied${who}`, src(d.charges));
  }
  for (const f of d.accounts.filings || []) {
    add(f.filed_on, 'accounts',
      `${f.filing_type === 'AAMD' ? 'Amended accounts' : 'Accounts'} filed for period ending ${f.period_end || 'unknown'}`,
      f.source_url);
  }
  for (const c of d.insolvency.items || []) {
    for (const date of c.dates || []) {
      add(date.date, 'insolvency', `${c.type_description || c.type || 'Insolvency'}: ${String(date.type || '').replace(/-/g, ' ')}`, src(d.insolvency));
    }
  }
  for (const f of d.filings.items || []) {
    const text = `${f.type || ''} ${f.description_code || ''} ${f.description || ''}`;
    if (/GAZ|gazette/i.test(text)) add(f.date, 'insolvency', f.description, f.source_url);
  }
  const seen = new Set<string>();
  return events.filter(e => {
    const k = `${e.date}|${e.category}|${e.description}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => b.date.localeCompare(a.date) || a.category.localeCompare(b.category));
}
