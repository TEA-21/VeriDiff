"""Configuration loader for veridiff.yml with zero-dependency YAML fallback."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


@dataclass
class AstTestIntegrityConfig:
    enabled: bool = True
    mode: str = "block"
    test_globs: list[str] = field(
        default_factory=lambda: [
            "tests/**/*.py",
            "**/*_test.py",
            "**/test_*.py",
            "**/*.test.ts",
            "**/*.spec.ts",
            "**/*.test.tsx",
            "**/*.spec.tsx",
        ]
    )


@dataclass
class ProtectedContractsConfig:
    enabled: bool = True
    mode: str = "block"
    require_codeowners: bool = True
    allow_with_label: str | None = None
    protected_paths: list[str] = field(
        default_factory=lambda: [
            "tests/contracts/**",
            "tests/golden/**",
        ]
    )


@dataclass
class SlopsquattingConfig:
    enabled: bool = True
    mode: str = "block"
    block_threshold: int = 70
    advisory_threshold: int = 35
    enable_tarball_scan: bool = False
    min_age_days: int = 30
    cache_path: str = ".veridiff_cache.sqlite"
    cache_ttl_hours: int = 24


@dataclass
class DashboardConfig:
    endpoint: str = "http://localhost:3000"
    timeout_seconds: int = 60
    max_retries: int = 3


@dataclass
class VeriDiffConfig:
    version: int = 1
    languages: list[str] = field(default_factory=lambda: ["python", "typescript"])
    ast_test_integrity: AstTestIntegrityConfig = field(default_factory=AstTestIntegrityConfig)
    protected_contracts: ProtectedContractsConfig = field(default_factory=ProtectedContractsConfig)
    slopsquatting: SlopsquattingConfig = field(default_factory=SlopsquattingConfig)
    dashboard: DashboardConfig = field(default_factory=DashboardConfig)


def _parse_scalar(raw: str) -> Any:
    val = raw.strip()
    if not val:
        return ""
    if (val.startswith('"') and val.endswith('"')) or (val.startswith("'") and val.endswith("'")):
        return val[1:-1]
    lower = val.lower()
    if lower == "true":
        return True
    if lower == "false":
        return False
    if lower in ("null", "none", "~"):
        return None
    try:
        return int(val)
    except ValueError:
        pass
    try:
        return float(val)
    except ValueError:
        return val


def _strip_comment(line: str) -> str:
    in_single = False
    in_double = False
    for idx, ch in enumerate(line):
        if ch == "'" and not in_double:
            in_single = not in_single
        elif ch == '"' and not in_single:
            in_double = not in_double
        elif ch == "#" and not in_single and not in_double:
            if idx == 0 or line[idx - 1].isspace():
                return line[:idx]
    return line


def _parse_yaml_fallback(text: str) -> dict[str, Any]:
    """Deterministic indentation-based YAML parser for veridiff.yml when PyYAML is absent."""
    lines: list[tuple[int, str]] = []
    for raw_line in text.splitlines():
        cleaned = _strip_comment(raw_line).rstrip()
        if not cleaned.strip():
            continue
        indent = len(cleaned) - len(cleaned.lstrip(" "))
        lines.append((indent, cleaned.strip()))

    def parse_block(index: int, min_indent: int) -> tuple[Any, int]:
        if index >= len(lines):
            return {}, index
        first_indent, first_content = lines[index]
        if first_content.startswith("- "):
            items: list[Any] = []
            while index < len(lines):
                indent, content = lines[index]
                if indent < min_indent or not content.startswith("- "):
                    break
                items.append(_parse_scalar(content[2:]))
                index += 1
            return items, index

        mapping: dict[str, Any] = {}
        while index < len(lines):
            indent, content = lines[index]
            if indent < min_indent:
                break
            if indent > min_indent:
                break
            if ":" not in content:
                index += 1
                continue
            key, rest = content.split(":", 1)
            key = key.strip()
            rest = rest.strip()
            index += 1
            if rest:
                mapping[key] = _parse_scalar(rest)
            else:
                if index < len(lines) and lines[index][0] > indent:
                    nested, index = parse_block(index, lines[index][0])
                    mapping[key] = nested
                else:
                    mapping[key] = {}
        return mapping, index

    parsed, _ = parse_block(0, 0)
    return parsed if isinstance(parsed, dict) else {}


def _load_yaml(text: str) -> dict[str, Any]:
    try:
        import yaml  # type: ignore

        loaded = yaml.safe_load(text)
        return loaded if isinstance(loaded, dict) else {}
    except ImportError:
        return _parse_yaml_fallback(text)


def load_config(config_path: str | Path | None = None) -> VeriDiffConfig:
    cfg = VeriDiffConfig()
    if config_path is None:
        return cfg
    path = Path(config_path)
    if not path.exists():
        return cfg

    data = _load_yaml(path.read_text(encoding="utf-8"))
    if "version" in data:
        cfg.version = int(data["version"])
    if isinstance(data.get("languages"), list):
        cfg.languages = [str(x).lower() for x in data["languages"]]

    gates = data.get("gates") or {}
    if isinstance(gates, dict):
        g1 = gates.get("ast_test_integrity") or {}
        if isinstance(g1, dict):
            if "enabled" in g1:
                cfg.ast_test_integrity.enabled = bool(g1["enabled"])
            if "mode" in g1:
                cfg.ast_test_integrity.mode = str(g1["mode"]).lower()
            if isinstance(g1.get("test_globs"), list):
                cfg.ast_test_integrity.test_globs = [str(x) for x in g1["test_globs"]]

        g2 = gates.get("protected_contracts") or {}
        if isinstance(g2, dict):
            if "enabled" in g2:
                cfg.protected_contracts.enabled = bool(g2["enabled"])
            if "mode" in g2:
                cfg.protected_contracts.mode = str(g2["mode"]).lower()
            if "require_codeowners" in g2:
                cfg.protected_contracts.require_codeowners = bool(g2["require_codeowners"])
            if "allow_with_label" in g2:
                cfg.protected_contracts.allow_with_label = (
                    str(g2["allow_with_label"]) if g2["allow_with_label"] else None
                )
            if isinstance(g2.get("protected_paths"), list):
                cfg.protected_contracts.protected_paths = [str(x) for x in g2["protected_paths"]]

        g3 = gates.get("slopsquatting") or {}
        if isinstance(g3, dict):
            if "enabled" in g3:
                cfg.slopsquatting.enabled = bool(g3["enabled"])
            if "mode" in g3:
                cfg.slopsquatting.mode = str(g3["mode"]).lower()
            if "block_threshold" in g3:
                cfg.slopsquatting.block_threshold = int(g3["block_threshold"])
            if "advisory_threshold" in g3:
                cfg.slopsquatting.advisory_threshold = int(g3["advisory_threshold"])
            if "enable_tarball_scan" in g3:
                cfg.slopsquatting.enable_tarball_scan = bool(g3["enable_tarball_scan"])
            if "min_age_days" in g3:
                cfg.slopsquatting.min_age_days = int(g3["min_age_days"])
            if "cache_path" in g3:
                cfg.slopsquatting.cache_path = str(g3["cache_path"])

    dash = data.get("dashboard") or {}
    if isinstance(dash, dict):
        if "endpoint" in dash:
            cfg.dashboard.endpoint = str(dash["endpoint"])
        if "timeout_seconds" in dash:
            cfg.dashboard.timeout_seconds = int(dash["timeout_seconds"])
        if "max_retries" in dash:
            cfg.dashboard.max_retries = int(dash["max_retries"])

    return cfg
