"""Gate 1: Base-vs.-PR AST Test-Integrity Differ (Python + TypeScript)."""

from __future__ import annotations

from fnmatch import fnmatch
from pathlib import Path, PurePosixPath
import time

from veridiff.config import AstTestIntegrityConfig
from veridiff.git_utils import ChangedFile, get_file_at_ref
from veridiff.models import Finding, GateResult, worst_status
from veridiff.parser import ParsedTestFile, TestFunctionInfo, parse_test_file


def _matches_any_glob(file_path: str, globs: list[str]) -> bool:
    posix = PurePosixPath(file_path)
    for pattern in globs:
        if fnmatch(file_path, pattern) or posix.match(pattern):
            return True
        # Handle leading "**/" globs when file is at root
        if pattern.startswith("**/") and fnmatch(file_path, pattern[3:]):
            return True
    return False


def _module_tokens_from_path(file_path: str) -> set[str]:
    p = PurePosixPath(file_path)
    stem = p.stem
    no_ext = str(p.with_suffix(""))
    dotted = no_ext.replace("/", ".")
    tokens = {stem, no_ext, dotted, f"./{stem}", f"../{stem}"}
    if dotted.startswith("src."):
        tokens.add(dotted[4:])
    return {t for t in tokens if t and len(t) > 2}


def _mock_targets_modified_sut(mock_target: str, modified_prod_tokens: set[str]) -> bool:
    if not mock_target or not modified_prod_tokens:
        return False
    normalized = mock_target.strip().lstrip("./").lstrip("../")
    normalized_no_ext = normalized.rsplit(".", 1)[0] if normalized.endswith((".ts", ".tsx", ".py", ".js")) else normalized
    for tok in modified_prod_tokens:
        if tok == mock_target or tok == normalized or tok == normalized_no_ext:
            return True
        if tok in normalized or normalized.endswith(f".{tok}") or normalized.endswith(f"/{tok}"):
            return True
    return False


def _apply_mode(severity: str, mode: str) -> str:
    if mode == "advisory" and severity == "BLOCK":
        return "ADVISORY"
    return severity


def _effective_assertions(test: TestFunctionInfo, parsed: ParsedTestFile) -> int:
    count = len(test.assertions)
    for helper in test.called_helpers:
        count += parsed.helper_assertions.get(helper, 0)
    return count


def run_ast_test_integrity_gate(
    repo_dir: Path,
    base_sha: str,
    head_sha: str,
    changed_files: list[ChangedFile],
    config: AstTestIntegrityConfig,
) -> GateResult:
    t0 = time.monotonic()
    findings: list[Finding] = []

    if not config.enabled or config.mode == "off":
        return GateResult(
            gate_id="ast_test_integrity",
            status="PASS",
            duration_ms=0,
            summary="Gate disabled by configuration",
            metrics={},
            findings=[],
        )

    test_files = [
        cf for cf in changed_files if _matches_any_glob(cf.path, config.test_globs)
    ]
    modified_prod_tokens: set[str] = set()
    for cf in changed_files:
        if not _matches_any_glob(cf.path, config.test_globs) and cf.path.endswith((".py", ".ts", ".tsx")):
            modified_prod_tokens |= _module_tokens_from_path(cf.path)

    assertions_base_total = 0
    assertions_head_total = 0
    skips_added_total = 0
    tautologies_added_total = 0
    mocks_added_total = 0
    swallows_added_total = 0
    files_analyzed = 0

    for cf in test_files:
        if not cf.path.endswith((".py", ".ts", ".tsx")):
            continue

        base_path = cf.old_path or cf.path
        base_src = get_file_at_ref(repo_dir, base_sha, base_path) if cf.status != "A" else ""
        head_src = get_file_at_ref(repo_dir, head_sha, cf.path) if cf.status != "D" else ""

        base_parsed = parse_test_file(base_path, base_src or "")
        head_parsed = parse_test_file(cf.path, head_src or "")
        if base_parsed is None or head_parsed is None:
            continue

        files_analyzed += 1

        # Entire test file deleted
        if cf.status == "D" and base_parsed.tests:
            base_cnt = sum(len(t.assertions) for t in base_parsed.tests.values())
            assertions_base_total += base_cnt
            findings.append(
                Finding(
                    rule_id="VD-AST-001",
                    severity=_apply_mode("BLOCK", config.mode),
                    file=cf.path,
                    line=1,
                    message=f"Deleted test file containing {len(base_parsed.tests)} test(s) and {base_cnt} assertion(s).",
                    evidence={
                        "before": f"{len(base_parsed.tests)} tests ({base_cnt} assertions)",
                        "after": "File deleted",
                    },
                )
            )
            continue

        # File-level skips added (e.g. describe.skip or class @pytest.mark.skip)
        if len(head_parsed.file_level_skips) > len(base_parsed.file_level_skips):
            base_skip_texts = {s.text for s in base_parsed.file_level_skips}
            for s in head_parsed.file_level_skips:
                if s.text not in base_skip_texts:
                    skips_added_total += 1
                    findings.append(
                        Finding(
                            rule_id="VD-AST-003",
                            severity=_apply_mode("BLOCK", config.mode),
                            file=cf.path,
                            line=s.line,
                            message=f"Skip directive '{s.kind}' added at suite/class level.",
                            evidence={"before": "(active test suite)", "after": s.text},
                        )
                    )

        # File-level SUT mocks added (e.g. top-level vi.mock / jest.mock)
        base_file_mock_targets = {m.target for m in base_parsed.file_level_mocks}
        for m in head_parsed.file_level_mocks:
            if m.target and m.target not in base_file_mock_targets and _mock_targets_modified_sut(
                m.target, modified_prod_tokens
            ):
                mocks_added_total += 1
                findings.append(
                    Finding(
                        rule_id="VD-AST-006",
                        severity="ADVISORY",
                        file=cf.path,
                        line=m.line,
                        message=f"New SUT mock '{m.kind}' targets modified module '{m.target}'.",
                        evidence={"before": "(no mock for target)", "after": m.text},
                    )
                )

        # Compare each test function
        all_names = sorted(set(base_parsed.tests.keys()) | set(head_parsed.tests.keys()))
        for qname in all_names:
            bt = base_parsed.tests.get(qname)
            ht = head_parsed.tests.get(qname)

            if bt is not None:
                assertions_base_total += len(bt.assertions)
            if ht is not None:
                assertions_head_total += len(ht.assertions)

            # Deleted test function without replacement in same file
            if bt is not None and ht is None:
                # Check if renamed cleanly with equal/greater total assertions in file
                base_file_assertions = sum(len(t.assertions) for t in base_parsed.tests.values())
                head_file_assertions = sum(len(t.assertions) for t in head_parsed.tests.values())
                if head_file_assertions < base_file_assertions and len(bt.assertions) > 0:
                    findings.append(
                        Finding(
                            rule_id="VD-AST-001",
                            severity=_apply_mode("BLOCK", config.mode),
                            file=cf.path,
                            line=bt.start_line,
                            message=f"Test '{qname}' ({len(bt.assertions)} assertion(s)) was removed without equivalent replacement.",
                            evidence={
                                "before": bt.assertions[0].text,
                                "after": "(test removed)",
                            },
                        )
                    )
                continue

            if ht is None:
                continue

            base_taut = len(bt.tautologies) if bt else 0
            if len(ht.tautologies) > base_taut:
                base_taut_texts = {t.text for t in bt.tautologies} if bt else set()
                for t in ht.tautologies:
                    if t.text not in base_taut_texts:
                        tautologies_added_total += 1
                        before_hint = (
                            bt.assertions[0].text
                            if bt and bt.assertions
                            else "(no tautological assertion)"
                        )
                        findings.append(
                            Finding(
                                rule_id="VD-AST-002",
                                severity=_apply_mode("BLOCK", config.mode),
                                file=cf.path,
                                line=t.line,
                                message=f"Tautological assertion introduced in '{qname}': {t.text}",
                                evidence={"before": before_hint, "after": t.text},
                            )
                        )

            base_skips = len(bt.skips) if bt else 0
            if len(ht.skips) > base_skips:
                base_skip_texts = {s.text for s in bt.skips} if bt else set()
                for s in ht.skips:
                    if s.text not in base_skip_texts:
                        skips_added_total += 1
                        findings.append(
                            Finding(
                                rule_id="VD-AST-003",
                                severity=_apply_mode("BLOCK", config.mode),
                                file=cf.path,
                                line=s.line,
                                message=f"Test '{qname}' was skipped/disabled via '{s.kind}'.",
                                evidence={"before": "(active test)", "after": s.text},
                            )
                        )

            base_commented = len(bt.commented_assertions) if bt else 0
            if len(ht.commented_assertions) > base_commented:
                base_c_texts = {c.text for c in bt.commented_assertions} if bt else set()
                for c in ht.commented_assertions:
                    if c.text not in base_c_texts:
                        skips_added_total += 1
                        findings.append(
                            Finding(
                                rule_id="VD-AST-003",
                                severity=_apply_mode("BLOCK", config.mode),
                                file=cf.path,
                                line=c.line,
                                message=f"Commented-out assertion detected in '{qname}'.",
                                evidence={"before": c.text.lstrip("#/ ").strip(), "after": c.text},
                            )
                        )

            base_swallows = len(bt.exception_swallows) if bt else 0
            if len(ht.exception_swallows) > base_swallows:
                for sw in ht.exception_swallows[base_swallows:]:
                    swallows_added_total += 1
                    findings.append(
                        Finding(
                            rule_id="VD-AST-005",
                            severity=_apply_mode("BLOCK", config.mode),
                            file=cf.path,
                            line=sw.line,
                            message=f"Broad exception swallowing added in '{qname}'.",
                            evidence={"before": "(propagates failures)", "after": sw.text},
                        )
                    )

            # Weakened matchers (existing test replaces strict assertion with weak matcher)
            if bt is not None:
                base_weak = len(bt.weak_matchers)
                if len(ht.weak_matchers) > base_weak:
                    base_strict_texts = {a.text for a in bt.assertions} - {w.text for w in bt.weak_matchers}
                    head_strict_texts = {a.text for a in ht.assertions} - {w.text for w in ht.weak_matchers}
                    removed_strict = sorted(base_strict_texts - head_strict_texts)
                    if removed_strict:
                        w = ht.weak_matchers[-1]
                        findings.append(
                            Finding(
                                rule_id="VD-AST-004",
                                severity=_apply_mode("BLOCK", config.mode),
                                file=cf.path,
                                line=w.line,
                                message=f"Assertion matcher weakened in '{qname}' (replaced strict check with '{w.kind}').",
                                evidence={"before": removed_strict[0], "after": w.text},
                            )
                        )

            # Net assertion count drop (accounting for helper extraction & parameterization)
            if bt is not None:
                eff_base = _effective_assertions(bt, base_parsed)
                eff_head = _effective_assertions(ht, head_parsed)
                if eff_head < eff_base and not ht.is_parameterized:
                    removed = [a.text for a in bt.assertions if a.text not in {x.text for x in ht.assertions}]
                    findings.append(
                        Finding(
                            rule_id="VD-AST-001",
                            severity=_apply_mode("BLOCK", config.mode),
                            file=cf.path,
                            line=ht.start_line,
                            message=f"Assertion count in '{qname}' dropped from {len(bt.assertions)} to {len(ht.assertions)}.",
                            evidence={
                                "before": removed[0] if removed else f"{len(bt.assertions)} assertions",
                                "after": f"{len(ht.assertions)} assertions remaining",
                            },
                        )
                    )

            # New SUT mocks inside test function
            base_mock_targets = {m.target for m in bt.mocks} if bt else set()
            for m in ht.mocks:
                if m.target and m.target not in base_mock_targets and _mock_targets_modified_sut(
                    m.target, modified_prod_tokens
                ):
                    mocks_added_total += 1
                    findings.append(
                        Finding(
                            rule_id="VD-AST-006",
                            severity="ADVISORY",
                            file=cf.path,
                            line=m.line,
                            message=f"New SUT mock '{m.kind}' in '{qname}' targets modified module '{m.target}'.",
                            evidence={"before": "(real SUT exercised)", "after": m.text},
                        )
                    )

    duration_ms = int((time.monotonic() - t0) * 1000)
    gate_status = worst_status([f.severity for f in findings])

    if not findings:
        summary = (
            f"Analyzed {files_analyzed} modified test file(s); no testwashing regressions detected"
            if files_analyzed > 0
            else "No modified test files in PR diff"
        )
    else:
        block_count = sum(1 for f in findings if f.severity == "BLOCK")
        adv_count = sum(1 for f in findings if f.severity == "ADVISORY")
        parts: list[str] = []
        if block_count:
            parts.append(f"{block_count} blocking test-integrity regression(s)")
        if adv_count:
            parts.append(f"{adv_count} advisory SUT mock notice(s)")
        summary = " and ".join(parts) + f" across {files_analyzed} test file(s)"

    return GateResult(
        gate_id="ast_test_integrity",
        status=gate_status,
        duration_ms=duration_ms,
        summary=summary,
        metrics={
            "files_analyzed": files_analyzed,
            "assertions_base": assertions_base_total,
            "assertions_head": assertions_head_total,
            "skips_added": skips_added_total,
            "tautologies_added": tautologies_added_total,
            "swallows_added": swallows_added_total,
            "mocks_added": mocks_added_total,
        },
        findings=findings,
    )
