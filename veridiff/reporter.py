"""Report serialization, Markdown PR summary formatting, and resilient HTTP pusher."""

from __future__ import annotations

import json
import sys
import time
from typing import Any
import urllib.error
import urllib.request

from veridiff.models import VeriDiffReport


GATE_LABELS = {
    "ast_test_integrity": "Gate 1: AST Test-Integrity Differ",
    "protected_contracts": "Gate 2: Protected Contracts Guard",
    "slopsquatting": "Gate 3: Slopsquatting Guard",
}


def render_markdown_summary(report: VeriDiffReport, dashboard_url: str | None = None) -> str:
    verdict_badge = {
        "PASS": "PASS (Exit 0)",
        "ADVISORY": "ADVISORY (Exit 2)",
        "BLOCK": "BLOCK (Exit 1)",
    }.get(report.verdict, report.verdict)

    lines = [
        "<!-- veridiff-pr-summary -->",
        f"## VeriDiff Verification Report — **{verdict_badge}**",
        "",
        f"- **Repository:** `{report.repository}`",
        f"- **Commit Range:** `{report.base_sha[:8]}..{report.head_sha[:8]}`",
        f"- **Run ID:** `{report.run_id}`",
        f"- **Duration:** `{report.duration_ms} ms`",
    ]
    if dashboard_url:
        lines.append(f"- **Dashboard:** {dashboard_url}")

    lines.extend(
        [
            "",
            "| Gate | Status | Duration | Summary |",
            "| :--- | :--- | ---: | :--- |",
        ]
    )
    for g in report.gates:
        label = GATE_LABELS.get(g.gate_id, g.gate_id)
        lines.append(f"| {label} | **{g.status}** | `{g.duration_ms} ms` | {g.summary} |")

    all_findings = [
        (g.gate_id, f)
        for g in report.gates
        for f in sorted(g.findings, key=lambda x: (x.file, x.line, x.rule_id))
    ]
    if all_findings:
        lines.extend(["", "### Findings", ""])
        for gate_id, f in all_findings:
            lines.append(
                f"- **[{f.severity}] `{f.rule_id}`** (`{f.file}:{f.line}`) — {f.message}"
            )
    else:
        lines.extend(["", "All enabled VeriDiff deterministic gates passed with zero findings."])

    return "\n".join(lines) + "\n"


def push_report_to_dashboard(
    report: VeriDiffReport,
    endpoint: str,
    api_key: str,
    timeout_seconds: int = 60,
    max_retries: int = 3,
) -> tuple[bool, dict[str, Any] | None, str | None]:
    """Push canonical JSON report to POST /api/v1/runs with exponential backoff (NFR-03)."""
    url = endpoint.rstrip("/") + "/api/v1/runs"
    payload = report.to_json(indent=0).encode("utf-8")

    last_error: str | None = None
    for attempt in range(max_retries + 1):
        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "X-API-Key": api_key,
                "User-Agent": "VeriDiff-CLI/0.1.0",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
                body = resp.read().decode("utf-8")
                parsed = json.loads(body) if body else {}
                return True, parsed, None
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")
            last_error = f"HTTP {exc.code}: {err_body}"
            # Do not retry authentication or validation errors
            if exc.code in (400, 401, 403, 422):
                break
        except Exception as exc:
            last_error = str(exc)

        if attempt < max_retries:
            backoff = min(16, 2**attempt)
            print(
                f"[veridiff] Push attempt {attempt + 1}/{max_retries + 1} failed ({last_error}); "
                f"retrying in {backoff}s...",
                file=sys.stderr,
            )
            time.sleep(backoff)

    return False, None, last_error
