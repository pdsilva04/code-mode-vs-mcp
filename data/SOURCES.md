# Data sources

All bundled data comes from public official sources. The initial snapshot was retrieved on 28 December 2026. Refreshing is manual. Each dataset in `context.json` records its publication page, download URL, SHA-256 checksum, publication date, retrieval time and latest reference period.

## Economic statistics

| Dataset | Source | Coverage in this snapshot | Published | Stale after |
| --- | --- | --- | --- | --- |
| `ons_gdp` | [ONS monthly GDP low-level industry data](https://www.ons.gov.uk/economy/economicoutputandproductivity/output/datasets/monthlygdplowlevelindustrydata/current) | UK, 165 published series, 60 monthly observations from November 2021 to October 2026 | 2026-12-11 | 75 days |
| `ons_bics` | [ONS Business Insights and Conditions Survey, wave 170](https://www.ons.gov.uk/economy/economicoutputandproductivity/output/datasets/businessinsightsandimpactontheukeconomy/bicswave170) | UK, weighted results for 13 industries and five employee size bands; ten survey questions | 2026-12-17 | 45 days |
| `dbt_bpe` | [Business Population Estimates 2026](https://www.gov.uk/government/statistics/business-population-estimates-2026) | UK private sector at the start of 2026, sections and divisions by employee size band | 2026-11-05 | 455 days |
| `boe_bank_rate` | [Bank of England Bank Rate](https://www.bankofengland.co.uk/monetary-policy/the-interest-rate-bank-rate), series `IUDBEDR` | December 2021 to 23 December 2026 | 2026-12-23 | 10 days |
| `insolvency` | [Company insolvencies, November 2026](https://www.gov.uk/government/statistics/company-insolvencies-november-2026) | England and Wales, and Scotland; annual totals for 2021–2025 and monthly counts for December 2025–November 2026 | 2026-12-18 | 75 days |

Staleness is measured from the publication date. Thresholds include time for the next scheduled release and short publication delays.

### Processing and limitations

- **ONS output:** Uses the `SA 4DP Index` worksheet, a seasonally adjusted chained volume index with 2024 = 100. The reference year is read from the workbook during refresh. All monthly values are retained, together with the value for the same month five years before the latest month, which is used to calculate the five-year change. Discontinued or missing values remain null. Imputed rental is excluded because it does not describe a business industry.
- **BICS:** Uses the latest available wave for each selected question. Proportions are converted to percentages. Industry and size are separate published breakdowns: size-band results cover all industries. ONS does not publish separate mining and quarrying results, and several sectors are absent. Where a table separates trading statuses, the broader population of businesses that have not permanently stopped trading is used when available. Response options that were not offered in that wave are omitted.
- **Business population:** Uses Tables 5 and 6, which report business numbers by industry section and division. The 2026 edition is an official statistic in development and counts are rounded. The GOV.UK collection page for this edition names the Department for Business, Innovation, Science and Trade, formerly the Department for Business and Trade. Future refreshes remain pinned to the 2026 edition until the URL in the refresh script is changed.
- **Bank Rate:** Daily values are collapsed to the initial observation, each change and the latest observation. The CSV does not include a separate publication date. The adapter uses the latest observation date for `published_at` and for staleness, and sets the supplementary `publication_date` field to null.
- **Insolvency:** Uses Tables 1c and 4b, including sections, divisions and three-digit groups. The two geographies remain separate. The workbook does not provide an industry breakdown for Northern Ireland. Counts are not seasonally adjusted, and recent figures may be provisional. Industry information for many of the latest month's compulsory liquidations may not yet have been recorded.

Missing, confidential and suppressed values are stored as `null`, never converted to zero.

## Companies House enumerations

- Repository: [companieshouse/api-enumerations](https://github.com/companieshouse/api-enumerations)
- Pinned commit: [`05067abc50da2c9277bb5d3504187f55e5ec9e24`](https://github.com/companieshouse/api-enumerations/tree/05067abc50da2c9277bb5d3504187f55e5ec9e24), dated 11 September 2026.
- Files: `constants.yml`, `filing_history_descriptions.yml`, and supplementary `psc_descriptions.yml`, `exemption_descriptions.yml` and `mortgage_descriptions.yml` for persons with significant control, exemptions and charges.
- Output: `data/api-enumerations.json`, including checksums of the downloaded files and licence information. See also [api-enumerations.LICENSE.md](api-enumerations.LICENSE.md).
- SIC sections follow UK SIC 2007. Plain-language descriptions are provided only for a small set of codes used in tests.

## Storage and industry mapping

`data/context.json` stores all economic datasets in one file so that a refresh replaces the complete snapshot atomically. Each dataset contains series with `indicator`, `geography`, `industry`, `size_band`, `unit` and `[period, value]` pairs. The runtime expands these into observations and adds `source_url` and `published_at`. Both JSON files are imported directly into the Worker bundle.

Each industry lists the SIC 2007 prefixes it covers. The adapter uses the company's first registered SIC code and chooses the most specific published industry containing that code.

- `exact`: the published industry corresponds to the supplied code, or contains only that registered five-digit subclass.
- `broader`: the published industry includes other activities beyond the supplied code.
- `none`: no suitable published industry exists. The adapter returns a gap. Dormant and non-trading company codes and legacy four-digit codes are not assigned to an industry.

## Refreshing

This project keeps a fixed snapshot so that results can be compared. The scripts that download the data are in the [UK SME Data Connector](https://github.com/pdsilva04/uk-sme-data-connector).

## Licensing

Public sector information is generally available under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Bank of England data remains subject to the Bank of England's terms of use.
