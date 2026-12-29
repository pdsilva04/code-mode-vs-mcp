import { CHClient } from '../src/lib/ch-client';

export const NOW = new Date('2026-12-28T12:00:00.000Z');

export function ixbrl(options: {
  number?: string;
  end?: string;
  turnover?: number | null;
  previous?: number | null;
  group?: boolean;
  extra?: string;
} = {}) {
  const n = options.number ?? '01234567';
  const end = options.end ?? '2025-12-31';
  const year = Number(end.slice(0, 4));
  const prev = `${year - 1}${end.slice(4)}`;
  const turnover = options.turnover === undefined ? 12_000_000 : options.turnover;
  const dim = options.group
    ? '<xbrli:segment><xbrldi:explicitMember dimension="core:ConsolidatedDimension">core:Consolidated</xbrldi:explicitMember></xbrli:segment>'
    : '';
  const context = (id: string, e: string, instant = false, d = dim) =>
    `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://www.companieshouse.gov.uk/">${n}</xbrli:identifier>${d}</xbrli:entity><xbrli:period>${
      instant ? `<xbrli:instant>${e}</xbrli:instant>` : `<xbrli:startDate>${e.slice(0, 4)}-01-01</xbrli:startDate><xbrli:endDate>${e}</xbrli:endDate>`
    }</xbrli:period></xbrli:context>`;
  const creditor = (id: string, member: string) =>
    context(id, end, true, `${dim ? '' : ''}<xbrli:segment>${
      options.group ? '<xbrldi:explicitMember dimension="core:ConsolidatedDimension">core:Consolidated</xbrldi:explicitMember>' : ''
    }<xbrldi:explicitMember dimension="core:FinancialInstrumentCurrentNon-currentDimension">core:${member}</xbrldi:explicitMember></xbrli:segment>`);
  const fact = (name: string, ctx: string, value: number | string, unit = 'GBP', attrs = '') =>
    `<ix:nonFraction name="core:${name}" contextRef="${ctx}" unitRef="${unit}" decimals="0" ${attrs}>${value}</ix:nonFraction>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:ix="http://www.xbrl.org/2013/inlineXBRL" xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:xbrldi="http://xbrl.org/2006/xbrldi" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<head><title>Accounts</title></head><body>
${context('d', end)}${context('i', end, true)}${context('pd', prev)}${context('pi', prev, true)}
${creditor('cw', 'CurrentFinancialInstruments')}${creditor('ca', 'Non-currentFinancialInstruments')}
<xbrli:unit id="GBP"><xbrli:measure>iso4217:GBP</xbrli:measure></xbrli:unit>
<xbrli:unit id="pure"><xbrli:measure>xbrli:pure</xbrli:measure></xbrli:unit>
${turnover === null ? '' : fact('TurnoverRevenue', 'd', turnover)}
${options.previous === null ? '' : fact('TurnoverRevenue', 'pd', options.previous ?? 11_000_000)}
${fact('OperatingProfitLoss', 'd', 500000)}
${fact('CashBankOnHand', 'i', 1200000)}
${fact('CashBankOnHand', 'pi', 900000)}
${fact('Creditors', 'cw', 700000)}
${fact('Creditors', 'ca', 300000)}
${fact('AverageNumberEmployeesDuringPeriod', 'd', 85, 'pure')}
${options.extra ?? ''}
</body></html>`;
}

export interface MockCompany {
  number: string;
  profile: any;
  filings: any[];
  documents: Record<string, { formats: string[]; content?: string }>;
  sections: Record<string, any>;
  fail: Set<string>;
}

export function mockCompany(number = '01234567', options: {
  turnover?: number | null;
  type?: string;
  format?: 'ixbrl' | 'pdf_only' | 'missing_document' | 'unreadable';
  status?: string;
} = {}): MockCompany {
  const format = options.format ?? 'ixbrl';
  const type = options.type ?? 'full';
  const filings: any[] = [];
  const documents: MockCompany['documents'] = {};
  for (let i = 0; i < 3; i++) {
    const year = 2025 - i;
    const id = `${number}-${year}`;
    const f = i === 0 ? format : 'ixbrl';
    filings.push({
      transaction_id: `tx-${id}`,
      type: 'AA',
      category: 'accounts',
      date: `${year + 1}-09-01`,
      description: `accounts-with-accounts-type-${type}`,
      description_values: { made_up_date: `${year}-12-31` },
      links: f === 'missing_document' ? {} : {
        document_metadata: `https://document-api.company-information.service.gov.uk/document/${id}`,
      },
    });
    documents[id] = {
      formats: f === 'pdf_only' ? ['application/pdf'] : ['application/pdf', 'application/xhtml+xml'],
      content: f === 'unreadable' ? '<html>No structured data</html>' : ixbrl({
        number,
        end: `${year}-12-31`,
        turnover: i === 0 ? options.turnover : 12_000_000 - i * 100_000,
        previous: 11_000_000 - i * 100_000,
      }),
    };
  }
  return {
    number,
    profile: {
      company_number: number,
      company_name: 'EXAMPLE MANUFACTURING LIMITED',
      company_status: options.status ?? 'active',
      type: number.startsWith('OC') ? 'llp' : 'ltd',
      date_of_creation: '2001-02-03',
      sic_codes: ['25110'],
      has_insolvency_history: false,
      has_charges: true,
      accounts: { overdue: false, next_due: '2027-09-30', last_accounts: { type, made_up_to: '2025-12-31' } },
      confirmation_statement: { overdue: false, next_due: '2027-02-17' },
      previous_company_names: [{ name: 'OLD EXAMPLE LIMITED', effective_from: '2001-02-03', ceased_on: '2010-01-01' }],
    },
    filings,
    documents,
    sections: {
      officers: [
        { name: 'Person 1', officer_role: 'director', appointed_on: '2026-03-01', date_of_birth: { month: 1, year: 1970 }, address: { address_line_1: 'Private address' }, links: { officer: { appointments: '/officers/secret/appointments' } } },
        { name: 'Person 2', officer_role: 'director', appointed_on: '2015-01-01', resigned_on: '2026-02-01' },
        { name: 'Person 3', officer_role: 'secretary', appointed_on: '2012-01-01' },
      ],
      'persons-with-significant-control': [
        { name: 'Person 1', kind: 'individual-person-with-significant-control', notified_on: '2016-04-06', natures_of_control: ['ownership-of-shares-75-to-100-percent'], date_of_birth: { month: 1, year: 1970 } },
      ],
      charges: [
        { status: 'outstanding', created_on: '2026-01-10', persons_entitled: [{ name: 'Example Bank' }], classification: { description: 'Debenture' } },
        { status: 'fully-satisfied', created_on: '2018-01-10', satisfied_on: '2020-01-10', persons_entitled: [{ name: 'Example Bank' }] },
      ],
      insolvency: null,
    },
    fail: new Set(),
  };
}

export function mockFetch(companies: MockCompany[]) {
  const calls: { url: string; authorization: string | null }[] = [];
  const json = (data: any, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'X-Ratelimit-Remain': '599' },
  });
  const fetcher = (async (input: any, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init?.headers);
    calls.push({ url: url.href, authorization: headers.get('Authorization') });
    if (url.hostname === 'document-api.company-information.service.gov.uk') {
      const [, , id, content] = url.pathname.split('/');
      const c = companies.find(c => c.documents[id]);
      const d = c?.documents[id];
      if (!d) return json({}, 404);
      if (!content) return json({ resources: Object.fromEntries(d.formats.map(f => [f, {}])) });
      return new Response(null, {
        status: 302,
        headers: { Location: `https://s3.eu-west-2.amazonaws.com/document-api-images-live.ch.gov.uk/${id}` },
      });
    }
    if (url.hostname === 's3.eu-west-2.amazonaws.com') {
      const id = url.pathname.split('/').pop()!;
      const d = companies.find(c => c.documents[id])?.documents[id];
      return new Response(d?.content ?? '', { status: d ? 200 : 404, headers: { 'content-type': 'application/xhtml+xml' } });
    }
    if (url.pathname === '/search/companies') {
      return json({
        items: companies.map(c => ({
          title: c.profile.company_name,
          company_number: c.number,
          company_status: c.profile.company_status,
          address: { locality: 'Leeds', address_line_1: 'Private address' },
        })),
      });
    }
    const m = url.pathname.match(/^\/company\/([^/]+)(?:\/(.+))?$/);
    if (!m) return json({}, 404);
    const c = companies.find(c => c.number === m[1]);
    if (!c) return json({}, 404);
    const section = m[2];
    if (!section) return c.fail.has('profile') ? json({}, 503) : json(c.profile);
    if (c.fail.has(section)) return json({}, 503);
    if (section === 'insolvency') {
      return c.sections.insolvency ? json(c.sections.insolvency) : json({}, 404);
    }
    let items: any[];
    if (section === 'filing-history') {
      items = c.filings;
      if (url.searchParams.get('category')) items = items.filter(f => f.category === url.searchParams.get('category'));
    } else {
      items = c.sections[section] ?? [];
    }
    const start = Number(url.searchParams.get('start_index') || 0);
    const size = Number(url.searchParams.get('items_per_page') || 100);
    return json({ items: items.slice(start, start + size), total_results: items.length });
  }) as typeof fetch;
  return { fetcher, calls };
}

export function mockClient(companies: MockCompany[]) {
  const m = mockFetch(companies);
  const client = new CHClient('test-key-not-real', {
    fetcher: m.fetcher,
    sleep: async () => {},
    now: () => NOW,
  });
  return { client, calls: m.calls };
}
