from __future__ import annotations

import json
import sqlite3
import time
from contextlib import closing, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any


class ResearchStore:
    def __init__(self, path: Path):
        self.path = path

    @contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=5)) as conn, conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS research_records (
                    namespace TEXT NOT NULL, key TEXT NOT NULL,
                    payload TEXT NOT NULL, expires REAL,
                    PRIMARY KEY (namespace, key)
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS artists (
                    internal_id TEXT PRIMARY KEY,
                    canonical_name TEXT NOT NULL,
                    aliases_json TEXT NOT NULL DEFAULT '[]',
                    country TEXT,
                    genres_json TEXT NOT NULL DEFAULT '[]',
                    biography TEXT,
                    official_website TEXT,
                    image_url TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS artist_provider_ids (
                    internal_id TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    external_id TEXT NOT NULL,
                    confidence REAL NOT NULL DEFAULT 1.0,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (provider, external_id)
                )
            """)
            conn.execute("""
                CREATE INDEX IF NOT EXISTS idx_artist_provider_internal
                ON artist_provider_ids (internal_id)
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS artist_metrics (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    artist_id TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    metric_name TEXT NOT NULL,
                    raw_metric_name TEXT,
                    metric_value REAL NOT NULL,
                    metric_unit TEXT NOT NULL,
                    geographic_scope TEXT NOT NULL,
                    geographic_identifier TEXT,
                    collected_at TEXT NOT NULL,
                    source_published_at TEXT,
                    source_url TEXT,
                    confidence REAL,
                    data_type TEXT NOT NULL,
                    metadata_json TEXT NOT NULL DEFAULT '{}'
                )
            """)
            conn.execute("""
                CREATE INDEX IF NOT EXISTS idx_artist_metrics_lookup
                ON artist_metrics (artist_id, metric_name, collected_at)
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS enrichment_jobs (
                    job_id TEXT PRIMARY KEY,
                    artist_id TEXT NOT NULL,
                    country TEXT NOT NULL,
                    state TEXT NOT NULL,
                    progress_detail TEXT,
                    providers_attempted_json TEXT NOT NULL DEFAULT '[]',
                    providers_succeeded_json TEXT NOT NULL DEFAULT '[]',
                    errors_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)
            yield conn

    # --- Key-value TTL cache (existing contract) ------------------------

    def get(self, namespace: str, key: str):
        with self.connect() as conn:
            row = conn.execute(
                "SELECT payload FROM research_records WHERE namespace=? AND key=? "
                "AND (expires IS NULL OR expires>?)", (namespace, key, time.time()),
            ).fetchone()
        return json.loads(row[0]) if row else None

    def get_stale(self, namespace: str, key: str):
        """Return cached payload even if TTL expired, for outage fallback."""
        with self.connect() as conn:
            row = conn.execute(
                "SELECT payload, expires FROM research_records WHERE namespace=? AND key=?",
                (namespace, key),
            ).fetchone()
        if not row:
            return None, False
        expired = row[1] is not None and row[1] <= time.time()
        return json.loads(row[0]), expired

    def put(self, namespace: str, key: str, value, ttl: int | None = None):
        self.put_many(namespace, {key: value}, ttl)

    def put_many(self, namespace: str, entries: dict, ttl: int | None = None):
        expires = time.time() + ttl if ttl is not None else None
        with self.connect() as conn:
            conn.execute("DELETE FROM research_records WHERE expires <= ?", (time.time(),))
            conn.executemany(
                "INSERT OR REPLACE INTO research_records VALUES (?, ?, ?, ?)",
                [(namespace, key, json.dumps(value, ensure_ascii=False), expires)
                 for key, value in entries.items()],
            )

    def list(self, namespace: str, limit: int = 100):
        return [payload for _, payload in self.items(namespace, limit)]

    def items(self, namespace: str, limit: int = 100):
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT key, payload FROM research_records WHERE namespace=? "
                "AND (expires IS NULL OR expires>?) ORDER BY key LIMIT ?",
                (namespace, time.time(), limit),
            ).fetchall()
        return [(key, json.loads(payload)) for key, payload in rows]

    # --- Normalized artist intelligence tables --------------------------

    def resolve_internal_id(self, provider: str, external_id: str) -> str | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT internal_id FROM artist_provider_ids WHERE provider=? AND external_id=?",
                (provider, external_id),
            ).fetchone()
        return row[0] if row else None

    def get_provider_ids(self, internal_id: str) -> dict[str, str]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT provider, external_id FROM artist_provider_ids WHERE internal_id=?",
                (internal_id,),
            ).fetchall()
        return {provider: external_id for provider, external_id in rows}

    def upsert_artist(
        self,
        internal_id: str,
        canonical_name: str,
        *,
        aliases: list[str] | None = None,
        country: str | None = None,
        genres: list[str] | None = None,
        biography: str | None = None,
        official_website: str | None = None,
        image_url: str | None = None,
        external_provider_ids: dict[str, str] | None = None,
    ) -> str:
        now = datetime.now(UTC).isoformat()
        with self.connect() as conn:
            existing = conn.execute(
                "SELECT internal_id, aliases_json, country, genres_json, biography, official_website, image_url "
                "FROM artists WHERE internal_id=?",
                (internal_id,),
            ).fetchone()
            if existing:
                old_aliases = json.loads(existing[1] or "[]")
                old_genres = json.loads(existing[3] or "[]")
                merged_aliases = list(dict.fromkeys([*old_aliases, *(aliases or [])]))[:40]
                merged_genres = list(dict.fromkeys([*old_genres, *(genres or [])]))[:40]
                conn.execute(
                    "UPDATE artists SET canonical_name=?, aliases_json=?, country=?, genres_json=?, "
                    "biography=?, official_website=?, image_url=?, updated_at=? WHERE internal_id=?",
                    (
                        canonical_name,
                        json.dumps(merged_aliases, ensure_ascii=False),
                        country or existing[2],
                        json.dumps(merged_genres, ensure_ascii=False),
                        biography or existing[4],
                        official_website or existing[5],
                        image_url or existing[6],
                        now,
                        internal_id,
                    ),
                )
            else:
                conn.execute(
                    "INSERT INTO artists (internal_id, canonical_name, aliases_json, country, genres_json, "
                    "biography, official_website, image_url, created_at, updated_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        internal_id,
                        canonical_name,
                        json.dumps(list(dict.fromkeys(aliases or []))[:40], ensure_ascii=False),
                        country,
                        json.dumps(list(dict.fromkeys(genres or []))[:40], ensure_ascii=False),
                        biography,
                        official_website,
                        image_url,
                        now,
                        now,
                    ),
                )
            for provider, ext_id in (external_provider_ids or {}).items():
                if provider and ext_id:
                    conn.execute(
                        "INSERT OR REPLACE INTO artist_provider_ids "
                        "(internal_id, provider, external_id, confidence, updated_at) VALUES (?, ?, ?, ?, ?)",
                        (internal_id, provider, str(ext_id), 1.0, now),
                    )
        return internal_id

    def record_metrics(self, artist_id: str, records: list[dict[str, Any]]) -> int:
        """Append time-series metric snapshots without overwriting historical points."""
        if not records:
            return 0
        inserted = 0
        with self.connect() as conn:
            for item in records:
                value = item.get("metric_value")
                if value is None:
                    continue
                collected_at = str(item.get("collected_at") or datetime.now(UTC).isoformat())
                day_prefix = collected_at[:10]
                provider = str(item.get("provider") or "unknown")
                metric_name = str(item.get("metric_name") or "")
                geo_scope = str(item.get("geographic_scope") or "WORLD")
                if not metric_name:
                    continue
                # Avoid duplicate rows for the exact same day, provider, metric, scope, and value
                dup = conn.execute(
                    "SELECT 1 FROM artist_metrics WHERE artist_id=? AND provider=? AND metric_name=? "
                    "AND geographic_scope=? AND substr(collected_at, 1, 10)=? AND metric_value=? LIMIT 1",
                    (artist_id, provider, metric_name, geo_scope, day_prefix, float(value)),
                ).fetchone()
                if dup:
                    continue
                conn.execute(
                    "INSERT INTO artist_metrics ("
                    "artist_id, provider, metric_name, raw_metric_name, metric_value, metric_unit, "
                    "geographic_scope, geographic_identifier, collected_at, source_published_at, "
                    "source_url, confidence, data_type, metadata_json"
                    ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        artist_id,
                        provider,
                        metric_name,
                        item.get("raw_metric_name"),
                        float(value),
                        str(item.get("metric_unit") or "count"),
                        geo_scope,
                        item.get("geographic_identifier"),
                        collected_at,
                        item.get("source_published_at"),
                        item.get("source_url"),
                        item.get("confidence"),
                        str(item.get("data_type") or "reported"),
                        json.dumps(item.get("metadata") or {}, ensure_ascii=False),
                    ),
                )
                inserted += 1
        return inserted

    def get_metric_history(
        self,
        artist_id: str,
        *,
        metric_name: str | None = None,
        limit: int = 120,
    ) -> list[dict[str, Any]]:
        query = (
            "SELECT artist_id, provider, metric_name, raw_metric_name, metric_value, metric_unit, "
            "geographic_scope, geographic_identifier, collected_at, source_published_at, source_url, "
            "confidence, data_type, metadata_json FROM artist_metrics WHERE artist_id=?"
        )
        params: list[Any] = [artist_id]
        if metric_name:
            query += " AND metric_name=?"
            params.append(metric_name)
        query += " ORDER BY collected_at ASC LIMIT ?"
        params.append(limit)
        with self.connect() as conn:
            rows = conn.execute(query, params).fetchall()
        return [
            {
                "artist_id": r[0],
                "provider": r[1],
                "metric_name": r[2],
                "raw_metric_name": r[3],
                "metric_value": r[4],
                "metric_unit": r[5],
                "geographic_scope": r[6],
                "geographic_identifier": r[7],
                "collected_at": r[8],
                "source_published_at": r[9],
                "source_url": r[10],
                "confidence": r[11],
                "data_type": r[12],
                "metadata": json.loads(r[13] or "{}"),
            }
            for r in rows
        ]

    # --- Background enrichment job tracking -----------------------------

    def save_job(
        self,
        job_id: str,
        artist_id: str,
        country: str,
        state: str,
        *,
        progress_detail: str | None = None,
        providers_attempted: list[str] | None = None,
        providers_succeeded: list[str] | None = None,
        errors: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        now = datetime.now(UTC).isoformat()
        with self.connect() as conn:
            existing = conn.execute(
                "SELECT created_at FROM enrichment_jobs WHERE job_id=?", (job_id,)
            ).fetchone()
            created_at = existing[0] if existing else now
            conn.execute(
                "INSERT OR REPLACE INTO enrichment_jobs ("
                "job_id, artist_id, country, state, progress_detail, "
                "providers_attempted_json, providers_succeeded_json, errors_json, created_at, updated_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    job_id,
                    artist_id,
                    country,
                    state,
                    progress_detail,
                    json.dumps(providers_attempted or [], ensure_ascii=False),
                    json.dumps(providers_succeeded or [], ensure_ascii=False),
                    json.dumps(errors or {}, ensure_ascii=False),
                    created_at,
                    now,
                ),
            )
        return self.get_job(job_id)

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT job_id, artist_id, country, state, progress_detail, "
                "providers_attempted_json, providers_succeeded_json, errors_json, created_at, updated_at "
                "FROM enrichment_jobs WHERE job_id=?",
                (job_id,),
            ).fetchone()
        if not row:
            return None
        return {
            "job_id": row[0],
            "artist_id": row[1],
            "country": row[2],
            "state": row[3],
            "progress_detail": row[4],
            "providers_attempted": json.loads(row[5] or "[]"),
            "providers_succeeded": json.loads(row[6] or "[]"),
            "errors": json.loads(row[7] or "{}"),
            "created_at": row[8],
            "updated_at": row[9],
        }
