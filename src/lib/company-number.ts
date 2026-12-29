const prefixes = new Set([
  'AC', 'CE', 'CS', 'FC', 'FE', 'GE', 'GS', 'IC', 'IP', 'LP', 'NC', 'NF',
  'NI', 'NL', 'NO', 'NP', 'NR', 'NV', 'NZ', 'OC', 'OE', 'PC', 'RC', 'R0',
  'SA', 'SC', 'SE', 'SF', 'SG', 'SI', 'SL', 'SO', 'SP', 'SR', 'SZ', 'ZC',
]);

export function normalizeCompanyNumber(input: string): string {
  const value = String(input ?? '').trim().toUpperCase();
  if (/^\d{1,8}$/.test(value)) return value.padStart(8, '0');
  const match = value.match(/^([A-Z]{2}|R0)(\d{1,6})$/);
  if (match && prefixes.has(match[1])) return match[1] + match[2].padStart(6, '0');
  throw new Error('Invalid UK company number.');
}
