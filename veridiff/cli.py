"""VeriDiff CLI entry point (`veridiff run --base <ref> --head <ref>`)."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import sys
import time

from veridiff.config import load_config
from veridiff.gates.ast_test_integrity import run_ast_test_integrity_gate
from veridiff.gates.protected_contracts import run_protected_contracts_gate
from veridiff.gates.slopsquatting import run_slopsquatting_gate
from veridiff.git_utils import (
    extract_provenance,
    get_changed_files,
    infer_repository_name,
    resolve_ref,
)
from veridiff.models import VeriDiffReport
from veridiff.reporter import push_report_to_dashboard, render_markdown_summary


def run_analysis(
    repo_dir: Path,
    base_ref: str,
    head_ref: str,
    config_path: Path | None = None,
    repository: str | None = None,
    pr_number: int | None = None,
    offline: bool = False,
    pr_labels: list[str] | None = None,
) -> VeriDiffReport:
    t0 = time.monotonic()
    cfg = load_config(config_path)
    base_sha = resolve_ref(repo_dir, base_ref)
    head_sha = resolve_ref(repo_dir, head_ref)
    repo_name = repository or infer_repository_name(repo_dir)
    changed_files = get_changed_files(repo_dir, base_sha, head_sha)
    provenance = extract_provenance(repo_dir, base_sha, head_sha)

    gates = [
        run_ast_test_integrity_gate(
            repo_dir=repo_dir,
            base_sha=base_sha,
            head_sha=head_sha,
            changed_files=changed_files,
            config=cfg.ast_test_integrity,
        ),
        run_protected_contracts_gate(
            repo_dir=repo_dir,
            head_sha=head_sha,
            changed_files=changed_files,
            config=cfg.protected_contracts,
            pr_labels=pr_labels,
        ),
        run_slopsquatting_gate(
            repo_dir=repo_dir,
            base_sha=base_sha,
            head_sha=head_sha,
            changed_files=changed_files,
            config=cfg.slopsquatting,
            offline=offline,
        ),
    ]

    duration_ms = int((time.monotonic() - t0) * 1000)
    return VeriDiffReport(
        repository=repo_name,
        pr_number=pr_number,
        base_sha=base_sha,
        head_sha=head_sha,
        gates=gates,
        duration_ms=duration_ms,
        provenance=provenance,
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="veridiff",
        description="Deterministic zero-LLM CI quality gate and PR telemetry engine.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    run_cmd = sub.add_parser("run", help="Run VeriDiff deterministic quality gates on a git diff.")
    run_cmd.add_argument("--base", required=True, help="Base git ref or commit SHA.")
    run_cmd.add_argument("--head", required=True, help="Head git ref or commit SHA.")
    run_cmd.add_argument("--repo-dir", default=".", help="Path to git repository root.")
    run_cmd.add_argument("--config", default="veridiff.yml", help="Path to veridiff.yml configuration.")
    run_cmd.add_argument("--repository", default=None, help="Repository slug (org/repo).")
    run_cmd.add_argument("--pr-number", type=int, default=None, help="Pull request number.")
    run_cmd.add_argument("--label", action="append", default=[], help="PR label(s) for contract override checks.")
    run_cmd.add_argument("--offline", action="store_true", help="Evaluate Gate 3 strictly against local cache and bundled corpus.")
    run_cmd.add_argument("--json", dest="json_out", default=None, help="Write canonical JSON report to file.")
    run_cmd.add_argument("--markdown", dest="md_out", default=None, help="Write PR Markdown summary to file.")
    run_cmd.add_argument("--push", action="store_true", help="Push canonical JSON report to the Dashboard API.")
    run_cmd.add_argument("--api-url", default=None, help="Override dashboard API base URL.")
    run_cmd.add_argument("--api-key", default=None, help="Repository X-API-Key (defaults to VERIDIFF_API_KEY env).")
    run_cmd.add_argument(
        "--strict-push",
        action="store_true",
        help="Fail with exit code 1 if pushing to the Dashboard API fails.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command != "run":
        parser.print_help()
        return 1

    repo_dir = Path(args.repo_dir).resolve()
    config_path = Path(args.config)
    if not config_path.is_absolute():
        candidate = repo_dir / config_path
        config_path = candidate if candidate.exists() else config_path
    cfg = load_config(config_path)

    report = run_analysis(
        repo_dir=repo_dir,
        base_ref=args.base,
        head_ref=args.head,
        config_path=config_path,
        repository=args.repository,
        pr_number=args.pr_number,
        offline=args.offline,
        pr_labels=args.label,
    )

    dashboard_url: str | None = None
    if args.push:
        endpoint = args.api_url or os.environ.get("VERIDIFF_API_URL") or cfg.dashboard.endpoint
        api_key = args.api_key or os.environ.get("VERIDIFF_API_KEY", "")
        if not api_key:
            print("[veridiff] --push requested but no --api-key or VERIDIFF_API_KEY provided.", file=sys.stderr)
            if args.strict_push:
                return 1
        else:
            ok, resp_data, err = push_report_to_dashboard(
                report=report,
                endpoint=endpoint,
                api_key=api_key,
                timeout_seconds=cfg.dashboard.timeout_seconds,
                max_retries=cfg.dashboard.max_retries,
            )
            if ok and isinstance(resp_data, dict):
                dashboard_url = resp_data.get("dashboard_url")
            else:
                print(f"[veridiff] Warning: failed to push report to {endpoint}: {err}", file=sys.stderr)
                if args.strict_push:
                    return 1

    if args.json_out:
        out_path = Path(args.json_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(report.to_json(indent=2) + "\n", encoding="utf-8")

    md = render_markdown_summary(report, dashboard_url=dashboard_url)
    if args.md_out:
        md_path = Path(args.md_out)
        md_path.parent.mkdir(parents=True, exist_ok=True)
        md_path.write_text(md, encoding="utf-8")

    print(md)
    return report.exit_code


if __name__ == "__main__":
    raise SystemExit(main())
