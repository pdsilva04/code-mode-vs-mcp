// Turns benchmark/results/comparison.json into docs/COMPARISON.md. Every number in the report comes from that file.
import fs from 'node:fs';
import { COMPANIES, QUESTIONS } from './questions.mjs';

const data = JSON.parse(fs.readFileSync(new URL('./results/comparison.json', import.meta.url), 'utf8'));
const ok = data.runs.filter(r => r.status === 'ok');
const median = xs => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const total = xs => xs.reduce((a, b) => a + b, 0);
const n0 = x => x === null ? '—' : Math.round(x).toLocaleString('en-GB');
const pct = (a, b) => { const v = Math.round((b - a) / a * 100); return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}%`; };
const label = { '/mcp': 'Standard MCP', '/codemode': 'Code Mode' };

// Only compare pairs where both endpoints finished, so neither side gains from a dropped run.
const key = r => [r.question, r.company, r.model, r.repeat].join('|');
const pairs = Object.values(Object.groupBy(ok, key)).filter(p => p.length === 2);
const paired = pairs.flat();
const pick = (f, endpoint) => paired.filter(r => r.endpoint === endpoint && f(r));

const metrics = [
  ['Total input tokens', r => r.tokens.total_input], ['Uncached input tokens', r => r.tokens.uncached_input + r.tokens.cache_write],
  ['Output tokens', r => r.tokens.output], ['Seconds to answer', r => r.elapsed_ms / 1000],
  ['Tool calls by the model', r => r.external_calls], ['Bytes returned to the model', r => r.returned_bytes],
];
const overall = f => metrics.map(([name, get]) => {
  const a = total(pick(f, '/mcp').map(get)), b = total(pick(f, '/codemode').map(get)), n = pick(f, '/mcp').length || 1;
  return `| ${name} | ${n0(a / n)} | ${n0(b / n)} | ${a ? pct(a, b) : '—'} |`;
}).join('\n');
const accuracy = f => ['/mcp', '/codemode'].map(e => {
  const rs = pick(f, e);
  return `| ${label[e]} | ${rs.length} | ${rs.filter(r => r.score.fully_correct).length} | ${total(rs.map(r => r.score.correct))} | ${total(rs.map(r => r.score.incorrect))} | ${total(rs.map(r => r.score.missing))} |`;
}).join('\n');

const byQuestion = QUESTIONS.flatMap(q => data.models.map(model => {
  const f = r => r.question === q.id && r.model === model;
  const a = pick(f, '/mcp'), b = pick(f, '/codemode');
  if (!a.length) return `| ${q.title} | ${model} | 0 | — | — | — | — | — | — | — | — |`;
  const m = (rs, g) => median(rs.map(g));
  const wins = a.filter(x => b.find(y => key(y) === key(x)).tokens.total_input < x.tokens.total_input).length;
  return `| ${q.title} | ${model} | ${a.length} | ${n0(m(a, r => r.tokens.total_input))} | ${n0(m(b, r => r.tokens.total_input))} | ${pct(m(a, r => r.tokens.total_input), m(b, r => r.tokens.total_input))} | ${wins} of ${a.length} | ${n0(m(a, r => r.elapsed_ms / 1000))} / ${n0(m(b, r => r.elapsed_ms / 1000))} | ${a.filter(r => r.score.fully_correct).length} / ${b.filter(r => r.score.fully_correct).length} | ${m(a, r => r.external_calls)} / ${m(b, r => r.external_calls)} | ${b.filter(r => r.results_truncated).length} of ${b.length} |`;
})).join('\n');

const problems = paired.filter(r => !r.score.fully_correct).map(r =>
  `| ${QUESTIONS.find(q => q.id === r.question).title} | ${r.company ?? 'All six'} | ${r.model} | ${label[r.endpoint]} | ${r.score.incorrect} | ${r.score.missing} | ${r.score.problems.slice(0, 3).map(p => `${p.field}: expected ${JSON.stringify(p.expected)}, got ${JSON.stringify(p.actual)}`).join('; ').replace(/\|/g, '/')}${r.score.problems.length > 3 ? '; …' : ''} |`);
const dropped = data.runs.filter(r => !paired.includes(r));
const all = () => true;

// The finding is worked out per question and model, because an average across unlike questions hides it.
const groups = QUESTIONS.flatMap(q => data.models.map(model => {
  const get = e => pick(r => r.question === q.id && r.model === model, e).map(r => r.tokens.total_input);
  const a = get('/mcp'), b = get('/codemode');
  const cut = pick(r => r.question === q.id && r.model === model, '/codemode').filter(r => r.results_truncated).length;
  return a.length ? { q, model, cut, runs: b.length, change: (median(b) - median(a)) / median(a) * 100 } : null;
})).filter(Boolean);
const line = g => `${g.q.title.toLowerCase()} with ${g.model} (${Math.round(Math.abs(g.change))}%)`;
const list = gs => gs.map(line).join('; ') || 'none';
const chosen = groups.filter(g => g.change < 0 && g.cut < g.runs), clipped = groups.filter(g => g.change < 0 && g.cut === g.runs), more = groups.filter(g => g.change >= 0);
const right = e => paired.filter(r => r.endpoint === e && r.score.fully_correct).length;

const md = `# Code Mode compared with standard MCP

The same Companies House connector, the same questions and the same models, reached in two ways:

- **Standard MCP:** the model calls 11 separate tools and reads each result.
- **Code Mode:** the model writes a short program that calls the same tools inside a Cloudflare sandbox, and reads only what the program returns.

## Finding

**Code Mode saved tokens when the model's program returned only the fields it needed. Otherwise it used more, or had its results cut short.**

- **Fewer input tokens, because the program picked out fields:** ${list(chosen)}.
- **Fewer input tokens, but every result was cut short:** ${list(clipped)}. These programs returned everything, and the Code Mode library trimmed the result to about 24,000 characters, so this saving did not come from the model choosing what to return. The answers were still right, because the figures needed survived the trim.
- **More input tokens:** ${list(more)}.
- **Fully correct answers:** Code Mode ${right('/codemode')} of ${pairs.length}, standard MCP ${right('/mcp')} of ${pairs.length}. This difference is too small to call one approach more accurate.

## Overall

${pairs.length} matched pairs, averaged per question. Change is Code Mode against standard MCP; lower is better.

| Measure | Standard MCP | Code Mode | Change |
|---|---:|---:|---:|
${overall(all)}

Total input includes tokens the provider served from cache. Cached tokens usually cost less, so uncached input is listed separately.

### Accuracy

| Approach | Runs | Fully correct runs | Correct values | Incorrect values | Missing values |
|---|---:|---:|---:|---:|---:|
${accuracy(all)}

## By model

${data.models.map(m => `### ${m}

| Measure | Standard MCP | Code Mode | Change |
|---|---:|---:|---:|
${overall(r => r.model === m)}

| Approach | Runs | Fully correct runs | Correct values | Incorrect values | Missing values |
|---|---:|---:|---:|---:|---:|
${accuracy(r => r.model === m)}`).join('\n\n')}

## By question

Medians. "Pairs won" counts the pairs where Code Mode used fewer total input tokens. Paired columns read standard MCP / Code Mode.

| Question | Model | Pairs | Input tokens, MCP | Input tokens, Code Mode | Change | Pairs won by Code Mode | Seconds | Fully correct | Tool calls | Code Mode runs cut short |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
${byQuestion}

## Answers that were not fully correct

${problems.length ? `| Question | Company | Model | Approach | Incorrect | Missing | Examples |
|---|---|---|---|---:|---:|---|
${problems.join('\n')}` : 'None.'}

## Method

- **Companies:** ${COMPANIES.map(c => `${c.name} (${c.number})`).join(', ')}. These are made-up names for six real companies. The first two were already in the test data. The other four were the first two in each of two sectors (manufacturing, SIC 25620; construction, SIC 41201), in Companies House search order, that passed the £10 million rule with at least four years of turnover.
- **Questions:** four questions asked once per company, and two questions covering all six companies planned three times, for each model and approach. The tables show how many pairs finished.
- **Data:** a recording of Companies House responses, so both approaches saw identical data.
- **Anonymised after the runs:** the models saw real company names and numbers. Those, and the names of lenders and corporate owners, were then replaced consistently in the questions, data and answers. Figures, dates, token counts and scores are unchanged.
- **Client:** ${data.client} ${data.client_version}, models ${data.models.join(' and ')}. Every run was a new conversation. ${data.workers} runs were in progress at a time, so times include some contention; each pair ran back to back on one worker, in alternating order.
- **Scoring:** answers end in a fixed JSON shape and are compared value by value with an [answer key](../benchmark/reference.json) built without a language model. A wrong value counts as incorrect and an absent value as missing.
- **Changes during testing:** a first round exposed two connector faults (duplicate opening-balance dates and a five-year change missing from Code Mode's type description) and scoring that rejected readable answers. These were fixed and questions 3 and 4 were run again. Questions 1 and 2 did not use the changed data, so their answers were kept and scored again; Code Mode's description was slightly shorter for those runs.
- **Limits:** standard MCP results could be up to 200,000 bytes, and none reached that. The Code Mode library (\`@cloudflare/codemode\` 0.5.11) trims each result to about 24,000 characters and has no setting to change it. This is how Code Mode ships, so it was left in place. The programs were replayed afterwards to find which results were cut. The connector's summary tool, \`build_business_brief\`, was hidden from both, because it answers most questions in one call.

## What this does not show
${data.models.filter(m=>!pairs.some(p=>p[0].model===m&&p[0].company===null)).map(m=>`\n- **${m} has no result for the six-company questions.** The account's weekly allowance for it ran out during those runs.`).join('')}
- One connector with 11 tools. Code Mode is designed for much larger tool sets, and this client loads tool definitions on demand, which removes some of the overhead Code Mode is meant to avoid.
- Six companies and a small number of repeats. Small differences may be noise.
- Token counts are those reported by the client. They include its own system prompt, which is the same for both approaches.
- The answer key uses the connector's parsed accounts, checked against the numbers in the recorded filings. It tests whether models report the data faithfully, not whether the filings are right.

${dropped.length ? `${dropped.length} run${dropped.length === 1 ? ' was' : 's were'} left out: ${dropped.filter(r => r.status !== 'ok').length} did not finish, and ${dropped.filter(r => r.status === 'ok').length} finished but had no matching run to compare with.` : `All ${data.runs.length} runs finished and are included.`}

## Reproduce

\`\`\`powershell
pnpm dev
pnpm build:reference
pnpm benchmark
pnpm check:truncation
pnpm report
\`\`\`

Every run, including the generated code and the full answer, is in [benchmark/results/comparison.json](../benchmark/results/comparison.json).
`;
fs.writeFileSync(new URL('../docs/COMPARISON.md', import.meta.url), md);
console.log(md.split('## Method')[0]);
