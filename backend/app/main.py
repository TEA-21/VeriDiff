"""FastAPI ingestion and read-only query API for VeriDiff Dashboard v1."""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import os
import secrets
from typing import Any
import uuid

from fastapi import Depends, FastAPI, Header, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import desc, func, select, text
from sqlalchemy.orm import Session, selectinload

from app.database import Base, engine, get_db
from app.models import ApiKey, FindingRow, GateResultRow, Repository, Run
from app.schemas import ApiKeyCreateIn, RunCreatedOut, RunReportIn

Base.metadata.create_all(bind=engine)

app = FastAPI(title="VeriDiff Dashboard API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def _serialize_run_summary(run: Run, repo_name: str, findings_count: int) -> dict[str, Any]:
    return {
        "run_id": run.id,
        "repo_id": run.repo_id,
        "repository": repo_name,
        "pr_number": run.pr_number,
        "base_sha": run.base_sha,
        "head_sha": run.head_sha,
        "verdict": run.verdict,
        "exit_code": run.exit_code,
        "duration_ms": run.duration_ms,
        "findings_count": findings_count,
        "provenance": run.provenance_json,
        "timestamp": run.created_at.isoformat(),
    }


def _persist_report(db: Session, payload: RunReportIn, forced_repo: Repository | None = None) -> tuple[Run, Repository]:
    repo = forced_repo
    if repo is None:
        repo = db.scalar(select(Repository).where(Repository.full_name == payload.repository))
        if repo is None:
            repo = Repository(full_name=payload.repository)
            db.add(repo)
            db.flush()

    created_at = datetime.now(timezone.utc)
    if payload.timestamp:
        try:
            created_at = datetime.fromisoformat(payload.timestamp.replace("Z", "+00:00"))
        except ValueError:
            pass

    run_id = payload.run_id or str(uuid.uuid4())
    existing = db.get(Run, run_id)
    if existing is not None:
        run_id = str(uuid.uuid4())

    run = Run(
        id=run_id,
        repo_id=repo.id,
        pr_number=payload.pr_number,
        base_sha=payload.base_sha,
        head_sha=payload.head_sha,
        verdict=payload.verdict,
        exit_code=payload.exit_code,
        duration_ms=payload.duration_ms,
        provenance_json=payload.provenance.model_dump(),
        created_at=created_at,
    )
    db.add(run)
    db.flush()

    for g in payload.gates:
        gate_row = GateResultRow(
            run_id=run.id,
            gate_id=g.gate_id,
            status=g.status,
            duration_ms=g.duration_ms,
            summary=g.summary,
            metrics_json=g.metrics,
        )
        db.add(gate_row)
        db.flush()
        for f in g.findings:
            db.add(
                FindingRow(
                    gate_result_id=gate_row.id,
                    rule_id=f.rule_id,
                    severity=f.severity,
                    file_path=f.file,
                    line_number=f.line,
                    message=f.message,
                    evidence_json=f.evidence,
                )
            )

    db.commit()
    return run, repo


@app.get("/api/v1/health")
def health(db: Session = Depends(get_db)) -> dict[str, Any]:
    db.execute(text("SELECT 1"))
    dialect = engine.dialect.name
    return {"status": "ok", "database": dialect, "version": "0.1.0"}


@app.post("/api/v1/runs", response_model=RunCreatedOut, status_code=status.HTTP_201_CREATED)
def ingest_run(
    payload: RunReportIn,
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    db: Session = Depends(get_db),
) -> RunCreatedOut:
    if not x_api_key:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing X-API-Key header")

    key_hash = hash_api_key(x_api_key)
    api_key = db.scalar(
        select(ApiKey).where(ApiKey.key_hash == key_hash, ApiKey.is_active.is_(True))
    )
    if api_key is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or inactive API key")

    repo = db.get(Repository, api_key.repo_id)
    if repo is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="API key repository not found")
    if repo.full_name != payload.repository:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"API key is scoped to '{repo.full_name}', not '{payload.repository}'",
        )

    run, repo = _persist_report(db, payload, forced_repo=repo)
    base_ui = os.environ.get("DASHBOARD_UI_URL", "http://localhost:3000").rstrip("/")
    return RunCreatedOut(
        run_id=run.id,
        repo_id=repo.id,
        verdict=run.verdict,
        dashboard_url=f"{base_ui}/?run={run.id}",
    )


@app.post("/api/v1/runs/upload", response_model=RunCreatedOut, status_code=status.HTTP_201_CREATED)
def upload_run(
    payload: RunReportIn,
    db: Session = Depends(get_db),
) -> RunCreatedOut:
    run, repo = _persist_report(db, payload)
    base_ui = os.environ.get("DASHBOARD_UI_URL", "http://localhost:3000").rstrip("/")
    return RunCreatedOut(
        run_id=run.id,
        repo_id=repo.id,
        verdict=run.verdict,
        dashboard_url=f"{base_ui}/?run={run.id}",
    )


@app.post("/api/v1/repos/keys", status_code=status.HTTP_201_CREATED)
def create_repo_api_key(body: ApiKeyCreateIn, db: Session = Depends(get_db)) -> dict[str, Any]:
    repo = db.scalar(select(Repository).where(Repository.full_name == body.repository))
    if repo is None:
        repo = Repository(full_name=body.repository)
        db.add(repo)
        db.flush()

    raw_key = f"vd_{secrets.token_urlsafe(24)}"
    key_row = ApiKey(repo_id=repo.id, key_hash=hash_api_key(raw_key), is_active=True)
    db.add(key_row)
    db.commit()
    return {
        "key_id": key_row.id,
        "repo_id": repo.id,
        "repository": repo.full_name,
        "api_key": raw_key,
    }


@app.get("/api/v1/repos")
def list_repos(db: Session = Depends(get_db)) -> dict[str, Any]:
    repos = db.scalars(select(Repository).order_by(Repository.full_name.asc())).all()
    items: list[dict[str, Any]] = []
    for repo in repos:
        run_count = db.scalar(select(func.count(Run.id)).where(Run.repo_id == repo.id)) or 0
        latest = db.scalar(
            select(Run).where(Run.repo_id == repo.id).order_by(desc(Run.created_at)).limit(1)
        )
        items.append(
            {
                "id": repo.id,
                "full_name": repo.full_name,
                "run_count": run_count,
                "latest_verdict": latest.verdict if latest else None,
                "latest_run_at": latest.created_at.isoformat() if latest else None,
                "created_at": repo.created_at.isoformat(),
            }
        )
    return {"repos": items}


@app.get("/api/v1/repos/{repo_id}/runs")
def list_repo_runs(
    repo_id: str,
    verdict: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    repo = db.get(Repository, repo_id)
    if repo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Repository not found")

    stmt = select(Run).where(Run.repo_id == repo_id)
    if verdict and verdict.upper() in ("PASS", "ADVISORY", "BLOCK"):
        stmt = stmt.where(Run.verdict == verdict.upper())

    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    runs = db.scalars(
        stmt.options(selectinload(Run.gate_results).selectinload(GateResultRow.findings))
        .order_by(desc(Run.created_at))
        .offset(offset)
        .limit(limit)
    ).all()

    return {
        "total": total,
        "runs": [
            _serialize_run_summary(
                r,
                repo.full_name,
                sum(len(g.findings) for g in r.gate_results),
            )
            for r in runs
        ],
    }


@app.get("/api/v1/runs/{run_id}")
def get_run(run_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    run = db.scalar(
        select(Run)
        .where(Run.id == run_id)
        .options(
            selectinload(Run.repository),
            selectinload(Run.gate_results).selectinload(GateResultRow.findings),
        )
    )
    if run is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")

    return {
        "schema_version": "1.0.0",
        "run_id": run.id,
        "repo_id": run.repo_id,
        "repository": run.repository.full_name,
        "pr_number": run.pr_number,
        "base_sha": run.base_sha,
        "head_sha": run.head_sha,
        "verdict": run.verdict,
        "exit_code": run.exit_code,
        "duration_ms": run.duration_ms,
        "timestamp": run.created_at.isoformat(),
        "provenance": run.provenance_json,
        "gates": [
            {
                "gate_id": g.gate_id,
                "status": g.status,
                "duration_ms": g.duration_ms,
                "summary": g.summary,
                "metrics": g.metrics_json,
                "findings": [
                    {
                        "rule_id": f.rule_id,
                        "severity": f.severity,
                        "file": f.file_path,
                        "line": f.line_number,
                        "message": f.message,
                        "evidence": f.evidence_json,
                    }
                    for f in g.findings
                ],
            }
            for g in run.gate_results
        ],
    }
