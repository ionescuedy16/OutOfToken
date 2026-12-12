import { useEffect, useState } from "react";
import type { ForecastArtist } from "./forecastContracts";
import type { FormEvent } from "react";
import type {
  ArtistCandidate,
  ArtistEvidence,
  ArtistProfile,
  ArtistSearch,
  DataObservation,
  MetricHistoryPoint,
  ProviderStatusResponse,
  ResearchResult,
} from "./contracts";

const action = "primary";
const input = "mt-1 w-full";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new Error(typeof data?.detail === "string" ? data.detail : `Request failed (HTTP ${response.status}).`);
  }
  return data as T;
}

function sourceLink(item: DataObservation) {
  return item.source.url ? (
    <a className="underline" href={item.source.url} target="_blank" rel="noreferrer">
      {item.source.platform}
    </a>
  ) : item.source.platform;
}

function metricNameOf(key: string, item: DataObservation | ArtistEvidence): string {
  return "metric" in item && item.metric ? item.metric : key;
}

function findMetric(
  profile: ArtistProfile,
  candidates: string[],
): [string, DataObservation | ArtistEvidence] | null {
  for (const name of candidates) {
    for (const [key, item] of Object.entries(profile.metrics)) {
      if (item.value !== null && (key === name || metricNameOf(key, item) === name)) {
        return [key, item];
      }
    }
  }
  return null;
}

function formatMetricValue(item: DataObservation | ArtistEvidence | null): string {
  if (!item || item.value === null) return "Unavailable";
  if (item.unit === "percent") return `${item.value.toFixed(2)}%`;
  if (item.unit === "index_0_100") return `${Math.round(item.value)} / 100`;
  return `${Math.round(item.value).toLocaleString()} ${item.unit}`;
}

function ListenerTrendChart({ points }: { points: MetricHistoryPoint[] }) {
  const spotifyPoints = points
    .filter((p) => p.metric_name === "spotify_monthly_listeners" || p.metric_name === "platform_listeners")
    .filter((p) => p.geographic_scope.includes("WORLD"))
    .slice(-24);

  if (spotifyPoints.length < 2) {
    return (
      <p className="muted text-sm">
        Historical listener trend is not available yet (requires at least 2 dated snapshots).
      </p>
    );
  }

  const values = spotifyPoints.map((p) => p.metric_value);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = Math.max(1, maxVal - minVal);
  const width = 520;
  const height = 140;
  const padX = 36;
  const padY = 18;

  const coords = spotifyPoints.map((pt, idx) => {
    const x = padX + (idx / (spotifyPoints.length - 1)) * (width - padX * 2);
    const y = height - padY - ((pt.metric_value - minVal) / span) * (height - padY * 2);
    return { x, y, pt };
  });
  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const first = spotifyPoints[0];
  const last = spotifyPoints[spotifyPoints.length - 1];
  const delta = last.metric_value - first.metric_value;
  const deltaPct = first.metric_value > 0 ? (delta / first.metric_value) * 100 : 0;

  return (
    <div style={{ marginTop: "10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px", marginBottom: "6px" }}>
        <span>
          <strong>{last.metric_name.replaceAll("_", " ")}</strong> ({last.provider})
        </span>
        <span>
          {delta >= 0 ? "+" : ""}
          {Math.round(delta).toLocaleString()} ({deltaPct >= 0 ? "+" : ""}
          {deltaPct.toFixed(1)}%) from {first.collected_at.slice(0, 10)} to {last.collected_at.slice(0, 10)}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: "100%", maxWidth: "560px", height: "140px", border: "1px solid var(--rule, #d8d2c7)", background: "#ffffff" }}
        role="img"
        aria-label="Historical listener trend"
      >
        <polyline fill="none" stroke="var(--accent, #1e4d43)" strokeWidth="2.2" points={polyline} />
        {coords.map((c, idx) => (
          <circle key={idx} cx={c.x} cy={c.y} r="3" fill="var(--accent, #1e4d43)">
            <title>{`${c.pt.collected_at.slice(0, 10)}: ${Math.round(c.pt.metric_value).toLocaleString()} ${c.pt.metric_unit}`}</title>
          </circle>
        ))}
        <text x={padX} y={13} fontSize="10" fill="#5e5b53">{Math.round(maxVal).toLocaleString()}</text>
        <text x={padX} y={height - 4} fontSize="10" fill="#5e5b53">{Math.round(minVal).toLocaleString()}</text>
      </svg>
    </div>
  );
}

function MetricCard({
  label,
  entry,
  unavailableNote = "Unavailable from configured providers",
}: {
  label: string;
  entry: [string, DataObservation | ArtistEvidence] | null;
  unavailableNote?: string;
}) {
  const item = entry ? entry[1] : null;
  return (
    <div style={{ border: "1px solid var(--rule, #d8d2c7)", padding: "10px 12px", background: "#ffffff" }}>
      <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--muted, #5e5b53)" }}>
        {label}
      </div>
      <div style={{ fontSize: "17px", fontWeight: 700, marginTop: "4px", fontVariantNumeric: "tabular-nums" }}>
        {formatMetricValue(item)}
      </div>
      {item && item.value !== null ? (
        <div style={{ fontSize: "12px", color: "var(--muted, #5e5b53)", marginTop: "4px" }}>
          {sourceLink(item)} · {item.status} · <time dateTime={item.timestamp}>{item.timestamp.slice(0, 10)}</time>
        </div>
      ) : (
        <div style={{ fontSize: "12px", color: "var(--muted, #5e5b53)", marginTop: "4px" }}>
          {unavailableNote}
        </div>
      )}
    </div>
  );
}

function Profile({
  result,
  history,
}: {
  result: ResearchResult;
  history: MetricHistoryPoint[];
}) {
  const profile = result.profile;
  const records = Object.entries(profile.metrics);
  const available = records.filter(([, item]) => item.value !== null);
  const claims = profile.catalog_claims ?? [];
  const aliases = [...new Set(claims.filter(({ category }) => category === "alias").map(({ value }) => value))];
  const officialLinks = claims.filter(({ category }) => category === "official_link" || category === "social_indicator");
  const releases = claims.filter(({ category }) => category === "release" || category === "collaboration");
  const [unavailableImage, setUnavailableImage] = useState<string | null>(null);

  // Streaming metrics (strictly separated)
  const spMonthly = findMetric(profile, ["spotify_monthly_listeners", "soundcharts_platform_listeners", "chartmetric_platform_listeners"]);
  const spFollowers = findMetric(profile, ["spotify_followers", "soundcharts_spotify_followers", "chartmetric_spotify_followers"]);
  const spPopularity = findMetric(profile, ["spotify_popularity", "soundcharts_spotify_popularity", "chartmetric_spotify_popularity"]);

  // Social & other platform metrics (strictly separated)
  const ytSubs = findMetric(profile, ["youtube_subscribers", "soundcharts_youtube_subscribers", "chartmetric_youtube_subscribers"]);
  const ytViews = findMetric(profile, ["youtube_total_views", "soundcharts_youtube_total_views", "chartmetric_youtube_total_views"]);
  const tiktokFollowers = findMetric(profile, ["tiktok_followers", "soundcharts_tiktok_followers", "chartmetric_tiktok_followers"]);
  const igFollowers = findMetric(profile, ["instagram_followers", "soundcharts_instagram_followers", "chartmetric_instagram_followers"]);
  const lastfmListeners = findMetric(profile, ["lastfm_listeners"]);
  const lastfmScrobbles = findMetric(profile, ["lastfm_scrobbles", "lastfm_playcount"]);
  const lbListeners = findMetric(profile, ["listenbrainz_platform_listeners"]);

  // Geographic breakdown (top countries and top cities)
  const targetCountry = (profile.target_country ?? "").toUpperCase();
  const countryRows = available
    .filter(([key, item]) => metricNameOf(key, item) === "local_listener_reach" || key.startsWith("soundcharts_local_"))
    .map(([key, item]) => {
      const scope = "geographic_scope" in item ? item.geographic_scope : "";
      const code = scope.split(":").pop() || key.replace("soundcharts_local_", "");
      const shareEntry = profile.metrics[`soundcharts_geo_${code}`];
      const share = shareEntry && shareEntry.value !== null ? shareEntry.value : null;
      return { code, listeners: item.value as number, share, platform: item.source.platform };
    })
    .sort((a, b) => (a.code === targetCountry ? -1 : b.code === targetCountry ? 1 : b.listeners - a.listeners));
  const targetCountryRow = countryRows.find((r) => r.code === targetCountry) ?? null;
  const lowestCountryRow = countryRows.length > 0 ? countryRows[countryRows.length - 1] : null;
  const topCountryRows = countryRows.slice(0, 10);

  const allCityRows = available
    .filter(([key, item]) => metricNameOf(key, item) === "city_listener_reach" || key.startsWith("soundcharts_city_") || key.startsWith("chartmetric_city_"))
    .map(([, item]) => {
      const scope = "geographic_scope" in item ? item.geographic_scope : "";
      const parts = scope.split(":");
      const code = parts.length >= 3 ? parts[1].toUpperCase() : "";
      const city = parts.length >= 3 ? `${parts[2]}, ${parts[1]}` : scope;
      return { city, code, listeners: item.value as number, platform: item.source.platform };
    })
    .sort((a, b) => {
      const aTarget = a.code === targetCountry ? 0 : 1;
      const bTarget = b.code === targetCountry ? 0 : 1;
      if (aTarget !== bTarget) return aTarget - bTarget;
      return b.listeners - a.listeners;
    });
  const targetCityRows = allCityRows.filter((r) => r.code === targetCountry);
  const cityRows = allCityRows.slice(0, 10);

  // YouTube geographic breakdown (strictly separated from Spotify monthly listeners)
  const ytCountryRows = available
    .filter(([key, item]) => metricNameOf(key, item) === "youtube_country_views" || key.startsWith("soundcharts_youtube_local_"))
    .map(([key, item]) => {
      const scope = "geographic_scope" in item ? item.geographic_scope : "";
      const code = scope.split(":").pop() || key.replace("soundcharts_youtube_local_", "");
      const shareEntry = profile.metrics[`soundcharts_youtube_geo_${code}`];
      const share = shareEntry && shareEntry.value !== null ? shareEntry.value : null;
      return { code, views: item.value as number, share };
    })
    .sort((a, b) => (a.code === targetCountry ? -1 : b.code === targetCountry ? 1 : b.views - a.views));
  const ytTargetCountryRow = ytCountryRows.find((r) => r.code === targetCountry) ?? null;
  const topYtCountryRows = ytCountryRows.slice(0, 10);

  // Audience demographics (age & gender, strictly labeled by source platform)
  const ageRows = available.filter(([key, item]) => metricNameOf(key, item) === "age_demographic_share");
  const genderRows = available.filter(([key, item]) => metricNameOf(key, item) === "gender_demographic_share");
  const attendanceRows = available.filter(([key, item]) => metricNameOf(key, item) === "concert_attendance");
  const webNotes = claims.filter(({ category }) => category === "popularity_trend");

  const missingList = result.missing_fields ?? [];
  const conflicts = Object.entries(result.conflicts ?? {});
  const providerErrors = Object.entries(result.provider_errors ?? {});

  return (
    <div style={{ marginTop: "20px", borderTop: "2px solid var(--rule-strong, #2a2926)", paddingTop: "18px", display: "grid", gap: "20px" }}>
      {/* 1. OVERVIEW */}
      <section aria-label="Artist overview">
        <div style={{ display: "flex", gap: "16px", alignItems: "flex-start", flexWrap: "wrap" }}>
          {profile.image && profile.image.url !== unavailableImage && (
            <figure className="artist-photo" style={{ margin: 0 }}>
              <img
                src={profile.image.url}
                alt={profile.name}
                referrerPolicy="no-referrer"
                loading="lazy"
                onError={() => setUnavailableImage(profile.image?.url ?? null)}
              />
              <figcaption className="muted" style={{ fontSize: "11px" }}>
                {profile.image.credit} · {profile.image.rights}
              </figcaption>
            </figure>
          )}
          <div style={{ flex: 1, minWidth: "240px" }}>
            <h3 style={{ margin: 0, fontSize: "20px", fontWeight: 700 }}>
              {profile.name}
              <span style={{ marginLeft: "10px", fontSize: "12px", fontWeight: 600, padding: "2px 7px", border: "1px solid var(--rule-strong, #2a2926)" }}>
                {profile.profile_status}
              </span>
              {result.stale && (
                <span style={{ marginLeft: "8px", fontSize: "12px", fontWeight: 600, color: "#9b2c1d", border: "1px solid #9b2c1d", padding: "2px 7px" }}>
                  STALE CACHE
                </span>
              )}
            </h3>
            <p className="muted text-sm" style={{ marginTop: "6px" }}>
              ID: <code>{profile.id}</code> · Origin: {profile.country ?? "Unavailable"} · Target market: {profile.target_country ?? "Unset"}
              {profile.disambiguation ? ` · ${profile.disambiguation}` : ""}
            </p>
            <div style={{ marginTop: "8px", display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {profile.genres.length > 0 ? (
                profile.genres.map((g) => (
                  <span key={g} style={{ fontSize: "12px", padding: "2px 8px", border: "1px solid var(--rule, #d8d2c7)", background: "#ffffff" }}>
                    {g}
                  </span>
                ))
              ) : (
                <span className="muted text-sm">Genres unavailable.</span>
              )}
              {profile.subgenres.map((sg) => (
                <span key={sg} style={{ fontSize: "12px", padding: "2px 8px", border: "1px dashed var(--rule, #d8d2c7)", color: "var(--muted, #5e5b53)" }}>
                  {sg}
                </span>
              ))}
            </div>
            {aliases.length > 0 && (
              <p className="text-sm" style={{ marginTop: "6px" }}>
                <strong>Aliases:</strong> {aliases.slice(0, 8).join(", ")}
              </p>
            )}
            {Object.keys(profile.identifiers).length > 0 && (
              <p className="muted text-sm" style={{ marginTop: "4px" }}>
                <strong>Provider identities:</strong>{" "}
                {Object.entries(profile.identifiers).map(([k, v]) => `${k}: ${v}`).join(" · ")}
              </p>
            )}
            {officialLinks.length > 0 && (
              <div style={{ marginTop: "6px", display: "flex", flexWrap: "wrap", gap: "10px", fontSize: "12px" }}>
                {officialLinks.slice(0, 6).map((link, idx) => (
                  link.value.startsWith("https://") ? (
                    <a key={idx} href={link.value} target="_blank" rel="noreferrer" className="underline">
                      {link.evidence.replace("MusicBrainz ", "").replace(" link.", "")}
                    </a>
                  ) : (
                    <span key={idx}>{link.value}</span>
                  )
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2. STREAMING METRICS & HISTORICAL TREND */}
      <section aria-label="Streaming intelligence">
        <h4 style={{ margin: "0 0 8px", fontSize: "14px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>
          Streaming Intelligence
        </h4>
        <div style={{ display: "grid", gap: "10px", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))" }}>
          <MetricCard
            label="Spotify Monthly Listeners"
            entry={spMonthly}
            unavailableNote="Requires Soundcharts or Chartmetric"
          />
          <MetricCard
            label="Spotify Followers"
            entry={spFollowers}
            unavailableNote="Requires Soundcharts, Chartmetric, or Spotify API"
          />
          <MetricCard
            label="Spotify Popularity (0-100)"
            entry={spPopularity}
            unavailableNote="Requires Soundcharts, Chartmetric, or Spotify API"
          />
        </div>
        <ListenerTrendChart points={history} />
      </section>

      {/* 3. GEOGRAPHIC AUDIENCE */}
      <section aria-label="Geographic audience">
        <h4 style={{ margin: "0 0 8px", fontSize: "14px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>
          Geographic Audience {targetCountry ? `(Target Market: ${targetCountry})` : ""}
        </h4>
        {targetCountry && (countryRows.length > 0 || cityRows.length > 0 || ytCountryRows.length > 0) && (
          <div
            style={{
              border: `1px solid ${(targetCountryRow || ytTargetCountryRow) ? "var(--accent, #1e4d43)" : "var(--rule, #d8d2c7)"}`,
              background: (targetCountryRow || ytTargetCountryRow) ? "#eef5f2" : "#f7f4ec",
              padding: "10px 12px",
              marginBottom: "12px",
              fontSize: "13px",
              display: "grid",
              gap: "4px",
            }}
          >
            {targetCountryRow ? (
              <div>
                <strong>{targetCountry} (Spotify):</strong>{" "}
                {Math.round(targetCountryRow.listeners).toLocaleString()} monthly listeners
                {targetCountryRow.share !== null ? ` (${targetCountryRow.share.toFixed(2)}% global share)` : ""}
                {targetCityRows.length > 0
                  ? ` · Top cities: ${targetCityRows.slice(0, 3).map((c) => `${c.city} (${Math.round(c.listeners).toLocaleString()})`).join(", ")}`
                  : ""}
              </div>
            ) : (
              <div>
                <strong>{targetCountry} (Spotify):</strong> not in this artist&apos;s top {countryRows.length} Spotify countries
                {lowestCountryRow
                  ? ` (lowest reported: ${lowestCountryRow.code} at ${Math.round(lowestCountryRow.listeners).toLocaleString()} listeners)`
                  : ""}
                {" "}or top cities.
              </div>
            )}
            {ytTargetCountryRow && (
              <div>
                <strong>{targetCountry} (YouTube):</strong>{" "}
                {Math.round(ytTargetCountryRow.views).toLocaleString()} views
                {ytTargetCountryRow.share !== null ? ` (${ytTargetCountryRow.share.toFixed(2)}% of reported snapshot)` : ""}
              </div>
            )}
          </div>
        )}
        {topCountryRows.length > 0 || cityRows.length > 0 ? (
          <div style={{ display: "grid", gap: "14px", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
            {topCountryRows.length > 0 && (
              <div style={{ border: "1px solid var(--rule, #d8d2c7)", padding: "12px", background: "#ffffff" }}>
                <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "8px" }}>Top Countries (Spotify Listeners)</div>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--rule, #d8d2c7)", textAlign: "left" }}>
                      <th style={{ padding: "4px 0" }}>Country</th>
                      <th style={{ padding: "4px 0", textAlign: "right" }}>Listeners</th>
                      <th style={{ padding: "4px 0", textAlign: "right" }}>Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topCountryRows.map((row) => (
                      <tr key={row.code} style={{ borderBottom: "1px solid #f0ece3" }}>
                        <td style={{ padding: "4px 0", fontWeight: row.code === targetCountry ? 700 : 400 }}>
                          {row.code}{row.code === targetCountry ? " (Target)" : ""}
                        </td>
                        <td style={{ padding: "4px 0", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {Math.round(row.listeners).toLocaleString()}
                        </td>
                        <td style={{ padding: "4px 0", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {row.share !== null ? `${row.share.toFixed(2)}%` : "Unavailable"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {cityRows.length > 0 && (
              <div style={{ border: "1px solid var(--rule, #d8d2c7)", padding: "12px", background: "#ffffff" }}>
                <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "8px" }}>Top Cities (Spotify Listeners)</div>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--rule, #d8d2c7)", textAlign: "left" }}>
                      <th style={{ padding: "4px 0" }}>City</th>
                      <th style={{ padding: "4px 0", textAlign: "right" }}>Listeners</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cityRows.map((row) => (
                      <tr key={row.city} style={{ borderBottom: "1px solid #f0ece3" }}>
                        <td style={{ padding: "4px 0", fontWeight: row.code === targetCountry ? 700 : 400 }}>
                          {row.city}{row.code === targetCountry ? " (Target)" : ""}
                        </td>
                        <td style={{ padding: "4px 0", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {Math.round(row.listeners).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {topYtCountryRows.length > 0 && (
              <div style={{ border: "1px solid var(--rule, #d8d2c7)", padding: "12px", background: "#ffffff" }}>
                <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "8px" }}>Top Countries (YouTube Views)</div>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--rule, #d8d2c7)", textAlign: "left" }}>
                      <th style={{ padding: "4px 0" }}>Country</th>
                      <th style={{ padding: "4px 0", textAlign: "right" }}>Views</th>
                      <th style={{ padding: "4px 0", textAlign: "right" }}>Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topYtCountryRows.map((row) => (
                      <tr key={row.code} style={{ borderBottom: "1px solid #f0ece3" }}>
                        <td style={{ padding: "4px 0", fontWeight: row.code === targetCountry ? 700 : 400 }}>
                          {row.code}{row.code === targetCountry ? " (Target)" : ""}
                        </td>
                        <td style={{ padding: "4px 0", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {Math.round(row.views).toLocaleString()}
                        </td>
                        <td style={{ padding: "4px 0", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {row.share !== null ? `${row.share.toFixed(2)}%` : "Unavailable"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <p className="muted text-sm">
            Geographic listener distribution is unavailable. Connect Soundcharts or Chartmetric to retrieve country and city listener breakdowns.
          </p>
        )}
        <p className="muted" style={{ fontSize: "11px", marginTop: "6px" }}>
          Coverage note: Commercial streaming providers report top markets only. An absent country or city is unknown, not zero.
        </p>
      </section>

      {/* 4. SOCIAL & SCROBBLE METRICS */}
      <section aria-label="Social and platform metrics">
        <h4 style={{ margin: "0 0 8px", fontSize: "14px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>
          Social & Platform Metrics (Separated by Source)
        </h4>
        <div style={{ display: "grid", gap: "10px", gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))" }}>
          <MetricCard label="YouTube Subscribers" entry={ytSubs} unavailableNote="Requires YouTube API or Soundcharts" />
          <MetricCard label="YouTube Total Views" entry={ytViews} unavailableNote="Requires YouTube API or Soundcharts" />
          <MetricCard label="TikTok Followers" entry={tiktokFollowers} unavailableNote="Requires Soundcharts or Chartmetric" />
          <MetricCard label="Instagram Followers" entry={igFollowers} unavailableNote="Requires Soundcharts or Chartmetric" />
          <MetricCard label="Last.fm Listeners" entry={lastfmListeners} unavailableNote="Requires LASTFM_API_KEY" />
          <MetricCard label="Last.fm Scrobbles" entry={lastfmScrobbles} unavailableNote="Requires LASTFM_API_KEY" />
          {lbListeners && <MetricCard label="ListenBrainz Users" entry={lbListeners} />}
        </div>
      </section>

      {/* 5. AUDIENCE INTELLIGENCE & DEMOGRAPHICS */}
      <section aria-label="Audience intelligence">
        <h4 style={{ margin: "0 0 8px", fontSize: "14px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>
          Audience Intelligence & Demographics
        </h4>
        <div style={{ display: "grid", gap: "12px", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
          <div style={{ border: "1px solid var(--rule, #d8d2c7)", padding: "12px", background: "#ffffff" }}>
            <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "6px" }}>Age & Gender Distribution</div>
            {ageRows.length > 0 || genderRows.length > 0 ? (
              <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "13px" }}>
                {ageRows.map(([k, item]) => (
                  <li key={k}>
                    {"geographic_scope" in item ? item.geographic_scope : k}: <strong>{(item.value as number).toFixed(1)}%</strong> ({item.source.platform})
                  </li>
                ))}
                {genderRows.map(([k, item]) => (
                  <li key={k}>
                    {"geographic_scope" in item ? item.geographic_scope : k}: <strong>{(item.value as number).toFixed(1)}%</strong> ({item.source.platform})
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted text-sm" style={{ margin: 0 }}>
                Age and gender demographics are unavailable for this artist under the active provider plan. CROWDOS never fabricates demographic distributions.
              </p>
            )}
          </div>
          <div style={{ border: "1px solid var(--rule, #d8d2c7)", padding: "12px", background: "#ffffff" }}>
            <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "6px" }}>Similar Artists</div>
            {profile.similar_artists.length > 0 ? (
              <p className="text-sm" style={{ margin: 0 }}>{profile.similar_artists.join(", ")}</p>
            ) : (
              <p className="muted text-sm" style={{ margin: 0 }}>No similar-artist relationships collected yet.</p>
            )}
            {profile.tags.length > 0 && (
              <p className="muted text-sm" style={{ marginTop: "8px", marginBottom: 0 }}>
                <strong>Platform tags:</strong> {profile.tags.slice(0, 12).join(", ")}
              </p>
            )}
          </div>
        </div>

        {attendanceRows.length > 0 && (
          <div style={{ marginTop: "10px", border: "1px solid var(--accent, #1e4d43)", background: "#eef5f2", padding: "10px 12px" }}>
            <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "6px" }}>Reported Concert & Festival Attendance (Web Research)</div>
            <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "13px" }}>
              {attendanceRows.map(([k, item]) => (
                <li key={k}>
                  <strong>{Math.round(item.value as number).toLocaleString()} {item.unit}</strong>{" "}
                  ({"geographic_scope" in item ? item.geographic_scope.replace("concert_attendance:", "") : k}) · {sourceLink(item)}
                  {"evidence_excerpt" in item && item.evidence_excerpt && (
                    <div className="muted" style={{ fontSize: "12px" }}>&ldquo;{item.evidence_excerpt}&rdquo;</div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {webNotes.length > 0 && (
          <details style={{ marginTop: "10px" }} open>
            <summary style={{ cursor: "pointer", fontSize: "13px", fontWeight: 600 }}>
              Web Research Notes ({webNotes.length})
            </summary>
            <ul style={{ marginTop: "6px", paddingLeft: "20px", fontSize: "13px" }}>
              {webNotes.map((claim, idx) => (
                <li key={idx}>
                  {claim.value}{" "}
                  {claim.source.url?.startsWith("https://")
                    ? <a href={claim.source.url} target="_blank" rel="noreferrer" className="underline">({claim.source.platform})</a>
                    : `(${claim.source.platform})`}
                </li>
              ))}
            </ul>
          </details>
        )}

        {profile.appearances.length > 0 && (
          <details style={{ marginTop: "10px" }}>
            <summary style={{ cursor: "pointer", fontSize: "13px", fontWeight: 600 }}>
              Festival & Live Appearances ({profile.appearances.length})
            </summary>
            <ul style={{ marginTop: "6px", paddingLeft: "20px", fontSize: "13px" }}>
              {profile.appearances.map((event) => (
                <li key={`${event.source.url}-${event.name}-${event.event_date}`}>
                  {event.name} · {event.event_date ?? "Date unavailable"} · {event.venue ?? event.country} · {event.status}
                </li>
              ))}
            </ul>
          </details>
        )}

        {releases.length > 0 && (
          <details style={{ marginTop: "8px" }}>
            <summary style={{ cursor: "pointer", fontSize: "13px", fontWeight: 600 }}>
              Releases & Catalog Credits ({releases.length})
            </summary>
            <ul style={{ marginTop: "6px", paddingLeft: "20px", fontSize: "13px" }}>
              {releases.map((claim, index) => (
                <li key={index}>
                  <strong>{claim.value}</strong> · {claim.evidence}{" "}
                  {claim.source.url?.startsWith("https://")
                    ? <a href={claim.source.url} target="_blank" rel="noreferrer" className="underline">{claim.source.platform}</a>
                    : claim.source.platform}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {/* 6. DATA QUALITY & PROVENANCE */}
      <section aria-label="Data quality and provenance" style={{ border: "1px solid var(--rule, #d8d2c7)", padding: "12px", background: "#f7f4ec" }}>
        <h4 style={{ margin: "0 0 8px", fontSize: "13px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>
          Data Quality & Provenance
        </h4>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "16px", fontSize: "12.5px" }}>
          <span>
            <strong>Providers used:</strong>{" "}
            {result.providers_used && result.providers_used.length > 0
              ? result.providers_used.join(", ")
              : profile.sources.map((s) => s.platform).join(", ") || "None"}
          </span>
          <span>
            <strong>Freshness:</strong> {result.stale ? "Stale cache fallback" : result.cached ? "Cached" : "Fresh live snapshot"}
          </span>
          {result.collected_at && (
            <span>
              <strong>Collected:</strong> <time dateTime={result.collected_at}>{new Date(result.collected_at).toLocaleString()}</time>
            </span>
          )}
        </div>
        {providerErrors.length > 0 && (
          <p style={{ marginTop: "6px", fontSize: "12px", color: "#9b2c1d" }}>
            <strong>Partial provider notices:</strong> {providerErrors.map(([p, msg]) => `${p} (${msg})`).join(" · ")}
          </p>
        )}
        {conflicts.length > 0 && (
          <p style={{ marginTop: "6px", fontSize: "12px", color: "#9b2c1d" }}>
            <strong>Metric conflicts detected:</strong> {conflicts.map(([k, keys]) => `${k}: ${keys.join(", ")}`).join(" | ")}
          </p>
        )}
        {missingList.length > 0 && (
          <details style={{ marginTop: "6px", fontSize: "12px" }}>
            <summary style={{ cursor: "pointer" }}>Missing fields ({missingList.length})</summary>
            <p className="muted" style={{ marginTop: "4px" }}>{missingList.map((m) => m.replaceAll("_", " ")).join(", ")}</p>
          </details>
        )}
        {profile.sources.length > 0 && (
          <ul style={{ marginTop: "8px", padding: 0, listStyle: "none", display: "flex", flexWrap: "wrap", gap: "12px", fontSize: "12px" }} aria-label="Profile sources">
            {profile.sources.map((source) => (
              <li key={`${source.platform}-${source.url}-${source.label}`}>
                {source.url ? (
                  <a className="underline" href={source.url} target="_blank" rel="noreferrer">
                    {source.platform} · {source.label}
                  </a>
                ) : source.label ?? source.platform}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

type SavedArtistItem = {
  id: string;
  name: string;
  country: string | null;
  target_country: string;
  profile_status: string;
  genres: string[];
  collected_at: string | null;
};

const ARTIST_STORAGE_KEY = "crowdos.artistResearch.v1";

function loadSavedSelection(): { artistId: string; country: string } | null {
  try {
    const raw = window.localStorage.getItem(ARTIST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.artistId === "string" && typeof parsed?.country === "string") {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function ArtistResearch({ onForecastArtist }: { onForecastArtist: (artist: ForecastArtist) => void }) {
  const savedSel = loadSavedSelection();
  const [providerStatus, setProviderStatus] = useState<ProviderStatusResponse | null>(null);
  const [savedArtists, setSavedArtists] = useState<SavedArtistItem[]>([]);
  const [results, setResults] = useState<ArtistSearch | null>(null);
  const [country, setCountry] = useState(savedSel?.country || "RO");
  const [profile, setProfile] = useState<ResearchResult | null>(null);
  const [history, setHistory] = useState<MetricHistoryPoint[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [showAllMatches, setShowAllMatches] = useState(false);

  useEffect(() => {
    request<ProviderStatusResponse>("/api/providers/status")
      .then(setProviderStatus)
      .catch(() => setProviderStatus(null));
    request<SavedArtistItem[]>("/api/artists/saved")
      .then(setSavedArtists)
      .catch(() => setSavedArtists([]));
    if (savedSel?.artistId) {
      request<ResearchResult>(
        `/api/artists/profile/${encodeURIComponent(savedSel.artistId)}?country=${encodeURIComponent(savedSel.country || "RO")}`,
      )
        .then((res) => {
          setProfile(res);
          return request<MetricHistoryPoint[]>(`/api/artists/history/${encodeURIComponent(res.profile.id)}`)
            .then(setHistory)
            .catch(() => setHistory([]));
        })
        .catch(() => {
          // cached profile expired or absent; leave empty cleanly
        });
    }
  }, []);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setCountry(String(form.get("country")).toUpperCase());
    const name = String(form.get("name")).trim();
    setBusy("Searching across active music providers...");
    setResults(null);
    setProfile(null);
    setHistory([]);
    setShowAllMatches(false);
    setError("");
    try {
      setResults(await request<ArtistSearch>(`/api/artists/search?name=${encodeURIComponent(name)}`));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Search failed.");
    } finally {
      setBusy("");
    }
  }

  async function research(id: string, refresh = false) {
    setBusy(refresh ? "Refreshing artist intelligence..." : "Collecting multi-provider artist intelligence...");
    setError("");
    if (!refresh) {
      setProfile(null);
      setHistory([]);
    }
    try {
      const res = await request<ResearchResult>(`/api/artists/${refresh ? "refresh" : "research"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ artist_id: id, country }),
      });
      setProfile(res);
      try {
        window.localStorage.setItem(
          ARTIST_STORAGE_KEY,
          JSON.stringify({ artistId: res.profile.id, country }),
        );
      } catch {
        // ignore storage errors
      }
      request<MetricHistoryPoint[]>(`/api/artists/history/${encodeURIComponent(res.profile.id)}`)
        .then(setHistory)
        .catch(() => setHistory([]));
      request<SavedArtistItem[]>("/api/artists/saved").then(setSavedArtists).catch(() => {});
      // Refresh provider health strip after a live call
      request<ProviderStatusResponse>("/api/providers/status").then(setProviderStatus).catch(() => {});
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Research failed.");
    } finally {
      setBusy("");
    }
  }

  function option(candidate: ArtistCandidate) {
    const context = [candidate.country, candidate.kind, candidate.disambiguation]
      .filter(Boolean)
      .join(" · ");
    return (
      <li className="artist-card" key={candidate.id}>
        <div className="artist-avatar" aria-hidden="true">
          {candidate.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase()}
        </div>
        <div>
          <p className="font-medium">
            {candidate.name} · <span style={{ fontSize: "12px" }}>{candidate.source.platform}</span>
          </p>
          <p className="text-sm text-slate-600">{context || candidate.id}</p>
        </div>
        <button type="button" className={action} disabled={!!busy} onClick={() => research(candidate.id)}>
          Research
        </button>
      </li>
    );
  }

  return (
    <section className="research-sheet" aria-labelledby="artist-title">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: "10px" }}>
        <h2 className="text-xl font-semibold" id="artist-title">Artist intelligence</h2>
        {providerStatus && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", fontSize: "11.5px" }} aria-label="Music intelligence providers">
            {providerStatus.providers.map((p) => {
              const color = !p.configured ? "#767166" : p.circuit_state === "open" ? "#9b2c1d" : "#1e4d43";
              const label = !p.configured ? "unconfigured" : p.circuit_state === "open" ? "degraded" : "active";
              return (
                <span
                  key={p.provider}
                  title={p.last_error || (p.configured ? `Role: ${p.role}` : `Set ${p.required_env.join(", ")} in backend env`)}
                  style={{
                    border: `1px solid ${color}`,
                    color,
                    padding: "2px 7px",
                    fontWeight: 600,
                    background: p.active ? "#eef5f2" : "transparent",
                  }}
                >
                  {p.provider}: {label}
                </span>
              );
            })}
          </div>
        )}
      </div>

      <form className="mt-3" onSubmit={search}>
        <fieldset disabled={!!busy} className="flex flex-wrap items-end gap-3">
          <label className="flex-1 text-sm font-medium">
            Artist name
            <input name="name" className={input} placeholder="Search an artist or band (e.g. BTS, Travis Scott, Fred again..)" required maxLength={120} />
          </label>
          <label className="w-28 text-sm font-medium">
            Festival country
            <input name="country" className={input} required pattern="[A-Za-z]{2}" maxLength={2} defaultValue={country} />
          </label>
          <button type="submit" className={action}>Search artists</button>
        </fieldset>
      </form>

      {savedArtists.length > 0 && (
        <div style={{ marginTop: "10px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", fontSize: "12px" }}>
          <span className="muted" style={{ fontWeight: 600 }}>Saved artists:</span>
          {savedArtists.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={!!busy}
              onClick={() => {
                setCountry(item.target_country || country);
                research(item.id, false);
              }}
              style={{
                border: profile?.profile.id === item.id ? "1.5px solid var(--accent, #1e4d43)" : "1px solid var(--rule, #d8d2c7)",
                background: profile?.profile.id === item.id ? "#eef5f2" : "#ffffff",
                padding: "3px 8px",
                cursor: "pointer",
                fontWeight: profile?.profile.id === item.id ? 700 : 500,
              }}
            >
              {item.name} ({item.target_country})
            </button>
          ))}
        </div>
      )}

      {busy && <p className="mt-2 text-sm" role="status">{busy}</p>}
      {error && <p className="mt-2 text-sm text-red-700" role="alert">{error}</p>}
      {results?.notices.map((note) => <p key={note} className="mt-2 text-sm text-slate-600">{note}</p>)}

      {results && (results.candidates.length > 0 ? (
        <>
          <ul className="mt-3 grid gap-3 md:grid-cols-3">
            {(showAllMatches ? results.candidates : results.candidates.slice(0, 3)).map(option)}
          </ul>
          {results.candidates.length > 3 && (
            <button
              type="button"
              style={{
                marginTop: "10px",
                background: "transparent",
                border: "1px solid var(--rule-strong, #2a2926)",
                padding: "4px 10px",
                fontSize: "12.5px",
                fontWeight: 600,
                cursor: "pointer",
              }}
              onClick={() => setShowAllMatches((v) => !v)}
            >
              {showAllMatches ? "Show fewer matches" : `Show all ${results.candidates.length} matches`}
            </button>
          )}
        </>
      ) : (
        <p className="mt-2 text-sm">No matching artists found across active providers.</p>
      ))}

      {profile && (
        <>
          <Profile result={profile} history={history} />
          {profile.notices.map((note) => <p key={note} className="mt-2 text-sm text-slate-600">{note}</p>)}
          <div className="mt-3 flex items-center gap-3 flex-wrap">
            <button type="button" className={action} disabled={!!busy} onClick={() => research(profile.profile.id, true)}>
              Refresh profile
            </button>
            <a
              href="#ticket-forecast"
              className="text-sm font-medium underline"
              onClick={() => onForecastArtist({
                id: profile.profile.id,
                name: profile.profile.name,
                context: profile.profile.disambiguation ?? profile.profile.country,
                status: profile.profile.profile_status,
              })}
            >
              Add to forecast options
            </a>
          </div>
        </>
      )}
    </section>
  );
}

export function ImportHistory({ onImported }: { onImported?: () => void } = {}) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("history");
    if (!(file instanceof File) || !file.size) return;
    if (file.size > 256 * 1024) {
      setStatus("The CSV must be 256 KiB or smaller.");
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      const result = await request<{ imported: number }>("/api/historical-events/import", {
        method: "POST", headers: { "Content-Type": "text/csv" }, body: file,
      });
      setStatus(`Imported ${result.imported} event${result.imported === 1 ? "" : "s"}.`);
      onImported?.();
    } catch (problem) {
      setStatus(problem instanceof Error ? problem.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="research-sheet" aria-labelledby="history-title">
      <h2 id="history-title" className="text-xl font-semibold">Historical festival data</h2>
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium">
          Organizer CSV
          <input className="ml-2" type="file" name="history" accept=".csv,text/csv" required disabled={busy} />
        </label>
        <button type="submit" className={action} disabled={busy}>{busy ? "Importing..." : "Import CSV"}</button>
      </form>
      {status && <p role="status" className="mt-2 text-sm">{status}</p>}
    </section>
  );
}
