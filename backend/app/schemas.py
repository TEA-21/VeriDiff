"""Pydantic v2 request and response contracts matching VeriDiff Sections 6.2 & 6.3."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class FindingIn(BaseModel):
    rule_id: str
    severity: Literal["BLOCK", "ADVISORY"]
    file: str
    line: int = 1
    message: str
    evidence: dict[str, Any] = Field(default_factory=dict)


class GateResultIn(BaseModel):
    gate_id: str
    status: Literal["PASS", "ADVISORY", "BLOCK"]
    duration_ms: int = 0
    summary: str = ""
    metrics: dict[str, Any] = Field(default_factory=dict)
    findings: list[FindingIn] = Field(default_factory=list)


class ProvenanceIn(BaseModel):
    ai_attributed_commits: int = 0
    total_commits: int = 0
    trailers: list[str] = Field(default_factory=list)


class RunReportIn(BaseModel):
    schema_version: str = "1.0.0"
    run_id: str | None = None
    timestamp: str | None = None
    repository: str
    pr_number: int | None = None
    base_sha: str
    head_sha: str
    verdict: Literal["PASS", "ADVISORY", "BLOCK"]
    exit_code: int
    duration_ms: int = 0
    provenance: ProvenanceIn = Field(default_factory=ProvenanceIn)
    gates: list[GateResultIn] = Field(default_factory=list)


class RunCreatedOut(BaseModel):
    run_id: str
    repo_id: str
    verdict: str
    dashboard_url: str


class ApiKeyCreateIn(BaseModel):
    repository: str
