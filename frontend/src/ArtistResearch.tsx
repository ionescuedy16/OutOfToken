import { useState } from "react";
import type { ForecastArtist } from "./forecastContracts";
import type { FormEvent } from "react";
import type { ArtistCandidate, ArtistProfile, ArtistSearch, DataObservation, ResearchResult } from "./contracts";

const action = "rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50";
const input = "mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5";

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

function Profile({ profile }: { profile: ArtistProfile }) {
  const records = Object.entries(profile.metrics);
  const missing = records.filter(([, item]) => item.value === null);
  const [unavailableImage, setUnavailableImage] = useState<string | null>(null);
  return (
    <div className="mt-4 border-t border-slate-200 pt-4">
      {profile.image && profile.image.url !== unavailableImage && <figure className="artist-photo">
        <img src={profile.image.url} alt={profile.name} referrerPolicy="no-referrer" loading="lazy"
          onError={() => setUnavailableImage(profile.image?.url ?? null)} />
        <figcaption className="muted">{profile.image.credit} · {profile.image.rights}</figcaption>
      </figure>}
      <h3 className="text-lg font-semibold">{profile.name} · Identity {profile.profile_status}</h3>
      <p className="text-sm text-slate-700">
        {profile.id} · Artist country {profile.country ?? "unavailable"} · Target {profile.target_country}
      </p>
      {profile.genres.length > 0 && <p className="mt-2 text-sm">Genres · {profile.genres.join(", ")}</p>}
      {profile.subgenres.length > 0 && <p className="text-sm">Subgenres · {profile.subgenres.join(", ")}</p>}
      {profile.tags.length > 0 && <p className="text-sm">Platform tags · {profile.tags.join(", ")}</p>}
      {profile.similar_artists.length > 0 && (
        <p className="text-sm">Similar artists · {profile.similar_artists.join(", ")}</p>
      )}
      {profile.appearances.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-sm" aria-label="Appearances">
          {profile.appearances.map((event) => (
            <li key={`${event.source.url}-${event.name}-${event.event_date}`}>
              {event.name} · {event.event_date ?? "Date unavailable"} · {event.venue ?? event.country} · {event.status}
              {event.evidence_excerpt && <blockquote className="text-slate-600">{event.evidence_excerpt}</blockquote>}
            </li>
          ))}
        </ul>
      )}
      {!profile.appearances.length && <p className="muted text-sm">Historical appearances unavailable.</p>}
      <dl className="mt-3 grid gap-2 sm:grid-cols-2">
        {records.filter(([, item]) => item.value !== null).map(([key, item]) => (
          <div className="rounded border border-slate-200 p-3 text-sm" key={key}>
            <dt className="font-medium">{("metric" in item ? item.metric : key).replaceAll("_", " ")}</dt>
            <dd>{item.value === null ? "Unavailable" : `${item.value.toLocaleString()} ${item.unit}`} · {item.status}</dd>
            {"geographic_scope" in item && item.value !== null && (
              <dd className="mt-1 text-slate-700">
                {item.geographic_scope}{item.period && ` · ${item.period}`}
              </dd>
            )}
            {item.value !== null && (
              <dd className="mt-1 text-slate-700">
                {sourceLink(item)} · <time dateTime={item.timestamp}>{item.timestamp.slice(0, 10)}</time>
              </dd>
            )}
            {"evidence_excerpt" in item && item.evidence_excerpt && (
              <dd className="mt-1">
                <details>
                  <summary className="cursor-pointer">Evidence</summary>
                  <blockquote className="mt-1">{item.evidence_excerpt}</blockquote>
                  <p className="mt-1 text-slate-600">{item.confidence_explanation}</p>
                </details>
              </dd>
            )}
          </div>
        ))}
      </dl>
      {missing.length > 0 && <p className="muted text-sm">
        Unavailable · {missing.map(([key, item]) => ("metric" in item ? item.metric : key).replaceAll("_", " ")).join(", ")}
      </p>}
      {profile.sources.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-x-4 text-sm" aria-label="Profile sources">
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
    </div>
  );
}

export function ArtistResearch({ onForecastArtist }: { onForecastArtist: (artist: ForecastArtist) => void }) {
  const [results, setResults] = useState<ArtistSearch | null>(null);
  const [country, setCountry] = useState("RO");
  const [profile, setProfile] = useState<ResearchResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setCountry(String(form.get("country")).toUpperCase());
    const name = String(form.get("name")).trim();
    setBusy("Searching for artists…");
    setResults(null);
    setProfile(null);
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
    setBusy(refresh ? "Refreshing profile…" : "Researching artist…");
    setError("");
    if (!refresh) setProfile(null);
    try {
      setProfile(await request<ResearchResult>(`/api/artists/${refresh ? "refresh" : "research"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ artist_id: id, country }),
      }));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Research failed.");
    } finally {
      setBusy("");
    }
  }

  function option(candidate: ArtistCandidate) {
    const context = [candidate.country, candidate.kind, candidate.disambiguation].filter(Boolean).join(" · ");
    return (
      <li className="artist-card" key={candidate.id}>
        <div className="artist-avatar" aria-hidden="true">{candidate.name.split(/\s+/).slice(0,2).map(word=>word[0]).join("").toUpperCase()}</div>
        <div>
          <p className="font-medium">{candidate.name} · {candidate.status}</p>
          <p className="text-sm text-slate-600">{[context, candidate.id].filter(Boolean).join(" · ")}</p>
        </div>
        <button type="button" className={action} disabled={!!busy} onClick={() => research(candidate.id)}>
          Research
        </button>
      </li>
    );
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="artist-title">
      <h2 className="text-xl font-semibold" id="artist-title">Artist intelligence</h2>
      <form className="mt-3" onSubmit={search}>
        <fieldset disabled={!!busy} className="flex flex-wrap items-end gap-3">
          <label className="flex-1 text-sm font-medium">
            Artist name
            <input name="name" className={input} placeholder="Try Neon Tide for the demo" required maxLength={120} />
          </label>
          <label className="w-28 text-sm font-medium">
            Festival country
            <input name="country" className={input} required pattern="[A-Za-z]{2}" maxLength={2} defaultValue="RO" />
          </label>
          <button type="submit" className={action}>Search artists</button>
        </fieldset>
      </form>
      {busy && <p className="mt-2 text-sm" role="status">{busy}</p>}
      {error && <p className="mt-2 text-sm text-red-700" role="alert">{error}</p>}
      {results?.notices.map((note) => <p key={note} className="mt-2 text-sm text-slate-600">{note}</p>)}
      {results && (results.candidates.length > 0 ? (
        <ul className="mt-3 grid gap-3 md:grid-cols-3">{results.candidates.map(option)}</ul>
      ) : <p className="mt-2 text-sm">No matching artists found.</p>)}
      {profile && (
        <>
          <Profile profile={profile.profile} />
          {profile.notices.map((note) => <p key={note} className="mt-2 text-sm text-slate-600">{note}</p>)}
          <div className="mt-3 flex items-center gap-3">
            <button type="button" className={action} disabled={!!busy} onClick={() => research(profile.profile.id, true)}>
              Refresh profile
            </button>
            <a href="#ticket-forecast" className="text-sm font-medium underline" onClick={() => onForecastArtist({
              id: profile.profile.id,
              name: profile.profile.name,
              context: profile.profile.disambiguation ?? profile.profile.country,
              status: profile.profile.profile_status,
            })}>Add to forecast options</a>
            {profile.cached && <span className="text-sm text-slate-600">Cached profile</span>}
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
    <section className="rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="history-title">
      <h2 id="history-title" className="text-xl font-semibold">Historical festival data</h2>
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium">
          Organizer CSV
          <input className="ml-2" type="file" name="history" accept=".csv,text/csv" required disabled={busy} />
        </label>
        <button type="submit" className={action} disabled={busy}>{busy ? "Importing…" : "Import CSV"}</button>
      </form>
      {status && <p role="status" className="mt-2 text-sm">{status}</p>}
    </section>
  );
}
