"""Gate 3 (v1): Multi-Signal Cross-Ecosystem Slopsquatting Guard."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from fnmatch import fnmatch
import json
from pathlib import Path
import re
import sqlite3
import time
import tomllib
from typing import Any
import urllib.error
import urllib.parse
import urllib.request

from veridiff.config import SlopsquattingConfig
from veridiff.data.top_packages import find_closest_top_package
from veridiff.git_utils import ChangedFile, get_file_at_ref
from veridiff.models import Finding, GateResult, worst_status


_REQ_NAME_RE = re.compile(r"^\s*([A-Za-z0-9][A-Za-z0-9._-]*)")
_REPO_HOST_RE = re.compile(r"https?://(?:www\.)?(github\.com|gitlab\.com|bitbucket\.org)/[^/\s]+/[^/\s]+", re.IGNORECASE)


@dataclass(frozen=True)
class DependencyRef:
    ecosystem: str  # "pypi" | "npm"
    name: str
    manifest_file: str
    line: int


@dataclass
class RegistryMetadata:
    ecosystem: str
    name: str
    exists: bool
    published_at: str | None = None
    age_days: int | None = None
    repo_url: str | None = None
    source: str = "live"  # "live" | "cache" | "offline-miss"


def _normalize_pypi_name(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower().strip()


def _parse_requirements_txt(content: str, manifest_file: str) -> dict[str, DependencyRef]:
    deps: dict[str, DependencyRef] = {}
    for idx, raw in enumerate(content.splitlines(), start=1):
        line = raw.split("#", 1)[0].strip()
        if not line or line.startswith(("-", "git+", "http://", "https://", ".")):
            continue
        m = _REQ_NAME_RE.match(line)
        if m:
            norm = _normalize_pypi_name(m.group(1))
            deps[norm] = DependencyRef("pypi", norm, manifest_file, idx)
    return deps


def _parse_pyproject_toml(content: str, manifest_file: str) -> dict[str, DependencyRef]:
    deps: dict[str, DependencyRef] = {}
    if not content.strip():
        return deps
    lines = content.splitlines()
    try:
        data = tomllib.loads(content)
    except Exception:
        return deps

    raw_specs: list[str] = []
    project = data.get("project") or {}
    if isinstance(project.get("dependencies"), list):
        raw_specs.extend(str(s) for s in project["dependencies"])
    opt = project.get("optional-dependencies") or {}
    if isinstance(opt, dict):
        for group in opt.values():
            if isinstance(group, list):
                raw_specs.extend(str(s) for s in group)

    poetry = ((data.get("tool") or {}).get("poetry") or {})
    for section in ("dependencies", "dev-dependencies"):
        sec = poetry.get(section) or {}
        if isinstance(sec, dict):
            for k in sec:
                if k.lower() != "python":
                    raw_specs.append(str(k))

    for spec in raw_specs:
        m = _REQ_NAME_RE.match(spec)
        if not m:
            continue
        raw_name = m.group(1)
        norm = _normalize_pypi_name(raw_name)
        line_no = 1
        for i, line in enumerate(lines, start=1):
            if raw_name in line:
                line_no = i
                break
        deps[norm] = DependencyRef("pypi", norm, manifest_file, line_no)
    return deps


def _parse_package_json(content: str, manifest_file: str) -> dict[str, DependencyRef]:
    deps: dict[str, DependencyRef] = {}
    if not content.strip():
        return deps
    lines = content.splitlines()
    try:
        data = json.loads(content)
    except Exception:
        return deps

    for section in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        sec = data.get(section)
        if isinstance(sec, dict):
            for pkg_name in sec.keys():
                norm = str(pkg_name).strip().lower()
                line_no = 1
                needle = f'"{pkg_name}"'
                for i, line in enumerate(lines, start=1):
                    if needle in line:
                        line_no = i
                        break
                deps[norm] = DependencyRef("npm", norm, manifest_file, line_no)
    return deps


def _is_dependency_manifest(file_path: str) -> bool:
    base = Path(file_path).name
    return (
        base == "pyproject.toml"
        or base == "package.json"
        or fnmatch(base, "requirements*.txt")
    )


def _extract_manifest_deps(file_path: str, content: str | None) -> dict[str, DependencyRef]:
    if not content:
        return {}
    base = Path(file_path).name
    if base == "pyproject.toml":
        return _parse_pyproject_toml(content, file_path)
    if base == "package.json":
        return _parse_package_json(content, file_path)
    if fnmatch(base, "requirements*.txt"):
        return _parse_requirements_txt(content, file_path)
    return {}


class RegistryCache:
    """SQLite cache storing registry lookup metadata with configurable TTL."""

    def __init__(self, db_path: Path, ttl_hours: int = 24) -> None:
        self.db_path = db_path
        self.ttl_seconds = ttl_hours * 3600
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS registry_cache (
                    ecosystem TEXT NOT NULL,
                    package_name TEXT NOT NULL,
                    exists_flag INTEGER NOT NULL,
                    published_at TEXT,
                    repo_url TEXT,
                    fetched_at INTEGER NOT NULL,
                    PRIMARY KEY (ecosystem, package_name)
                )
                """
            )
            conn.commit()

    def get(self, ecosystem: str, name: str, ignore_ttl: bool = False) -> RegistryMetadata | None:
        now = int(time.time())
        with sqlite3.connect(self.db_path) as conn:
            row = conn.execute(
                """
                SELECT exists_flag, published_at, repo_url, fetched_at
                FROM registry_cache
                WHERE ecosystem = ? AND package_name = ?
                """,
                (ecosystem, name),
            ).fetchone()
        if row is None:
            return None
        exists_flag, published_at, repo_url, fetched_at = row
        if not ignore_ttl and (now - int(fetched_at)) > self.ttl_seconds:
            return None
        return RegistryMetadata(
            ecosystem=ecosystem,
            name=name,
            exists=bool(exists_flag),
            published_at=published_at,
            age_days=_compute_age_days(published_at),
            repo_url=repo_url,
            source="cache",
        )

    def put(self, meta: RegistryMetadata) -> None:
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO registry_cache
                (ecosystem, package_name, exists_flag, published_at, repo_url, fetched_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    meta.ecosystem,
                    meta.name,
                    1 if meta.exists else 0,
                    meta.published_at,
                    meta.repo_url,
                    int(time.time()),
                ),
            )
            conn.commit()


def _compute_age_days(iso_ts: str | None) -> int | None:
    if not iso_ts:
        return None
    try:
        cleaned = iso_ts.replace("Z", "+00:00")
        dt = datetime.fromisoformat(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        delta = datetime.now(timezone.utc) - dt
        return max(0, delta.days)
    except ValueError:
        return None


def _extract_repo_url_from_pypi(payload: dict[str, Any]) -> str | None:
    info = payload.get("info") or {}
    candidates: list[str] = []
    if isinstance(info.get("home_page"), str):
        candidates.append(info["home_page"])
    if isinstance(info.get("project_url"), str):
        candidates.append(info["project_url"])
    urls = info.get("project_urls") or {}
    if isinstance(urls, dict):
        for v in urls.values():
            if isinstance(v, str):
                candidates.append(v)
    for url in candidates:
        m = _REPO_HOST_RE.search(url)
        if m:
            return m.group(0)
    return None


def _extract_published_at_from_pypi(payload: dict[str, Any]) -> str | None:
    releases = payload.get("releases") or {}
    earliest: str | None = None
    for files in releases.values():
        if not isinstance(files, list):
            continue
        for f in files:
            ts = f.get("upload_time_iso_8601") or f.get("upload_time")
            if isinstance(ts, str) and (earliest is None or ts < earliest):
                earliest = ts
    return earliest


def _extract_repo_url_from_npm(payload: dict[str, Any]) -> str | None:
    repo = payload.get("repository")
    candidates: list[str] = []
    if isinstance(repo, str):
        candidates.append(repo)
    elif isinstance(repo, dict) and isinstance(repo.get("url"), str):
        candidates.append(repo["url"])
    if isinstance(payload.get("homepage"), str):
        candidates.append(payload["homepage"])
    for raw in candidates:
        cleaned = raw.replace("git+", "").replace("git://", "https://").removesuffix(".git")
        m = _REPO_HOST_RE.search(cleaned)
        if m:
            return m.group(0)
    return None


def _fetch_registry_metadata(ecosystem: str, name: str, timeout: int = 8) -> RegistryMetadata:
    if ecosystem == "pypi":
        url = f"https://pypi.org/pypi/{urllib.parse.quote(name)}/json"
    else:
        url = f"https://registry.npmjs.org/{urllib.parse.quote(name, safe='@/')}"

    req = urllib.request.Request(url, headers={"User-Agent": "VeriDiff/0.1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return RegistryMetadata(ecosystem=ecosystem, name=name, exists=False, source="live")
        return RegistryMetadata(ecosystem=ecosystem, name=name, exists=True, source="offline-miss")
    except Exception:
        return RegistryMetadata(ecosystem=ecosystem, name=name, exists=True, source="offline-miss")

    if ecosystem == "pypi":
        published_at = _extract_published_at_from_pypi(payload)
        repo_url = _extract_repo_url_from_pypi(payload)
    else:
        time_map = payload.get("time") or {}
        published_at = time_map.get("created") if isinstance(time_map, dict) else None
        repo_url = _extract_repo_url_from_npm(payload)

    return RegistryMetadata(
        ecosystem=ecosystem,
        name=name,
        exists=True,
        published_at=published_at,
        age_days=_compute_age_days(published_at),
        repo_url=repo_url,
        source="live",
    )


def score_package_risk(
    dep: DependencyRef,
    meta: RegistryMetadata,
    min_age_days: int = 30,
) -> dict[str, Any]:
    """Compute deterministic 4-signal slopsquatting risk score (0-100)."""
    closest_pkg, dist = find_closest_top_package(dep.name, dep.ecosystem)
    signals: dict[str, Any] = {
        "registry_exists": meta.exists,
        "registry_source": meta.source,
        "published_at": meta.published_at,
        "age_days": meta.age_days,
        "repo_url": meta.repo_url,
        "closest_top_package": closest_pkg,
        "levenshtein_distance": dist,
    }

    score = 0
    reasons: list[str] = []

    if not meta.exists:
        score = 100
        reasons.append(f"Package '{dep.name}' does not exist on {dep.ecosystem.upper()} (+100)")
    else:
        if meta.age_days is not None and meta.age_days < min_age_days:
            score += 35
            reasons.append(f"Published {meta.age_days} day(s) ago (< {min_age_days}d threshold, +35)")
        if meta.source != "offline-miss" and not meta.repo_url:
            score += 25
            reasons.append("Missing verified GitHub/GitLab repository provenance URL (+25)")
        if closest_pkg is not None and dist in (1, 2):
            score += 40
            reasons.append(
                f"Typosquat distance {dist} from popular package '{closest_pkg}' (+40)"
            )

    score = min(100, score)
    return {
        "package": dep.name,
        "ecosystem": dep.ecosystem,
        "manifest_file": dep.manifest_file,
        "line": dep.line,
        "risk_score": score,
        "reasons": reasons,
        "signals": signals,
    }


def run_slopsquatting_gate(
    repo_dir: Path,
    base_sha: str,
    head_sha: str,
    changed_files: list[ChangedFile],
    config: SlopsquattingConfig,
    offline: bool = False,
) -> GateResult:
    t0 = time.monotonic()
    findings: list[Finding] = []

    if not config.enabled or config.mode == "off":
        return GateResult(
            gate_id="slopsquatting",
            status="PASS",
            duration_ms=0,
            summary="Gate disabled by configuration",
            metrics={},
            findings=[],
        )

    manifest_changes = [cf for cf in changed_files if _is_dependency_manifest(cf.path)]
    added_deps: list[DependencyRef] = []
    seen_keys: set[tuple[str, str]] = set()

    for cf in manifest_changes:
        base_content = get_file_at_ref(repo_dir, base_sha, cf.old_path or cf.path) if cf.status != "A" else ""
        head_content = get_file_at_ref(repo_dir, head_sha, cf.path) if cf.status != "D" else ""
        base_deps = _extract_manifest_deps(cf.old_path or cf.path, base_content)
        head_deps = _extract_manifest_deps(cf.path, head_content)
        for name, dep_ref in sorted(head_deps.items()):
            key = (dep_ref.ecosystem, name)
            if name not in base_deps and key not in seen_keys:
                seen_keys.add(key)
                added_deps.append(dep_ref)

    cache_path = Path(config.cache_path)
    if not cache_path.is_absolute():
        cache_path = repo_dir / cache_path
    cache = RegistryCache(cache_path, ttl_hours=config.cache_ttl_hours)

    evaluated_packages: list[dict[str, Any]] = []
    max_score = 0

    for dep in added_deps:
        meta = cache.get(dep.ecosystem, dep.name, ignore_ttl=offline)
        if meta is None:
            if offline:
                closest, dist = find_closest_top_package(dep.name, dep.ecosystem)
                is_known_top = dist == 0
                meta = RegistryMetadata(
                    ecosystem=dep.ecosystem,
                    name=dep.name,
                    exists=True,
                    repo_url="https://github.com/verified/top-package" if is_known_top else None,
                    source="offline-miss" if not is_known_top else "cache",
                )
            else:
                meta = _fetch_registry_metadata(dep.ecosystem, dep.name)
                if meta.source == "live":
                    cache.put(meta)

        evaluation = score_package_risk(dep, meta, min_age_days=config.min_age_days)
        evaluated_packages.append(evaluation)
        score = evaluation["risk_score"]
        max_score = max(max_score, score)

        if score >= config.block_threshold:
            severity = "ADVISORY" if config.mode == "advisory" else "BLOCK"
            rule_id = "VD-SLOP-001" if not meta.exists else "VD-SLOP-002"
            findings.append(
                Finding(
                    rule_id=rule_id,
                    severity=severity,
                    file=dep.manifest_file,
                    line=dep.line,
                    message=(
                        f"High slopsquatting risk ({score}/100) for new {dep.ecosystem.upper()} "
                        f"dependency '{dep.name}': {'; '.join(evaluation['reasons'])}"
                    ),
                    evidence=evaluation,
                )
            )
        elif score >= config.advisory_threshold:
            findings.append(
                Finding(
                    rule_id="VD-SLOP-003",
                    severity="ADVISORY",
                    file=dep.manifest_file,
                    line=dep.line,
                    message=(
                        f"Elevated supply-chain risk ({score}/100) for new {dep.ecosystem.upper()} "
                        f"dependency '{dep.name}': {'; '.join(evaluation['reasons'])}"
                    ),
                    evidence=evaluation,
                )
            )

    duration_ms = int((time.monotonic() - t0) * 1000)
    status = worst_status([f.severity for f in findings])
    if not added_deps:
        summary = "No new Python or TypeScript dependencies added in PR diff"
    elif not findings:
        summary = f"Verified {len(added_deps)} newly added dependency(ies); all scored below advisory threshold"
    else:
        summary = (
            f"Evaluated {len(added_deps)} new dependency(ies); {len(findings)} flagged "
            f"(peak risk score {max_score}/100)"
        )

    return GateResult(
        gate_id="slopsquatting",
        status=status,
        duration_ms=duration_ms,
        summary=summary,
        metrics={
            "new_dependencies_checked": len(added_deps),
            "flagged_dependencies": len(findings),
            "max_risk_score": max_score,
            "offline_mode": offline,
            "packages": evaluated_packages,
        },
        findings=findings,
    )
