import { CHClient } from '../lib/ch-client';
import { normalizeCompanyNumber } from '../lib/company-number';
import { AccountsSnapshot, getAccounts, latestEligibilityPeriod } from '../adapters/documents';

export const TURNOVER_THRESHOLD = 10_000_000;

export interface Refusal {
  refused: true;
  company_number: string;
  company_name: string;
  status: 'below_threshold' | 'eligibility_unknown';
  label: string;
  reason: string;
  latest_filing: null | {
    filing_type: string | null;
    accounts_type: string;
    period_end: string | null;
    filed_on: string | null;
    format: string;
    available_formats: string[];
    source_url: string;
  };
}

export interface Eligible {
  refused: false;
  company_number: string;
  profile: any;
  profile_retrieved_at: string;
  accounts: AccountsSnapshot;
  eligibility: {
    turnover: number;
    currency: 'GBP';
    threshold: number;
    period_end: string;
    basis: string;
    source_url: string | null;
  };
}

const gates = new WeakMap<CHClient, Map<string, Promise<Refusal | Eligible>>>();

export function checkEligibility(client: CHClient, input: string): Promise<Refusal | Eligible> {
  let n: string;
  try {
    n = normalizeCompanyNumber(input);
  } catch (e) {
    return Promise.reject(e);
  }
  let cache = gates.get(client);
  if (!cache) {
    cache = new Map();
    gates.set(client, cache);
  }
  if (!cache.has(n)) cache.set(n, evaluate(client, n));
  return cache.get(n)!;
}

async function evaluate(client: CHClient, n: string): Promise<Refusal | Eligible> {
  const p = await client.json(`/company/${n}`);
  const profile = p.data;
  const latest = await getAccounts(client, n, profile, 1);
  const doc = latest.latest_filing;
  const period = latestEligibilityPeriod(latest);

  const refuse = (status: Refusal['status'], label: string, reason: string): Refusal => ({
    refused: true,
    company_number: n,
    company_name: profile.company_name,
    status,
    label,
    reason,
    latest_filing: doc ? {
      filing_type: doc.filing_type,
      accounts_type: doc.accounts_type,
      period_end: doc.period_end,
      filed_on: doc.filed_on,
      format: doc.format,
      available_formats: doc.available_formats,
      source_url: doc.source_url,
    } : null,
  });

  if (doc?.accounts_type === 'micro-entity' || (!doc && profile.accounts?.last_accounts?.type === 'micro-entity')) {
    return refuse('below_threshold', 'Micro-entity: turnover below £10m', 'The latest accounts are micro-entity accounts. This tool covers companies with turnover above £10 million.');
  }
  if (!doc) return refuse('eligibility_unknown', 'No annual accounts filed', 'No annual accounts were found, so turnover above £10 million cannot be verified.');
  if (doc.format === 'pdf_only') {
    return refuse('eligibility_unknown', 'PDF-only accounts', 'The latest accounts are available only as PDF. PDF content is not parsed, so turnover above £10 million cannot be verified.');
  }
  if (doc.format !== 'ixbrl') {
    return refuse('eligibility_unknown', 'Accounts could not be read', 'The latest structured accounts are missing or could not be read, so turnover above £10 million cannot be verified.');
  }
  if (!period || period.turnover === null) {
    return refuse('eligibility_unknown', 'Turnover not stated', 'The latest accounts do not provide an unambiguous GBP turnover, so turnover above £10 million cannot be verified.');
  }
  if (period.turnover <= TURNOVER_THRESHOLD) {
    return refuse('below_threshold', 'Turnover £10m or less', 'The latest reported turnover is £10 million or less. This tool covers companies with turnover above £10 million.');
  }

  const accounts = await getAccounts(client, n, profile, 3);
  return {
    refused: false,
    company_number: n,
    profile,
    profile_retrieved_at: p.retrieved_at,
    accounts,
    eligibility: {
      turnover: period.turnover,
      currency: 'GBP',
      threshold: TURNOVER_THRESHOLD,
      period_end: period.period_end,
      basis: period.basis,
      source_url: doc.source_url,
    },
  };
}
