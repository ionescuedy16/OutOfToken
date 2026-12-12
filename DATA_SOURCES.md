# CROWDOS data sources

| Provider | Activation and data | Evidence boundaries |
| --- | --- | --- |
| MusicBrainz | Keyless artist search and lookup. Set CROWDOS_RESEARCH_CONTACT to a reachable project address. | Stable MBID, artist name, country when available, entity type and disambiguation. Core data only. The identity status confirms the selected record from the API. Each metric has its own status. |
| Last.fm | LASTFM_API_KEY and CROWDOS_LASTFM_APPROVED=1 after reviewing the API terms and obtaining any required authorization. | Matches by MBID and checks that the returned MBID is identical. Listener and play counts are global Last.fm snapshot fields. Tags and similar artist labels are Last.fm metadata. |
| Ticketmaster | TICKETMASTER_API_KEY and CROWDOS_TICKETMASTER_APPROVED=1 after authorization. Supply a known Discovery attraction ID through the organizer endpoint. | Reads listings by attraction ID and festival country. The listing must include the same attraction and matching venue country. Identity linkage is organizer-provided. Listings give event and venue information. |
| DDGS web search | Keyless and in-process. Active when CROWDOS_SITE_POLICIES is set. CROWDOS_DDGS_BACKENDS lists the permitted backends (default `duckduckgo,wikipedia`); `auto` and `all` are rejected. | Finds candidate URLs only. Snippets are never used as evidence. Romanian queries use region `ro-ro` and English queries `us-en`. CROWDOS queries one backend at a time, at least two seconds apart per backend, and caches results for six hours. A rate limit, timeout or repeated empty page (often a bot challenge) puts that backend in an exponential cooldown. CAPTCHAs are never solved or bypassed. Relative and redirect-only links are dropped. Each kept result records provider, backend, query, language and rank. |
| SearXNG (optional) | CROWDOS_SEARCH_PROVIDER=searxng, CROWDOS_SEARXNG_URL and CROWDOS_SEARXNG_ENGINES, for an instance you operate with the JSON format enabled. | Same role and caching as DDGS. Results from engines outside the configured list are dropped. Not required. |
| LM Studio local model | LM Studio server on a loopback address (default `http://127.0.0.1:1234/v1`) with CROWDOS_LMSTUDIO_MODEL (default `qwen3.5-4b`). No key. | One extraction call per approved page, one call at a time, temperature 0, `reasoning_effort: none`, at most 900 output tokens, and a strict JSON schema with capped lists. The model never sees search snippets or other providers' metrics. Results are cached per page for seven days. If the server or model is missing, research skips web traffic and reports a notice. Findings are tagged ESTIMATED. |
| Approved public websites | Per-host terms and data-license review recorded in the local policy file. | HTTPS only. Exact host and path checks, robots rules, public DNS validation and address pinning with TLS hostname verification. Redirects are rejected. HTTPX downloads pages. Trafilatura extracts main text, with BeautifulSoup as the fallback. Playwright renders only when CROWDOS_PLAYWRIGHT=1 and the host policy sets `render_js`. |
| Local dataset | Always available. Search Neon Tide or Harbor Static. | Fictional identities and values. Every populated fixture observation is DEMO. Two Neon Tide records demonstrate distinct identities. |
| Organizer submissions | POST /api/artists/manual or UTF-8 historical CSV import. | USER_PROVIDED. Optional source URL, explicit scopes for metrics, and separate whole-event totals and daily figures. Source URLs are displayed as references only. |
| Soundcharts | Set CROWDOS_SOUNDCHARTS_APPROVED=1 after reviewing the API terms, data license, and plan permissions, then supply access-token credentials (SOUNDCHARTS_CLIENT_ID and SOUNDCHARTS_CLIENT_SECRET) or legacy headers (SOUNDCHARTS_APP_ID and SOUNDCHARTS_API_KEY). | Endpoints: `/api/v2/artist/search/{term}`, `/api/v2.9/artist/{uuid}`, `/api/v2/artist/{uuid}/streaming/spotify` (monthly listeners with top-country and top-city counts), `/api/v2/artist/{uuid}/streaming/spotify/listening` (listener total fallback) and `/api/v2/artist/{uuid}/related`. Candidates carry the Soundcharts UUID as a provider-specific identifier. Listener totals and country and city listener counts are VERIFIED. Country shares are computed by CROWDOS from the same snapshot and are ESTIMATED. Soundcharts lists top countries only, so an absent country is unknown, not zero. Only data the configured plan permits is retrieved; endpoints the plan excludes are omitted, not fabricated. |

## Official documentation

- MusicBrainz search, lookup, rate limiting, and core versus supplementary data terms. [API](https://musicbrainz.org/doc/MusicBrainz_API) · [Artist search](https://musicbrainz.org/doc/MusicBrainz_API/Search/ArtistSearch) · [Rate limits](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) · [Data license](https://musicbrainz.org/doc/About/Data_License)
- Last.fm artist metadata, similar artists, and terms. [Artist.getInfo](https://www.last.fm/api/show/artist.getInfo) · [Artist.getSimilar](https://www.last.fm/api/show/artist.getSimilar) · [API terms](https://www.last.fm/api/tos)
- Ticketmaster attraction and event filters, key requirements, and permitted use. [Discovery API](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/) · [Terms](https://developer.ticketmaster.com/support/terms-of-use/)
- Keyless search and local extraction. [DDGS](https://github.com/deedy5/ddgs) · [LM Studio OpenAI-compatible API](https://lmstudio.ai/docs/developer) · [Qwen3.5-4B in LM Studio](https://lmstudio.ai/models/qwen/qwen3.5-4b) · [Trafilatura](https://trafilatura.readthedocs.io/) · [Playwright for Python](https://playwright.dev/python/) · [SearXNG search API](https://docs.searxng.org/dev/search_api.html)
- Soundcharts API base URL, envelope, pagination, authentication, and audience metric definitions. [Getting started](https://developers.soundcharts.com/api/v2/doc) · [Authorization](https://developers.soundcharts.com/api/authorization) · [Reference](https://doc.api.soundcharts.com/api/v2/doc)

## Approving a website

The example policy file is empty. Add an exact HTTPS hostname only after reviewing the publisher's terms, license, allowed paths, and retention and AI-processing permissions for this use. The example below shows the shape. Enable AI only if processing the text with the local model is permitted. Set `render_js` to true only when the page needs JavaScript and the terms allow automated browsers.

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

Set CROWDOS_SITE_POLICIES to the local JSON file path. Set CROWDOS_RESEARCH_CONTACT to a reachable email or project URL, because publishers such as Wikimedia reject bot traffic without contact details. Search results on other hosts are discarded. An empty policy enables no web requests. The operator's approval governs terms and licensing. A separate robots check governs each actual path. Authenticated pages, paywalls, CAPTCHA-protected paths, restricted Spotify content, and unapproved commercial dashboards are outside the collection scope.

Each run plans up to six search queries (CROWDOS_SEARCH_MAX_QUERIES) without a model call, attempts at most four approved source pages (CROWDOS_RESEARCH_MAX_PAGES, hard cap eight) and makes at most 24 public page requests including robots checks, retries and browser renders. Only about 3,000 characters around the first artist mention go to the model per page (CROWDOS_LOCAL_MODEL_PAGE_CHARS). Romanian diacritics are matched with or without accents, and numbers in both 1,350,000 and 1.350.000 notation are checked. A period is kept only when the excerpt states it; otherwise it reads "Not stated in excerpt". A browser render runs headless Chromium pinned to the checked address. Every other hostname fails to resolve, subrequests stay on the same host and robots-allowed paths, and the browser closes after each page. The HTTP client uses deadlines, byte limits, exponential retry delays and per-host pacing, and honors cooldowns. Approved page text is cached for up to 24 hours and robots rules for one hour. Re-check the policy and robots rules before using cached page text. Hostnames resolve to public IP addresses before connecting, and the connection uses a checked address without a second DNS lookup. Untrusted HTML is reduced to text with Trafilatura, falling back to BeautifulSoup. The extractor receives artist identity context and approved page text, without Last.fm, Ticketmaster or organizer metric payloads. The app checks returned source URLs against fetched pages and matches supporting text and literal numbers before storing evidence.

## Numerical interpretation

- DataObservation carries the UTC collection timestamp, unit, data status, source platform, nullable source URL, and nullable uncertainty. ArtistEvidence also carries metric, geographic or population scope, source period, supporting excerpt, and confidence explanation.
- Distinguish streaming listener age shares, social follower age shares and ticket-buyer demographics by named platform and population. Use UNAVAILABLE with a null value when evidence is missing.
- Keep ticket inventory, actual unique tickets sold, venue capacity, daily attendance and daily admissions distinct. A Ticketmaster listing alone supplies no capacity, attendance, or sales observation.
- Store festival totals on HistoricalEvent. Lineup names remain names until an analyst resolves them to artist IDs. The CSV importer does not allocate festival counts to acts.
- Store Last.fm observations under the Last.fm label. For AI-extracted figures, a verbatim excerpt and matching number support traceability. The relevance, meaning and period still require human review.
- Soundcharts Spotify worldwide listeners use the scope `streaming_listeners:WORLD`. Country listener counts are `local_listener_reach` with scope `streaming_listeners:XX`, which the forecast uses directly as local reach. City counts are `city_listener_reach` with scope `streaming_listeners:XX:City`. Country shares (`geographic_audience_share`) feed audience affinity. A Spotify monthly listener count is a streaming audience signal, not a count of festival ticket buyers, and the artist's country of origin is kept separate from audience geography.

## Artist search fallback

Search resolves identity through the SQLite research cache, then the configured music intelligence provider (Soundcharts), then MusicBrainz, then the organizer and local records; grounded AI web research enriches a resolved profile. A failure in one provider never blocks the others, and a real artist is never silently replaced with demo data. Homonyms (shared names) require an explicit identity selection rather than an automatic pick.
