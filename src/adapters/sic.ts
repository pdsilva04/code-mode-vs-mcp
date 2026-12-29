import enumerations from '../../data/api-enumerations.json';

type Dictionary = Record<string, string>;
const constants = enumerations.constants as Record<string, Dictionary>;
const filings = enumerations.filing_history_descriptions as Dictionary;

export const SIC_SECTIONS: { section: string; from: number; to: number; description: string }[] = [
  ['A', 1, 3, 'Agriculture, forestry and fishing'],
  ['B', 5, 9, 'Mining and quarrying'],
  ['C', 10, 33, 'Manufacturing'],
  ['D', 35, 35, 'Electricity, gas, steam and air conditioning supply'],
  ['E', 36, 39, 'Water supply; sewerage, waste management and remediation activities'],
  ['F', 41, 43, 'Construction'],
  ['G', 45, 47, 'Wholesale and retail trade; repair of motor vehicles and motorcycles'],
  ['H', 49, 53, 'Transportation and storage'],
  ['I', 55, 56, 'Accommodation and food service activities'],
  ['J', 58, 63, 'Information and communication'],
  ['K', 64, 66, 'Financial and insurance activities'],
  ['L', 68, 68, 'Real estate activities'],
  ['M', 69, 75, 'Professional, scientific and technical activities'],
  ['N', 77, 82, 'Administrative and support service activities'],
  ['O', 84, 84, 'Public administration and defence; compulsory social security'],
  ['P', 85, 85, 'Education'],
  ['Q', 86, 88, 'Human health and social work activities'],
  ['R', 90, 93, 'Arts, entertainment and recreation'],
  ['S', 94, 96, 'Other service activities'],
  ['T', 97, 98, 'Activities of households as employers; undifferentiated goods and services'],
  ['U', 99, 99, 'Activities of extraterritorial organisations and bodies'],
].map(([section, from, to, description]) => ({
  section: section as string, from: from as number, to: to as number, description: description as string,
}));

const PLAIN: Dictionary = {
  '46380': 'Wholesale supplier of food, including fish and seafood.',
  '11050': 'Brews beer.',
  '62012': 'Develops software for businesses and consumers.',
  '62020': 'Provides advice on information technology.',
  '41100': 'Develops building projects.',
  '47110': 'Runs shops selling mainly food, drinks and tobacco.',
  '56101': 'Operates licensed restaurants.',
  '70100': 'Runs the head office of a group or organisation.',
  '99999': 'The company is registered as dormant.',
};

function own<T>(object: Record<string, T> | undefined, key: string): T | undefined {
  return object && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
}

function readable(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

/** Normalise UK SIC 2007 codes. Legacy four-digit codes are not converted. */
export function normalizeSic(code: string): string {
  const value = String(code ?? '').trim().toUpperCase();
  if (/^[A-U]$/.test(value)) return value;
  if (/^\d{2}(?:[./]?\d{1,3}){0,2}$/.test(value)) {
    const digits = value.replace(/[./]/g, '');
    if (digits.length >= 2 && digits.length <= 5) return digits;
  }
  return '';
}

export function sicSection(code: string): { section: string | null; description: string | null } {
  const value = normalizeSic(code);
  if (!value) return { section: null, description: null };
  const found = /^[A-U]$/.test(value)
    ? SIC_SECTIONS.find(s => s.section === value)
    : SIC_SECTIONS.find(s => Number(value.slice(0, 2)) >= s.from && Number(value.slice(0, 2)) <= s.to);
  return { section: found?.section ?? null, description: found?.description ?? null };
}

export function describeSic(code: string): { code: string; description: string; section: string; section_name: string; plain_language?: string; plain_description?: string | null; section_description?: string | null; division?: string | null } {
  const original = String(code ?? '');
  const normalized = normalizeSic(original);
  const official = own(constants.sic_descriptions, original.trim()) ?? own(constants.sic_descriptions, normalized);
  const legacy = /^\d{4}$/.test(original.trim());
  const special = ['74990', '99999', '7499', '9999'].includes(normalized);
  const section = legacy || special ? { section: null, description: null } : sicSection(normalized);
  return {
    code: original,
    description: official ?? (section.description && /^[A-U]$/.test(normalized)
      ? section.description
      : original ? `Unrecognised SIC code ${original}` : 'No SIC code provided'),
    ...(own(PLAIN, normalized) ? { plain_language: own(PLAIN, normalized) } : {}),
    plain_description: own(PLAIN, normalized) ?? null,
    section: section.section ?? '',
    section_name: section.description ?? '',
    section_description: section.description,
    division: section.section && !/^[A-U]$/.test(normalized) ? normalized.slice(0, 2) : null,
  };
}

const ALIASES: Dictionary = {
  status: 'company_status',
  company_statuses: 'company_status',
  company_status_details: 'company_status_detail',
  type: 'company_type',
  company_types: 'company_type',
  types: 'company_type',
  subtype: 'company_subtype',
  officer_roles: 'officer_role',
  officers: 'officer_role',
  role: 'officer_role',
  roles: 'officer_role',
  accounts: 'account_type',
  accounts_type: 'account_type',
  account_types: 'account_type',
  sic: 'sic_descriptions',
  sic_code: 'sic_descriptions',
  sic_codes: 'sic_descriptions',
  sic_description: 'sic_descriptions',
  psc: 'psc_natures_of_control',
  psc_nature_of_control: 'psc_natures_of_control',
  nature_of_control: 'psc_natures_of_control',
  natures_of_control: 'psc_natures_of_control',
  psc_descriptions: 'psc_natures_of_control',
  psc_description: 'psc_natures_of_control',
  psc_statement: 'psc_statements',
  psc_statement_description: 'psc_statements',
  statement_description: 'psc_statements',
  psc_exemption: 'psc_exemptions',
  exemptions: 'psc_exemptions',
  exemption_type: 'psc_exemptions',
  charge_statuses: 'charge_status',
  charges_status: 'charge_status',
  mortgage_status: 'charge_status',
  insolvency: 'insolvency_case_type',
  insolvency_type: 'insolvency_case_type',
  insolvency_case_types: 'insolvency_case_type',
  insolvency_date_type: 'insolvency_case_date_type',
  filing: 'filing_history_descriptions',
  filings: 'filing_history_descriptions',
  filing_description: 'filing_history_descriptions',
  filing_descriptions: 'filing_history_descriptions',
  filing_history: 'filing_history_descriptions',
  jurisdictions: 'jurisdiction',
};

export function describeEnumeration(group: string, value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const raw = String(value);
  const g = String(group ?? '').trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
  const key = own(constants, g) ? g : (own(ALIASES, g) ?? (own(constants, g.replace(/s$/, '')) ? g.replace(/s$/, '') : g));
  const dict = key === 'filing_history_descriptions' ? filings : own(constants, key);
  const lower = raw.trim().toLowerCase();
  const candidates = [raw, raw.trim(), lower, lower.replace(/_/g, '-'), lower.replace(/-/g, '_')];
  for (const candidate of candidates) {
    const found = own(dict, candidate);
    if (found !== undefined) {
      return key === 'filing_history_descriptions' ? describeFiling({ description: candidate }) : renderTemplate(found, {});
    }
  }
  return readable(raw);
}

function formatDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return value;
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function renderTemplate(template: string, values: Record<string, any>, depth = 0): string {
  const result = template.replace(/\{([^{}]+)\}/g, (_, placeholder: string) => {
    const key = placeholder.trim().replace(/\s+/g, '_');
    if (/address|date_of_birth|birth/.test(key)) return 'details omitted';
    const value = own(values, placeholder) ?? own(values, key);
    if (value === null || value === undefined || value === '') {
      if (key === 'linked_psc_name') return 'The person with significant control';
      return `${readable(key).toLowerCase()} not stated`;
    }
    if (Array.isArray(value)) {
      return value.filter(v => typeof v === 'string' || typeof v === 'number').map(v => formatDate(String(v))).join(', ');
    }
    if (typeof value === 'object') return `${readable(key).toLowerCase()} not stated`;
    const text = String(value);
    if (key === 'original_description') {
      const original = own(filings, text);
      if (original !== undefined && depth < 2) return renderTemplate(original, values, depth + 1);
      return readable(text);
    }
    if (key === 'company_type') return describeEnumeration('company_type', text);
    if (key === 'old_jurisdiction' || key === 'new_jurisdiction') return describeEnumeration('jurisdiction', text);
    return formatDate(text);
  });
  return result
    .replace(/\[\[([^\]]+)\]\]\((?:https?:\/\/[^)]*)\)/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function describeFiling(item: { description?: string; description_values?: Record<string, any>; type?: string; category?: string }): string;
export function describeFiling(item: string | null | undefined): string;
export function describeFiling(item: any): string {
  if (item === null || item === undefined) return 'Filing';
  if (typeof item === 'string') {
    const template = own(filings, item);
    if (template !== undefined) return renderTemplate(template, {});
    return /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(item) ? readable(item) : item;
  }
  if (typeof item !== 'object') return readable(item);
  const values = item.description_values && typeof item.description_values === 'object' ? item.description_values : {};
  for (const candidate of [item.description_code, item.description]) {
    if (typeof candidate === 'string') {
      const template = own(filings, candidate);
      if (template !== undefined) return renderTemplate(template, values);
    }
  }
  if (typeof item.description === 'string' && item.description.trim()) {
    const description = item.description.trim();
    return /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(description) ? readable(description) : description;
  }
  if (item.type) return `Filing ${String(item.type)}`;
  if (item.category) return readable(item.category);
  return 'Filing';
}
