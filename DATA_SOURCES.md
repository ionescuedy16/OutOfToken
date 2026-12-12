# CROWDOS data sources

## Primary research architecture

Research has three primary sources. All three feed the same validation layer, SQLite cache, Artist Intelligence and Ticket Forecast.

| Source | Role | Status of its data |
| --- | --- | --- |
| Soundcharts API | Identity (UUID, Spotify ID via `/api/v2/artist/{uuid}/identifiers` and `/api/v2.9/artist/by-platform/spotify/{id}`), Spotify listener counts, covered-city geography, related artists | VERIFIED provenance. A separate `validation_status` records the CROWDOS consistency check (`provider_consistent`, `provider_unpaired`, `provider_conflict`) |
| Romanian festival CSVs (`data/festival_*.csv`) | Edition lineups, edition attendance, tickets sold, capacity and sales observations | USER_PROVIDED, `organizer_dataset` |
| OpenAI Responses API with `web_search` | Cited public evidence for local-market gaps and identity checks | ESTIMATED, `cited_quote` |

The pipeline runs these stages:

1. Resolve the identity from an artist ID, a Spotify URL (via Soundcharts), a confirmed mapping or the search results.
2. Query Soundcharts.
3. Check the historical records.
4. List the open Romanian-market gaps.
5. In HYBRID mode, call OpenAI only for those gaps. QUICK makes no AI requests. AI RESEARCH always calls OpenAI on a cache miss. LOCAL uses the optional Qwen pipeline.
6. Validate the evidence.
7. Save the profile to SQLite.
8. Build Romanian Market Intelligence and hand compatible metrics to the forecast.

### OpenAI web research

- **Model.** The default is `gpt-6.1-terra`. `gpt-5-mini` was shut down on 2026-12-11 ([deprecations](https://developers.openai.com/api/docs/deprecations)), and OpenAI lists `gpt-6.1-terra` as its replacement. The model supports Responses `web_search` and strict structured outputs ([model page](https://developers.openai.com/api/docs/models/gpt-6.1-terra)).
- **Request shape.** Each request is one Responses call with the official `openai` Python SDK, sent with `store: false`:
  - `web_search` localized to the festival country, with low search context for STANDARD and medium for DEEP;
  - depth-specific tool call and output token limits, low default reasoning effort and a 120-second default timeout. `CROWDOS_OPENAI_MAX_WEB_SEARCHES` and `CROWDOS_OPENAI_MAX_OUTPUT_TOKENS` can set lower global caps;
  - `include: ["web_search_call.action.sources"]` and a strict JSON schema.
  - [Web search guide](https://developers.openai.com/api/docs/guides/tools-web-search)
- **Romania-first prompt.** The prompt asks for Romanian and English searches. It prioritizes Romanian audience, city audience, charts, concerts, festivals, attendance, ticket sales, capacity, demographics and related local artists, and treats global popularity as secondary. It states that nationality is not audience geography and forbids estimates, unit conversions, and turning search popularity or Trends into listener counts.
- **Citation rule.** A fact is kept only if its `source_url` appears among the URLs the API itself reports (web search sources or `url_citation` annotations). It must also pass the same rules as the LOCAL pipeline: a literal number in the quote, the artist named in the quote, a metric-specific keyword, a supported scope, period, date, venue and country, and no festival-wide totals assigned to one act. CROWDOS does not re-download the page, so accepted facts are ESTIMATED with `validation_status: cited_quote`.
- **Contradictions and identity verdicts.** Cited contradictions become data-quality warnings. Identity verdicts count only when cited, and a "different artist" verdict prevents merging.
- **Caching.** Completed answers are cached in SQLite for seven days per prompt version, model, artist, country, depth and gap list. Refresh bypasses the cache. An incomplete result can still supply schema-valid evidence candidates that pass the normal checks.
- **Diagnostics.** `ResearchResult` exposes requested depth, executed depth and `profile.intelligence.depth`, as well as counts for retrieved URLs, extracted candidates, accepted evidence and validation reasons.

### Artist intelligence (integration contract)

Every researched profile carries `ArtistProfile.intelligence` (`backend/models/contracts.py`). The backend rebuilds it on every cached read with no external calls. It is available in three places:

- `GET /api/artists/intelligence/{artist_id}?country=RO`: cached only, 404 when not researched, never triggers research.
- `GET /api/artists/profile/{artist_id}?country=RO`, under `profile.intelligence`.
- In Python: `service.cached(artist_id, country).profile.intelligence`, or `ForecastService.profile(...)`.

| Structure | Fields | Meaning |
| --- | --- | --- |
| `IntelligenceFact` | `category`, `attribute`, `value`, `number`, `unit`, `scope` (WORLD or ISO country), `platform`, `observed_on`, `source`, `status`, `basis`, `evidence`, `usage`, `retrieved_at`, `conflict` | One sourced fact. `basis` is `measured` (provider data such as Soundcharts IDs and listeners), `documented` (cited web quote, ESTIMATED), `proxy` or `assumption`. `conflict=true` means sources disagree for the same attribute, scope, platform and date: both are kept, neither is used numerically. Use `documented_number(profile, attribute)` to read a safe numeric value. |
| `ArtistRelationship` | `name`, `kind`, `status`, `source`, `evidence`, optional `shared_listener_percent`, `platform` and `period` | Provider similarity, co-appearance, joint tours, bandmates, collaborations and shared genre describe relationships. A cited `measured_overlap` gives the percent of the profile artist's listeners who also listen to the named artist. |
| `ArtistIntelligence` | `depth`, `facts`, `relationships`, `completeness`, `stale_categories`, `limitations`, `aliases`, `links` | `completeness` per category: `complete`, `strong evidence`, `partial evidence`, `limited` or `unavailable`. It measures documentation, not popularity or accuracy. |

**Categories:** identity, popularity, momentum, romania, audience, performance, history, scheduling, relationships, crowd. The permitted attribute names are listed in `ATTRIBUTES` in `backend/services/artist_intelligence.py`; each entry also gives its category, unit, valid range and intended downstream use.

**Freshness** (hours, configurable with the JSON `CROWDOS_INTELLIGENCE_TTL_HOURS`): identity and performance 720; popularity, momentum, romania and scheduling 24; history, relationships, audience and crowd 168. A category past its freshness period is listed in `stale_categories`.

**Research depth** (`depth` on research requests; default `CROWDOS_RESEARCH_DEPTH=standard`):
- `quick`: no AI calls.
- `standard`: at most four tool calls, up to 3,600 output tokens and a $0.10 planning ceiling.
- `deep`: at most ten tool calls, up to 6,500 output tokens and a $0.25 planning ceiling.
- Override any depth with `CROWDOS_DEPTH_<NAME>=searches,usd,tokens`.
- Before sending, the provider lowers the search count until the worst-case cost fits the ceiling, or refuses with `budget_blocked`. The $5 application ledger still applies. One bounded request runs per research; failed stages are not repeated.

**Validation of cited facts:**
- The URL must be returned by OpenAI web search and the quote must name the artist.
- A number must appear literally in the quote and lie within the attribute's range.
- A percentage needs a % sign, and an audience age share needs its age band in the quote.
- A text value must be stated in the quote.
- Unknown attributes are rejected.
- Relationships must quote both artists and the connection. Numerical overlap also requires a listener denominator, named platform and reporting period.

**Current downstream use:**
- Crowd Simulation and the Lineup Optimizer: a documented `typical_set_minutes` replaces the 50-minute default in the backend default schedule. The frontend Crowd Simulation form still sends its own set length.
- Adaptive reach uses dated listener counts, compatible audience shares, city counts and eligible listener age distributions.
- Growth, concert metrics and related artists remain available to downstream users with provenance. The default demand model uses shared conversion assumptions and lineup affinity for modeled overlap.
- The Copilot is owned by another module and does not read intelligence yet; integrate through the endpoint or profile field above.

### Cost control

`backend/services/research_budget.py` enforces the application's own limits:

- **Reservation before sending.** Before a request it reserves the worst case: every permitted search, `CROWDOS_OPENAI_INPUT_TOKEN_ESTIMATE` input tokens and every output token. It refuses the request (status `budget_blocked`, nothing sent) if spent + reserved + worst case would exceed `CROWDOS_OPENAI_BUDGET_USD` (default $5), or if `CROWDOS_OPENAI_MAX_REQUESTS` (default 60) is reached.
- **Recording.** Actual usage (input, cached input and output tokens, plus counted search actions) is stored persistently in the `openai_usage` namespace, along with the estimated cost.
- **Pricing.** Rates are configurable through `CROWDOS_OPENAI_PRICE_*`. Defaults are the gpt-6.1-terra Standard rates checked on 2026-12-12 ([pricing](https://developers.openai.com/api/docs/pricing)): $1.00 per 1M input tokens, $0.05 per 1M cached input, $5.00 per 1M output, and $10 per 1,000 web search calls. Search content tokens are billed as input.
- **Expected cost.** With the defaults, the worst case is about $0.10 per artist, so a $5 budget covers about 50 uncached artists.
- **Copilot.** The Copilot always researches in QUICK mode and never spends OpenAI research budget.

### Identity resolution

Artists with the same name are never merged:

- **Name searches.** If several non-demo candidates share a name, research by name stops and asks for a selection.
- **Archive links.** A Romanian archive listing links to a live identity only with evidence:
  - an organizer confirmation (`POST /api/artists/identity/confirm`, stored in SQLite);
  - two or more provider-related artists listed at the same archive editions;
  - a cited OpenAI "same artist" verdict;
  - a provider origin country equal to the festival country with no conflicting evidence.
- **Spotify URLs** resolve through the Soundcharts platform-ID endpoint.
- **Origin conflicts.** A provider origin country that conflicts with the identity evidence is shown unchanged with an `identity_conflict` warning. It is never used as audience geography.
- **Regression case.** The rule is generic: no artist names are hard-coded. The mocked regression test uses the two Soundcharts artists named Ian:
  - `11e81bcd-6ed9-eb76-9c69-a0369fe50396`, with related artists including Rava and Oscar, who share the Beach, Please! 2022 lineup;
  - `d4bb3a88-361b-474a-a2ca-a01bcfd52d28`, which gets no archive history.

## Romanian market sources and access

### Soundcharts Spotify consistency checks

The worldwide observation comes from `items[].value`. Country and city coverage come from `items[].countryPlots[].value` and `items[].cityPlots[].value`. Spotify monthly listeners use a rolling 28-day window. Soundcharts updates worldwide values daily and geographic coverage weekly. The Spotify country ranking aggregates covered cities from the top 50. The payload's row date identifies the provider snapshot. It does not independently establish the start and end of both measurement windows. [Soundcharts local streaming API](https://developers.soundcharts.com/api/reference/artist/get-local-streaming-audience) · [Coverage definition](https://help.soundcharts.com/en/articles/3192461-the-audience-tab)

CROWDOS compares a geographic observation with the worldwide value from its own response row. It respects explicit plot dates, window bounds, and metric metadata when present. An incompatible observation stays visible without a derived share. If a comparable subset exceeds the worldwide total, the app flags the entire paired snapshot, retains its counts, and suppresses its derived shares. Streaming observations retain the provider date, endpoint and field. VERIFIED indicates provider provenance. The separate consistency check records the result of CROWDOS validation. Partial city or country plots leave nationwide reach unavailable. Flagged observations are excluded from forecasting and flagged city counts do not contribute to market relevance.

The production log for Ian UUID `11e81bcd-6ed9-eb76-9c69-a0369fe50396` shows 284,723 worldwide and 303,227 covered-city listeners for Romania. The ratio implied by the overseas shares in the same log is consistent with 284,723 as the geography row's denominator. That supports a same-row contradiction and makes a UI-only join across dates an unlikely explanation for this sample. The log lacks the original response body and timestamps. The exact upstream cause, including how the provider aligned the geographic and global reporting periods or assembled the artist identity, remains unverified. The provider's country was US and is preserved as identity metadata.

Run the diagnostic from a terminal configured for your approved Soundcharts account. `--raw-streaming` prints only successful streaming response bodies and omits credentials. Match by UUID when checking a shared artist name.

```powershell
.\.venv\Scripts\python.exe scripts/soundcharts_check.py --uuid 11e81bcd-6ed9-eb76-9c69-a0369fe50396 --country RO --raw-streaming
```

| Source | Access in CROWDOS |
| --- | --- |
| Soundcharts Spotify streaming | Authorized API credentials and a plan that includes the applicable endpoints. The local endpoint has weekly top-city snapshots and daily global figures. Its Spotify country ranking is an aggregation of covered cities. `covered_city_listener_reach` and `covered_city_audience_share` remain partial evidence. An absent row means unavailable. [Local API](https://developers.soundcharts.com/api/reference/artist/get-local-streaming-audience) · [Coverage definition](https://help.soundcharts.com/en/articles/3192461-the-audience-tab) |
| Spotify Charts Romania and YouTube Charts Romania | Use official chart dates and positions through organizer imports. The public chart sites were reviewed as references. Automated extraction of their charts remains disabled. Chart rank records identify the platform and reporting date. [Spotify Charts](https://charts.spotify.com/) · [YouTube Charts](https://charts.youtube.com/) · [YouTube Charts definitions](https://support.google.com/youtube/answer/9014376) |
| Google Trends Romania | Export the Interest over time CSV with geography **Romania**, and map the chosen series into the observation schema below. The programmatic API requires alpha access. Retain the query, geography, date range and attribution in the excerpt or link. Website indices are normalized per export. [Export and attribution](https://support.google.com/trends/answer/4365538) · [API alpha](https://developers.google.com/search/apis/trends) |
| Romanian and English Wikipedia, Wikidata, MusicBrainz | Use the official identity and sitelink APIs with an identified user agent and pacing. The two Wikipedia article hosts are the only approved hosts in the hackathon policy. The downloader checks host, path, redirects, and robots rules. Wikipedia excerpts carry article attribution and reuse terms. [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API) · [Wikimedia API policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_API_Usage_Guidelines/en) · [RO robots](https://ro.wikipedia.org/robots.txt) · [EN robots](https://en.wikipedia.org/robots.txt) |
| Romanian festival sites and publications | The supplied archives use sources such as Beach, Please!, UNTOLD, Electric Castle, Neversea, SAGA, and Romanian press. Archive and organizer links are available as evidence. Current automated extraction stays off for these hosts until an operator verifies terms, licensing, robots rules, and authorized paths in a site policy. Links supplied by an organizer pass the same checks. [Beach, Please! archive](https://beach-please.ro/previous-editions) · [Beach, Please! rules](https://beach-please.ro/rules) · [Electric Castle terms](https://electriccastle.ro/terms-and-conditions) |

Regional chart and Trends observations use this UTF-8 header. The app reads rows for the selected stable artist ID and target country. Use the actual reporting date in ISO format and a source link. Use `chart_position` with integer ranks starting at 1, or `search_interest` with integer Google Trends indices from 0 to 100. Rows are labeled USER_PROVIDED. The browser profile refreshes these rows on its next research request.

```csv
artist_id,country,metric,value,date,platform,source_url,evidence_excerpt
```

`festival_history.csv` supplies sourced lineup names by edition. The importer takes attendance and sales only from `festival_editions.csv` and `festival_sales_observations.csv`. It keeps unique people, cumulative admissions, peak daily attendance, ambiguous attendance and presale ticket units in their original categories. A lineup listing supplies evidence of booking. A separately sourced dispute or cancellation excludes that listing from scoring and co-appearance. Year-only editions are eligible for forecast features after their edition year, which avoids assuming a precise event date.

The relevance heuristic weights chart performance 25%, search interest 15%, festival history 25%, concert history 15%, city counts 10%, organizer genre fit 5%, and provider-related artists with Romanian listings 5%. An organizer can submit `genre_market_fit` as a 0–100 `index` with scope `market:RO`. The app scales the weighted mean of observed signals to 0–100 and reports the available weight and reliability-weighted coverage. The forecast consumes dated local counts, compatible complete audience shares and historical co-appearances. Neither this relevance score nor historical festival totals become artist listener counts or modeled ticket buyers.

| Provider | Activation and data | Evidence boundaries |
| --- | --- | --- |
| MusicBrainz | Keyless artist search and lookup. Set CROWDOS_RESEARCH_CONTACT to a reachable project address. A short `Retry-After` on HTTP 503 (MusicBrainz sends 1 second when busy) is waited out and retried. | Stable MBID, artist name, country when available, entity type and disambiguation. Core data only. The identity status confirms the selected record from the API. Each metric has its own status. The lookup also reads the curated Wikidata URL relation and stores the QID. |
| Wikidata and Wikipedia | Keyless. Uses the `wbgetentities` API for the artist's Wikidata item, linked from MusicBrainz. | Returns the exact `rowiki` and `enwiki` article URLs, which research prioritizes with encyclopedia search. The articles are then downloaded and checked like any approved page. Not available for Soundcharts-only identities, which use search. |
| Organizer source URLs | Up to five `source_urls` per research request, entered in the UI under **Source article URLs**. | The fallback when automatic search fails. URLs are tried first and still need an approved host and path, robots permission and a mention of the artist. Rejected URLs show a notice. A request with URLs always runs fresh, but page and extraction caches still apply. |
| Last.fm | LASTFM_API_KEY and CROWDOS_LASTFM_APPROVED=1 after reviewing the API terms and obtaining any required authorization. | Matches by MBID and checks that the returned MBID is identical. Listener and play counts are global Last.fm snapshot fields. Tags and similar artist labels are Last.fm metadata. |
| Ticketmaster | TICKETMASTER_API_KEY and CROWDOS_TICKETMASTER_APPROVED=1 after authorization. Supply a known Discovery attraction ID through the organizer endpoint. | Reads listings by attraction ID and festival country. The listing must include the same attraction and matching venue country. Identity linkage is organizer-provided. Listings give event and venue information. |
| DDGS web search | Keyless and in-process. Active when CROWDOS_SITE_POLICIES is set. CROWDOS_DDGS_BACKENDS lists the permitted backends (default `wikipedia`, the official MediaWiki API); `auto` and `all` are rejected. DuckDuckGo, Mojeek and Startpage returned CAPTCHA pages on our network, so they are opt-in. If two searches in a row come back empty from such a backend, it pauses for six hours, and the pause is stored in SQLite so a restart does not retry it. With encyclopedia backends only, CROWDOS sends short entity lookups such as "Subcarpați formație". | Finds candidate URLs only. Snippets are never used as evidence. Romanian queries use region `ro-ro` and English queries `us-en`. CROWDOS queries one backend at a time, at least two seconds apart per backend, and caches results for six hours. A rate limit, timeout or repeated empty page (often a bot challenge) puts that backend in an exponential cooldown. CAPTCHAs are never solved or bypassed. Relative and redirect-only links are dropped. Each kept result records provider, backend, query, language and rank. |
| SearXNG (optional) | CROWDOS_SEARCH_PROVIDER=searxng, CROWDOS_SEARXNG_URL and CROWDOS_SEARXNG_ENGINES, for an instance you operate with the JSON format enabled. | Same role and caching as DDGS. Results from engines outside the configured list are dropped. Not required. |
| LM Studio local model | LM Studio server on a loopback address (default `http://127.0.0.1:1234/v1`) with CROWDOS_LMSTUDIO_MODEL (default `qwen3.5-4b`). No key. | One extraction call per approved page, one call at a time, temperature 0, `reasoning_effort: none`, at most 900 output tokens, and a strict JSON schema with capped lists. The model never sees search snippets or other providers' metrics. Results are cached per page for seven days. If the server or model is missing, research skips web traffic and reports a notice. Findings are tagged ESTIMATED. |
| Approved public websites | Per-host terms and data-license review recorded in the local policy file. | HTTPS only. Exact host and path checks, robots rules, public DNS validation and address pinning with TLS hostname verification. Redirects are rejected. HTTPX downloads pages. Trafilatura extracts main text, with BeautifulSoup as the fallback. Playwright renders only when CROWDOS_PLAYWRIGHT=1 and the host policy sets `render_js`. |
| Local dataset | Always available. Search Neon Tide or Harbor Static. | Fictional identities and values. Every populated fixture observation is DEMO. Two Neon Tide records demonstrate distinct identities. |
| Organizer submissions | POST /api/artists/manual or UTF-8 historical CSV import. | USER_PROVIDED. Optional source URL, explicit scopes for metrics, and separate whole-event totals and daily figures. Source URLs are displayed as references only. |
| Soundcharts | Set CROWDOS_SOUNDCHARTS_APPROVED=1 after reviewing the API terms, data license, and plan permissions, then supply access-token credentials (SOUNDCHARTS_CLIENT_ID and SOUNDCHARTS_CLIENT_SECRET) or legacy headers (SOUNDCHARTS_APP_ID and SOUNDCHARTS_API_KEY). | Endpoints: `/api/v2/artist/search/{term}`, `/api/v2.9/artist/{uuid}`, `/api/v2/artist/{uuid}/streaming/spotify` (monthly listeners with top-country and top-city counts), `/api/v2/artist/{uuid}/streaming/spotify/listening` (listener total fallback) and `/api/v2/artist/{uuid}/related`. Candidates carry the Soundcharts UUID as a provider-specific identifier. Global and city observations carry provider provenance. A country plot and its derived share describe covered cities. Missing country plots leave the corresponding national metrics unavailable. Only data the configured plan permits is retrieved; endpoints the plan excludes are omitted, not fabricated. |

## Official documentation

- MusicBrainz search, lookup, rate limiting, and core versus supplementary data terms. [API](https://musicbrainz.org/doc/MusicBrainz_API) · [Artist search](https://musicbrainz.org/doc/MusicBrainz_API/Search/ArtistSearch) · [Rate limits](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) · [Data license](https://musicbrainz.org/doc/About/Data_License)
- Last.fm artist metadata, similar artists, and terms. [Artist.getInfo](https://www.last.fm/api/show/artist.getInfo) · [Artist.getSimilar](https://www.last.fm/api/show/artist.getSimilar) · [API terms](https://www.last.fm/api/tos)
- Ticketmaster attraction and event filters, key requirements, and permitted use. [Discovery API](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/) · [Terms](https://developer.ticketmaster.com/support/terms-of-use/)
- OpenAI Responses web search, model lifecycle and pricing. [Web search](https://developers.openai.com/api/docs/guides/tools-web-search) · [gpt-6.1-terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra) · [Deprecations](https://developers.openai.com/api/docs/deprecations) · [Pricing](https://developers.openai.com/api/docs/pricing)
- Soundcharts identity endpoints. [Artist endpoints](https://developers.soundcharts.com/api/reference/artist/summary) · [Get IDs](https://developers.soundcharts.com/api/reference/artist/get-ids)
- Optional LOCAL mode: keyless search and local extraction. [DDGS](https://github.com/deedy5/ddgs) · [LM Studio OpenAI-compatible API](https://lmstudio.ai/docs/developer) · [Qwen3.5-4B in LM Studio](https://lmstudio.ai/models/qwen/qwen3.5-4b) · [Trafilatura](https://trafilatura.readthedocs.io/) · [Playwright for Python](https://playwright.dev/python/) · [SearXNG search API](https://docs.searxng.org/dev/search_api.html)
- Soundcharts API base URL, envelope, pagination, authentication, and audience metric definitions. [Getting started](https://developers.soundcharts.com/api/v2/doc) · [Authorization](https://developers.soundcharts.com/api/authorization) · [Reference](https://doc.api.soundcharts.com/api/v2/doc)

## Approving a website

`data/site_policies.hackathon.json` is a ready template that approves `/wiki` article paths on ro.wikipedia.org and en.wikipedia.org. Wikipedia text is CC BY-SA 4.0 under the Wikimedia Terms of Use, and each item of evidence keeps its article URL for attribution. Confirm that review before relying on it, and update `reviewed_on` when you do. `data/site_policies.example.json` stays empty. Add an exact HTTPS hostname only after reviewing the publisher's terms, license, allowed paths, and retention and AI-processing permissions for this use. The example below shows the shape. Enable AI only if processing the text with the local model is permitted. Set `render_js` to true only when the page needs JavaScript and the terms allow automated browsers.

```json
{
  "publisher.example": {
    "terms_url": "https://publisher.example/terms",
    "license_url": "https://publisher.example/license",
    "reviewed_on": "2026-12-11T00:00:00Z",
    "allowed_path_prefixes": ["/artists", "/festival-archives"],
    "allow_ai": true,
    "render_js": false
  }
}
```

Set CROWDOS_SITE_POLICIES to the local JSON file path.

### Setting CROWDOS_RESEARCH_CONTACT

CROWDOS adds this value to every User-Agent, for example `CROWDOS/0.2 (Team OutOfToken; team@example.org)`. Wikimedia's robot policy blocks bot traffic without contact details: we got HTTP 403 for robots.txt and article pages until a contact was added. MusicBrainz also asks for one. Use a mailbox the team actually reads, or a public project page (a private GitHub repository returns 404 to Wikimedia staff, so it does not count). Set it only in the backend terminal, never in frontend variables:

```powershell
$env:CROWDOS_RESEARCH_CONTACT = 'outoftoken-team@example.org'
```

Leaving it empty keeps the app working, but Wikipedia pages will be rejected and research will report no supported observations. Search results on other hosts are discarded. An empty policy enables no web requests. The operator's approval governs terms and licensing. A separate robots check governs each actual path. Authenticated pages, paywalls, CAPTCHA-protected paths, restricted Spotify content, and unapproved commercial dashboards are outside the collection scope.

Each run plans up to eight search queries by default, with a hard cap of twelve (CROWDOS_SEARCH_MAX_QUERIES) without a model call, attempts at most four approved source pages (CROWDOS_RESEARCH_MAX_PAGES, hard cap eight) and makes at most 24 public page requests including robots checks, retries and browser renders. Only about 3,000 characters around the first artist mention go to the model per page (CROWDOS_LOCAL_MODEL_PAGE_CHARS). Romanian diacritics are matched with or without accents, and numbers in both 1,350,000 and 1.350.000 notation are checked. A period is kept only when the excerpt states it; otherwise it reads "Not stated in excerpt". A browser render runs headless Chromium pinned to the checked address. Every other hostname fails to resolve, subrequests stay on the same host and robots-allowed paths, and the browser closes after each page. The HTTP client uses deadlines, byte limits, exponential retry delays and per-host pacing, and honors cooldowns. Approved page text is cached for up to 24 hours and robots rules for one hour. Re-check the policy and robots rules before using cached page text. Hostnames resolve to public IP addresses before connecting, and the connection uses a checked address without a second DNS lookup. Untrusted HTML is reduced to text with Trafilatura, falling back to BeautifulSoup. The extractor receives artist identity context and approved page text, without Last.fm, Ticketmaster or organizer metric payloads. The app checks returned source URLs against fetched pages and matches supporting text and literal numbers before storing evidence.

## Numerical interpretation

- DataObservation carries the UTC collection timestamp, unit, data status, source platform, nullable source URL, and nullable uncertainty. ArtistEvidence also carries metric, geographic or population scope, source period, supporting excerpt, and confidence explanation.
- Distinguish streaming listener age shares, social follower age shares and ticket-buyer demographics by named platform and population. Use UNAVAILABLE with a null value when evidence is missing.
- Keep ticket inventory, actual unique tickets sold, venue capacity, daily attendance and daily admissions distinct. A Ticketmaster listing alone supplies no capacity, attendance, or sales observation.
- Store festival totals on HistoricalEvent. Lineup names remain names until an analyst resolves them to artist IDs. The CSV importer does not allocate festival counts to acts.
- Store Last.fm observations under the Last.fm label. For AI-extracted figures, a verbatim excerpt and matching number support traceability. The relevance, meaning and period still require human review.
- Soundcharts Spotify worldwide listeners use the scope `streaming_listeners:WORLD`. Explicit nationwide counts are `local_listener_reach` with scope `streaming_listeners:XX`. Soundcharts Spotify country plots use `covered_city_listener_reach` and do not supply national reach. City counts are `city_listener_reach` with scope `streaming_listeners:XX:City`. Country shares (`geographic_audience_share`) feed audience affinity. A Spotify monthly listener count is a streaming audience signal, not a count of festival ticket buyers, and the artist's country of origin is kept separate from audience geography.

## Local AI evidence rules

The model only proposes facts. CROWDOS keeps a fact only if the rules below hold. Otherwise it drops the fact or marks the unsupported part as unavailable. These rules were tightened after live Qwen3.5-4B runs, and each one is covered by a unit test.

- **Numbers.** The excerpt must appear word for word on the page and contain the number literally (1,350,000 or 1.350.000). It must also contain a word that fits the metric: listeners for listener counts; plays or streams for play counts; spectators or attendance for concert attendance; tickets for ticket sales; capacity or seats for venue capacity. "496,000 album units" is therefore not stored as plays.
- **Periods.** A period is kept only when the excerpt states it. Otherwise it reads "Not stated in excerpt".
- **Audience scopes.** Every significant word of the scope must appear in the excerpt, or the scope becomes "Not stated in excerpt". A geographic share that names exactly one country and one population becomes the forecast format, for example `streaming_listeners:RO`. Only that format feeds affinity and local reach.
- **Platforms.** A platform the page never names is replaced with the publisher's hostname.
- **Appearances.** The excerpt must name the event and an event word (festival, concert, tour). Charts and albums are rejected. The date is kept only with day, month and year in the excerpt, the venue only if the excerpt names it, and the country only if the excerpt names that country or one of its cities. Otherwise the date or venue is null and the country is an empty string, which the UI shows as "Country unavailable".
- **Genres.** A genre needs a genre keyword in the excerpt or just before it, such as an infobox "Gen muzical" line. The excerpt must also name the artist or come from the artist's own article. Occupations ("American rapper") are dropped.
- **Forecast inputs.** `concert_attendance`, `unique_tickets_sold`, `venue_capacity` and `daily_admissions` from the web are displayed but never used by the forecast. Ticket sales history comes only from organizer CSV imports (`actual_tickets_sold` with `ticket_inventory`), and forecast ticket sales and attendees are separate outputs.

## Artist search fallback

Search resolves identity through the SQLite research cache, then the configured music intelligence provider (Soundcharts), then MusicBrainz, then the organizer and local records; grounded AI web research enriches a resolved profile. Web research prioritizes organizer URLs. With a general search engine, approved local hits precede Wikimedia background. The default DDGS Wikipedia engine uses short identity queries; linked Wikipedia pages take priority with that engine. General search uses a configurable bounded mix of regional Romanian and English queries. If LM Studio or the model is missing, it sends no web requests and shows a notice. A failure in one provider never blocks the others, and a real artist is never silently replaced with demo data. Homonyms (shared names) require an explicit identity selection rather than an automatic pick.
