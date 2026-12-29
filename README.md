# Code Mode vs standard MCP

Does letting an AI assistant write code against MCP tools beat calling them one by one? I tested both against 11 of the tools in [UK SME Data Connector](https://github.com/pdsilva04/uk-sme-data-connector) across six companies and two models.

Short answer: far fewer round-trips, almost no saving on total input tokens, and no clear accuracy edge.

| Expected | What happened |
| --- | --- |
| Fewer round-trips | **Yes:** 60% fewer tool calls |
| Fewer tokens | **Only sometimes:** input tokens fell 4% overall (ranging from 36% fewer to 45% more by question) |
| More precise answers | **Not shown:** Code Mode 54/54 fully correct, standard MCP 51/54, too close to call |

**About the data:** the company names are made up, but the figures are real and come from public Companies House filings. I kept them unchanged because the models' answers were scored against them.

## What I learned

- **Code Mode is only as lean as the program the model writes.** If the script returns everything, there isn't much to gain.
- **Fewer calls doesn't mean far fewer tokens.** The model received 69% less data back from tools, yet total input barely moved.
- **Audit the benchmark before believing the chart.** Sonnet's headline 23% saving came from results being cut short, not from writing better code.

## What broke in the benchmark

The first version looked right and wasn't. Most of the real work was catching faults in my own test harness:

- **Wrong answer key:** one five-year change was out by a month, so correct answers were marked down.
- **A scorer blind to wrong values:** the first scorer spotted missing answers, never wrong ones. It now checks every value.
- **Missing cached tokens:** cached tokens, which were most of the input, were left out of the totals. Both total and uncached input are now reported.
- **Too small a sample:** the first pass tested one company on one model; the current run uses six companies and two models.
- **Hidden truncation:** I initially stated both approaches had the same result-size limit. Replaying the saved programs showed 8 of 55 were cut short, which is what created Sonnet's apparent 23% saving.

## Result

Change in input tokens, Code Mode against standard MCP:

| Question | composer-2.5 | claude-sonnet-5-thinking |
| --- | --- | --- |
| Industry and Bank Rate | 36% fewer | 23% fewer* |
| Compare margins across six companies | 35% fewer | not measured |
| Financials and charges | 4% more | 4% more |
| Simple lookup | 8% more | 5% more |
| Compare people, charges and cash across six companies | 10% more | not measured |
| People and ownership | 45% more | 5% more |

\* Its programs returned everything, and the Code Mode library trimmed each result to about 24,000 characters. The saving did not come from the model choosing what to return.

Code Mode answered 54 of 54 fully correctly and standard MCP 51 of 54, which is too close to call either more accurate. This is one connector, six companies and two models, so treat it as a case study. Every question started a new conversation, so this does not test whether answers get less precise as a long conversation fills up.

[Read the full comparison](docs/COMPARISON.md) for the method, accuracy, timings and limits.

## An example

Asked how a company's industry had changed and what Bank Rate is, standard MCP made three calls and read about 47 KB. In Code Mode, one model wrote a program like this, shortened here, and read under 2 KB:

```js
async () => {
  const industry = await codemode.get_industry_context({ company_number });
  const bank = await codemode.get_bank_rate({});
  return { change: industry.output.five_year_change, bank_rate: bank.current };
}
```

The other model returned `{ industry, bank }` whole. Same tools, same question, very different result.

## How it works

- **Standard MCP:** the model calls each tool and reads every result.
- **[Code Mode](https://developers.cloudflare.com/agents/api-reference/codemode/):** the model writes a short program that calls the same tools in a Cloudflare sandbox, and reads only what the program returns.

Both endpoints serve the same 11 tools for UK company data: `/mcp` as separate tools, and `/codemode` as one `code` tool. The tools come from the [UK SME Data Connector](https://github.com/pdsilva04/uk-sme-data-connector) and are copied here so this project runs on its own.

The server replays [anonymised recorded data](tests/fixtures/README.md). It needs no API key and never contacts Companies House.

| Path | Contents |
| --- | --- |
| [benchmark/questions.mjs](benchmark/questions.mjs) | The six questions |
| [benchmark/build-reference.mjs](benchmark/build-reference.mjs) | Builds the answer key without a language model |
| [benchmark/run-comparison.mjs](benchmark/run-comparison.mjs) | Runs the models and records tokens, time and answers |
| [benchmark/check-truncation.mjs](benchmark/check-truncation.mjs) | Replays saved programs to find results that were cut short |
| [benchmark/score.mjs](benchmark/score.mjs) | Scores each answer value by value |
| [benchmark/results/comparison.json](benchmark/results/comparison.json) | Every run, with its generated code and answer |

## Run it

Needs Node 24 or later and pnpm. The benchmark also needs the Cursor Agent CLI, signed in, and uses your Cursor allowance.

```sh
pnpm install
pnpm dev
```

In a second terminal:

```sh
pnpm build:reference
pnpm benchmark
pnpm check:truncation
pnpm report
```

Finished runs are skipped. To measure again from the start, delete `benchmark/results/comparison.json` first.

`pnpm test` and `pnpm typecheck` check the code.

## Licence

Code: [MIT](LICENSE). Data: see [data sources](data/SOURCES.md).
