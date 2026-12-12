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
    StageUpdate,
    TicketInventoryUpdate,
)

ROOT = Path(__file__).resolve().parents[2]


class FestivalStore:
    def __init__(self, path: Path, seed: Path = ROOT / "data" / "festival_demo.json"):
        self.path = path
        self.seed = seed
        self.lock = RLock()

    def read(self) -> FestivalConfiguration:
        with self.lock:
            path = self.path if self.path.is_file() else self.seed
            return FestivalConfiguration.model_validate_json(path.read_text(encoding="utf-8"))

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
                if observation.value != value:
                    setattr(festival, name, DataObservation(
                        value=value, source=DataSource(platform="CROWDOS", label="Ticket inventory editor"),
                        timestamp=timestamp, unit="tickets", status=DataStatus.USER_PROVIDED, uncertainty=None,
                    ))
            self._write(festival)
            return festival

    def reset_demo(self, name: str | None = None) -> FestivalConfiguration:
        with self.lock:
            festival = FestivalConfiguration.model_validate_json(self.seed.read_text(encoding="utf-8"))
            if name is not None:
                festival.name = name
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
