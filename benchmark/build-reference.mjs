// Builds the answer key from the recorded data, without a language model.
// Accounts figures are re-read from the recorded iXBRL by a separate, simpler parser and must agree with the connector.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { COMPANIES, REFERENCE_DATE } from './questions.mjs';

const base = process.env.FIXTURE_URL || 'http://127.0.0.1:8788';
const recorded = JSON.parse(fs.readFileSync(new URL('../tests/fixtures/recorded.json', import.meta.url), 'utf8')).responses;
const context = JSON.parse(fs.readFileSync(new URL('../data/context.json', import.meta.url), 'utf8'));
const API = 'https://api.company-information.service.gov.uk';
const round = n => Math.round(n * 100) / 100;
const since = `${Number(REFERENCE_DATE.slice(0, 4)) - 1}${REFERENCE_DATE.slice(4)}`;

function raw(path) {
  const pages = Object.entries(recorded).filter(([u, r]) => new URL(u).origin === API && new URL(u).pathname === path && r.status === 200);
  return pages.flatMap(([, r]) => r.body?.items ?? [r.body]);
}

const companies = {};
const margins = [];
const counts = [];
for (const c of COMPANIES) {
  const brief = await (await fetch(`${base}/api/brief?company=${c.number}`)).json();
  assert.equal(brief.refused, false, `${c.name} is not covered.`);
  const profile = raw(`/company/${c.number}`)[0];
  const officers = raw(`/company/${c.number}/officers`).filter(o => o.officer_role === 'director');
  const pscs = raw(`/company/${c.number}/persons-with-significant-control`).filter(p => p?.name && !p.ceased_on);
  const charges = raw(`/company/${c.number}/charges`).filter(x => ['outstanding', 'part-satisfied'].includes(x?.status));
  const recent = d => d && d >= since && d <= REFERENCE_DATE;
  const basis = brief.financials.primary_basis;
  const periods = brief.financials.periods.filter(p => p.basis === basis);
  checkAgainstFilings(c, periods);

  const change = brief.industry.output.five_year_change;
  const [y, m] = change.end_period.split('-');
  assert.equal(change.start_period, `${Number(y) - 5}-${m}`, 'The output change must cover the same month five years apart.');
  assert.ok(Object.values(context.datasets.ons_gdp.series).some(s =>
    s.values.some(([p, v]) => p === change.end_period && v === change.end_value)), 'Latest output value is not in the ONS snapshot.');

  companies[c.number] = {
    q1: { status: profile.company_status, incorporated: profile.date_of_creation, sic_codes: profile.sic_codes },
    q2: {
      current_directors: officers.filter(o => !o.resigned_on).map(o => o.name),
      directors_appointed: officers.filter(o => recent(o.appointed_on)).map(o => o.name),
      directors_resigned: officers.filter(o => recent(o.resigned_on)).map(o => o.name),
      significant_control: pscs.map(p => p.name),
    },
    q3: {
      periods: periods.map(({ period_end, turnover, cash, employees }) => ({ period_end, turnover, cash, employees }))
        .filter(p => p.turnover !== null || p.cash !== null || p.employees !== null),
      outstanding_charges: charges.map(x => x.created_on),
    },
    q4: {
      start_month: change.start_period, end_month: change.end_period,
      output_change_percent: round((change.end_value - change.start_value) / change.start_value * 100),
      bank_rate: brief.bank_rate.current.value,
    },
  };
  const both = periods.filter(p => p.turnover && p.operating_profit !== null).sort((a, b) => a.period_end.localeCompare(b.period_end));
  const margin = p => round(p.operating_profit / p.turnover * 100);
  margins.push({ company_number: c.number, earliest_margin_percent: margin(both[0]), latest_margin_percent: margin(both.at(-1)) });
  const latest = [...periods].sort((a, b) => b.period_end.localeCompare(a.period_end))[0];
  counts.push({ company_number: c.number, current_directors: officers.filter(o => !o.resigned_on).length, open_charges: charges.length, latest_cash: latest.cash });
}

function checkAgainstFilings(c, periods) {
  const values = new Set();
  for (const r of Object.values(recorded)) {
    if (typeof r.body !== 'string') continue;
    for (const f of r.body.matchAll(/<ix:nonFraction\b([^>]*)>([\s\S]*?)<\/ix:nonFraction>/gi)) {
      const n = Number(f[2].replace(/<[^>]*>|,|\s/g, '')) * 10 ** Number(f[1].match(/\bscale="(-?\d+)"/)?.[1] || 0);
      if (Number.isFinite(n)) values.add(Math.round(n));
    }
  }
  for (const p of periods) for (const k of ['turnover', 'cash', 'employees', 'operating_profit']) {
    if (p[k] !== null && p[k] !== 0) assert.ok(values.has(Math.abs(Math.round(p[k]))), `${c.name} ${p.period_end} ${k} is not in the filings.`);
  }
}

const fall = [...margins].sort((a, b) => (a.latest_margin_percent - a.earliest_margin_percent) - (b.latest_margin_percent - b.earliest_margin_percent))[0];
const out = {
  reference_date: REFERENCE_DATE,
  companies,
  x1: { companies: margins, largest_fall: fall.company_number },
  x2: { companies: counts },
};
fs.writeFileSync(new URL('./reference.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify({ x1: out.x1, x2: out.x2, q4: Object.fromEntries(Object.entries(companies).map(([k, v]) => [k, v.q4])) }, null, 1));
