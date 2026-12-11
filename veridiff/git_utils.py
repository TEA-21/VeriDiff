"""Git diff, file revision extraction, and commit provenance helpers."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import re
import subprocess

from veridiff.models import ProvenanceInfo


AI_TRAILER_PATTERNS = [
    re.compile(r"^(Co-authored-by:\s*.*(?:copilot|claude|cursor|codex|gemini|aider|devin|bot).*)$", re.IGNORECASE),
    re.compile(r"^(AI-Generated:\s*.+)$", re.IGNORECASE),
    re.compile(r"^(Generated-By:\s*.+)$", re.IGNORECASE),
]


@dataclass(frozen=True)
class ChangedFile:
    status: str  # A, M, D, R
    path: str
    old_path: str | None = None


class GitError(RuntimeError):
    """Raised when git subprocess execution fails."""


def _run_git(repo_dir: Path, args: list[str], allow_error: bool = False) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        ["git", *args],
        cwd=str(repo_dir),
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0 and not allow_error:
        raise GitError(f"git {' '.join(args)} failed: {proc.stderr.strip()}")
    return proc


def resolve_ref(repo_dir: Path, ref: str) -> str:
    proc = _run_git(repo_dir, ["rev-parse", ref])
    return proc.stdout.strip()


def infer_repository_name(repo_dir: Path) -> str:
    proc = _run_git(repo_dir, ["config", "--get", "remote.origin.url"], allow_error=True)
    if proc.returncode == 0 and proc.stdout.strip():
        url = proc.stdout.strip()
        match = re.search(r"[:/]([^/:]+/[^/]+?)(?:\.git)?$", url)
        if match:
            return match.group(1)
    return f"local/{repo_dir.resolve().name}"


def get_changed_files(repo_dir: Path, base_ref: str, head_ref: str) -> list[ChangedFile]:
    proc = _run_git(repo_dir, ["diff", "--name-status", "-M", f"{base_ref}..{head_ref}"])
    changes: list[ChangedFile] = []
    for line in proc.stdout.splitlines():
        if not line.strip():
            continue
        parts = line.split("\t")
        code = parts[0].strip()
        if code.startswith("R") and len(parts) >= 3:
            changes.append(ChangedFile(status="R", old_path=parts[1], path=parts[2]))
        elif len(parts) >= 2:
            changes.append(ChangedFile(status=code[0], path=parts[1]))
    return changes


def get_file_at_ref(repo_dir: Path, ref: str, file_path: str) -> str | None:
    proc = _run_git(repo_dir, ["show", f"{ref}:{file_path}"], allow_error=True)
    if proc.returncode != 0:
        return None
    return proc.stdout


def extract_provenance(repo_dir: Path, base_ref: str, head_ref: str) -> ProvenanceInfo:
    proc = _run_git(
        repo_dir,
        ["log", f"{base_ref}..{head_ref}", "--format=%B%n---VERIDIFF-COMMIT-END---"],
        allow_error=True,
    )
    if proc.returncode != 0 or not proc.stdout.strip():
        return ProvenanceInfo()

    commits = [c.strip() for c in proc.stdout.split("---VERIDIFF-COMMIT-END---") if c.strip()]
    ai_commits = 0
    trailers: list[str] = []
    for msg in commits:
        matched_commit = False
        for line in msg.splitlines():
            stripped = line.strip()
            for pattern in AI_TRAILER_PATTERNS:
                m = pattern.match(stripped)
                if m:
                    trailers.append(m.group(1).strip())
                    matched_commit = True
                    break
        if matched_commit:
            ai_commits += 1
    return ProvenanceInfo(
        ai_attributed_commits=ai_commits,
        total_commits=len(commits),
        trailers=sorted(set(trailers)),
    )
