export const FINANCIAL_FIELDS = [
  'turnover',
  'operating_profit',
  'profit_loss',
  'fixed_assets',
  'current_assets',
  'debtors',
  'cash',
  'creditors_within_one_year',
  'creditors_after_one_year',
  'net_assets',
  'employees',
] as const;

export type FinancialField = typeof FINANCIAL_FIELDS[number];
export type Basis = 'group' | 'company';

const TAGS: Record<FinancialField, string[]> = {
  turnover: ['TurnoverRevenue', 'Turnover', 'Revenue', 'RevenueFromContractsWithCustomers'],
  operating_profit: ['OperatingProfitLoss', 'OperatingProfitLossBeforeTax'],
  profit_loss: ['ProfitLoss', 'ProfitLossForPeriod', 'ProfitLossAttributableToOwnersOfParent'],
  fixed_assets: ['FixedAssets', 'NoncurrentAssets'],
  current_assets: ['CurrentAssets'],
  debtors: ['Debtors', 'TradeAndOtherCurrentReceivables'],
  cash: ['CashBankOnHand', 'CashBankInHand', 'CashAndCashEquivalents', 'CashBankInHandAndAtBank'],
  creditors_within_one_year: ['Creditors', 'CreditorsDueWithinOneYear', 'CreditorsAmountsFallingDueWithinOneYear', 'CurrentLiabilities'],
  creditors_after_one_year: ['Creditors', 'CreditorsDueAfterOneYear', 'CreditorsAmountsFallingDueAfterMoreThanOneYear', 'NoncurrentLiabilities'],
  net_assets: ['NetAssetsLiabilities', 'NetAssetsLiabilitiesIncludingPensionAssetLiability', 'Equity'],
  employees: ['AverageNumberEmployeesDuringPeriod', 'AverageNumberOfEmployees', 'AverageNumberEmployees'],
};

const DURATION = new Set<FinancialField>(['turnover', 'operating_profit', 'profit_loss', 'employees']);

export interface FinancialFact {
  value: number;
  unit: string;
  tag: string;
  source_url?: string;
}

export interface FinancialPeriod {
  period_start: string | null;
  period_end: string;
  basis: Basis;
  turnover: number | null;
  operating_profit: number | null;
  profit_loss: number | null;
  fixed_assets: number | null;
  current_assets: number | null;
  debtors: number | null;
  cash: number | null;
  creditors_within_one_year: number | null;
  creditors_after_one_year: number | null;
  net_assets: number | null;
  employees: number | null;
  facts: Partial<Record<FinancialField, FinancialFact>>;
  sources?: { source_url: string; retrieved_at: string; as_of: string | null }[];
}

interface Context {
  id: string;
  start: string | null;
  end: string | null;
  instant: boolean;
  entity: string | null;
  dimensions: { dimension: string; member: string }[];
}

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|pound|minus|ndash|mdash);/gi, (all, e: string) => {
    const lower = e.toLowerCase();
    if (lower.startsWith('#x') || lower.startsWith('#')) {
      const n = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', pound: '£', minus: '−', ndash: '–', mdash: '—' } as Record<string, string>)[lower] ?? all;
  });
}

const local = (name: string) => name.split(':').pop()!.toLowerCase();

function attributes(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}

function inner(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${tag}\\s*>`, 'i'));
  return m ? decodeEntities(m[1].replace(/<[^>]*>/g, '')).trim() : null;
}

export function parseNumeric(raw: string, format = '', scale = '0', sign = ''): number | null {
  let s = decodeEntities(raw).replace(/[\u00a0\u2009\u202f]/g, ' ').trim();
  const f = format.split(':').pop()!.toLowerCase().replace(/-/g, '');
  if (!s) return null;
  if (['fixed-zero', 'fixedzero', 'zerodash'].includes(f)) {
    return 0;
  }
  if (['numwordsen', 'numwords'].includes(f)) return null;

  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/[£$€]/g, '').replace(/\s/g, '');
  if (s.startsWith('-') || s.startsWith('−')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith('+')) s = s.slice(1);

  if (f.includes('numcommadecimal') || f.includes('numdotcomma')) {
    // num-comma-decimal: 1.234,56
    if (f.includes('numdotcomma') && !f.includes('numcommadecimal')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/[.\u00a0']/g, '').replace(',', '.');
    }
  } else if (
    !f || f.includes('numdotdecimal') || f.includes('numcommadot') ||
    f === 'numdotdecimal' || f === 'num-unit-decimal'
  ) {
    s = s.replace(/,/g, '');
  } else {
    return null;
  }
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)) return null;
  const exponent = Number(scale || 0);
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 20) return null;
  let value = Number(s) * 10 ** exponent;
  if (sign === '-') value = -value;
  else if (negative) value = -value;
  if (!Number.isFinite(value)) return null;
  return Object.is(value, -0) ? 0 : Math.round(value * 1e8) / 1e8;
}

export function emptyPeriod(end: string, basis: Basis, start: string | null = null): FinancialPeriod {
  const p: any = { period_start: start, period_end: end, basis, facts: {} };
  for (const f of FINANCIAL_FIELDS) p[f] = null;
  return p;
}

export interface ParsedAccounts {
  periods: FinancialPeriod[];
  issues: string[];
  principal_activities: string | null;
}

export function parseIxbrl(xml: string, companyNumber?: string): ParsedAccounts {
  if (!/<(?:[\w.-]+:)?(?:nonFraction|context)\b/i.test(xml)) {
    throw new Error('The document contains no structured XBRL data.');
  }
  const contexts = new Map<string, Context>();
  for (const m of xml.matchAll(/<(?:[\w.-]+:)?context\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?context\s*>/gi)) {
    const id = attributes(m[1]).id;
    if (!id) continue;
    const body = m[2];
    const instant = inner(body, 'instant');
    const dimensions: Context['dimensions'] = [];
    for (const d of body.matchAll(/<(?:[\w.-]+:)?explicitMember\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?explicitMember\s*>/gi)) {
      dimensions.push({
        dimension: attributes(d[1]).dimension || '',
        member: decodeEntities(d[2]).trim(),
      });
    }
    for (const d of body.matchAll(/<(?:[\w.-]+:)?typedMember\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?typedMember\s*>/gi)) {
      dimensions.push({ dimension: attributes(d[1]).dimension || 'typed', member: d[2] });
    }
    contexts.set(id, {
      id,
      start: inner(body, 'startDate')?.slice(0, 10) ?? null,
      end: (instant ?? inner(body, 'endDate'))?.slice(0, 10) ?? null,
      instant: instant !== null,
      entity: inner(body, 'identifier'),
      dimensions,
    });
  }

  const units = new Map<string, string>();
  for (const m of xml.matchAll(/<(?:[\w.-]+:)?unit\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?unit\s*>/gi)) {
    const id = attributes(m[1]).id;
    const measure = inner(m[2], 'measure');
    if (id && measure) units.set(id, measure.split(':').pop()!);
  }

  const continuations = new Map<string, { text: string; next?: string }>();
  for (const m of xml.matchAll(/<ix:continuation\b([^>]*)>([\s\S]*?)<\/ix:continuation\s*>/gi)) {
    const a = attributes(m[1]);
    if (a.id) continuations.set(a.id, { text: decodeEntities(m[2].replace(/<[^>]*>/g, '')), next: a.continuedat });
  }

  type Candidate = {
    field: FinancialField;
    priority: number;
    value: number;
    unit: string;
    tag: string;
    context: Context;
    basis: Basis;
  };
  const candidates: Candidate[] = [];
  const issues = new Set<string>();
  const known = new Set(Object.values(TAGS).flat());

  // Tokenise nested inline facts so a nested fact does not terminate its parent.
  const stack: { attrs: Record<string, string>; text: string }[] = [];
  const token = /<!--[\s\S]*?-->|<\/?ix:nonFraction\b[^>]*>|<[^>]*>|[^<]+/gi;
  let excluded = 0;
  for (const m of xml.matchAll(token)) {
    const t = m[0];
    if (t.startsWith('<!--')) continue;
    if (/^<ix:exclude\b/i.test(t)) { excluded++; continue; }
    if (/^<\/ix:exclude\b/i.test(t)) { excluded = Math.max(0, excluded - 1); continue; }
    if (/^<ix:nonFraction\b/i.test(t)) {
      const a = attributes(t.slice(15, -1));
      if (/\/\s*>$/.test(t)) continue;
      stack.push({ attrs: a, text: '' });
      continue;
    }
    if (/^<\/ix:nonFraction\b/i.test(t)) {
      const fact = stack.pop();
      if (!fact) continue;
      const a = fact.attrs;
      const tag = a.name || '';
      const name = tag.split(':').pop()!;
      if (!known.has(name)) continue;
      if (a['xsi:nil'] === 'true') continue;
      const c = contexts.get(a.contextref);
      if (!c || !c.end) continue;
      if (companyNumber && c.entity && /^(?:[A-Z]{2})?\d+$/i.test(c.entity)) {
        const normal = /^\d+$/.test(c.entity) ? c.entity.padStart(8, '0') : c.entity.toUpperCase();
        if (normal !== companyNumber) continue;
      }

      let basis: Basis = 'company';
      let maturity: 'within' | 'after' | null = null;
      let skip = false;
      for (const d of c.dimensions) {
        const dim = local(d.dimension);
        const mem = local(d.member);
        if (dim === 'consolidated' || dim === 'consolidateddimension' || dim === 'consolidatedandseparatefinancialstatementsaxis') {
          if (mem === 'consolidated' || mem === 'consolidatedmember') basis = 'group';
          else if (mem === 'separate' || mem === 'separatemember') basis = 'company';
          else skip = true;
        } else if (dim === 'originalreviseddatadimension' && (mem === 'original' || mem === 'revised')) {
          // Both describe the headline figure; revised values take precedence below.
        } else if (name === 'Creditors' && (dim === 'financialinstrumentcurrentnoncurrentdimension' || dim === 'maturitydimension' || dim.replace(/-/g, '').includes('currentnoncurrent'))) {
          if (['withinoneyear', 'currentfinancialinstruments', 'current'].includes(mem)) maturity = 'within';
          else if (['afteroneyear', 'non-currentfinancialinstruments', 'noncurrentfinancialinstruments', 'noncurrent'].includes(mem)) maturity = 'after';
          else skip = true;
        } else {
          skip = true;
        }
      }
      if (skip) continue;

      let text = fact.text;
      let next: string | undefined = a.continuedat;
      const seen = new Set<string>();
      while (next && !seen.has(next)) {
        seen.add(next);
        const cont = continuations.get(next);
        if (!cont) break;
        text += cont.text;
        next = cont.next;
      }
      const value = parseNumeric(text, a.format || '', a.scale || '0', a.sign || '');
      if (value === null) {
        issues.add(`Could not parse ${name} for ${c.end}.`);
        continue;
      }
      const unit = units.get(a.unitref) || 'unknown';
      for (const field of FINANCIAL_FIELDS) {
        const priority = TAGS[field].indexOf(name);
        if (priority < 0) continue;
        if (DURATION.has(field) === c.instant) continue;
        if (name === 'Creditors') {
          if (field === 'creditors_within_one_year' && maturity !== 'within') continue;
          if (field === 'creditors_after_one_year' && maturity !== 'after') continue;
        }
        if (field === 'employees') {
          if (!['pure', 'unknown'].includes(unit)) continue;
        } else if (unit !== 'GBP') {
          issues.add(`Ignored ${name} reported in ${unit}.`);
          continue;
        }
        candidates.push({ field, priority, value, unit, tag, context: c, basis });
      }
      continue;
    }
    if (t.startsWith('<')) continue;
    if (!excluded && stack.length) {
      for (const f of stack) f.text += t;
    }
  }

  const periods = new Map<string, FinancialPeriod>();
  const chosen = new Map<string, Candidate>();
  const revisionKey = (c: Candidate) => `${c.context.end}|${c.context.start}|${c.basis}|${c.field}`;
  const isRevised = (c: Candidate) => c.context.dimensions.some(d =>
    local(d.dimension) === 'originalreviseddatadimension' && local(d.member) === 'revised');
  const revised = new Set(candidates.filter(isRevised).map(revisionKey));
  for (const c of candidates) {
    if (revised.has(revisionKey(c)) && !isRevised(c)) continue;
    const key = `${c.context.end}|${c.basis}`;
    let p = periods.get(key);
    if (!p) {
      p = emptyPeriod(c.context.end!, c.basis);
      periods.set(key, p);
    }
    if (c.context.start) {
      if (!p.period_start) p.period_start = c.context.start;
      else if (p.period_start !== c.context.start) {
        // Prefer the longest duration when both annual and shorter periods share an end date.
        const keepExisting = p.period_start < c.context.start;
        if (keepExisting) continue;
        for (const f of FINANCIAL_FIELDS) {
          if (DURATION.has(f)) {
            p[f] = null;
            delete p.facts[f];
            chosen.delete(`${key}|${f}`);
          }
        }
        p.period_start = c.context.start;
      }
    }
    const fk = `${key}|${c.field}`;
    const prev = chosen.get(fk);
    if (prev) {
      if (prev.priority < c.priority) continue;
      if (prev.priority === c.priority) {
        if (prev.value !== c.value) {
          issues.add(`Conflicting values for ${c.field} at ${c.context.end} (${c.basis}).`);
          p[c.field] = null;
          delete p.facts[c.field];
          chosen.set(fk, { ...prev, value: NaN });
        }
        continue;
      }
    }
    chosen.set(fk, c);
    p[c.field] = c.value;
    p.facts[c.field] = { value: c.value, unit: c.unit, tag: c.tag };
  }

  let principal: string | null = null;
  for (const m of xml.matchAll(/<ix:nonNumeric\b([^>]*)>([\s\S]*?)<\/ix:nonNumeric\s*>/gi)) {
    const name = (attributes(m[1]).name || '').split(':').pop()!;
    if (/^(DescriptionPrincipalActivities|DescriptionOfPrincipalActivities|PrincipalActivities|DescriptionNatureBusiness)/i.test(name)) {
      const text = decodeEntities(m[2].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (text) {
        principal = text.slice(0, 1500);
        break;
      }
    }
  }

  return {
    periods: [...periods.values()].sort((a, b) => b.period_end.localeCompare(a.period_end) || (a.basis === b.basis ? 0 : a.basis === 'group' ? -1 : 1)),
    issues: [...issues],
    principal_activities: principal,
  };
}
