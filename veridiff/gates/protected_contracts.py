"""Gate 2: Protected Tests-as-Data Contract Guard."""

from __future__ import annotations

from fnmatch import fnmatch
from pathlib import Path, PurePosixPath
import time

from veridiff.config import ProtectedContractsConfig
from veridiff.git_utils import ChangedFile, get_file_at_ref
from veridiff.models import Finding, GateResult, worst_status


def _path_matches_pattern(file_path: str, pattern: str) -> bool:
    clean_pattern = pattern.lstrip("/")
    if clean_pattern.endswith("/"):
        return file_path.startswith(clean_pattern)
    if clean_pattern.endswith("/**"):
        prefix = clean_pattern[:-3]
        return file_path == prefix or file_path.startswith(prefix + "/")
    if fnmatch(file_path, clean_pattern):
        return True
    try:
        return PurePosixPath(file_path).match(clean_pattern)
    except ValueError:
        return False


def _parse_codeowners(content: str) -> list[tuple[str, list[str]]]:
    rules: list[tuple[str, list[str]]] = []
    for raw in content.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) >= 2:
            rules.append((parts[0], parts[1:]))
    return rules


def _codeowners_covers(rules: list[tuple[str, list[str]]], file_path: str) -> list[str]:
    owners: list[str] = []
    for pattern, rule_owners in rules:
        if _path_matches_pattern(file_path, pattern):
            owners = rule_owners
    return owners


def _is_production_code(file_path: str, protected_paths: list[str]) -> bool:
    if any(_path_matches_pattern(file_path, p) for p in protected_paths):
        return False
    lower = file_path.lower()
    if lower.startswith(("tests/", "test/", ".github/", "docs/")):
        return False
    if any(lower.endswith(s) for s in (".test.ts", ".spec.ts", ".test.tsx", ".spec.tsx", "_test.py")):
        return False
    return lower.endswith((".py", ".ts", ".tsx", ".js", ".jsx", ".go", ".rs", ".java"))


def run_protected_contracts_gate(
    repo_dir: Path,
    head_sha: str,
    changed_files: list[ChangedFile],
    config: ProtectedContractsConfig,
    pr_labels: list[str] | None = None,
) -> GateResult:
    t0 = time.monotonic()
    findings: list[Finding] = []
    labels = set(pr_labels or [])

    if not config.enabled or config.mode == "off":
        return GateResult(
            gate_id="protected_contracts",
            status="PASS",
            duration_ms=0,
            summary="Gate disabled by configuration",
            metrics={},
            findings=[],
        )

    modified_contracts = [
        cf.path
        for cf in changed_files
        if any(_path_matches_pattern(cf.path, pat) for pat in config.protected_paths)
    ]
    modified_prod = [
        cf.path for cf in changed_files if _is_production_code(cf.path, config.protected_paths)
    ]

    codeowners_content = (
        get_file_at_ref(repo_dir, head_sha, ".github/CODEOWNERS")
        or get_file_at_ref(repo_dir, head_sha, "CODEOWNERS")
        or get_file_at_ref(repo_dir, head_sha, "docs/CODEOWNERS")
    )
    codeowners_present = codeowners_content is not None
    rules = _parse_codeowners(codeowners_content or "")

    covered_paths = 0
    if modified_contracts:
        if config.require_codeowners and not codeowners_present:
            severity = "ADVISORY" if config.mode == "advisory" else "BLOCK"
            findings.append(
                Finding(
                    rule_id="VD-CON-001",
                    severity=severity,
                    file=".github/CODEOWNERS",
                    line=1,
                    message="Protected contract files were modified but no CODEOWNERS file exists to enforce review ownership.",
                    evidence={
                        "modified_contracts": modified_contracts,
                        "codeowners_present": False,
                    },
                )
            )
        else:
            for cpath in modified_contracts:
                owners = _codeowners_covers(rules, cpath)
                if owners:
                    covered_paths += 1
                elif config.require_codeowners:
                    severity = "ADVISORY" if config.mode == "advisory" else "BLOCK"
                    findings.append(
                        Finding(
                            rule_id="VD-CON-002",
                            severity=severity,
                            file=cpath,
                            line=1,
                            message=f"Protected contract '{cpath}' has no matching ownership rule in CODEOWNERS.",
                            evidence={
                                "contract_path": cpath,
                                "codeowners_present": True,
                                "owners": [],
                            },
                        )
                    )

        if modified_prod:
            has_override_label = bool(config.allow_with_label and config.allow_with_label in labels)
            severity = (
                "ADVISORY"
                if (config.mode == "advisory" or has_override_label)
                else "BLOCK"
            )
            for cpath in modified_contracts:
                owners = _codeowners_covers(rules, cpath)
                findings.append(
                    Finding(
                        rule_id="VD-CON-003",
                        severity=severity,
                        file=cpath,
                        line=1,
                        message=(
                            f"Protected contract '{cpath}' modified in the same PR as production code "
                            f"({len(modified_prod)} file(s)); explicit human contract sign-off required."
                        ),
                        evidence={
                            "contract_path": cpath,
                            "production_files": modified_prod[:10],
                            "codeowners": owners,
                            "override_label_applied": has_override_label,
                        },
                    )
                )

    duration_ms = int((time.monotonic() - t0) * 1000)
    status = worst_status([f.severity for f in findings])
    if not modified_contracts:
        summary = "No protected contract or golden fixture files modified"
    elif not findings:
        summary = f"{len(modified_contracts)} protected contract file(s) modified with CODEOWNERS coverage and no concurrent production edits"
    else:
        summary = f"{len(modified_contracts)} protected contract file(s) modified ({len(findings)} guard finding(s))"

    return GateResult(
        gate_id="protected_contracts",
        status=status,
        duration_ms=duration_ms,
        summary=summary,
        metrics={
            "protected_files_modified": len(modified_contracts),
            "production_files_modified": len(modified_prod),
            "codeowners_present": codeowners_present,
            "covered_contract_files": covered_paths,
        },
        findings=findings,
    )
