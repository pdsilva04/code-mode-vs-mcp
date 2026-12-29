import { CHClient, errorMessage, isNotFound } from '../lib/ch-client';
import { companyUrl, Coverage, Gap, Source } from '../lib/provenance';
import { describeEnumeration, describeFiling, describeSic } from './sic';
import { publicFilingUrl } from './documents';

export interface Section<T = any> {
  items: T[];
  coverage: Coverage;
  sources: Source[];
  gaps: Gap[];
  [key: string]: any;
}

const v = <T>(x: T | undefined): T | null => x === undefined ? null : x;

export function failedSection(field: string, e: unknown): Section {
  const message = errorMessage(e);
  return {
    items: [],
    coverage: { status: 'unavailable', reason: message },
    sources: [],
    gaps: [{ field, reason: 'source_unavailable', message }],
  };
}

export async function searchCompanies(client: CHClient, query: string) {
  const q = query.trim();
  if (!q) throw new Error('Enter a company name or number.');
  const r = await client.json(`/search/companies?${new URLSearchParams({ q, items_per_page: '10' })}`);
  return {
    query: q,
    items: (r.data.items || []).map((i: any) => ({
      company_name: i.title,
      company_number: i.company_number,
      company_status: v(i.company_status),
      locality: v(i.address?.locality),
    })),
    coverage: { status: 'complete' as const },
    sources: [{
      source_url: `https://find-and-update.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(q)}`,
      retrieved_at: r.retrieved_at,
      as_of: null,
    }],
    gaps: [],
    note: 'Choose a company explicitly. Search results do not establish eligibility.',
  };
}

export function getProfile(n: string, p: any, retrieved_at: string) {
  const gaps: Gap[] = [];
  if (!p.sic_codes?.length) gaps.push({ field: 'profile.sic_codes', reason: 'not_filed', message: 'No SIC codes are registered.' });
  return {
    company_number: n,
    company_name: p.company_name as string,
    previous_names: (p.previous_company_names || []).map((x: any) => ({
      name: x.name,
      effective_from: v(x.effective_from),
      ceased_on: v(x.ceased_on),
    })),
    company_status: v(p.company_status),
    company_status_description: p.company_status ? describeEnumeration('company_status', p.company_status) : null,
    company_status_detail: v(p.company_status_detail),
    type: v(p.type),
    type_description: p.type ? describeEnumeration('company_type', p.type) : null,
    date_of_creation: v(p.date_of_creation),
    date_of_cessation: v(p.date_of_cessation),
    jurisdiction: v(p.jurisdiction),
    sic_codes: (p.sic_codes || []).map((c: string) => describeSic(c)),
    has_insolvency_history: v(p.has_insolvency_history),
    has_charges: v(p.has_charges),
    accounts: {
      next_due: v(p.accounts?.next_due ?? p.accounts?.next_accounts?.due_on),
      overdue: v(p.accounts?.overdue ?? p.accounts?.next_accounts?.overdue),
      last_made_up_to: v(p.accounts?.last_accounts?.made_up_to),
      last_type: v(p.accounts?.last_accounts?.type),
    },
    confirmation_statement: {
      next_due: v(p.confirmation_statement?.next_due),
      overdue: v(p.confirmation_statement?.overdue),
      last_made_up_to: v(p.confirmation_statement?.last_made_up_to),
    },
    coverage: { status: gaps.length ? 'partial' : 'complete' } as Coverage,
    sources: [{ source_url: companyUrl(n), retrieved_at, as_of: null }] as Source[],
    gaps,
  };
}

async function listSection<T>(
  client: CHClient, n: string, endpoint: string, publicPath: string,
  map: (x: any) => T, allow404 = false,
): Promise<Section<T>> {
  try {
    const r = await client.list(`/company/${n}/${endpoint}`);
    return {
      items: r.items.map(map),
      coverage: {
        status: r.complete ? 'complete' : 'partial',
        ...(r.reason ? { reason: r.reason } : {}),
        retrieved: r.items.length,
        total: r.total,
      },
      sources: [{ source_url: `${companyUrl(n)}${publicPath}`, retrieved_at: r.retrieved_at, as_of: null }],
      gaps: r.complete ? [] : [{ field: endpoint, reason: 'source_unavailable', message: r.reason || 'The list is incomplete.' }],
    };
  } catch (e) {
    if (allow404 && isNotFound(e)) {
      return {
        items: [],
        coverage: { status: 'complete', reason: 'Companies House has no records for this section.' },
        sources: [{ source_url: `${companyUrl(n)}${publicPath}`, retrieved_at: client.now().toISOString(), as_of: null }],
        gaps: [],
      };
    }
    return failedSection(endpoint, e);
  }
}

export async function getOfficers(client: CHClient, n: string, profile: any) {
  const s = await listSection(client, n, 'officers', '/officers', x => ({
    name: String(x.name || ''),
    role: String(x.officer_role || ''),
    role_description: describeEnumeration('officer_role', String(x.officer_role || '')),
    appointed_on: v(x.appointed_on),
    resigned_on: v(x.resigned_on),
  }), true);
  if (profile.company_status === 'dissolved') {
    s.note = 'The company is dissolved. Officer records without a resignation date do not mean those people currently manage an active company.';
  }
  return s;
}

export async function getPSCs(client: CHClient, n: string) {
  const s = await listSection(client, n, 'persons-with-significant-control', '/persons-with-significant-control', x => ({
    name: String(x.name || ''),
    kind: String(x.kind || ''),
    natures_of_control: (x.natures_of_control || []).map((c: string) => ({
      code: c,
      description: describeEnumeration('psc_natures_of_control', c),
    })),
    notified_on: v(x.notified_on),
    ceased_on: v(x.ceased_on),
    corporate_identification: x.identification?.registration_number && /corporate|legal-person/.test(String(x.kind || ''))
      ? { registration_number: String(x.identification.registration_number), legal_authority: v(x.identification.legal_authority) }
      : null,
  }), true);

  if (s.coverage.status !== 'unavailable' && !s.items.some(x => !x.ceased_on)) {
    const [statements, exemptions] = await Promise.allSettled([
      client.list(`/company/${n}/persons-with-significant-control-statements`),
      client.json(`/company/${n}/exemptions`),
    ]);
    s.statements = [];
    s.exemptions = [];
    if (statements.status === 'fulfilled') {
      s.statements = statements.value.items.map(x => ({
        statement: describeEnumeration('psc_statements', String(x.statement || '')),
        notified_on: v(x.notified_on),
        ceased_on: v(x.ceased_on),
      }));
    } else if (!isNotFound(statements.reason)) {
      s.gaps.push({ field: 'psc.statements', reason: 'source_unavailable', message: errorMessage(statements.reason) });
    }
    if (exemptions.status === 'fulfilled') {
      s.exemptions = Object.entries(exemptions.value.data.exemptions || {})
        .filter(([, e]: any) => (e.items || []).some((i: any) => !i.exempt_to))
        .map(([k]) => k);
    } else if (!isNotFound(exemptions.reason)) {
      s.gaps.push({ field: 'psc.exemptions', reason: 'source_unavailable', message: errorMessage(exemptions.reason) });
    }
    const activeStatements = s.statements.filter((x: any) => !x.ceased_on);
    s.note = activeStatements.length
      ? `No current person with significant control is listed. Active statements: ${activeStatements.map((x: any) => x.statement).join('; ')}.`
      : s.exemptions.length
        ? `No current person with significant control is listed. Active exemptions: ${s.exemptions.join(', ')}.`
        : 'No current person with significant control is listed, and no active explanatory statement or exemption was retrieved.';
    if (s.gaps.length && s.coverage.status === 'complete') {
      s.coverage = { ...s.coverage, status: 'partial', reason: 'PSC statements or exemptions could not be fully retrieved.' };
    }
  }
  return s;
}

export async function getCharges(client: CHClient, n: string, profile: any) {
  const s = await listSection(client, n, 'charges', '/charges', x => ({
    status: v(x.status),
    created_on: v(x.created_on),
    delivered_on: v(x.delivered_on),
    satisfied_on: v(x.satisfied_on),
    persons_entitled: (x.persons_entitled || []).map((p: any) => String(p.name || '')).filter(Boolean),
    classification: v(x.classification?.description ?? x.classification?.type),
  }), profile.has_charges === false);
  s.note = 'A registered charge does not show the outstanding debt.';
  return s;
}

export async function getFilings(client: CHClient, n: string) {
  return listSection(client, n, 'filing-history', '/filing-history', x => ({
    transaction_id: v(x.transaction_id),
    date: v(x.date),
    action_date: v(x.action_date),
    type: v(x.type),
    category: v(x.category),
    description_code: v(x.description),
    description: describeFiling(x),
    source_url: x.transaction_id ? publicFilingUrl(n, x) : `${companyUrl(n)}/filing-history`,
  }), true);
}

export async function getInsolvency(client: CHClient, n: string, profile: any) {
  const source = (retrieved_at: string) => [{ source_url: `${companyUrl(n)}/insolvency`, retrieved_at, as_of: null }];
  try {
    const r = await client.json(`/company/${n}/insolvency`);
    return {
      items: (r.data.cases || []).map((c: any) => ({
        type: v(c.type),
        type_description: c.type ? describeEnumeration('insolvency_case_type', c.type) : null,
        dates: (c.dates || []).map((d: any) => ({ type: v(d.type), date: v(d.date) })),
        practitioners: (c.practitioners || []).map((p: any) => ({
          name: v(p.name),
          role: v(p.role),
          appointed_on: v(p.appointed_on),
          ceased_to_act_on: v(p.ceased_to_act_on),
        })),
      })),
      coverage: { status: 'complete' } as Coverage,
      sources: source(r.retrieved_at),
      gaps: [] as Gap[],
    } as Section;
  } catch (e) {
    if (isNotFound(e)) {
      if (profile.has_insolvency_history === true) {
        return {
          items: [],
          coverage: { status: 'partial', reason: 'The company profile indicates insolvency history, but case details were not found.' },
          sources: source(client.now().toISOString()),
          gaps: [{ field: 'insolvency', reason: 'source_unavailable', message: 'Insolvency case details were not found.' }],
        } as Section;
      }
      return {
        items: [],
        coverage: { status: 'complete', reason: 'Companies House reports no insolvency cases.' },
        sources: source(client.now().toISOString()),
        gaps: [],
      } as Section;
    }
    return failedSection('insolvency', e);
  }
}
