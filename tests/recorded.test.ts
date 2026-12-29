import { describe, expect, it } from 'vitest';
import companies from './fixtures/companies.json';
import { recordedClient } from './recorded';
import { checkEligibility } from '../src/judgment/size-gate';
import { buildBrief } from '../src/judgment/business-brief';

describe('recorded Companies House data', () => {
  it.each(companies.companies.map(c => [c.company_number, c.company_name, c.eligibility, c.turnover] as const))(
    '%s %s is %s',
    async (number, _name, eligibility, turnover) => {
      const { client, calls } = recordedClient();
      const r: any = await checkEligibility(client, number);
      if (eligibility === 'eligible') {
        expect(r.refused).toBe(false);
        expect(r.eligibility.turnover).toBe(turnover);
      } else {
        expect(r.refused).toBe(true);
        expect(r.status).toBe(eligibility);
      }
      if (r.latest_filing?.format === 'pdf_only') {
        expect(calls.some(u => u.endsWith('/content'))).toBe(false);
      }
    },
  );

  it('builds complete recorded briefs for eligible companies', async () => {
    for (const n of ['99000001', 'SC990002']) {
      const b = await buildBrief(recordedClient().client, n);
      expect(b.refused).toBe(false);
      expect(b.officers.coverage.status).toBe('complete');
      expect(b.financials.periods.length).toBeGreaterThan(1);
      expect(b.gaps.filter((g: any) => g.reason === 'source_unavailable')).toEqual([]);
      const text = JSON.stringify(b);
      expect(text).not.toContain('date_of_birth');
    }
  });
});
