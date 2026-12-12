import type { ReactNode } from "react";
import type { ArtistEvidence, ArtistProfile, DataObservation, DataSource, EventAppearance, IntelligenceFact } from "./contracts";

const labels: Record<string, string> = {
  platform_listeners: "Listeners", platform_listeners_history: "Past monthly listeners",
  local_listener_reach: "National monthly listeners", city_listener_reach: "City monthly listeners",
  covered_city_listener_reach: "Listeners in covered cities", covered_city_audience_share: "Audience share from covered cities",
  geographic_audience_share: "Audience share", age_demographic_share: "Age share",
  chart_position: "Chart position", search_interest: "Search interest index",
  monthly_listeners: "Monthly listeners", typical_set_minutes: "Documented set duration",
};
const statusNames: Record<DataObservation["status"], string> = {
  VERIFIED: "Verified source", USER_PROVIDED: "Organizer data", ESTIMATED: "Estimated", DEMO: "Demo", UNAVAILABLE: "Unavailable",
};
const populationNames: Record<string, string> = {
  streaming_listeners: "Streaming listeners", social_followers: "Social followers", ticket_buyers: "Ticket buyers",
};
const regions = new Intl.DisplayNames(["en"], { type: "region" });
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 });
const readable = (key: string) => labels[key] ?? key.replaceAll("_", " ").replace(/^./, char => char.toUpperCase());

export function marketName(code: string | null | undefined) {
  return code === "WORLD" ? "Worldwide" : code && /^[A-Z]{2}$/.test(code) ? regions.of(code) ?? code : code;
}

export function SourceLink({ source }: { source: DataSource }) {
  return source.url ? <a className="underline" href={source.url} target="_blank" rel="noreferrer">{source.platform}</a> : <>{source.platform}</>;
}

type Reading = { metric: string; item: DataObservation & { value: number }; evidence?: ArtistEvidence };

function collectReadings(profile: ArtistProfile) {
  const market = profile.market;
  const seen = new Set<string>();
  const entries = Object.entries(profile.metrics);
  if (market) {
    for (const item of [market.monthly_listeners, market.audience_share, ...market.cities, ...market.charts,
      ...market.trends, ...market.demographics, ...market.concert_metrics, ...market.partial_streaming]) {
      if (item) entries.push([item.metric, item]);
    }
  }
  const readings: Reading[] = [];
  for (const [key, item] of entries) {
    if (item.value === null || item.status === "UNAVAILABLE") continue;
    const evidence = "metric" in item ? item : undefined;
    const metric = evidence?.metric ?? key;
    const identity = JSON.stringify([metric, item.value, item.unit, evidence?.geographic_scope, evidence?.period,
      evidence?.observed_on, item.timestamp, item.status, item.source.platform, item.source.url, evidence?.provider_measurement?.check]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    readings.push({ metric, item: { ...item, value: item.value }, evidence });
  }
  return readings;
}

const blocked = ({ evidence }: Reading) => evidence?.provider_measurement?.check === "conflict"
  || evidence?.provider_measurement?.check === "incompatible" || evidence?.validation_status === "provider_conflict";

const readingDate = ({ evidence, item }: Reading) => (evidence?.observed_on || evidence?.provider_measurement?.reported_at || item.timestamp).slice(0, 10);

function ReadingDate({ reading }: { reading: Reading }) {
  const date = readingDate(reading);
  const fromSource = reading.evidence?.observed_on || reading.evidence?.provider_measurement?.reported_at;
  return <>{!fromSource && "Recorded "}<time dateTime={date}>{date}</time></>;
}

function amount(value: number, unit: string) {
  const formatted = number.format(value);
  if (unit === "percent" || unit === "%") return `${formatted}%`;
  if (unit === "rank") return `#${formatted}`;
  return unit === "index" ? formatted : `${formatted} ${unit}`;
}

function scopeLabel(scope: string | undefined) {
  if (!scope || scope === "UNSPECIFIED" || /^not stated/i.test(scope)) return null;
  const [population, region, group] = scope.split(":");
  if (populationNames[population]) return [marketName(region), group, populationNames[population]].filter(Boolean).join(" · ");
  if (population === "market" || population === "concert") return marketName(region);
  return marketName(scope);
}

function MoreRows<T>({ items, render, label = "observations" }: {
  items: T[]; render: (item: T, index: number) => ReactNode; label?: string;
}) {
  if (!items.length) return null;
  const limit = 5;
  return <>
    <ul className="artist-data-list">{items.slice(0, limit).map(render)}</ul>
    {items.length > limit && <details className="artist-data-more">
      <summary>Show {items.length - limit} more {label}</summary>
      <ul className="artist-data-list">{items.slice(limit).map((item, index) => render(item, index + limit))}</ul>
    </details>}
  </>;
}

function ReadingList({ readings }: { readings: Reading[] }) {
  return <MoreRows items={readings} render={(reading, index) => {
    const { metric, item, evidence } = reading;
    const date = readingDate(reading);
    const scope = scopeLabel(evidence?.geographic_scope);
    const check = evidence?.provider_measurement?.check;
    const validation = blocked(reading) ? (check === "incompatible" ? "Incompatible reporting window" : "Conflicting provider data") : null;
    return <li key={index}>
      <div className="artist-data-line"><strong>{readable(metric)}</strong><strong>{amount(item.value, item.unit)}</strong></div>
      <p className="artist-data-meta">{scope && `${scope} · `}<SourceLink source={item.source} /> · <ReadingDate reading={reading} />
        {evidence?.period && !/^not stated/i.test(evidence.period) && evidence.period !== date && ` · ${evidence.period}`} · {statusNames[item.status]}</p>
      {validation && <p className="artist-data-warning">{validation}</p>}
      {(evidence?.evidence_excerpt || item.uncertainty || evidence?.confidence_explanation) && <details>
        <summary>Evidence</summary>
        {evidence?.evidence_excerpt && <blockquote>{evidence.evidence_excerpt}</blockquote>}
        {evidence?.confidence_explanation && <p className="muted">{evidence.confidence_explanation}</p>}
        {item.uncertainty && <p className="muted">{number.format(item.uncertainty.lower)}–{number.format(item.uncertainty.upper)} · {item.uncertainty.method}</p>}
        {evidence?.provider_measurement && <p className="artist-data-meta break-all">{evidence.provider_measurement.endpoint} · {evidence.provider_measurement.field}</p>}
      </details>}
    </li>;
  }} />;
}

function FactList({ facts }: { facts: IntelligenceFact[] }) {
  return <MoreRows items={facts} label="facts" render={(fact, index) => <li key={index}>
    <div className="artist-data-line"><strong>{readable(fact.attribute)}</strong>
      <strong>{fact.number === null || !fact.unit ? fact.value : amount(fact.number, fact.unit)}</strong></div>
    <p className="artist-data-meta">{[scopeLabel(fact.scope), fact.platform && fact.platform !== fact.source.platform ? fact.platform : null,
      fact.observed_on].filter(Boolean).map(part => `${part} · `)}<SourceLink source={fact.source} /> · {statusNames[fact.status]}</p>
    {fact.conflict && <p className="artist-data-warning">Conflicting sources</p>}
    {fact.evidence && <details><summary>Evidence</summary><blockquote>{fact.evidence}</blockquote></details>}
  </li>} />;
}

function AppearanceList({ items }: { items: EventAppearance[] }) {
  const unique = new Map<string, EventAppearance>();
  for (const event of items) {
    const key = `${event.name.toLowerCase()}|${event.event_date ?? event.edition_year ?? ""}|${event.country}|${event.performance_status ?? ""}|${event.source.url ?? event.source.platform}`;
    if (!unique.has(key)) unique.set(key, event);
  }
  const events = [...unique.values()].sort((a, b) => String(b.event_date ?? b.edition_year ?? "").localeCompare(String(a.event_date ?? a.edition_year ?? "")));
  return <MoreRows items={events} label="appearances" render={(event, index) => <li key={index}>
    <div className="artist-data-line"><strong>{event.name}</strong><span>{event.event_date ?? event.edition_year}</span></div>
    <p className="artist-data-meta">{[event.venue, marketName(event.country), event.kind && readable(event.kind),
      event.performance_status && readable(event.performance_status)].filter(Boolean).map(part => `${part} · `)}<SourceLink source={event.source} /> · {statusNames[event.status]}</p>
    {event.evidence_excerpt && <details><summary>Evidence</summary><blockquote>{event.evidence_excerpt}</blockquote></details>}
  </li>} />;
}

export function ArtistDossier({ profile }: { profile: ArtistProfile }) {
  const intelligence = profile.intelligence;
  const market = profile.market;
  const country = market?.country ?? profile.target_country;
  const marketLabel = marketName(country) ?? "Festival market";
  const readings = collectReadings(profile).sort((a, b) => readingDate(b).localeCompare(readingDate(a)));
  const facts = intelligence?.facts ?? [];
  const global = readings.find(reading => reading.metric === "platform_listeners" && !blocked(reading)
    && (reading.evidence?.geographic_scope === "streaming_listeners:WORLD"
      || /^worldwide\b/i.test(reading.evidence?.geographic_scope ?? "")));
  const national = readings.find(reading => reading.metric === "local_listener_reach" && !blocked(reading)
    && reading.evidence?.geographic_scope === `streaming_listeners:${country}`);
  const share = readings.find(reading => reading.metric === "geographic_audience_share" && !blocked(reading)
    && reading.evidence?.geographic_scope === `streaming_listeners:${country}`);
  const covered = readings.find(reading => reading.metric === "covered_city_listener_reach" && !blocked(reading)
    && reading.evidence?.geographic_scope === `streaming_listeners:${country}`);
  const highlights = [
    ["Worldwide listeners", global], [`${marketLabel} monthly listeners`, national],
    [`${marketLabel} share of listeners`, share], [`${marketLabel} listeners in covered cities`, national ? undefined : covered],
  ] as const;

  const groups = [
    { title: "Audience geography", metrics: ["local_listener_reach", "city_listener_reach", "geographic_audience_share", "covered_city_listener_reach", "covered_city_audience_share"], categories: [] },
    { title: "Audience demographics", metrics: ["age_demographic_share", "gender_demographic_share"], categories: ["audience"] },
    { title: "Popularity, releases and trends", metrics: ["platform_listeners", "platform_listeners_history", "platform_playcount", "chart_position", "search_interest"], categories: ["popularity", "momentum", "romania"] },
    { title: "Concerts and festival history", metrics: ["concert_attendance", "unique_tickets_sold", "venue_capacity", "daily_admissions"], categories: ["history"] },
    { title: "Performance and touring", metrics: [], categories: ["performance", "scheduling", "crowd"] },
  ];
  const appearances = [...(market?.appearances ?? []), ...profile.appearances];
  const relationships = intelligence?.relationships ?? [];
  const knownNames = new Set(relationships.map(item => item.name.toLowerCase()));
  const otherNames = [...new Set([...(market?.related_artists ?? []), ...profile.similar_artists])].filter(name => !knownNames.has(name.toLowerCase()));
  const identityFacts = facts.filter(fact => fact.category === "identity");
  const otherFacts = facts.filter(fact => fact.category !== "identity" && !groups.some(group => group.categories.includes(fact.category)));
  const extraReadings = readings.filter(reading => !groups.some(group => group.metrics.includes(reading.metric)));
  const sources = [...new Map([...profile.sources, ...(intelligence?.links ?? [])].map(source => [source.url ?? source.platform, source])).values()];
  const signals = profile.research_signals ?? [];

  return <section className="artist-dossier" aria-label="Artist evidence">
    {highlights.some(([, reading]) => reading) && <dl className="artist-highlights">
      {highlights.map(([label, reading]) => reading && <div key={label}>
        <dt>{label}</dt><dd>{reading.item.unit === "percent" ? amount(reading.item.value, "percent") : number.format(reading.item.value)}</dd>
        <dd className="artist-data-meta"><SourceLink source={reading.item.source} /> · <ReadingDate reading={reading} /> · {statusNames[reading.item.status]}</dd>
      </div>)}
    </dl>}
    <div className="artist-dossier-grid">
      {groups.map(group => {
        const entries = readings.filter(reading => group.metrics.includes(reading.metric)).sort((a, b) => {
          const local = (reading: Reading) => Boolean(country && reading.evidence?.geographic_scope.split(":").includes(country));
          return Number(local(b)) - Number(local(a)) || Number(blocked(a)) - Number(blocked(b));
        });
        const groupFacts = facts.filter(fact => group.categories.includes(fact.category) && (fact.attribute !== "monthly_listeners" || !global));
        const history = group.categories.includes("history");
        const localSignals = group.categories.includes("romania");
        if (!entries.length && !groupFacts.length && !(history && (appearances.length || market?.festival_editions.length))
          && !(localSignals && signals.length)) return null;
        return <section className="artist-data-card" key={group.title} aria-label={group.title}>
          <h4>{group.title}</h4>
          {history && <AppearanceList items={appearances} />}
          <ReadingList readings={entries} />
          <FactList facts={groupFacts} />
          {localSignals && <MoreRows items={signals} label="research signals" render={(signal, index) => <li key={index}>
            <p>{signal.claim}</p><p className="artist-data-meta"><SourceLink source={signal.source} /> · {statusNames[signal.status]}</p>
          </li>} />}
          {history && !!market?.festival_editions.length && <details className="artist-data-more">
            <summary>Festival edition figures</summary>
            <p className="muted">Figures refer to the full festival edition.</p>
            <ul className="artist-data-list">{market.festival_editions.map((event, index) => <li key={index}>
              <strong>{event.name} · {event.year}{event.location && ` · ${event.location}`}</strong>
              <ul>{event.observations.map((observation, row) => <li className="artist-data-meta" key={row}>
                {readable(observation.metric)} · {number.format(observation.value)}{observation.qualifier && ` (${observation.qualifier})`}
                {observation.as_of && ` · ${observation.as_of}`} · <SourceLink source={observation.source} />
              </li>)}</ul>
            </li>)}</ul>
          </details>}
        </section>;
      })}
      {(relationships.length > 0 || otherNames.length > 0) && <section className="artist-data-card" aria-label="Related artists">
        <h4>Related artists</h4>
        <MoreRows items={relationships} label="relationships" render={(item, index) => <li key={index}>
          <div className="artist-data-line"><strong>{item.name}</strong><span>{readable(item.kind)}</span></div>
          <p className="artist-data-meta">{item.shared_listener_percent != null && `${number.format(item.shared_listener_percent)}% of ${profile.name}'s listeners · `}
            {[item.platform, item.period].filter(Boolean).map(part => `${part} · `)}{item.source && <><SourceLink source={item.source} /> · </>}{statusNames[item.status]}</p>
          {item.evidence && <details><summary>Evidence</summary><blockquote>{item.evidence}</blockquote></details>}
        </li>} />
        {otherNames.length > 0 && <p className="artist-data-meta">Listed as related · {otherNames.join(", ")}</p>}
      </section>}
    </div>
    {(sources.length > 0 || identityFacts.length > 0 || otherFacts.length > 0 || extraReadings.length > 0 || !!intelligence?.limitations.length) && <details className="artist-data-card">
      <summary>Artist identity, sources and other observations</summary>
      <FactList facts={[...identityFacts, ...otherFacts]} />
      <ReadingList readings={extraReadings} />
      {sources.length > 0 && <ul className="artist-source-links">{sources.map((source, index) => <li key={index}><SourceLink source={source} /></li>)}</ul>}
      {!!intelligence?.stale_categories.length && <p className="artist-data-meta">Refresh suggested for {intelligence.stale_categories.map(readable).join(", ")}</p>}
      {!!intelligence?.limitations.length && <ul className="mt-2 text-sm muted">{intelligence.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul>}
    </details>}
  </section>;
}
