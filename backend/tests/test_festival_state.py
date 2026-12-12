from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from pydantic import ValidationError

from backend.models.contracts import DataStatus, FestivalConfiguration, StageUpdate
from backend.services.festival_state import FestivalStore, ROOT


class FestivalStateTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / "festival.json"
        self.store = FestivalStore(self.path, seed=ROOT / "data" / "festival_demo.json")

    def test_empty_default_workspace_has_no_demo_data(self):
        clean_store = FestivalStore(self.path)
        festival = clean_store.read()
        self.assertEqual(festival.configuration_status, DataStatus.USER_PROVIDED)
        self.assertEqual(festival.tickets_sold.value, 0)
        self.assertEqual(festival.ticket_inventory.value, 0)
        self.assertEqual(len(festival.stages), 3)
        self.assertTrue(all(s.capacity.value == 0 for s in festival.stages))
        self.assertFalse(self.path.exists())

    def test_seed_contains_three_stages_and_demo_ticket_observations(self):
        festival = self.store.read()
        self.assertEqual(len(festival.stages), 3)
        self.assertEqual(festival.tickets_sold.value, 30_000)
        self.assertEqual(festival.ticket_inventory.value, 100_000)
        self.assertEqual(festival.configuration_status, DataStatus.DEMO)
        self.assertEqual(festival.tickets_sold.status, DataStatus.DEMO)
        self.assertFalse(self.path.exists())

    def test_stage_save_persists_and_preserves_unchanged_provenance(self):
        original = self.store.read()
        updated = self.store.update_stage("main", StageUpdate(
            name="Sunset Stage", capacity=35_000, map_x=0.5, map_y=0.2,
        ))
        stage = updated.stages[0]
        self.assertEqual(stage.name, "Sunset Stage")
        self.assertEqual(stage.capacity.value, 35_000)
        self.assertEqual(stage.capacity.status, DataStatus.USER_PROVIDED)
        self.assertEqual(stage.map_y.status, DataStatus.USER_PROVIDED)
        self.assertEqual(stage.map_x, original.stages[0].map_x)
        self.assertEqual(updated.tickets_sold, original.tickets_sold)
        self.assertEqual(FestivalStore(self.path, seed=ROOT / "data" / "festival_demo.json").read(), updated)
        self.assertEqual(self.store.seed, FestivalStore(self.path, seed=ROOT / "data" / "festival_demo.json").seed)

    def test_unknown_stage_leaves_seed_unchanged(self):
        update = StageUpdate(name="Missing", capacity=10, map_x=0, map_y=0)
        with self.assertRaises(KeyError):
            self.store.update_stage("missing", update)
        self.assertFalse(self.path.exists())

    def test_rejects_sold_tickets_above_inventory_and_duplicate_stages(self):
        festival = self.store.read().model_dump()
        festival["tickets_sold"]["value"] = 100_001
        with self.assertRaisesRegex(ValidationError, "cannot exceed ticket inventory"):
            FestivalConfiguration.model_validate(festival)
        festival["tickets_sold"]["value"] = 30_000
        festival["stages"].append(festival["stages"][0])
        with self.assertRaisesRegex(ValidationError, "Stage IDs must be unique"):
            FestivalConfiguration.model_validate(festival)

    def test_rejects_invalid_stage_updates(self):
        with self.assertRaises(ValidationError):
            StageUpdate(name="   ", capacity=1, map_x=0, map_y=0)
        with self.assertRaises(ValidationError):
            StageUpdate(name="Main", capacity=1, map_x=1.1, map_y=0)
