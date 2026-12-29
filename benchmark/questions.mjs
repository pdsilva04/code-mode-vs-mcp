// The benchmark questions. Each asks for a fixed JSON shape so answers can be scored exactly.
export const REFERENCE_DATE = '2026-12-28';
export const COMPANIES = [
  { number: '99000001', name: 'SAMPLE FOOD WHOLESALE LIMITED' },
  { number: 'SC990002', name: 'SAMPLE SEAFOOD LIMITED' },
  { number: '99000003', name: 'SAMPLE EQUIPMENT LIMITED' },
  { number: '99000004', name: 'SAMPLE ENGINEERING LIMITED' },
  { number: '99000005', name: 'SAMPLE CONTRACTS LTD' },
  { number: '99000006', name: 'SAMPLE BUILDING LIMITED' },
];
const list = COMPANIES.map(c => `${c.name} (${c.number})`).join('; ');

export const QUESTIONS = [
  {
    id: 'q1', title: 'Simple lookup', scope: 'one',
    text: c => `What are the status, incorporation date and registered SIC codes of ${c.name} (${c.number})?`,
    shape: '{"status": string, "incorporated": "YYYY-MM-DD", "sic_codes": [string]}',
  },
  {
    id: 'q2', title: 'People and ownership', scope: 'one',
    text: c => `For ${c.name} (${c.number}), who are the current directors (role "director" only, not secretaries), which directors were appointed or resigned in the 12 months to the reference date, and who currently has significant control?`,
    shape: '{"current_directors": [name], "directors_appointed": [name], "directors_resigned": [name], "significant_control": [name]}',
  },
  {
    id: 'q3', title: 'Financials and charges', scope: 'one',
    text: c => `For ${c.name} (${c.number}), give turnover, cash and average employees for every period available, using the primary reporting basis, and the creation date of each charge that is still outstanding or part-satisfied.`,
    shape: '{"periods": [{"period_end": "YYYY-MM-DD", "turnover": number|null, "cash": number|null, "employees": number|null}], "outstanding_charges": ["YYYY-MM-DD"]}',
  },
  {
    id: 'q4', title: 'Industry and Bank Rate', scope: 'one',
    text: c => `For the industry ${c.name} (${c.number}) is registered in, by what percentage did UK output change between the latest month available and the same month five years earlier, and what is the current Bank Rate?`,
    shape: '{"start_month": "YYYY-MM", "end_month": "YYYY-MM", "output_change_percent": number, "bank_rate": number}',
  },
  {
    id: 'x1', title: 'Compare margins across six companies', scope: 'all',
    text: () => `For each of these companies: ${list}. Calculate the operating margin (operating profit divided by turnover, in percent) in the earliest and the latest period where both figures are available, on the primary reporting basis. Then name the company whose margin fell the most in percentage points.`,
    shape: '{"companies": [{"company_number": string, "earliest_margin_percent": number, "latest_margin_percent": number}], "largest_fall": company_number}',
  },
  {
    id: 'x2', title: 'Compare people, charges and cash across six companies', scope: 'all',
    text: () => `For each of these companies: ${list}. Give the number of current directors (role "director" only), the number of charges still outstanding or part-satisfied, and cash in the latest period on the primary reporting basis.`,
    shape: '{"companies": [{"company_number": string, "current_directors": number, "open_charges": number, "latest_cash": number|null}]}',
  },
];

export function promptFor(question, company) {
  return [
    `Use only the uk-sme MCP tools connected to this session. Do not use web search, shell commands or any other tool.`,
    `Use ${REFERENCE_DATE} as the reference date.`,
    `Question: ${question.text(company)}`,
    `Finish with one fenced json block in exactly this shape: ${question.shape}. Use null for a value the tools do not provide. Give money in pounds as plain numbers and round percentages to two decimal places.`,
  ].join(' ');
}
