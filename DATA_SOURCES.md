# CROWDOS data sources

| Provider | Activation and data | Evidence boundaries |
| --- | --- | --- |
| MusicBrainz | Keyless artist search and lookup. Set CROWDOS_RESEARCH_CONTACT to a reachable project address. | Stable MBID, identity fields, public genre tags, aliases, a bounded sample of album and EP release groups, and co-credits. Community catalog metadata uses its own source labels. |
| ListenBrainz | Keyless artist popularity lookup by verified MBID. | Cumulative submitted plays and unique listeners in the ListenBrainz community. Used as profile evidence. [Popularity API](https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html) |
| Last.fm | LASTFM_API_KEY and CROWDOS_LASTFM_APPROVED=1 after reviewing the API terms and obtaining any required authorization. | Matches by MBID and checks that the returned MBID is identical. Listener and play counts are global Last.fm snapshot fields. Tags and similar artist labels are Last.fm metadata. |
| Ticketmaster | TICKETMASTER_API_KEY and CROWDOS_TICKETMASTER_APPROVED=1 after authorization. Supply a known Discovery attraction ID through the organizer endpoint. | Reads listings by attraction ID and festival country. The listing must include the same attraction and matching venue country. Identity linkage is organizer-provided. Listings give event and venue information. |
| Official Responses web search | OPENAI_API_KEY, OPENAI_MODEL and CROWDOS_SITE_POLICIES with explicit AI permissions. | Discovers URLs within approved domains. Uses at most four hosted tool calls. The extractor reads a bounded set of downloaded excerpts without tools. Its findings require review and are tagged ESTIMATED. |
| Approved public websites | Per-host terms and data-license review recorded in the local policy file. | HTTPS only. Exact host and path checks, robots rules, public DNS validation and address pinning with TLS hostname verification. Redirects are rejected. |
| Local dataset | Always available. Search Neon Tide or Harbor Static. | Fictional identities and values. Every populated fixture observation is DEMO. Two Neon Tide records demonstrate distinct identities. |
| Organizer submissions | POST /api/artists/manual or UTF-8 historical CSV import. | USER_PROVIDED. Optional source URL, explicit scopes for metrics, and separate whole-event totals and daily figures. Source URLs are displayed as references only. |
| Soundcharts | Deferred until licensed API access and an authorized mapping from the selected identity to a Soundcharts artist ID are available. | Provider-specific follower and audience report definitions must be preserved. |

## Official documentation

- MusicBrainz search, lookup, rate limiting, and core versus supplementary data terms. [API](https://musicbrainz.org/doc/MusicBrainz_API) · [Artist search](https://musicbrainz.org/doc/MusicBrainz_API/Search/ArtistSearch) · [Rate limits](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) · [Data license](https://musicbrainz.org/doc/About/Data_License)
- Last.fm artist metadata, similar artists, and terms. [Artist.getInfo](https://www.last.fm/api/show/artist.getInfo) · [Artist.getSimilar](https://www.last.fm/api/show/artist.getSimilar) · [API terms](https://www.last.fm/api/tos)
- Ticketmaster attraction and event filters, key requirements, and permitted use. [Discovery API](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/) · [Terms](https://developer.ticketmaster.com/support/terms-of-use/)
- OpenAI allowlisted discovery, included source URLs, and JSON Schema extraction. [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create) · [Web search](https://developers.openai.com/api/docs/guides/tools-web-search) · [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- Soundcharts audience and platform-specific metric definitions. [Audience API](https://developers.soundcharts.com/documentation/reference/artist/get-audience)

## Approving a website

The example policy file is empty. Add an exact HTTPS hostname only after reviewing the publisher's terms, license, allowed paths, and retention and AI-processing permissions for this use. The example below shows the shape. Enable AI only if discovery and transmission of text to the configured model are permitted.

```json
{
  "publisher.example": {
    "terms_url": "https://publisher.example/terms",
    "license_url": "https://publisher.example/license",
    "reviewed_on": "2026-12-11T00:00:00Z",
    "allowed_path_prefixes": ["/artists", "/festival-archives"],
    "allow_ai": true
  }
}
```

Set CROWDOS_SITE_POLICIES to the local JSON file path. Put the model and API key in the backend process environment. The configured model must support Responses web search and strict structured output. An empty policy enables no web requests. The operator's approval governs terms and licensing. A separate robots check governs each actual path. Authenticated pages, paywalls, CAPTCHA-protected paths, restricted Spotify content, and unapproved commercial dashboards are outside the collection scope.

Each run attempts at most eight approved source pages and 24 public HTTP requests including robots checks and retries. The HTTP client uses deadlines, byte limits, exponential retry delays and per-host pacing, and honors cooldowns. Approved page text is cached for up to 24 hours and robots rules for one hour. Re-check the policy and robots rules before using cached page text. Hostnames resolve to public IP addresses before connecting, and the connection uses a checked address without a second DNS lookup. Untrusted HTML is reduced to text with BeautifulSoup. The extractor receives artist identity context and approved page text, without Last.fm, Ticketmaster or organizer metric payloads. The app checks returned source URLs against fetched pages and matches supporting text and literal numbers before storing evidence.

## Numerical interpretation

- DataObservation carries the UTC collection timestamp, unit, data status, source platform, nullable source URL, and nullable uncertainty. ArtistEvidence also carries metric, geographic or population scope, source period, supporting excerpt, and confidence explanation.
- Distinguish streaming listener age shares, social follower age shares and ticket-buyer demographics by named platform and population. Use UNAVAILABLE with a null value when evidence is missing.
- Keep ticket inventory, actual unique tickets sold, venue capacity, daily attendance and daily admissions distinct. A Ticketmaster listing alone supplies no capacity, attendance, or sales observation.
- Store festival totals on HistoricalEvent. Lineup names remain names until an analyst resolves them to artist IDs. The CSV importer does not allocate festival counts to acts.
- Store Last.fm observations under the Last.fm label. For AI-extracted figures, a verbatim excerpt and matching number support traceability. The relevance, meaning and period still require human review.
