import { describe, expect, it } from 'vitest';
import { capResult, createState, invokeTool } from '../src/upstream';
import { mockClient, mockCompany } from './helpers';

describe('shared limits', () => {
  it('stops after 30 tool calls', async () => {
    const state = createState(mockClient([mockCompany()]).client, 'http://127.0.0.1:8787');
    for (let i = 0; i < 30; i++) {
      const r = await invokeTool('get_bank_rate', {}, state);
      expect(r.error).toBeUndefined();
    }
    const r = await invokeTool('get_bank_rate', {}, state);
    expect(r.error.code).toBe('tool_call_limit');
    expect(state.limitExceeded).toBe(true);
  });

  it('marks oversized results as truncated', () => {
    const r = capResult({ company_number: '01234567', text: 'x'.repeat(5000) }, 1000);
    expect(r.truncated).toBe(true);
    expect(r.original_bytes).toBeGreaterThan(5000);
    expect(new TextEncoder().encode(JSON.stringify(r)).length).toBeLessThanOrEqual(1000);
  });
});
