# CROWDOS forecasting assumptions

The engine estimates ticket demand with a synthetic population and explicitly assumed conversion rates. It runs locally on the chosen artist profiles, festival state, market settings, and historical event records. The same inputs, candidate pool, and sampling seed produce the same results. Demo artist data and the Costinești market are fictional.

## Artist affinity

For each pair, the score is the weighted mean of available similarities. Weights are renormalized over comparable features. Evidence completeness is the sum of their original weights. Evidence confidence is the original weighted sum of their reliability factors, so a score based on a single feature can have low confidence. A pair with no comparable feature has a null score. The matrix is symmetric. Each self-pair is fixed at 1 for display, with zero evidence confidence. The artist network exposes positive-scoring pairs and groups.

| Feature | Weight | Similarity |
| --- | ---: | --- |
| Genre and subgenre | 0.30 | Set intersection divided by set union. When both taxonomies are comparable, their within-feature weights are 0.65 and 0.35. |
| Geographic audience | 0.20 | One minus total variation distance over common countries and a residual bucket. |
| Age distribution | 0.15 | One minus total variation distance over common age bands and a residual bucket. |
| Similar artists | 0.10 | An explicit directional mention counts when the named artist is unambiguous in the candidate pool. Comparable lists carry limited evidence weight. |
| Historical co-appearance | 0.10 | Set intersection divided by set union of past events with explicitly resolved artist IDs. |
| Organizer fan preferences | 0.15 | One minus the mean absolute difference on segments with a score for both artists. |

Distribution features require a common provider, population, reporting period, and, for age, geographic scope. Identifiable overlap in bins and metadata quality determine feature reliability. Verified numbers have reliability 1.0, organizer-provided numbers 0.8, estimated numbers 0.45, and demo numbers 0.55 before coverage adjustment. These are model weights. An affinity score expresses similarity on a 0–1 scale. Its confidence field expresses evidence quality on a 0–1 scale.

### Evidence formats

Numerical inputs retain the Phase 02 source status, period and excerpt. The engine considers numerical artist observations collected by the forecast date. Use these exact scopes on structured or organizer-provided ArtistEvidence fields:

| Metric | Unit | Geographic scope example |
| --- | --- | --- |
| geographic_audience_share | percent | streaming_listeners:RO |
| age_demographic_share | percent | streaming_listeners:RO:18-24 |
| platform_listeners | listeners | streaming_listeners:WORLD |
| local_listener_reach | listeners | streaming_listeners:RO |

The geographic and age metrics also accept social_followers and ticket_buyers as distinct populations. The supported age bins are under18, 18-24, 25-34, 35-44 and 45+. Age scope accepts WORLD or a two-letter country. Conflicting duplicate bins, totals above 100%, and free-text populations with unresolved meaning are excluded from comparisons. The fictional dataset's legacy scoped listener fields remain supported.

### Research evidence admitted to the forecast

The forecast reads only `ArtistEvidence` that has a status of VERIFIED, USER_PROVIDED, ESTIMATED or DEMO, has an available value, and is either unpaired with a provider measurement or passed its consistency check (`provider_measurement.check == "consistent"`). Contradictory or unpaired provider snapshots stay visible with data-quality warnings and are excluded. That covers Soundcharts covered-city reach above the same-row worldwide total, as in the Ian production sample of 303,227 covered-city listeners against 284,723 worldwide.

- **Covered-city reach.** `covered_city_listener_reach` and `covered_city_audience_share` describe Soundcharts' top-city coverage, not nationwide listeners. They are never forecast inputs and never shares of national audience.
- **OpenAI facts** are ESTIMATED with `validation_status: cited_quote` and reliability 0.45. One reaches local reach only if validation mapped it to the exact `local_listener_reach` scope (`streaming_listeners:RO`) because the quote states monthly listeners in Romania. A matched-share estimate also needs a non-ESTIMATED share from the same platform and period.
- **Popularity is not demand.** Search interest, chart ranks and the Romanian Market Relevance Score never become listener counts or ticket demand. Concert attendance, tickets sold, venue capacity and daily admissions are displayed but are not demand inputs. Festival-wide attendance is never assigned to an act.
- **Missing evidence** stays null. The forecast then uses the labeled reach-strength prior described below.

Local streaming reach uses a directly scoped count or global listeners × a matching country share on the same platform and in the same period. Multiple complete sources are ranked by evidence quality. A computed count is labeled ESTIMATED or DEMO. Reach strength is local listeners divided by local listeners plus 30% of total market population, with a minimum denominator offset of one. A missing count stays null and the formula uses the configured reach-strength prior, 0.35 by default. Local reach affects interest strength. Each listener count remains a source metric and is never added to market population.

## Audience and overlap

Each synthetic person belongs to one of 12 segments. The model crosses local, regional, and travel cohorts with electronic, urban, guitar, and mixed preferences. Fixed priors supply their population weights and age and music distributions. The model apportions integer populations, then allocates exactly the current sold count to those same segments using baseline interest, accessibility, and any organizer-specified committed lineup. Both allocations respect segment capacity. Cohort priors are 48% local, 37% regional and 15% travel, with default accessibilities of 0.95, 0.67 and 0.35. Music priors are 32% electronic, 27% urban, 23% guitar and 18% mixed. The full age and preference vectors are in backend/services/audience.py. These owner counts stay fixed across scenarios. Future demand comes from the remaining unowned population.

Artist interest equals segment preference × local reach strength. Segments with explicit organizer preferences use them. The other preferences come from the match between artist genres and the segment's music vector. Missing genres use a 0.36 preference prior. The location enters through cohort accessibility and the geographic and historical evidence selected for that market.

- **Conditional independence.** Lineup interest is `1 − product(1 − artist interest)`. Select this mode to use the independence approximation directly.
- **Affinity-adjusted.** A stable ordering of artist IDs creates comparison-wide groups. Each added group member needs similarity at least 0.55 and confidence at least 0.12 with every existing member. Within each group, the model mixes the independent union with the highest single-artist interest. The model also computes the pre-inventory demand difference against full independence for each lineup. The share assigned to the latter is the overlap setting multiplied by the average pairwise affinity × confidence. Groups combine with a union. Group membership and coefficients are fixed throughout a request, including in removal and addition comparisons.

Both variants use configurable assumptions. Adding an artist within a fixed comparison pool can increase or preserve pre-inventory total demand. Shared interest and shared owners reduce double counting.

## Demand, sales, attendance

For a segment, let N be its population, O its existing ticket owners, B its baseline interest, I its lineup interest, Cb its adjusted baseline conversion, and Ca its adjusted artist conversion.

```text
baseline future demand       = (N − O) × B × Cb
additional lineup demand     = (N − O) × (1 − B × Cb) × I × Ca
future demand                = sum of both over all segments
total ticket demand          = already sold + future demand
future ticket sales          = min(remaining inventory, future demand)
estimated total ticket sales = already sold + future ticket sales
unmet demand                 = future demand − future ticket sales
estimated unique attendees   = estimated total ticket sales × show-up rate
```

Conversions include accessibility, a sales horizon factor that reaches 1 at 90 days before opening, and a duration factor rising by 3% per additional festival day for up to four additional days. Values are clipped to 0–1. At the festival opening date the model estimates zero remaining advance-sale opportunity. Defaults are 18% baseline interest, 20% baseline conversion, 24% artist conversion and 85% show-up. Segment baseline interests vary slightly by music cohort.

A past-event signal affects baseline conversion only. It weights non-demo, same-country event sell-through by city match, seasonal proximity, inventory similarity, and recency within six years. The weighted signal is shrunk toward a neutral factor, bounded between 0.80 and 1.20. It uses actual tickets sold and ticket inventory. Daily attendance, cumulative admissions and venue capacity keep their own meanings.

When future demand exceeds available tickets, modeled sales are allocated in proportion to each segment's demand. The reported purchase probability includes existing ownership and new allocated sales. Demographics use the segment-level show-up-adjusted counts. The model assumes one ticket per person and one common show-up rate. Unique attendance is a festival-wide expectation. API counts retain fractional expectations for comparisons and conservation; the UI rounds them for display.

## Scenario ranges and validation

Low, base and high scale both conversion inputs by 1 minus the scenario spread, 1, and 1 plus the spread. Used with the default 0.25 spread, this gives factors 0.75, 1.00 and 1.25. Optional seeded NumPy sampling uses triangular conversion and show-up multipliers. Sampling reuses the same draws across compared lineups. P10, P50 and P90 show sensitivity to the chosen parameter ranges. Both the fixed scenarios and sampled percentiles are uncalibrated.

Each removal comparison drops one artist while holding the market, committed lineup and overlap groups fixed. The resulting differences are conditional on the remaining artists. Contributions can overlap and are individually capped by inventory effects. Candidate additions are ranked by modeled demand gain, with known lower affinity as a tie-breaker. Side-by-side comparisons expose the modeled changes in lineup demand, overlap, sales, unmet demand, attendance and the largest segment shifts.

This phase uses a heuristic model. The available fixture and CSV schema provide final event totals. A fitted model requires enough comparable historical editions with historical forecast cutoffs, sales already booked at each cutoff, known lineups, acquisition horizons and final outcomes. Use a chronological event holdout before reporting accuracy or calibrated interval coverage.
