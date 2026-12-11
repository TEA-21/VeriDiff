"""Canonical data models for VeriDiff reports, gates, and findings."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
from typing import Any
import uuid

from veridiff import SCHEMA_VERSION


STATUS_ORDER = {"PASS": 0, "ADVISORY": 1, "BLOCK": 2}


def status_to_exit_code(verdict: str) -> int:
    if verdict == "BLOCK":
        return 1
    if verdict == "ADVISORY":
        return 2
    return 0


def worst_status(statuses: list[str]) -> str:
    if not statuses:
        return "PASS"
    return max(statuses, key=lambda s: STATUS_ORDER.get(s, 0))


@dataclass(frozen=True)
class Finding:
    rule_id: str
    severity: str  # "BLOCK" | "ADVISORY"
    file: str
    line: int
    message: str
    evidence: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "rule_id": self.rule_id,
            "severity": self.severity,
            "file": self.file,
            "line": self.line,
            "message": self.message,
            "evidence": self.evidence,
        }


@dataclass
class GateResult:
    gate_id: str
    status: str  # "PASS" | "ADVISORY" | "BLOCK"
    duration_ms: int
    summary: str
    metrics: dict[str, Any] = field(default_factory=dict)
    findings: list[Finding] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        sorted_findings = sorted(
            self.findings,
            key=lambda f: (f.file, f.line, f.rule_id, f.message),
        )
        return {
            "gate_id": self.gate_id,
            "status": self.status,
            "duration_ms": self.duration_ms,
            "summary": self.summary,
            "metrics": self.metrics,
            "findings": [f.to_dict() for f in sorted_findings],
        }


@dataclass
class ProvenanceInfo:
    ai_attributed_commits: int = 0
    total_commits: int = 0
    trailers: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "ai_attributed_commits": self.ai_attributed_commits,
            "total_commits": self.total_commits,
            "trailers": sorted(set(self.trailers)),
        }


@dataclass
class VeriDiffReport:
    repository: str
    pr_number: int | None
    base_sha: str
    head_sha: str
    gates: list[GateResult]
    duration_ms: int
    provenance: ProvenanceInfo = field(default_factory=ProvenanceInfo)
    run_id: str = field(default_factory=lambda: str(uuid.uuid4()))
    timestamp: str = field(
        default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    )
    schema_version: str = SCHEMA_VERSION

    @property
    def verdict(self) -> str:
        return worst_status([g.status for g in self.gates])

    @property
    def exit_code(self) -> int:
        return status_to_exit_code(self.verdict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "schema_version": self.schema_version,
            "run_id": self.run_id,
            "timestamp": self.timestamp,
            "repository": self.repository,
            "pr_number": self.pr_number,
            "base_sha": self.base_sha,
            "head_sha": self.head_sha,
            "verdict": self.verdict,
            "exit_code": self.exit_code,
            "duration_ms": self.duration_ms,
            "provenance": self.provenance.to_dict(),
            "gates": [g.to_dict() for g in self.gates],
        }

    def to_json(self, indent: int = 2) -> str:
        return json.dumps(self.to_dict(), indent=indent, sort_keys=False)
