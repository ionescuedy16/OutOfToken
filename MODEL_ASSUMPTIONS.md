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

The forecast checks each observation's population, units, scope and date. Provider-reported standalone worldwide totals can supply a scenario. Paired geographic inputs require internally consistent provider rows. Conflicting or incompatible rows stay visible with their source and reporting window. That covers the Ian production sample of 303,227 covered-city listeners against 284,723 worldwide.

- **Covered-city reach.** `covered_city_listener_reach` and `covered_city_audience_share` describe Soundcharts' top-city coverage, not nationwide listeners. They are never forecast inputs and never shares of national audience.
- **OpenAI facts** are ESTIMATED with `validation_status: cited_quote` and reliability 0.45. Listener figures require a dated quote to enter reach estimation. A national count requires a quote stating national monthly listener scope. A matched share requires a worldwide count and a national share of listeners from the same platform, source, observation date and reporting period.
- **Popularity is not demand.** Search interest, chart ranks and the Romanian Market Relevance Score never become listener counts or ticket demand. Concert attendance, tickets sold, venue capacity and daily admissions are displayed but are not demand inputs. Festival-wide attendance is never assigned to an act.
- **Freshness.** Streaming reach uses observations at most 90 days old at the forecast date. The 90 days are a modeling assumption. Older research stays available for inspection.

The adaptive model uses a national listener count or a matched national share. Otherwise it applies an explicit market share to worldwide monthly listeners. The default 0.25% is an editable scenario assumption without market calibration. A compatible city snapshot can anchor the scenario at its largest documented city count. The model uses the larger of that count and the worldwide-share scenario for the same reporting snapshot. When no usable counts exist, the default 35% reach prior supplies a scenario. `estimated_local_listeners` stays null in these fallback cases. `modeled_market_audience` and `audience_basis` explain the scenario separately. Reach is modeled audience divided by the eligible market population, capped at 100%. The fixed and legacy modes retain the previous reach formulas for comparison.

## Audience and overlap

Each synthetic person belongs to one of 12 segments. The model crosses local, regional, and travel cohorts with electronic, urban, guitar, and mixed preferences. Fixed priors supply their population weights and age and music distributions. The model apportions integer populations, then allocates exactly the current sold count to those same segments using baseline interest, accessibility, and any organizer-specified committed lineup. Both allocations respect segment capacity. Cohort priors are 48% local, 37% regional and 15% travel, with default accessibilities of 0.95, 0.67 and 0.35. Music priors are 32% electronic, 27% urban, 23% guitar and 18% mixed. The full age and preference vectors are in backend/services/audience.py. These owner counts stay fixed across scenarios. Future demand comes from the remaining unowned population.

Artist interest equals segment preference × the share of the segment reached. Usable country-specific listener age percentages redistribute that reach across segments while preserving the total reach and segment capacities. Unreported age bins share the remaining mass according to the existing audience priors. Segments with explicit organizer preferences use them. Other preferences come from the match between artist genres and the segment's music vector. Missing genres use a 0.36 preference prior. The location enters through cohort accessibility and the geographic and historical evidence selected for that market.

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

Low, base and high scale conversion inputs by 1 minus the scenario spread, 1, and 1 plus the spread. The default factors are 0.75, 1.00 and 1.25. Adaptive scenarios also vary reach where national reach is missing. In the worldwide-only case they test zero and twice the configured market share. When a city count exists, it anchors the low case and the upper case also tests twice that count, bounded by the compatible global total where available. Artist Impact varies only the candidate's reach and holds baseline buying probability and expected remaining inventory fixed. The expected case always uses the configured central values. Optional seeded NumPy sampling varies conversion and show-up rates at central reach. Both methods show uncalibrated sensitivity.

Each removal comparison drops one artist while holding the market, committed lineup and overlap groups fixed. The resulting differences are conditional on the remaining artists. Contributions can overlap and are individually capped by inventory effects. Candidate additions are ranked by modeled demand gain, with known lower affinity as a tie-breaker. Side-by-side comparisons expose the modeled changes in lineup demand, overlap, sales, unmet demand, attendance and the largest segment shifts.

This phase uses a heuristic model. The available fixture and CSV schema provide final event totals. A fitted model requires enough comparable historical editions with historical forecast cutoffs, sales already booked at each cutoff, known lineups, acquisition horizons and final outcomes. Use a chronological event holdout before reporting accuracy or calibrated interval coverage.
