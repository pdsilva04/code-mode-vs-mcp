import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module
import { extractJson, score } from '../benchmark/score.mjs';

const q4 = { start_month: '2021-10', end_month: '2026-10', output_change_percent: -10.07, bank_rate: 4 };

describe('benchmark scoring', () => {
  it('counts a wrong value as incorrect, not missing', () => {
    expect(score('q4', q4, { ...q4, output_change_percent: -7.85 })).toMatchObject({ correct: 3, incorrect: 1, missing: 0, fully_correct: false });
  });
  it('counts an absent value as missing', () => {
    const { bank_rate, ...rest } = q4;
    expect(score('q4', q4, rest)).toMatchObject({ correct: 3, incorrect: 0, missing: 1 });
    expect(score('q4', q4, null)).toMatchObject({ correct: 0, missing: 4 });
  });
  it('allows rounding but not a different number', () => {
    expect(score('q4', q4, { ...q4, output_change_percent: -10.08 }).fully_correct).toBe(true);
    expect(score('q4', q4, { ...q4, output_change_percent: -10.2 }).incorrect).toBe(1);
  });
  it('does not confuse Person 1 with Person 10 and penalises invented names', () => {
    const want = { current_directors: ['Person 1'], directors_appointed: [], directors_resigned: [], significant_control: ['Person 2'] };
    expect(score('q2', want, { ...want, current_directors: ['Person 10'] })).toMatchObject({ incorrect: 1, missing: 1 });
    expect(score('q2', want, want).fully_correct).toBe(true);
  });
  it('treats an invented figure for an unavailable value as incorrect', () => {
    const want = { periods: [{ period_end: '2021-04-03', turnover: null, cash: null, employees: 5 }], outstanding_charges: [] };
    const got = { periods: [{ period_end: '2021-04-03', turnover: 1, cash: null, employees: 5 }], outstanding_charges: [] };
    expect(score('q3', want, got)).toMatchObject({ correct: 3, incorrect: 1 });
  });
  it('accepts readable variations in format', () => {
    const want = { status: 'active', incorporated: '1982-10-21', sic_codes: ['25620'] };
    expect(score('q1', want, { ...want, sic_codes: ['25620 - Machining'] }).fully_correct).toBe(true);
    expect(score('q1', want, { ...want, sic_codes: ['25621'] }).fully_correct).toBe(false);
    expect(extractJson('```json\n{current_directors: ["A: B, C"], x: null}\n```')).toEqual({ current_directors: ['A: B, C'], x: null });
  });
  it('reads the last json block', () => {
    expect(extractJson('a ```json\n{"a":1}\n``` b ```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJson('none')).toBeNull();
  });
});
