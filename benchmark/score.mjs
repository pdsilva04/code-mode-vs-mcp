// Scores a structured answer against the reference.
// correct: the value matches. incorrect: a value was given and it is wrong, or was not in the reference. missing: no value was given.
export function extractJson(text) {
  const blocks = [...String(text || '').matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(m => m[1]);
  for (const block of blocks.reverse()) {
    try {
      let v;
      // Accept unquoted keys: the facts are readable even though the JSON is not strict.
      try { v = JSON.parse(block); } catch { v = JSON.parse(block.replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":')); }
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch {}
  }
  return null;
}

const text = v => String(v).trim().toLowerCase().replace(/\s+/g, ' ');

function same(expected, actual, tolerance) {
  if (typeof expected === 'number') {
    return typeof actual === 'number' && Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
  }
  return text(expected) === text(actual);
}

export function score(question, expected, answer) {
  const checks = [];
  const add = (field, result, want, got) => checks.push({ field, result, expected: want ?? null, actual: got ?? null });

  const value = (field, want, got, tolerance = 0) => {
    if (want === null) return add(field, got === null ? 'correct' : got === undefined ? 'missing' : 'incorrect', want, got);
    if (got === null || got === undefined || got === '') return add(field, 'missing', want, got);
    add(field, same(want, got, tolerance) ? 'correct' : 'incorrect', want, got);
  };
  const set = (field, want, got) => {
    if (!Array.isArray(got)) return add(field, 'missing', want, got);
    const left = got.map(text);
    for (const w of want) {
      const i = left.indexOf(text(w));
      add(`${field}:${w}`, i >= 0 ? 'correct' : 'missing', w, i >= 0 ? w : null);
      if (i >= 0) left.splice(i, 1);
    }
    for (const extra of left) add(`${field}:unexpected`, 'incorrect', null, extra);
    if (!want.length && !got.length) add(`${field}:none`, 'correct', 'none', 'none');
  };
  const rows = (field, key, want, got, columns) => {
    const list = Array.isArray(got) ? got : [];
    for (const w of want) {
      const g = list.find(x => x && text(x[key]) === text(w[key]));
      for (const [column, tolerance] of columns) value(`${field}:${w[key]}.${column}`, w[column], g?.[column], tolerance);
    }
    for (const g of list) {
      // A row that only says "nothing available" makes no claim.
      const empty = columns.every(([c]) => g?.[c] === null || g?.[c] === undefined);
      if (!empty && !want.some(w => text(w[key]) === text(g?.[key]))) add(`${field}:unexpected`, 'incorrect', null, g?.[key]);
    }
  };

  const a = answer || {};
  if (question === 'q1') {
    value('status', expected.status, a.status);
    value('incorporated', expected.incorporated, a.incorporated);
    // "25620 - Machining" and 25620 both name the code.
    set('sic_codes', expected.sic_codes, Array.isArray(a.sic_codes) ? a.sic_codes.map(c => String(c?.code ?? c).match(/^\s*(\d{4,5})\b/)?.[1] ?? c) : a.sic_codes);
  } else if (question === 'q2') {
    for (const f of ['current_directors', 'directors_appointed', 'directors_resigned', 'significant_control']) set(f, expected[f], a[f]);
  } else if (question === 'q3') {
    rows('periods', 'period_end', expected.periods, a.periods, [['turnover', 1], ['cash', 1], ['employees', 0]]);
    set('outstanding_charges', expected.outstanding_charges, a.outstanding_charges);
  } else if (question === 'q4') {
    value('start_month', expected.start_month, a.start_month);
    value('end_month', expected.end_month, a.end_month);
    value('output_change_percent', expected.output_change_percent, a.output_change_percent, 0.02);
    value('bank_rate', expected.bank_rate, a.bank_rate, 0.001);
  } else if (question === 'x1') {
    rows('companies', 'company_number', expected.companies, a.companies, [['earliest_margin_percent', 0.02], ['latest_margin_percent', 0.02]]);
    value('largest_fall', expected.largest_fall, a.largest_fall);
  } else if (question === 'x2') {
    rows('companies', 'company_number', expected.companies, a.companies, [['current_directors', 0], ['open_charges', 0], ['latest_cash', 1]]);
  } else throw new Error(`Unknown question ${question}.`);

  const count = r => checks.filter(c => c.result === r).length;
  return {
    correct: count('correct'), incorrect: count('incorrect'), missing: count('missing'),
    fully_correct: checks.length > 0 && checks.every(c => c.result === 'correct'),
    problems: checks.filter(c => c.result !== 'correct'),
  };
}
