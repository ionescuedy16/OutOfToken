import os
from datetime import UTC, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import RLock

from backend.models.contracts import (
    DataObservation,
    DataSource,
    DataStatus,
    FestivalConfiguration,
    StageConfiguration,
    StageUpdate,
    TicketInventoryUpdate,
)

ROOT = Path(__file__).resolve().parents[2]


def empty_festival(name: str = "Untitled Festival") -> FestivalConfiguration:
    timestamp = datetime.now(UTC)
    source = DataSource(platform="CROWDOS", label="Unconfigured workspace (set real values in Data Sources)")

    def unset(value: int | float, unit: str) -> DataObservation:
        return DataObservation(
            value=value, source=source, timestamp=timestamp,
            unit=unit, status=DataStatus.USER_PROVIDED, uncertainty=None,
        )

    return FestivalConfiguration(
        id="festival-workspace",
        name=name,
        configuration_status=DataStatus.USER_PROVIDED,
        assumptions=["Workspace values are initialized to zero until configured by the organizer."],
        stages=[
            StageConfiguration(id="main", name="Main Stage", capacity=unset(0, "people"), map_x=unset(0.5, "ratio"), map_y=unset(0.24, "ratio")),
            StageConfiguration(id="stage-2", name="Stage 2", capacity=unset(0, "people"), map_x=unset(0.22, "ratio"), map_y=unset(0.65, "ratio")),
            StageConfiguration(id="stage-3", name="Stage 3", capacity=unset(0, "people"), map_x=unset(0.78, "ratio"), map_y=unset(0.68, "ratio")),
        ],
        tickets_sold=unset(0, "tickets"),
        ticket_inventory=unset(0, "tickets"),
    )


class FestivalStore:
    def __init__(self, path: Path, seed: Path | None = None):
        self.path = path
        self.seed = seed
        self.lock = RLock()

    def read(self) -> FestivalConfiguration:
        with self.lock:
            if self.path.is_file():
                return FestivalConfiguration.model_validate_json(self.path.read_text(encoding="utf-8"))
            if self.seed is not None and self.seed.is_file():
                return FestivalConfiguration.model_validate_json(self.seed.read_text(encoding="utf-8"))
            return empty_festival()

    def update_stage(self, stage_id: str, update: StageUpdate) -> FestivalConfiguration:
        with self.lock:
            festival = self.read()
            stage = next((stage for stage in festival.stages if stage.id == stage_id), None)
            if stage is None:
                raise KeyError(stage_id)
            stage.name = update.name
            timestamp = datetime.now(UTC)
            source = DataSource(platform="CROWDOS", label="Festival editor")
            for field in ("capacity", "map_x", "map_y"):
                previous = getattr(stage, field)
                value = getattr(update, field)
                if value != previous.value:
                    setattr(stage, field, DataObservation(
                        value=value,
                        source=source,
                        timestamp=timestamp,
                        unit=previous.unit,
                        status=DataStatus.USER_PROVIDED,
                        uncertainty=None,
                    ))
            festival.configuration_status = DataStatus.USER_PROVIDED
            festival = FestivalConfiguration.model_validate(festival.model_dump())
            self._write(festival)
            return festival

    def add_stage(self, update: StageUpdate) -> FestivalConfiguration:
        with self.lock:
            festival = self.read()
            if len(festival.stages) >= 16:
                raise ValueError("A festival supports up to 16 stages")
            timestamp = datetime.now(UTC)
            source = DataSource(platform="CROWDOS", label="Festival editor")
            existing_ids = {s.id for s in festival.stages}
            import re
            slug = re.sub(r"[^a-z0-9]+", "-", update.name.lower()).strip("-")[:32] or "stage"
            stage_id = slug
            suffix = 2
            while stage_id in existing_ids:
                stage_id = f"{slug}-{suffix}"
                suffix += 1
            new_stage = StageConfiguration(
                id=stage_id,
                name=update.name,
                capacity=DataObservation(
                    value=update.capacity, source=source, timestamp=timestamp,
                    unit="people", status=DataStatus.USER_PROVIDED, uncertainty=None,
                ),
                map_x=DataObservation(
                    value=update.map_x, source=source, timestamp=timestamp,
                    unit="ratio", status=DataStatus.USER_PROVIDED, uncertainty=None,
                ),
                map_y=DataObservation(
                    value=update.map_y, source=source, timestamp=timestamp,
                    unit="ratio", status=DataStatus.USER_PROVIDED, uncertainty=None,
                ),
            )
            festival.stages.append(new_stage)
            festival.configuration_status = DataStatus.USER_PROVIDED
            festival = FestivalConfiguration.model_validate(festival.model_dump())
            self._write(festival)
            return festival

    def delete_stage(self, stage_id: str) -> FestivalConfiguration:
        with self.lock:
            festival = self.read()
            remaining = [s for s in festival.stages if s.id != stage_id]
            if len(remaining) == len(festival.stages):
                raise KeyError(stage_id)
            if not remaining:
                raise ValueError("A festival must keep at least one stage")
            festival.stages = remaining
            festival.configuration_status = DataStatus.USER_PROVIDED
            festival = FestivalConfiguration.model_validate(festival.model_dump())
            self._write(festival)
            return festival

    def update_tickets(self, update: TicketInventoryUpdate) -> FestivalConfiguration:
        with self.lock:
            festival = self.read()
            timestamp = datetime.now(UTC)
            for name in ("tickets_sold", "ticket_inventory"):
                observation = getattr(festival, name)
                value = getattr(update, name)
                if observation.value != value or observation.status == DataStatus.UNAVAILABLE:
                    setattr(festival, name, DataObservation(
                        value=value, source=DataSource(platform="CROWDOS", label="Ticket inventory editor"),
                        timestamp=timestamp, unit="tickets", status=DataStatus.USER_PROVIDED, uncertainty=None,
                    ))
            festival.configuration_status = DataStatus.USER_PROVIDED
            self._write(festival)
            return festival

    def create_workspace(self, name: str) -> FestivalConfiguration:
        with self.lock:
            festival = empty_festival(name)
            self._write(festival)
            return festival

    def _write(self, festival: FestivalConfiguration) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp_path = None
        try:
            with NamedTemporaryFile(
                mode="w", encoding="utf-8", dir=self.path.parent,
                prefix=".festival-", suffix=".tmp", delete=False,
            ) as temporary:
                temp_path = Path(temporary.name)
                temporary.write(festival.model_dump_json(indent=2) + "\n")
            os.replace(temp_path, self.path)
        finally:
            if temp_path is not None:
                temp_path.unlink(missing_ok=True)
