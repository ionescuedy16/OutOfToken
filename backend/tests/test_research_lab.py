from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.models.research_lab import ResearchSource
from backend.providers.research_sources import ResearchDiscoveryRegistry, validate_public_url
from backend.research_lab_routes import build_research_lab_router
from backend.services.research_lab_engine import LabLLMClient, ResearchLabEngine, parse_experiment_metrics
from backend.services.research_lab_store import ResearchLabStore


class _StubRegistry(ResearchDiscoveryRegistry):
    def search(self, query: str, project_id: str, provider_ids: list[str], limit_per_provider: int = 3):
        sources = [
            ResearchSource(
                id="",
                project_id=project_id,
                title="Speculative Decoding with Multi-Token Prediction",
                url="https://arxiv.org/abs/2404.19737",
                provider="arXiv",
                source_type="primary",
                authors=["Alice Researcher", "Bob Engineer"],
                published_at="2024-04-30",
                venue="arXiv preprint",
                excerpt="Multi-token prediction accelerates autoregressive transformer decoding by 2.4x without accuracy degradation.",
                relevance_score=0.95,
                reliability_score=0.85,
                collected_at="2026-12-12T12:00:00Z",
            ),
            ResearchSource(
                id="",
                project_id=project_id,
                title="Empirical Study of Multi-Token Prediction in Quantized Transformers",
                url="https://openalex.org/W999999999",
                provider="OpenAlex",
                source_type="primary",
                authors=["Carol Scientist"],
                published_at="2025-01-15",
                venue="ICLR 2025",
                excerpt="Multi-token prediction accelerates autoregressive transformer decoding on quantized GGUF weights.",
                relevance_score=0.91,
                reliability_score=0.9,
                collected_at="2026-12-12T12:00:00Z",
            ),
        ]
        errors = [{"provider": "Semantic Scholar", "error": "Rate limited (429)"}]
        return sources, errors


class _OfflineLLM(LabLLMClient):
    @property
    def configured(self) -> bool:
        return False


class ResearchLabTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.store = ResearchLabStore(Path(self._tmp.name) / "lab.sqlite3")
        self.engine = ResearchLabEngine(self.store, registry=_StubRegistry(), llm=_OfflineLLM())
        app = FastAPI()
        app.include_router(build_research_lab_router(self.store, self.engine))
        self.client = TestClient(app)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_ssrf_protection_blocks_private_hosts(self) -> None:
        for bad in [
            "http://127.0.0.1:8000/api/health",
            "http://localhost:8888/v1/models",
            "http://169.254.169.254/latest/meta-data/",
            "file:///etc/passwd",
        ]:
            with self.assertRaises(ValueError):
                validate_public_url(bad)

    def test_experiment_metric_importers(self) -> None:
        self.assertEqual(parse_experiment_metrics("json", '{"f1": 0.91, "tokens_per_second": 42.5}'), {"f1": 0.91, "tokens_per_second": 42.5})
        self.assertEqual(parse_experiment_metrics("csv", "epoch,val_loss,acc\n1,0.42,0.88\n"), {"epoch": 1.0, "val_loss": 0.42, "acc": 0.88})
        self.assertEqual(parse_experiment_metrics("log", "step=100 train_loss: 0.31 peak_vram=3.8"), {"step": 100.0, "train_loss": 0.31, "peak_vram": 3.8})
        with self.assertRaises(ValueError):
            parse_experiment_metrics("json", "[]")

    def test_full_research_lifecycle_and_collaboration(self) -> None:
        # 1. Create project
        res = self.client.post(
            "/api/lab/projects",
            json={
                "title": "MTP Quantized Inference Study",
                "description": "Investigate multi-token prediction speedup on 4B models.",
                "objectives": ["Measure throughput gain"],
                "questions": ["Does MTP improve GGUF latency?"],
                "hypotheses": ["MTP yields >= 1.5x throughput"],
            },
        )
        self.assertEqual(res.status_code, 201)
        pid = res.json()["id"]

        # 2. Run multi-stage research agent
        run = self.client.post(
            f"/api/lab/projects/{pid}/research",
            json={"question": "Does multi-token prediction accelerate quantized transformer decoding?", "providers": ["arxiv", "openalex"]},
        )
        self.assertEqual(run.status_code, 201)
        session = run.json()
        self.assertEqual(session["status"], "completed")
        self.assertEqual(len(session["stages"]), 5)
        self.assertEqual(len(session["source_ids"]), 2)
        self.assertTrue(len(session["claim_ids"]) >= 1)
        self.assertEqual(len(session["provider_errors"]), 2)

        # 3. Verify deduplication & claims persisted
        sources = self.client.get(f"/api/lab/projects/{pid}/sources").json()
        self.assertEqual(len(sources), 2)
        claims = self.client.get(f"/api/lab/projects/{pid}/claims").json()
        self.assertTrue(any(c["label"] == "verified" for c in claims))

        # 4. Log experiment & import metrics
        exp = self.client.post(
            f"/api/lab/projects/{pid}/experiments",
            json={"title": "Qwen3.5-4B Q4_K_M Bench", "dataset": "HumanEval", "author": "member_a"},
        ).json()
        imp = self.client.post(
            f"/api/lab/experiments/{exp['id']}/import",
            json={"format": "json", "content": '{"tokens_per_second": 51.2, "peak_vram_gb": 3.4}'},
        )
        self.assertEqual(imp.status_code, 200)
        self.assertEqual(imp.json()["metrics"]["tokens_per_second"], 51.2)

        # 5. Notebook + Comparison + Team tasks & comments
        note = self.client.post(f"/api/lab/projects/{pid}/notes", json={"title": "Initial observation", "content_markdown": "MTP stable on Q4_K_M.", "author": "member_b"})
        self.assertEqual(note.status_code, 201)
        cmp_res = self.client.post(
            f"/api/lab/projects/{pid}/comparisons",
            json={"title": "MTP vs Medusa", "category": "architectures", "subjects": ["MTP", "Medusa"]},
        )
        self.assertEqual(cmp_res.status_code, 201)
        task = self.client.post(f"/api/lab/projects/{pid}/tasks", json={"title": "Verify VRAM ceiling", "assignee": "member_b"}).json()
        self.assertEqual(self.client.put(f"/api/lab/tasks/{task['id']}", json={"status": "done"}).json()["status"], "done")
        self.assertEqual(
            self.client.post(f"/api/lab/projects/{pid}/comments", json={"target_type": "project", "target_id": pid, "author": "member_a", "body": "Ready for report."}).status_code,
            201,
        )

        # 6. Generate 12-section report & export Markdown
        rep = self.client.post(f"/api/lab/projects/{pid}/reports", json={"report_type": "technical_research", "author": "member_a"})
        self.assertEqual(rep.status_code, 201)
        rep_data = rep.json()
        self.assertEqual(len(rep_data["sections"]), 12)
        md = self.client.get(f"/api/lab/reports/{rep_data['id']}/export.md")
        self.assertEqual(md.status_code, 200)
        self.assertIn("## 12. References", md.text)
        self.assertIn("https://arxiv.org/abs/2404.19737", md.text)


if __name__ == "__main__":
    unittest.main()
