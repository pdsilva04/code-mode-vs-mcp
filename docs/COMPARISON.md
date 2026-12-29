# Code Mode compared with standard MCP

The same Companies House connector, the same questions and the same models, reached in two ways:

- **Standard MCP:** the model calls 11 separate tools and reads each result.
- **Code Mode:** the model writes a short program that calls the same tools inside a Cloudflare sandbox, and reads only what the program returns.

## Finding

**Code Mode saved tokens when the model's program returned only the fields it needed. Otherwise it used more, or had its results cut short.**

- **Fewer input tokens, because the program picked out fields:** industry and bank rate with composer-2.5 (36%); compare margins across six companies with composer-2.5 (35%).
- **Fewer input tokens, but every result was cut short:** industry and bank rate with claude-sonnet-5-thinking-high (23%). These programs returned everything, and the Code Mode library trimmed the result to about 24,000 characters, so this saving did not come from the model choosing what to return. The answers were still right, because the figures needed survived the trim.
- **More input tokens:** simple lookup with composer-2.5 (8%); simple lookup with claude-sonnet-5-thinking-high (5%); people and ownership with composer-2.5 (45%); people and ownership with claude-sonnet-5-thinking-high (5%); financials and charges with composer-2.5 (4%); financials and charges with claude-sonnet-5-thinking-high (4%); compare people, charges and cash across six companies with composer-2.5 (10%).
- **Fully correct answers:** Code Mode 54 of 54, standard MCP 51 of 54. This difference is too small to call one approach more accurate.

## Overall

54 matched pairs, averaged per question. Change is Code Mode against standard MCP; lower is better.

| Measure | Standard MCP | Code Mode | Change |
|---|---:|---:|---:|
| Total input tokens | 83,556 | 79,828 | −4% |
| Uncached input tokens | 19,048 | 17,108 | −10% |
| Output tokens | 1,435 | 1,381 | −4% |
| Seconds to answer | 30 | 30 | −1% |
| Tool calls by the model | 3 | 1 | −60% |
| Bytes returned to the model | 27,935 | 8,632 | −69% |

Total input includes tokens the provider served from cache. Cached tokens usually cost less, so uncached input is listed separately.

### Accuracy

| Approach | Runs | Fully correct runs | Correct values | Incorrect values | Missing values |
|---|---:|---:|---:|---:|---:|
| Standard MCP | 54 | 51 | 447 | 3 | 0 |
| Code Mode | 54 | 54 | 449 | 0 | 0 |

## By model

### composer-2.5

| Measure | Standard MCP | Code Mode | Change |
|---|---:|---:|---:|
| Total input tokens | 62,855 | 59,546 | −5% |
| Uncached input tokens | 19,519 | 13,427 | −31% |
| Output tokens | 1,542 | 1,648 | +7% |
| Seconds to answer | 30 | 30 | −1% |
| Tool calls by the model | 4 | 1 | −64% |
| Bytes returned to the model | 36,205 | 5,593 | −85% |

| Approach | Runs | Fully correct runs | Correct values | Incorrect values | Missing values |
|---|---:|---:|---:|---:|---:|
| Standard MCP | 30 | 27 | 269 | 3 | 0 |
| Code Mode | 30 | 30 | 271 | 0 | 0 |

### claude-sonnet-5-thinking-high

| Measure | Standard MCP | Code Mode | Change |
|---|---:|---:|---:|
| Total input tokens | 109,431 | 105,181 | −4% |
| Uncached input tokens | 18,458 | 21,709 | +18% |
| Output tokens | 1,302 | 1,048 | −19% |
| Seconds to answer | 30 | 30 | −2% |
| Tool calls by the model | 2 | 1 | −50% |
| Bytes returned to the model | 17,597 | 12,430 | −29% |

| Approach | Runs | Fully correct runs | Correct values | Incorrect values | Missing values |
|---|---:|---:|---:|---:|---:|
| Standard MCP | 24 | 24 | 178 | 0 | 0 |
| Code Mode | 24 | 24 | 178 | 0 | 0 |

## By question

Medians. "Pairs won" counts the pairs where Code Mode used fewer total input tokens. Paired columns read standard MCP / Code Mode.

| Question | Model | Pairs | Input tokens, MCP | Input tokens, Code Mode | Change | Pairs won by Code Mode | Seconds | Fully correct | Tool calls | Code Mode runs cut short |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Simple lookup | composer-2.5 | 6 | 44,852 | 48,492 | +8% | 0 of 6 | 27 / 27 | 6 / 6 | 1 / 1 | 0 of 6 |
| Simple lookup | claude-sonnet-5-thinking-high | 6 | 91,271 | 96,026 | +5% | 0 of 6 | 26 / 30 | 6 / 6 | 1 / 1 | 0 of 6 |
| People and ownership | composer-2.5 | 6 | 48,293 | 69,842 | +45% | 0 of 6 | 32 / 37 | 6 / 6 | 2 / 2 | 0 of 6 |
| People and ownership | claude-sonnet-5-thinking-high | 6 | 97,813 | 102,296 | +5% | 0 of 6 | 35 / 34 | 6 / 6 | 2 / 1 | 0 of 6 |
| Financials and charges | composer-2.5 | 6 | 53,519 | 55,698 | +4% | 1 of 6 | 24 / 26 | 5 / 6 | 2 / 1 | 0 of 6 |
| Financials and charges | claude-sonnet-5-thinking-high | 6 | 106,522 | 110,878 | +4% | 0 of 6 | 31 / 27 | 6 / 6 | 2 / 1 | 0 of 6 |
| Industry and Bank Rate | composer-2.5 | 6 | 79,046 | 50,273 | −36% | 6 of 6 | 24 / 21 | 6 / 6 | 3 / 1 | 0 of 6 |
| Industry and Bank Rate | claude-sonnet-5-thinking-high | 6 | 145,016 | 111,478 | −23% | 6 of 6 | 26 / 22 | 6 / 6 | 3 / 1 | 6 of 6 |
| Compare margins across six companies | composer-2.5 | 3 | 79,244 | 51,814 | −35% | 3 of 3 | 32 / 28 | 3 / 3 | 6 / 1 | 0 of 3 |
| Compare margins across six companies | claude-sonnet-5-thinking-high | 0 | — | — | — | — | — | — | — | — |
| Compare people, charges and cash across six companies | composer-2.5 | 3 | 84,586 | 93,348 | +10% | 1 of 3 | 32 / 35 | 1 / 3 | 18 / 3 | 1 of 3 |
| Compare people, charges and cash across six companies | claude-sonnet-5-thinking-high | 0 | — | — | — | — | — | — | — | — |

## Answers that were not fully correct

| Question | Company | Model | Approach | Incorrect | Missing | Examples |
|---|---|---|---|---:|---:|---|
| Financials and charges | 99000005 | composer-2.5 | Standard MCP | 1 | 0 | outstanding_charges:unexpected: expected null, got "2012-01-31" |
| Compare people, charges and cash across six companies | All six | composer-2.5 | Standard MCP | 1 | 0 | companies:SC990002.open_charges: expected 9, got 10 |
| Compare people, charges and cash across six companies | All six | composer-2.5 | Standard MCP | 1 | 0 | companies:SC990002.open_charges: expected 9, got 10 |

## Method

- **Companies:** SAMPLE FOOD WHOLESALE LIMITED (99000001), SAMPLE SEAFOOD LIMITED (SC990002), SAMPLE EQUIPMENT LIMITED (99000003), SAMPLE ENGINEERING LIMITED (99000004), SAMPLE CONTRACTS LTD (99000005), SAMPLE BUILDING LIMITED (99000006). These are made-up names for six real companies. The first two were already in the test data. The other four were the first two in each of two sectors (manufacturing, SIC 25620; construction, SIC 41201), in Companies House search order, that passed the £10 million rule with at least four years of turnover.
- **Questions:** four questions asked once per company, and two questions covering all six companies planned three times, for each model and approach. The tables show how many pairs finished.
- **Data:** a recording of Companies House responses, so both approaches saw identical data.
- **Anonymised after the runs:** the models saw real company names and numbers. Those, and the names of lenders and corporate owners, were then replaced consistently in the questions, data and answers. Figures, dates, token counts and scores are unchanged.
- **Client:** Cursor Agent CLI 2026.12.23-045d656, models composer-2.5 and claude-sonnet-5-thinking-high. Every run was a new conversation. 4 runs were in progress at a time, so times include some contention; each pair ran back to back on one worker, in alternating order.
- **Scoring:** answers end in a fixed JSON shape and are compared value by value with an [answer key](../benchmark/reference.json) built without a language model. A wrong value counts as incorrect and an absent value as missing.
- **Changes during testing:** a first round exposed two connector faults (duplicate opening-balance dates and a five-year change missing from Code Mode's type description) and scoring that rejected readable answers. These were fixed and questions 3 and 4 were run again. Questions 1 and 2 did not use the changed data, so their answers were kept and scored again; Code Mode's description was slightly shorter for those runs.
- **Limits:** standard MCP results could be up to 200,000 bytes, and none reached that. The Code Mode library (`@cloudflare/codemode` 0.5.11) trims each result to about 24,000 characters and has no setting to change it. This is how Code Mode ships, so it was left in place. The programs were replayed afterwards to find which results were cut. The connector's summary tool, `build_business_brief`, was hidden from both, because it answers most questions in one call.

## What this does not show

- **claude-sonnet-5-thinking-high has no result for the six-company questions.** The account's weekly allowance for it ran out during those runs.
- One connector with 11 tools. Code Mode is designed for much larger tool sets, and this client loads tool definitions on demand, which removes some of the overhead Code Mode is meant to avoid.
- Six companies and a small number of repeats. Small differences may be noise.
- Token counts are those reported by the client. They include its own system prompt, which is the same for both approaches.
- The answer key uses the connector's parsed accounts, checked against the numbers in the recorded filings. It tests whether models report the data faithfully, not whether the filings are right.

12 runs were left out: 10 did not finish, and 2 finished but had no matching run to compare with.

## Reproduce

```powershell
pnpm dev
pnpm build:reference
pnpm benchmark
pnpm check:truncation
pnpm report
```

Every run, including the generated code and the full answer, is in [benchmark/results/comparison.json](../benchmark/results/comparison.json).
