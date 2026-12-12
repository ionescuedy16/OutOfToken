import csv
import io
from datetime import UTC, datetime

from pydantic import ValidationError

from backend.models.contracts import DataSource, DataStatus, HistoricalEvent
from backend.models.research import HistoricalCsvRow
from backend.providers.artists import observation

MAX_BYTES = 256 * 1024
MAX_ROWS = 1000
REQUIRED_COLUMNS = {"event_id", "event_name", "starts_at", "location", "country", "lineup"}
COUNT_FIELDS = {"ticket_inventory": "tickets", "actual_tickets_sold": "tickets", "venue_capacity": "people"}


def read_history(payload: bytes) -> list[HistoricalEvent]:
    if len(payload) > MAX_BYTES:
        raise ValueError("CSV exceeds the 256 KiB limit")
    try:
        stream = io.StringIO(payload.decode("utf-8-sig"), newline="")
    except UnicodeDecodeError:
        raise ValueError("CSV must use UTF-8") from None
    reader = csv.DictReader(stream, strict=True)
    records = {}
    timestamp = datetime.now(UTC)
    try:
        fields = reader.fieldnames or []
        if (
            not REQUIRED_COLUMNS.issubset(fields) or len(set(fields)) != len(fields)
            or set(fields) - HistoricalCsvRow.model_fields.keys()
        ):
            raise ValueError("CSV header has missing, duplicated, or unknown columns")
        for index, row in enumerate(reader):
            if index >= MAX_ROWS:
                raise ValueError("CSV exceeds the 1000-row limit")
            if None in row or any(value is None for value in row.values()):
                raise ValueError(f"CSV line {reader.line_num} has the wrong number of columns")
            try:
                data = HistoricalCsvRow.model_validate({key: value.strip() for key, value in row.items() if value.strip()})
                add_row(records, data, timestamp)
            except ValidationError as error:
                raise ValueError(f"CSV line {reader.line_num} has invalid {error.errors()[0]['loc'][0]}") from None
            except ValueError as error:
                raise ValueError(f"CSV line {reader.line_num}: {error}") from None
    except csv.Error:
        raise ValueError(f"Malformed CSV near line {reader.line_num}") from None
    if not records:
        raise ValueError("CSV contains no event rows")
    return list(records.values())


def add_row(records, row, timestamp):
    lineup = list(dict.fromkeys(name.strip() for name in row.lineup.split("|") if name.strip()))
    if not lineup:
        raise ValueError("Lineup requires at least one name")
    artist_ids = sorted(set(row.artist_ids))
    source = DataSource(platform="Organizer CSV", url=row.source_url, label="Historical event import")
    event = records.get(row.event_id)
    if event is None:
        event = HistoricalEvent(
            id=row.event_id, name=row.event_name, starts_at=row.starts_at, location=row.location,
            country=row.country, artist_ids=artist_ids, lineup=lineup, metrics={},
        )
        records[row.event_id] = event
    elif (event.name, event.starts_at, event.location, event.country, event.lineup) != (
        row.event_name, row.starts_at, row.location, row.country, lineup,
    ):
        raise ValueError("Repeated event ID has conflicting identity, location, or lineup")
    if artist_ids and event.artist_ids and artist_ids != event.artist_ids:
        raise ValueError("Repeated event ID has conflicting resolved artist IDs")
    if artist_ids:
        event.artist_ids = artist_ids
    if source not in event.sources:
        event.sources.append(source)

    for name, unit in COUNT_FIELDS.items():
        value = getattr(row, name)
        if value is not None:
            upsert_count(event.metrics, name, name, value, unit, source, timestamp, row)
    if (row.attendance_date is None) != (row.daily_attendance is None):
        raise ValueError("Daily attendance requires both attendance_date and daily_attendance")
    if row.attendance_date is not None:
        if row.attendance_date < row.starts_at.date():
            raise ValueError("Attendance date predates the event")
        upsert_count(
            event.daily_attendance, row.attendance_date, "daily_attendance", row.daily_attendance,
            "people", source, timestamp, row,
        )
    totals = event.metrics
    if {"actual_tickets_sold", "ticket_inventory"} <= totals.keys():
        if totals["actual_tickets_sold"].value > totals["ticket_inventory"].value:
            raise ValueError("Actual ticket sales exceed ticket inventory")


def upsert_count(target, key, metric, value, unit, source, timestamp, row):
    if key in target:
        if target[key].value != value:
            raise ValueError(f"Conflicting values for {metric}")
        return
    target[key] = observation(
        metric, value, unit, source, DataStatus.USER_PROVIDED,
        scope=f"{row.event_name}, {row.location}, {row.country} (whole event)",
        period=row.attendance_date.isoformat() if metric == "daily_attendance" else row.starts_at.date().isoformat(),
        excerpt=f"{metric}={value}", explanation="Organizer CSV field for the whole event.", timestamp=timestamp,
    )
