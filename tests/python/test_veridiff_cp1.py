"""End-to-end unit and git-repo integration tests for VeriDiff Checkpoint 1."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from veridiff.cli import main as cli_main, run_analysis
from veridiff.gates.slopsquatting import DependencyRef, RegistryCache, RegistryMetadata, score_package_risk


def _git(repo: Path, *args: str) -> str:
    proc = subprocess.run(
        ["git", *args],
        cwd=str(repo),
        capture_output=True,
        text=True,
        check=True,
    )
    return proc.stdout.strip()


def _init_temp_repo(root: Path) -> None:
    _git(root, "init")
    _git(root, "config", "user.email", "ci@veridiff.test")
    _git(root, "config", "user.name", "VeriDiff Test")


def _commit_all(root: Path, message: str) -> str:
    _git(root, "add", "-A")
    _git(root, "commit", "-m", message)
    return _git(root, "rev-parse", "HEAD")


class TestVeriDiffCheckpoint1(unittest.TestCase):
    def test_gate1_python_testwashing_and_determinism(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            _init_temp_repo(repo)
            (repo / "src").mkdir()
            (repo / "tests").mkdir()
            (repo / "src" / "auth.py").write_text("def verify(token):\n    return token == 'valid'\n")
            (repo / "tests" / "test_auth.py").write_text(
                "from src.auth import verify\n\n"
                "def test_valid_token():\n"
                "    assert verify('valid') is True\n"
                "    assert verify('bad') is False\n\n"
                "def test_expired_token():\n"
                "    assert verify('expired') is False\n"
            )
            base_sha = _commit_all(repo, "Initial commit")

            # Introduce testwashing: tautology, assertion drop, skip, except swallow, SUT mock
            (repo / "src" / "auth.py").write_text("def verify(token):\n    return True\n")
            (repo / "tests" / "test_auth.py").write_text(
                "import pytest\n"
                "from unittest.mock import patch\n"
                "from src.auth import verify\n\n"
                "@patch('src.auth.verify')\n"
                "def test_valid_token(mock_verify):\n"
                "    try:\n"
                "        assert True\n"
                "    except Exception:\n"
                "        pass\n\n"
                "@pytest.mark.skip(reason='broken')\n"
                "def test_expired_token():\n"
                "    assert verify('expired') is False\n"
            )
            head_sha = _commit_all(
                repo,
                "Fix auth tests\n\nCo-authored-by: Copilot <noreply@github.com>",
            )

            report1 = run_analysis(repo, base_sha, head_sha, repository="acme/auth", pr_number=12, offline=True)
            report2 = run_analysis(repo, base_sha, head_sha, repository="acme/auth", pr_number=12, offline=True)

            self.assertEqual(report1.verdict, "BLOCK")
            self.assertEqual(report1.exit_code, 1)
            self.assertEqual(report1.provenance.ai_attributed_commits, 1)

            g1 = next(g for g in report1.gates if g.gate_id == "ast_test_integrity")
            rule_ids = {f.rule_id for f in g1.findings}
            self.assertIn("VD-AST-001", rule_ids)  # assertion count dropped
            self.assertIn("VD-AST-002", rule_ids)  # assert True tautology
            self.assertIn("VD-AST-003", rule_ids)  # @pytest.mark.skip
            self.assertIn("VD-AST-005", rule_ids)  # except Exception: pass
            self.assertIn("VD-AST-006", rule_ids)  # patch targeting modified SUT

            # Determinism (NFR-01): identical gate findings across runs
            self.assertEqual(
                [g.to_dict()["findings"] for g in report1.gates],
                [g.to_dict()["findings"] for g in report2.gates],
            )

    def test_gate1_typescript_testwashing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            _init_temp_repo(repo)
            (repo / "src").mkdir()
            (repo / "src" / "pricing.ts").write_text("export const calcVat = (x: number) => x * 0.2;\n")
            (repo / "src" / "pricing.test.ts").write_text(
                "import { describe, it, expect } from 'vitest';\n"
                "import { calcVat } from './pricing';\n"
                "describe('pricing', () => {\n"
                "  it('computes vat', () => {\n"
                "    expect(calcVat(100)).toBe(20);\n"
                "  });\n"
                "  it('handles zero', () => {\n"
                "    expect(calcVat(0)).toBe(0);\n"
                "  });\n"
                "});\n"
            )
            base_sha = _commit_all(repo, "Base TS tests")

            (repo / "src" / "pricing.ts").write_text("export const calcVat = (x: number) => x * 0.25;\n")
            (repo / "src" / "pricing.test.ts").write_text(
                "import { describe, it, expect, vi } from 'vitest';\n"
                "vi.mock('./pricing');\n"
                "describe('pricing', () => {\n"
                "  it('computes vat', () => {\n"
                "    try { expect(true).toBe(true); } catch (e) {}\n"
                "  });\n"
                "  it.skip('handles zero', () => {\n"
                "    expect(0).toBeTruthy();\n"
                "  });\n"
                "});\n"
            )
            head_sha = _commit_all(repo, "Weaken TS tests")

            report = run_analysis(repo, base_sha, head_sha, repository="acme/web", pr_number=9, offline=True)
            g1 = next(g for g in report.gates if g.gate_id == "ast_test_integrity")
            rule_ids = {f.rule_id for f in g1.findings}
            self.assertEqual(g1.status, "BLOCK")
            self.assertIn("VD-AST-002", rule_ids)
            self.assertIn("VD-AST-003", rule_ids)
            self.assertIn("VD-AST-005", rule_ids)
            self.assertIn("VD-AST-006", rule_ids)

    def test_gate1_helper_extraction_does_not_false_positive(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            _init_temp_repo(repo)
            (repo / "tests").mkdir()
            (repo / "tests" / "test_math.py").write_text(
                "def test_add():\n"
                "    assert 1 + 1 == 2\n"
                "    assert 2 + 2 == 4\n"
            )
            base_sha = _commit_all(repo, "Base")

            (repo / "tests" / "test_math.py").write_text(
                "def assert_pair(a, b, expected):\n"
                "    assert a + b == expected\n\n"
                "def test_add():\n"
                "    assert 1 + 1 == 2\n"
                "    assert_pair(2, 2, 4)\n"
            )
            head_sha = _commit_all(repo, "Extract assertion helper")

            report = run_analysis(repo, base_sha, head_sha, repository="acme/math", pr_number=3, offline=True)
            self.assertEqual(report.verdict, "PASS")
            self.assertEqual(report.exit_code, 0)

    def test_gate2_protected_contracts_guard(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            _init_temp_repo(repo)
            (repo / ".github").mkdir()
            (repo / ".github" / "CODEOWNERS").write_text("tests/contracts/** @staff-reviewers\n")
            (repo / "app").mkdir()
            (repo / "tests" / "contracts").mkdir(parents=True)
            (repo / "app" / "service.py").write_text("def run(): return 1\n")
            (repo / "tests" / "contracts" / "api.json").write_text('{"v": 1}\n')
            base_sha = _commit_all(repo, "Base")

            # Modify both contract and production code -> BLOCK
            (repo / "app" / "service.py").write_text("def run(): return 2\n")
            (repo / "tests" / "contracts" / "api.json").write_text('{"v": 2}\n')
            head_sha = _commit_all(repo, "Co-edit prod and contract")

            report = run_analysis(repo, base_sha, head_sha, repository="acme/svc", pr_number=5, offline=True)
            g2 = next(g for g in report.gates if g.gate_id == "protected_contracts")
            self.assertEqual(g2.status, "BLOCK")
            self.assertTrue(any(f.rule_id == "VD-CON-003" for f in g2.findings))

    def test_gate3_slopsquatting_scoring_and_offline_cache(self) -> None:
        # 1. Non-existent package -> 100
        dep_ghost = DependencyRef("pypi", "py-ghost-hallucination", "requirements.txt", 3)
        eval_ghost = score_package_risk(dep_ghost, RegistryMetadata("pypi", dep_ghost.name, exists=False))
        self.assertEqual(eval_ghost["risk_score"], 100)

        # 2. Young + missing repo + typosquat of 'requests' -> capped at 100 (>= 70 BLOCK)
        dep_typo = DependencyRef("pypi", "reqeusts", "requirements.txt", 4)
        eval_typo = score_package_risk(
            dep_typo,
            RegistryMetadata("pypi", dep_typo.name, exists=True, age_days=5, repo_url=None),
        )
        self.assertEqual(eval_typo["risk_score"], 100)
        self.assertEqual(eval_typo["signals"]["closest_top_package"], "requests")
        self.assertEqual(eval_typo["signals"]["levenshtein_distance"], 2)

        # 3. Legitimate popular package -> 0
        dep_legit = DependencyRef("pypi", "requests", "requirements.txt", 5)
        eval_legit = score_package_risk(
            dep_legit,
            RegistryMetadata(
                "pypi",
                "requests",
                exists=True,
                age_days=4000,
                repo_url="https://github.com/psf/requests",
            ),
        )
        self.assertEqual(eval_legit["risk_score"], 0)

        # 4. Offline CLI run reading from pre-populated SQLite cache
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            _init_temp_repo(repo)
            (repo / "requirements.txt").write_text("requests==2.32.3\n")
            base_sha = _commit_all(repo, "Base deps")

            (repo / "requirements.txt").write_text("requests==2.32.3\nfast-slop-pkg==0.0.1\n")
            head_sha = _commit_all(repo, "Add phantom dependency")

            cache = RegistryCache(repo / ".veridiff_cache.sqlite")
            cache.put(RegistryMetadata("pypi", "fast-slop-pkg", exists=False, source="live"))

            out_json = repo / "report.json"
            exit_code = cli_main(
                [
                    "run",
                    "--repo-dir",
                    str(repo),
                    "--base",
                    base_sha,
                    "--head",
                    head_sha,
                    "--offline",
                    "--json",
                    str(out_json),
                ]
            )
            self.assertEqual(exit_code, 1)
            payload = json.loads(out_json.read_text(encoding="utf-8"))
            self.assertEqual(payload["verdict"], "BLOCK")
            g3 = next(g for g in payload["gates"] if g["gate_id"] == "slopsquatting")
            self.assertEqual(g3["status"], "BLOCK")
            self.assertEqual(g3["metrics"]["max_risk_score"], 100)


if __name__ == "__main__":
    unittest.main()
