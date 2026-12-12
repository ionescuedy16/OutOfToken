import json
import sqlite3
import time
from contextlib import closing, contextmanager
from pathlib import Path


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
            yield conn

    def get(self, namespace: str, key: str):
        with self.connect() as conn:
            row = conn.execute(
                "SELECT payload FROM research_records WHERE namespace=? AND key=? "
                "AND (expires IS NULL OR expires>?)", (namespace, key, time.time()),
            ).fetchone()
        return json.loads(row[0]) if row else None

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
