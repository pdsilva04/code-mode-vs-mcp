import contextData from '../../data/context.json';
import enumerations from '../../data/api-enumerations.json';
import type { Coverage, Gap, Source } from '../lib/provenance';
import { normalizeSic, SIC_SECTIONS } from './sic';

export interface Observation { indicator: string; geography: string; industry: string; size_band: string | null; period: string; value: number | null; unit: string; source_url: string; published_at: string | null }

export interface Series {
  title: string;
  industry: string | null;
  mapping: 'exact' | 'broader' | 'unmapped';
  mapping_note: string;
  observations: Observation[];
  coverage: Coverage;
  [key: string]: any;
}

interface StoredSeries {
  indicator: string;
  geography: string;
  industry: string;
  size_band: string | null;
  unit: string;
  values: [string, number | null][];
}

interface Dataset {
  id: string;
  name: string;
  status: string;
  error?: string;
  source_url: string;
  download_url: string | null;
  sha256: string | null;
  published_at: string | null;
  retrieved_at: string | null;
  as_of: string | null;
  publication_interval_days: number;
  stale_after_days: number;
  industries: Record<string, { name: string; prefixes: string[] }>;
  indicators: Record<string, { label: string; description?: string; [key: string]: unknown }>;
  series: StoredSeries[];
  notes: string[];
}

const datasets = (contextData as unknown as { datasets: Record<string, Dataset> }).datasets;
const sicDescriptions = enumerations.constants.sic_descriptions as Record<string, string>;
const DAY = 86400000;
const index = new Map<string, Map<string, StoredSeries[]>>();
for (const ds of Object.values(datasets)) {
  const byIndustry = new Map<string, StoredSeries[]>();
  for (const s of ds.series) {
    const list = byIndustry.get(s.industry);
    if (list) list.push(s);
    else byIndustry.set(s.industry, [s]);
  }
  index.set(ds.id, byIndustry);
}

function stored(ds: Dataset, industry: string): StoredSeries[] {
  return ds.status === 'available' ? index.get(ds.id)?.get(industry) ?? [] : [];
}

function industryName(ds: Dataset, id: string): string {
  const name = ds.industries[id]?.name ?? id;
  const cleaned = name.replace(/[\s,]+$/, '');
  if (id === 'ALL') return cleaned;
  if (cleaned.replace(/\s/g, '') === id.replace(/\s/g, '')) return `SIC ${id}`;
  return `${cleaned} (${id})`;
}

function expand(ds: Dataset, list: StoredSeries[]): Observation[] {
  return list.flatMap(s => s.values.map(([period, value]) => ({
    indicator: s.indicator,
    geography: s.geography,
    industry: s.industry,
    size_band: s.size_band,
    period,
    value,
    unit: s.unit,
    source_url: ds.source_url,
    published_at: ds.published_at,
  })));
}

function metadata(list: Dataset[], now: Date, field: (ds: Dataset) => string) {
  const sources: Source[] = [];
  const gaps: Gap[] = [];
  const info = list.map(ds => {
    const available = ds.status === 'available';
    const reference = ds.id === 'boe_bank_rate' ? ds.as_of : (ds.published_at ?? ds.retrieved_at);
    const time = reference ? Date.parse(reference) : NaN;
    const age = Number.isFinite(time) ? Math.max(0, Math.floor((now.getTime() - time) / DAY)) : null;
    const stale = available && (!Number.isFinite(time) || now.getTime() - time > ds.stale_after_days * DAY);
    const staleReason = stale
      ? `${ds.name} is stale: ${reference ? `dated ${reference}` : 'date unknown'}; the refresh threshold is ${ds.stale_after_days} days.`
      : null;
    if (!available) {
      gaps.push({ field: field(ds), reason: 'source_unavailable', message: `${ds.name} is unavailable.` });
    } else {
      sources.push({ source_url: ds.source_url, retrieved_at: ds.retrieved_at!, as_of: ds.as_of });
      if (staleReason) gaps.push({ field: field(ds), reason: 'source_unavailable', message: staleReason });
    }
    return {
      id: ds.id,
      name: ds.name,
      status: !available ? 'unavailable' : stale ? 'stale' : 'current',
      stale,
      stale_reason: staleReason,
      age_days: age,
      source_url: ds.source_url,
      published_at: ds.published_at,
      download_url: ds.download_url,
      retrieved_at: ds.retrieved_at,
      as_of: ds.as_of,
      publication_date: ds.id === 'boe_bank_rate' ? null : ds.published_at,
      publication_interval_days: ds.publication_interval_days,
      stale_after_days: ds.stale_after_days,
      notes: [...ds.notes],
    };
  });
  return { sources, gaps, datasets: info };
}

function coverage(available: boolean, reasons: string[]): Coverage {
  if (!available) return { status: 'unavailable', reason: reasons.join(' ') || 'No data is available.' };
  return reasons.length ? { status: 'partial', reason: reasons.join(' ') } : { status: 'complete' };
}

function fiveYearsBefore(now: Date): string {
  const d = new Date(now.getTime());
  const month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() - 5);
  if (d.getUTCMonth() !== month) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

function bankRateDetails(now: Date = new Date()): any {
  const ds = datasets.boe_bank_rate;
  const meta = metadata([ds], now, () => 'bank_rate');
  const today = now.toISOString().slice(0, 10);
  const start = fiveYearsBefore(now);
  const all = expand(ds, ds.status === 'available' ? ds.series : [])
    .filter(o => o.period <= today)
    .sort((a, b) => a.period.localeCompare(b.period));

  let observations = all.filter(o => o.period >= start);
  const before = all.filter(o => o.period < start);
  if (before.length && observations[0]?.period !== start) {
    // The rate in force at the start of the window was established by an earlier published value.
    observations = [{ ...before[before.length - 1] }, ...observations];
  }
  const latest = all.length ? all[all.length - 1] : null;
  const current = latest && latest.value !== null ? { ...latest } : null;
  if (!current && ds.status === 'available') {
    meta.gaps.push({ field: 'bank_rate', reason: 'not_public', message: 'No Bank Rate value is available for the requested date.' });
  }
  return {
    current,
    observations,
    coverage: coverage(current !== null, meta.gaps.map(g => g.message)),
    sources: meta.sources,
    gaps: meta.gaps,
    datasets: meta.datasets,
    stale: meta.datasets[0].stale,
  };
}

function validEmployees(employees: number | null): employees is number {
  return typeof employees === 'number' && Number.isFinite(employees) && employees >= 0;
}

function employeeBand(employees: number | null): string | null {
  if (!validEmployees(employees)) return null;
  if (employees === 0) return '0';
  if (employees === 1) return '1';
  if (employees < 2) return '1';
  const bands: [number, string][] = [
    [5, '2-4'], [10, '5-9'], [20, '10-19'], [50, '20-49'],
    [100, '50-99'], [200, '100-199'], [250, '200-249'], [500, '250-499'],
  ];
  for (const [upper, band] of bands) if (employees < upper) return band;
  return '500+';
}

function inBand(employees: number | null, band: string | null): boolean {
  if (!validEmployees(employees) || !band) return false;
  let m = /^(\d+)-(\d+)$/.exec(band);
  if (m) return employees >= Number(m[1]) && employees < Number(m[2]) + 1;
  m = /^(\d+)\+$/.exec(band);
  if (m) return employees >= Number(m[1]);
  if (/^\d+$/.test(band)) return employees === Number(band);
  return false;
}

interface Match {
  id: string;
  mapping: 'exact' | 'broader';
}

const coverageCache = new Map<string, string[]>();
function coveredCodes(ds: Dataset, id: string, prefixes: string[]): string[] {
  const key = `${ds.id}:${id}`;
  let covered = coverageCache.get(key);
  if (!covered) {
    covered = Object.keys(sicDescriptions).filter(c =>
      /^\d{5}$/.test(c) && prefixes.some(p => c.startsWith(p)));
    coverageCache.set(key, covered);
  }
  return covered;
}

function findMatch(ds: Dataset, code: string): Match | null {
  if (!code || ds.status !== 'available') return null;
  let best: (Match & { score: number }) | null = null;
  for (const [id, industry] of Object.entries(ds.industries)) {
    const prefixes = industry.prefixes;
    if (!prefixes.length) continue;
    if (!stored(ds, id).some(s => s.values.some(([, v]) => v !== null))) continue;
    let score: number;
    let exact = false;
    if (/^[A-U]$/.test(code)) {
      const section = SIC_SECTIONS.find(s => s.section === code)!;
      const divisions: string[] = [];
      for (let d = section.from; d <= section.to; d++) divisions.push(String(d).padStart(2, '0'));
      if (!divisions.every(d => prefixes.includes(d))) continue;
      exact = prefixes.length === divisions.length;
      score = 1000 - prefixes.length;
    } else {
      const matching = prefixes.filter(p => code.startsWith(p));
      if (!matching.length) continue;
      const length = Math.max(...matching.map(p => p.length));
      exact = prefixes.length === 1 && prefixes[0] === code;
      if (!exact && code.length === 5) {
        // A published class or group is exact when it contains only this registered subclass.
        const covered = coveredCodes(ds, id, prefixes);
        exact = covered.length === 1 && covered[0] === code;
      }
      // Prefer the most specific prefix, then the narrowest published category.
      const breadth = prefixes.reduce((sum, p) => sum + 10 ** (5 - p.length), 0);
      score = length * 100000 + (exact ? 50000 : 0) - breadth / 10;
      if (id === code) score += 1;
    }
    if (!best || score > best.score) best = { id, mapping: exact ? 'exact' : 'broader', score };
  }
  return best ? { id: best.id, mapping: best.mapping } : null;
}

const round = (n: number) => Math.round(n * 100) / 100;

function change(start: Observation | undefined, end: Observation | undefined) {
  if (!start || !end || start.value === null || end.value === null) return null;
  return {
    start_period: start.period,
    end_period: end.period,
    start_value: start.value,
    end_value: end.value,
    absolute_change: round(end.value - start.value),
    percent_change: start.value === 0 ? null : round((end.value - start.value) / start.value * 100),
  };
}

function fiveYearChange(ds: Dataset, id: string, observations: Observation[]) {
  if (!observations.length) return null;
  const latest = observations[observations.length - 1];
  const target = `${Number(latest.period.slice(0, 4)) - 5}${latest.period.slice(4)}`;
  const baseline = (ds as any).baseline?.[id] as [string, number | null] | undefined;
  const base: Observation | undefined = baseline && baseline[0] === target
    ? { ...latest, period: baseline[0], value: baseline[1] }
    : observations.find(o => o.period === target);
  const exact = change(base, latest);
  const first = observations[0];
  const firstYear = observations.slice(0, 12);
  const lastYear = observations.slice(-12);
  const average = (list: Observation[]) =>
    list.length === 12 && list.every(o => o.value !== null)
      ? list.reduce((sum, o) => sum + (o.value as number), 0) / 12
      : null;
  const a = average(firstYear);
  const b = average(lastYear);
  return {
    ...(exact ?? change(first, latest) ?? {
      start_period: first.period, end_period: latest.period,
      start_value: first.value, end_value: latest.value,
      absolute_change: null, percent_change: null,
    }),
    basis: exact
      ? 'Comparison with the same month five years earlier.'
      : 'Comparison between the first and last months of the retained 60-month series, 59 months apart.',
    annual_average_comparison: a !== null && b !== null ? {
      first_period: `${firstYear[0].period}/${firstYear[11].period}`,
      last_period: `${lastYear[0].period}/${lastYear[11].period}`,
      first_average: round(a),
      last_average: round(b),
      percent_change: a === 0 ? null : round((b - a) / a * 100),
    } : null,
    source_url: ds.source_url,
  };
}

function industryDetails(sicCodes: string[], employees: number | null, now: Date = new Date()): any {
  const primary = Array.isArray(sicCodes) && sicCodes.length && sicCodes[0] != null && String(sicCodes[0]).trim()
    ? String(sicCodes[0]) : null;
  let code = primary ? normalizeSic(primary) : '';
  let unmappedReason = 'No primary SIC code was provided.';
  if (primary) {
    unmappedReason = `SIC code ${primary} has no published mapping in this dataset.`;
    if (['99999', '9999', '74990', '7499'].includes(code)) {
      code = '';
      unmappedReason = `SIC code ${primary} identifies a dormant or non-trading company, which has no industry series.`;
    } else if (/^\d{4}$/.test(primary.trim())) {
      code = '';
      unmappedReason = `SIC code ${primary} is a legacy four-digit code and cannot be mapped directly to UK SIC 2007.`;
    } else if (/^\d{5}$/.test(code) && !Object.prototype.hasOwnProperty.call(sicDescriptions, code)) {
      code = '';
      unmappedReason = `SIC code ${primary} is not in the Companies House SIC descriptions.`;
    } else if (!code) {
      unmappedReason = `SIC code ${primary} is not a recognised SIC code.`;
    }
  }

  const definitions = [
    { id: 'ons_gdp', field: 'output', title: 'Industry output' },
    { id: 'ons_bics', field: 'business_survey', title: 'Business Insights and Conditions Survey' },
    { id: 'dbt_bpe', field: 'business_population', title: 'Business population by employee size' },
    { id: 'insolvency', field: 'insolvencies', title: 'Company insolvencies' },
  ];
  const list = definitions.map(d => datasets[d.id]);
  const fields = Object.fromEntries(definitions.map(d => [d.id, d.field]));
  const meta = metadata(list, now, ds => fields[ds.id]);
  const gaps = meta.gaps;
  const companySize = employeeBand(employees);
  const result: Record<string, Series> = {};

  for (const def of definitions) {
    const ds = datasets[def.id];
    const info = meta.datasets.find(d => d.id === def.id)!;
    const match = findMatch(ds, code);
    const reasons: string[] = [];
    if (info.stale_reason) reasons.push(info.stale_reason);

    let observations: Observation[] = [];
    if (match) {
      const selected = stored(ds, match.id).filter(s => def.id !== 'ons_bics' || s.size_band === null);
      observations = expand(ds, selected);
    }

    const series: Series = {
      title: def.title,
      industry: match ? industryName(ds, match.id) : null,
      industry_code: match?.id ?? null,
      mapping: match?.mapping ?? 'unmapped',
      mapping_note: match
        ? match.mapping === 'exact'
          ? `SIC ${primary} corresponds to the published industry ${industryName(ds, match.id)}.`
          : `SIC ${primary} is mapped to ${industryName(ds, match.id)}, a broader published industry that includes other activities.`
        : ds.status !== 'available' ? `${ds.name} is unavailable.` : unmappedReason,
      observations,
      coverage: { status: 'unavailable' },
      source_url: ds.source_url,
      stale: info.stale,
      notes: [...ds.notes],
    };

    if (!match) {
      reasons.unshift(ds.status !== 'available' ? `${ds.name} is unavailable.` : unmappedReason);
      if (ds.status === 'available') {
        gaps.push({
          field: def.field,
          reason: primary ? 'not_public' : 'not_filed',
          message: `${ds.name}: ${unmappedReason}`,
        });
      }
    }

    if (def.id === 'ons_gdp') {
      series.five_year_change = match ? fiveYearChange(ds, match.id, observations) : null;
    }

    if (def.id === 'ons_bics') {
      const sizeObservations = expand(ds, stored(ds, 'ALL').filter(s => inBand(employees, s.size_band)));
      series.size_band = sizeObservations[0]?.size_band ?? null;
      series.size_band_observations = sizeObservations;
      series.size_band_note = sizeObservations.length
        ? 'ONS publishes size-band survey results separately across all industries; these results are not specific to the company industry.'
        : 'No survey size band could be selected because the employee count is unavailable or no matching band is published.';
      const indicators: Record<string, unknown> = {};
      for (const o of [...observations, ...sizeObservations]) indicators[o.indicator] = ds.indicators[o.indicator];
      series.indicators = indicators;
      if (!match && sizeObservations.length) {
        series.mapping_note += ' Separate survey results for the company size band across all industries are included in size_band_observations.';
      }
    }

    if (def.id === 'dbt_bpe') {
      const matchedBands = [...new Set(observations
        .map(o => o.size_band)
        .filter((b): b is string => b !== null && (
          companySize === '0' ? b === '0 (registered)' : b === companySize
        )))];
      const matched = observations.filter(o => o.size_band !== null && matchedBands.includes(o.size_band));
      series.company_size_band = companySize;
      series.matching_size_band = matchedBands[0] ?? null;
      series.matching_size_band_observations = matched;
      series.observations = observations.map(o => ({
        ...o,
        matches_company_size: o.size_band !== null && matchedBands.includes(o.size_band),
      }));
      series.size_band_note = companySize === null
        ? 'Employee count is unavailable; no size band is highlighted.'
        : companySize === '0'
          ? 'The company has no employees. The registered-business band with no employees is highlighted because the company is registered at Companies House.'
          : `The company has ${employees} employees, corresponding to the ${companySize} employee band.`;
      if (match && companySize === null) {
        const message = 'Employee count is unavailable; the matching business population size band could not be identified.';
        reasons.push(message);
        gaps.push({ field: 'business_population.size_band', reason: 'not_filed', message });
      }
    }

    if (def.id === 'insolvency') {
      series.annual_observations = observations.filter(o => /^\d{4}$/.test(o.period));
      series.monthly_observations = observations.filter(o => /^\d{4}-\d{2}$/.test(o.period));
      series.geography_note = 'England and Wales and Scotland are shown separately. Northern Ireland industry breakdowns are not included.';
    }

    const missing = observations.filter(o => o.value === null).length;
    if (match && missing) {
      const message = `${missing} observation${missing === 1 ? ' is' : 's are'} missing or suppressed and shown as null.`;
      reasons.push(message);
      gaps.push({ field: def.field, reason: 'not_public', message: `${ds.name}: ${message}` });
    }
    series.coverage = coverage(match !== null && observations.some(o => o.value !== null), reasons);
    result[def.field] = series;
  }

  const all = Object.values(result);
  const available = all.filter(s => s.coverage.status !== 'unavailable').length;
  const reasons = [...new Set(gaps.map(g => g.message))];
  return {
    primary_sic: primary,
    output: result.output,
    business_survey: result.business_survey,
    business_population: result.business_population,
    insolvencies: result.insolvencies,
    company_size_band: companySize,
    coverage: coverage(available > 0, reasons),
    sources: meta.sources,
    gaps,
    datasets: meta.datasets,
  };
}

type Status = 'complete' | 'partial' | 'unavailable';

export function getBankRate(now: Date = new Date()): any {
  const result = bankRateDetails(now);
  return {
    ...result,
    status: result.coverage.status as Status,
    latest: result.current,
    series: result.observations,
  };
}

// Preserve in-memory access for the brief renderer. JSON serialises these as plain arrays.
// The same structured metadata is available in the serialisable `details` field.
function withDetails(rows: Observation[], details: Series): Observation[] {
  const result: any = [...rows];
  for (const [key, value] of Object.entries(details)) {
    if (!(key in result)) {
      Object.defineProperty(result, key, { value, enumerable: false, configurable: true, writable: true });
    }
  }
  return result;
}

export function getIndustryContext(sicCodes: string[], employees: number | null, now: Date = new Date()): any {
  const codes = [...new Set((Array.isArray(sicCodes) ? sicCodes : []).map(c => String(c)))];
  const primary = industryDetails(codes, employees, now);
  const definitions = [
    { id: 'ons_gdp', detail: 'output' },
    { id: 'ons_bics', detail: 'business_survey' },
    { id: 'dbt_bpe', detail: 'business_population' },
    { id: 'insolvency', detail: 'insolvencies' },
  ];
  const mappings = codes.flatMap((sic, i) => {
    const current = i === 0 ? primary : industryDetails([sic], employees, now);
    return definitions.map(def => {
      const id: string | null = current[def.detail].industry_code;
      return {
        dataset: def.id,
        sic_code: sic,
        industry: id ?? '',
        industry_name: id ? datasets[def.id].industries[id].name : '',
        match: id ? current[def.detail].mapping as 'exact' | 'broader' : 'none' as const,
      };
    });
  });
  const gaps = [...primary.gaps];
  if (!codes.length) {
    gaps.push({ field: 'sic_codes', reason: 'not_filed', message: 'No SIC codes were provided.' });
  }
  const available = mappings.some(m => m.sic_code === codes[0] && m.match !== 'none');
  const status: Status = !available ? 'unavailable' : gaps.length ? 'partial' : 'complete';
  const output = withDetails(primary.output.observations, primary.output);
  const bics = [...primary.business_survey.observations, ...(primary.business_survey.size_band_observations ?? [])];
  const indicators: Record<string, unknown> = {};
  for (const def of definitions) Object.assign(indicators, datasets[def.id].indicators);
  return {
    status,
    coverage: { status, ...(gaps.length ? { reason: [...new Set(gaps.map(g => g.message))].join(' ') } : {}) },
    latest: output.length ? output[output.length - 1] : null,
    series: [...output],
    sources: primary.sources,
    datasets: primary.datasets,
    gaps,
    sic_codes: codes,
    primary_sic: primary.primary_sic,
    mappings,
    size_band: primary.company_size_band,
    company_size_band: primary.company_size_band,
    output,
    bics,
    business_population: withDetails(primary.business_population.observations, primary.business_population),
    insolvency: withDetails(primary.insolvencies.observations, primary.insolvencies),
    business_survey: primary.business_survey,
    insolvencies: primary.insolvencies,
    details: {
      output: primary.output,
      bics: primary.business_survey,
      business_survey: primary.business_survey,
      business_population: primary.business_population,
      insolvency: primary.insolvencies,
      insolvencies: primary.insolvencies,
    },
    indicators,
  };
}
