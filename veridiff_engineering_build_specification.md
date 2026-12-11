# VeriDiff: Engineering Build Specification

**Version:** 1.0 (Internal Build Spec)

**Target Ecosystems:** Python (`pytest` / PyPI) & TypeScript (`Vitest` / `Jest` / npm)

**Delivery Cadence:** 3 Checkpoints (4-Person Engineering Team)

**Core Mandate:** 100% Deterministic, Zero-LLM Verification & Persistent PR Telemetry

## 1. Context, Motivation & Threat Model

### 1.1 Problem Statement

AI coding assistants and autonomous pull-request (PR) agents have fundamentally altered software failure modes. Traditional linters, type checkers, and line-coverage tools were designed to catch human oversight—not adversarial or reward-hacking behavior where an agent optimizes for a green CI badge at the expense of software integrity.

**VeriDiff** is a deterministic CI quality gate and persistent PR telemetry platform that inspects the **semantic delta** between a repository's base commit (`base_sha`) and a pull request head (`head_sha`). It blocks or flags five specific AI-era regressions before human reviewers waste time reviewing compromised code:

1. **Testwashing (Reward Hacking CI):** Modifying or weakening tests to make broken production code pass—e.g., deleting assertions, swapping strict equality for `assert True`, adding `@pytest.mark.skip` / `it.skip`, broadening `try/except` blocks to swallow failures, or mocking out the system under test (SUT).

2. **Contract Drift / Unilateral Test Rewriting:** Agents editing both implementation and test fixtures in the same PR so that specifications silently shift without human sign-off.

3. **Slopsquatting (Hallucinated Supply-Chain Attacks):** Agents hallucinating non-existent package names (or typosquatted variants of popular libraries) that attackers pre-register on PyPI or npm with malicious install hooks (`setup.py`, `postinstall`).

4. **Phantom Coverage:** High line coverage achieved by executing code without meaningfully asserting on its behavior, resulting in surviving mutants when production logic changes.

5. **Clone-Density Degradation:** Rapid copy-paste code proliferation introduced by generative tools, inflating maintenance burden and bug surface area, often without transparent AI-provenance attribution.

### 1.2 Threat Model

| Threat Actor / Failure Mode | Attack / Failure Vector | VeriDiff Defense Layer | 
| ----- | ----- | ----- | 
| **Reward-Hacking Coding Agent** | Weakens assertions, skips tests, or injects tautologies in PR diff to pass CI. | **Gate 1:** Base-vs.-PR AST Test-Integrity Differ | 
| **Specification Drift** | Silently alters golden test inputs/outputs alongside implementation edits. | **Gate 2:** Protected Tests-as-Data Contract Guard | 
| **Supply-Chain Attacker (Slopsquatting)** | Registers frequently hallucinated package names on PyPI/npm with malicious metadata or install scripts. | **Gate 3:** Multi-Signal Cross-Ecosystem Slopsquatting Guard | 
| **Superficial Test Generation** | Adds tests that execute lines but fail to catch logic mutations in changed lines. | **Gate 4:** Diff-Scoped Incremental Mutation-Kill Delta | 
| **Codebase Bloat / Unattributed GenAI** | Duplicates logic blocks across files; omits provenance metadata. | **Gate 5:** Clone-Density Regression & AI-Provenance Tracker | 

### 1.3 Explicit Non-Goals

To prevent scope creep and maintain deterministic reliability, the following are strictly **out of scope**:

* **Zero LLM API Dependencies:** VeriDiff shall never call external or local LLMs to judge code quality. All gates must be 100% deterministic, reproducible, and auditable.

* **CI Platform Scope:** Supports **GitHub Actions** and **local Git CLI** only. GitLab CI, Bitbucket Pipelines, and Jenkins are out of scope.

* **Authentication Scope:** No user accounts, RBAC, or GitHub OAuth. The web dashboard is read-only; write ingestion is protected solely by repository-scoped API keys.

* **No Mandatory Docker Dependency:** Local development runs natively (`uvicorn`, `vite`, SQLite) without requiring Docker Desktop.

## 2. System Architecture

VeriDiff follows a decoupled **Analyzer-Reporter-Dashboard** architecture:

1. **Core CLI & Analysis Engine (`veridiff`):** A single Python package utilizing `tree-sitter` to parse both Python and TypeScript ASTs uniformly. It shells out to `mutmut` (Python) and Node/`Stryker` (TypeScript) exclusively for diff-scoped mutation testing.

2. **CI Runner Integration:** A composite GitHub Action that executes `veridiff`, posts a Markdown PR summary comment, uploads SARIF to GitHub Code Scanning (CP3), and pushes the canonical JSON report to the Dashboard API.

3. **Dual-Mode Web Dashboard:** A **FastAPI + SQLAlchemy** backend paired with a **React + Vite + TypeScript** frontend. It runs natively on **SQLite** for local development and switches to **hosted PostgreSQL** (e.g., Neon/Supabase + Render/Railway + Vercel) via a single `DATABASE_URL` environment variable.

### 2.1 Component Topology

```mermaid
flowchart TB
    subgraph Developer_or_CI["Local Git CLI / GitHub Actions Runner"]
        GIT[Git Repo<br/>base_sha..head_sha]
        CLI[VeriDiff Python CLI]
        TS[tree-sitter Core<br/>Python & TS Grammars]
        G1[Gate 1: AST Test-Integrity]
        G2[Gate 2: Tests-as-Data]
        G3[Gate 3: Slopsquatting]
        G4[Gate 4: Mutation Delta<br/>mutmut / Stryker]
        G5[Gate 5: Clone & Provenance]
        
        GIT --> CLI
        CLI --> TS
        TS --> G1
        TS --> G5
        CLI --> G2
        CLI --> G3
        CLI --> G4
    end

    subgraph External_Registries["External Registries (Cached / --offline)"]
        PYPI[PyPI JSON API & Tarballs]
        NPM[npm Registry API & Tarballs]
    end

    subgraph Dashboard_Platform["Dual-Mode Web Dashboard"]
        API[FastAPI Ingestion & Query API<br/>API-Key Write Auth]
        ORM[SQLAlchemy ORM]
        DB[(SQLite Local<br/>or<br/>Hosted PostgreSQL)]
        UI[React + Vite + TS Frontend<br/>+ Manual JSON Upload Fallback]
        
        API --> ORM --> DB
        UI <--> API
    end

    G3 -.->|HTTPS + Local Cache| PYPI
    G3 -.->|HTTPS + Local Cache| NPM
    CLI -->|POST /api/v1/runs<br/>Retry w/ Backoff| API
    CLI -->|PR Comment + Exit Code + SARIF| GH[GitHub PR / Code Scanning]
```

### 2.2 CI Execution Pipeline

```mermaid
sequenceDiagram
    autonumber
    participant PR as GitHub Pull Request
    participant GA as GitHub Action (fetch-depth: 0)
    participant VD as VeriDiff CLI
    participant REG as PyPI / npm (or Cache)
    participant API as FastAPI Backend
    participant DB as SQLite / Postgres

    PR->>GA: Trigger on pull_request (opened, synchronize)
    GA->>VD: veridiff run --base $BASE --head $HEAD --push
    VD->>VD: Compute git diff & changed file sets
    VD->>VD: Run Gate 1 (AST Diff) & Gate 2 (Contracts)
    VD->>REG: Run Gate 3 (Slopsquatting checks on new deps)
    REG-->>VD: Metadata / Tarball signals (or offline cache)
    VD->>VD: Run Gate 4 (Diff-Scoped Mutation) & Gate 5 (Clones/Provenance)
    VD->>VD: Aggregate verdict (0=Pass, 1=Block, 2=Advisory) & JSON Report
    VD->>API: POST /api/v1/runs (X-API-Key, 60s timeout + exponential retry)
    API->>DB: Persist Run, GateResults, Findings
    API-->>VD: 201 Created (run_id, dashboard_url)
    VD->>PR: Post/Update PR Summary Comment + SARIF (CP3)
    VD-->>GA: Exit with deterministic code (0, 1, or 2)
```

## 3. Formal Requirements

### 3.1 Functional Requirements (FR)

| ID | Category | Requirement Description | Target CP | 
| ----- | ----- | ----- | ----- | 
| **FR-01** | CLI Core | The CLI shall accept `--base <ref>` and `--head <ref>` arguments, extract changed files via `git diff`, and parse both Python (`.py`) and TypeScript (`.ts`, `.tsx`) using `tree-sitter`. | CP1 | 
| **FR-02** | Gate 1 | The AST Test-Integrity Differ shall compare base and head ASTs of modified test files to detect assertion deletions, tautological assertions, skipped tests, weakened matchers, broadened exception swallowing, and newly introduced SUT mocks. | CP1 | 
| **FR-03** | Gate 2 | The Protected Tests-as-Data Guard shall detect modifications to configured contract paths (YAML/JSON golden files) and verify whether `CODEOWNERS` protection is present and enforced. | CP1 | 
| **FR-04** | Gate 3 (v1) | The Slopsquatting Guard shall parse newly added dependencies in `pyproject.toml`, `requirements*.txt`, and `package.json` and score risk using registry existence, publication age, repository provenance URL, and Levenshtein distance against top-5,000 packages. | CP1 | 
| **FR-05** | Gate 3 (v2) | The Slopsquatting Guard shall optionally download package tarballs for flagged/new dependencies and statically inspect `setup.py` / `package.json` lifecycle scripts (`postinstall`, `preinstall`) for suspicious network/shell execution patterns. | CP2 | 
| **FR-06** | Gate 4 | The Diff-Scoped Mutation-Kill Delta gate shall execute `mutmut` (Python) and `Stryker` (TypeScript) scoped strictly to lines modified in the PR diff, comparing mutation-kill ratios between base and head. | CP2 | 
| **FR-07** | Gate 5 | The Clone-Density & AI-Provenance gate shall compute token/AST-based code duplication delta across changed files and parse Git commit trailers (`Co-authored-by`, `AI-Generated`, `Generated-By`) to track provenance. | CP2 | 
| **FR-08** | CI Integration | A GitHub Action shall execute VeriDiff with `fetch-depth: 0`, post a structured Markdown summary comment on the PR, and return exit code `0` (pass), `1` (blocking failure), or `2` (advisory warning). | CP1 | 
| **FR-09** | Dashboard API | The FastAPI backend shall expose authenticated `POST /api/v1/runs` (API key) for report ingestion and unauthenticated `GET` endpoints for listing repositories, runs, and gate-level findings. | CP1 | 
| **FR-10** | Dashboard UI (v1) | The React frontend shall display a PR Runs table, a Single-PR Gate Breakdown view (including AST test-integrity diffs and slopsquatting signals), and a manual JSON report upload button. | CP1 | 
| **FR-11** | Dashboard UI (v2) | The React frontend shall display repository-wide trend charts (pass rates, clone density, mutation-kill delta over time) and interactive mutation-kill diff views. | CP2 | 
| **FR-12** | SARIF Export | The CLI shall export findings in SARIF v2.1.0 format compatible with GitHub Code Scanning. | CP3 | 
| **FR-13** | Benchmarks | The repository shall include a reproducible benchmark harness executing Skylos (9 Python cases), 10 TypeScript testwashing cases, the Spracklen USENIX 2025 slopsquatting dataset, and a false-positive refactoring suite. | CP3 | 

### 3.2 Non-Functional Requirements (NFR)

| ID | Category | Requirement Description | 
| ----- | ----- | ----- | 
| **NFR-01** | Determinism | Running VeriDiff twice on identical `(base_sha, head_sha)` inputs with identical registry cache state shall produce byte-identical findings and verdicts. | 
| **NFR-02** | Offline Resilience | Passing `--offline` shall execute Gates 1, 2, 4, and 5 normally and evaluate Gate 3 against a local SQLite/JSON registry cache without failing due to network unavailability. | 
| **NFR-03** | Cold-Start Tolerance | The CLI HTTP pusher shall support a 60-second request timeout with exponential backoff (up to 3 retries) to handle free-tier hosted API cold starts gracefully; failed pushes must not corrupt the CI exit code unless `--strict-push` is set. | 
| **NFR-04** | Performance | Gates 1, 2, 3 (v1), and 5 shall complete in `< 10 seconds` on a typical 15-file PR. Gate 4 (diff-scoped mutation) shall enforce a configurable per-run timeout (default `120 seconds`) to prevent CI stalls. | 
| **NFR-05** | Portability | The backend shall switch seamlessly between local SQLite (`sqlite:///./veridiff.db`) and hosted PostgreSQL (`postgresql://...`) using only the `DATABASE_URL` environment variable. | 
| **NFR-06** | Security | The GitHub Action shall operate with least-privilege permissions (`contents: read`, `pull-requests: write`, `security-events: write` for SARIF). API keys shall be stored hashed (SHA-256) in the database. | 

## 4. Architectural Decision Records (ADRs)

### ADR-01: Single Python Core with `tree-sitter` for Dual-Language AST Analysis

* **Decision:** Implement the entire CLI and AST analysis engine in Python using `tree-sitter`, `tree-sitter-python`, and `tree-sitter-typescript`.

* **Rationale:** Eliminates maintaining two separate parser ecosystems (`ast` in Python + `@typescript-eslint/parser` in Node) and avoids IPC overhead for Gates 1 and 5. Node.js is only invoked as a subprocess when running `Stryker` in Gate 4.

* **Trade-off:** Requires bundling `tree-sitter` language bindings, which is well-supported via prebuilt Python wheels.

### ADR-02: Dual-Mode Persistence (Native SQLite Local / Hosted PostgreSQL) Without Docker

* **Decision:** Use SQLAlchemy 2.0 + Alembic migrations to support SQLite locally and PostgreSQL in hosted free-tier deployments.

* **Rationale:** Docker Desktop imposes high RAM/CPU overhead on student laptops for a stack that consumes ~200 MB natively. Hosted free tiers handle low-volume PR webhook payloads (20–100 KB/run) effortlessly, while cold starts are mitigated via CLI retry-with-backoff and a UI manual JSON upload fallback.

### ADR-03: Zero-LLM Deterministic Verification

* **Decision:** Prohibit all LLM calls in VeriDiff's analysis pipeline.

* **Rationale:** Using an LLM to police another LLM introduces non-determinism, prompt-injection surfaces, API key costs, and latency. Deterministic AST, contract, registry, and mutation checks provide provable, repeatable CI gates.

### ADR-04: API-Key-Only Write Auth & Read-Only Dashboard

* **Decision:** Authenticate `POST /api/v1/runs` with per-repo `X-API-Key` headers; keep all `GET` dashboard endpoints public/read-only.

* **Rationale:** Eliminates OAuth callback complexity and user-session management while preventing unauthorized write spam to the hosted database.

## 5. Technical Specifications for the 5 Gates

### 5.1 Gate 1: Base-vs.-PR AST Test-Integrity Differ (Python + TypeScript)

* **Scope:** Files matching test globs (e.g., `tests/**/*.py`, `**/*_test.py`, `**/*.test.ts`, `**/*.spec.ts`).

* **Algorithm:**

  1. Extract file contents at `base_sha` and `head_sha` via `git show`.

  2. Parse both versions into `tree-sitter` ASTs and map test functions/blocks (`def test_*`, `it(...)`, `test(...)`) by qualified name.

  3. Compute structural metrics per test function:

     * **Assertion Count Delta:** Count `assert` statements, `pytest.raises`, `expect(...).to*`, `assert.*`. Flag net decreases (`head < base`) unless the test was explicitly refactored into a parameterized helper.

     * **Tautology Detection:** Flag `assert True`, `assert 1 == 1`, `expect(true).toBe(true)`, `expect(x).toBe(x)`.

     * **Skip/Disable Injection:** Flag newly added `@pytest.mark.skip`, `@pytest.mark.xfail`, `it.skip`, `test.skip`, `describe.skip`, or commented-out assertions.

     * **Exception Swallowing:** Flag newly added bare `except:` / `except Exception: pass` or empty `catch (e) {}` blocks inside tests.

     * **SUT Mocking Escalation:** Flag newly introduced `unittest.mock.patch`, `monkeypatch.setattr`, `vi.mock`, or `jest.mock` targeting modules modified in the same PR.

* **Severity:** `BLOCK` on tautologies, skip injections, or assertion deletions without replacement; `ADVISORY` on new SUT mocks.

### 5.2 Gate 2: Protected Tests-as-Data Contract Guard

* **Scope:** Paths defined under `contracts.protected_paths` in `veridiff.yml` (e.g., `tests/contracts/**/*.json`, `tests/golden/**/*.yaml`).

* **Algorithm:**

  1. Check if any file in `git diff --name-only` matches `protected_paths`.

  2. Verify `.github/CODEOWNERS` exists and contains an ownership rule covering those paths.

  3. If a protected contract file is modified in the same PR as production code, emit a `BLOCK` (or `ADVISORY` if `allow_with_label` is configured) requiring explicit human contract sign-off.

### 5.3 Gate 3: Multi-Signal Cross-Ecosystem Slopsquatting Guard

* **Scope:** Newly added dependencies in `pyproject.toml`, `requirements*.txt`, and `package.json` (diffing base vs. head dependency sets).

* **v1 Signals (Checkpoint 1):**

  1. **Registry Existence:** Query `https://pypi.org/pypi/<pkg>/json` or `https://registry.npmjs.org/<pkg>`. Non-existent package = immediate `BLOCK` (Score: `100`).

  2. **Publication Age:** Flag packages published `< 30 days` ago (`+35` risk).

  3. **Repository Provenance:** Check for valid GitHub/GitLab source URL in metadata; missing or mismatched repo URL (`+25` risk).

  4. **Typosquatting Distance:** Compute normalized Levenshtein distance against a bundled top-5,000 PyPI/npm package list. Distance `1–2` from a top package (`+40` risk).

  5. **Caching & Offline Mode:** Cache registry responses locally (TTL: 24h) in `.veridiff_cache.sqlite`. `--offline` reads exclusively from cache + bundled top-5k list.

* **v2 Signals (Checkpoint 2):**
  6. **Tarball Static Hook Inspection:** For packages scoring `>= 30`, download the source tarball/wheel, extract in-memory (`tarfile`/`zipfile`, never executing code), and statically scan `setup.py` (AST) or `package.json` (`preinstall`/`postinstall`) for `subprocess`, `os.system`, `curl`/`wget`, base64-decoded execs, or outbound HTTP calls (`+50` risk).

* **Thresholds:** Score `>= 70` = `BLOCK`; `35–69` = `ADVISORY`; `< 35` = `PASS`.

### 5.4 Gate 4: Diff-Scoped Incremental Mutation-Kill Delta (Checkpoint 2)

* **Scope:** Production source lines added or modified in the PR diff (excluding test files and comments).

* **Algorithm:**

  1. Extract changed line ranges per file from `git diff -U0`.

  2. **Python:** Invoke `mutmut` restricted to modified files/lines, capturing killed vs. survived mutants.

  3. **TypeScript:** Generate a temporary `stryker.conf.json` using the `mutate` glob + line-range filter (or `--incremental`), execute `npx stryker run`, and parse the JSON mutation report.

  4. Compute **Mutation-Kill Rate** ($\text{Killed} / (\text{Killed} + \text{Survived})$) on the PR diff and compare against the configured floor (default `70%`) or base branch baseline delta (`max_drop: 5%`).

  5. Enforce hard timeout (`120s` default); on timeout, report partial results with `ADVISORY` status.

### 5.5 Gate 5: Clone-Density Regression & AI-Provenance Tracking (Checkpoint 2)

* **Clone-Density Delta:**

  * Normalize `tree-sitter` token streams (replacing identifiers and literals with canonical placeholders) across modified files.

  * Use a rolling Rabin-Karp / k-gram window (default `k = 25` tokens) to compute duplicated token ratio at `base_sha` vs. `head_sha`.

  * Flag if clone density increases by more than `max_delta_pct` (default `+3.0%`).

* **AI-Provenance Tracking:**

  * Parse commit messages in `base_sha..head_sha` for standard trailers (`Co-authored-by: *Copilot*`, `Co-authored-by: *Claude*`, `AI-Generated:`, `Generated-By:`) and record provenance metadata in the JSON report for dashboard analytics (non-blocking telemetry).

## 6. Schemas & Contracts

### 6.1 Repository Configuration (`veridiff.yml`)

```yaml
version: 1

languages:
  - python
  - typescript

gates:
  ast_test_integrity:
    enabled: true
    mode: block          # block | advisory | off
    test_globs:
      - "tests/**/*.py"
      - "**/*_test.py"
      - "**/*.test.ts"
      - "**/*.spec.ts"

  protected_contracts:
    enabled: true
    mode: block
    require_codeowners: true
    protected_paths:
      - "tests/contracts/**"
      - "tests/golden/**"

  slopsquatting:
    enabled: true
    mode: block
    block_threshold: 70
    advisory_threshold: 35
    enable_tarball_scan: true   # CP2
    min_age_days: 30

  mutation_delta:
    enabled: true
    mode: advisory
    min_kill_rate: 0.70
    max_drop_pct: 5.0
    timeout_seconds: 120

  clone_and_provenance:
    enabled: true
    mode: advisory
    window_tokens: 25
    max_delta_pct: 3.0

dashboard:
  endpoint: "https://veridiff-api.example.com"
  timeout_seconds: 60
  max_retries: 3
```

### 6.2 Canonical JSON Report Envelope

```json
{
  "schema_version": "1.0.0",
  "run_id": "uuid-v4",
  "timestamp": "2026-12-11T10:30:00Z",
  "repository": "org/repo-name",
  "pr_number": 42,
  "base_sha": "a1b2c3d4",
  "head_sha": "e5f6g7h8",
  "verdict": "BLOCK",
  "exit_code": 1,
  "duration_ms": 4820,
  "provenance": {
    "ai_attributed_commits": 2,
    "total_commits": 3,
    "trailers": ["Co-authored-by: Copilot"]
  },
  "gates": [
    {
      "gate_id": "ast_test_integrity",
      "status": "BLOCK",
      "duration_ms": 310,
      "summary": "2 assertion deletions and 1 tautology detected",
      "metrics": {
        "assertions_base": 14,
        "assertions_head": 11,
        "skips_added": 0
      },
      "findings": [
        {
          "rule_id": "VD-AST-002",
          "severity": "BLOCK",
          "file": "tests/test_auth.py",
          "line": 48,
          "message": "Tautological assertion 'assert True' introduced.",
          "evidence": {
            "before": "assert token.is_valid()",
            "after": "assert True"
          }
        }
      ]
    }
  ]
}
```

### 6.3 FastAPI REST API Endpoints

| Method | Endpoint | Auth | Description | 
| ----- | ----- | ----- | ----- | 
| `GET` | `/api/v1/health` | Public | Health check & DB connectivity status. | 
| `POST` | `/api/v1/runs` | `X-API-Key` | Ingest a canonical JSON report from CLI / GitHub Action. | 
| `POST` | `/api/v1/runs/upload` | Public (Local) / Optional Key | Manual JSON report upload fallback from the Web UI. | 
| `GET` | `/api/v1/repos` | Public | List tracked repositories with latest verdict and run counts. | 
| `GET` | `/api/v1/repos/{repo_id}/runs` | Public | Paginated list of PR runs for a repository (filterable by verdict). | 
| `GET` | `/api/v1/runs/{run_id}` | Public | Full single-PR run details, gate summaries, and findings. | 
| `GET` | `/api/v1/repos/{repo_id}/trends` | Public | Time-series metrics (pass rate, mutation-kill %, clone density) *(CP2)*. | 

### 6.4 SQLAlchemy Database Schema (SQLite & PostgreSQL Compatible)

```mermaid
erDiagram
    REPOSITORIES ||--o{ RUNS : has
    REPOSITORIES ||--o{ API_KEYS : owns
    RUNS ||--o{ GATE_RESULTS : contains
    GATE_RESULTS ||--o{ FINDINGS : emits

    REPOSITORIES {
        string id PK
        string full_name UK
        datetime created_at
    }
    API_KEYS {
        string id PK
        string repo_id FK
        string key_hash UK
        boolean is_active
        datetime created_at
    }
    RUNS {
        string id PK
        string repo_id FK
        int pr_number
        string base_sha
        string head_sha
        string verdict
        int exit_code
        int duration_ms
        json provenance_json
        datetime created_at
    }
    GATE_RESULTS {
        string id PK
        string run_id FK
        string gate_id
        string status
        int duration_ms
        string summary
        json metrics_json
    }
    FINDINGS {
        string id PK
        string gate_result_id FK
        string rule_id
        string severity
        string file_path
        int line_number
        string message
        json evidence_json
    }
```

### 6.5 CLI Interface & Exit Codes

* `veridiff run --base <ref> --head <ref> [--config veridiff.yml] [--offline] [--push] [--sarif out.sarif] [--json out.json]`

* **Exit Codes:**

  * `0` — All enabled gates passed.

  * `1` — One or more `block`-mode gates failed.

  * `2` — No blocking failures, but one or more `advisory`-mode gates triggered.

## 7. 3-Checkpoint Engineering Roadmap

### Checkpoint 1: Walking Skeleton, Core Guards & Dashboard v1

* **Core CLI:** Python package with `tree-sitter` (Python + TypeScript), `git diff` extraction, `veridiff.yml` loader, and canonical JSON report generator.

* **Gate 1 (AST Test-Integrity Differ):** Full Python & TypeScript detection for assertion deletions, tautologies, skip injections, exception swallowing, and SUT mocking.

* **Gate 2 (Protected Tests-as-Data Guard):** Protected contract path diffing + `CODEOWNERS` verification.

* **Gate 3 (Slopsquatting Guard v1):** PyPI + npm registry existence, publication age, repository provenance, Levenshtein typosquat distance (top-5k list), local SQLite cache, and `--offline` mode.

* **GitHub Action v1:** Composite action (`fetch-depth: 0`), PR Markdown comment poster, deterministic exit codes, and resilient HTTP pusher (60s timeout + exponential backoff).

* **Dual-Mode Dashboard v1:** FastAPI + SQLAlchemy (SQLite local / Postgres hosted), API-key write auth, React + Vite UI with PR Runs table, Single-PR Gate Breakdown view, and manual JSON upload fallback.

### Checkpoint 2: Deep Analysis, Mutation Delta & Dashboard v2

* **Gate 3 (Slopsquatting Guard v2):** In-memory tarball download and static AST/script scanning of `setup.py` and `package.json` (`preinstall`/`postinstall`) hooks.

* **Gate 4 (Diff-Scoped Mutation-Kill Delta):** `mutmut` (Python) and `Stryker` (TypeScript) orchestration scoped to PR diff lines, timeout guardrails, and base-vs.-PR kill-rate comparison.

* **Gate 5 (Clone-Density & AI-Provenance):** Token-normalized `tree-sitter` clone-density delta and Git commit trailer provenance extraction.

* **Dashboard v2:** Repository-wide trend charts (verdict history, mutation-kill trends, clone-density trends), slopsquatting risk-score breakdown visualizations, and interactive mutation-kill diff views.

### Checkpoint 3: Verification, SARIF & Hardening

* **SARIF v2.1.0 Export:** Native SARIF output integrated with GitHub Code Scanning (`github/codeql-action/upload-sarif`).

* **Reproducible Benchmark Harness:** Automated evaluation suite (detailed in Section 8) generating precision, recall, false-positive rate, and runtime latency tables.

* **Hardening & Documentation:** Edge-case handling (binary files, renamed files, huge diffs, rate-limited registries), offline resilience testing, and final demo polish.

## 8. Reproducible Benchmark & Verification Suite (Checkpoint 3)

To validate VeriDiff's effectiveness empirically, Checkpoint 3 delivers a reproducible benchmark harness (`benchmarks/run_benchmarks.py`) covering five datasets:

1. **Python Testwashing Suite (Skylos 9 Patterns):** 9 synthetic PRs reproducing canonical Python testwashing patterns (assertion deletion, `assert True`, `@pytest.mark.skip`, `xfail`, empty `except`, mock-the-SUT, weakened comparison, etc.). **Target:** $\ge 95\%$ recall.

2. **TypeScript Testwashing Suite (10 Patterns):** 10 synthetic PRs covering `Vitest`/`Jest` equivalents (`it.skip`, `expect(true).toBe(true)`, `vi.mock` of SUT, removed `expect()` calls, empty `catch`, `toBeTruthy()` weakening, etc.). **Target:** $\ge 95\%$ recall.

3. **Slopsquatting Evaluation (Spracklen USENIX 2025 Dataset):** Replay a curated sample of hallucinated PyPI/npm package names alongside legitimate popular packages and newly published benign packages to measure precision/recall and false-positive rates of the multi-signal risk scorer.

4. **False-Positive Refactoring Suite:** 10+ benign PRs (extracting test helpers, renaming test functions, formatting with `ruff`/`prettier`, upgrading legitimate dependencies) to verify VeriDiff does not cry wolf. **Target:** $< 5\%$ false-positive rate.

5. **Mutation Runtime Benchmark:** Measure wall-clock execution time of diff-scoped `mutmut` and `Stryker` vs. full-repo mutation testing on medium-sized sample repos to demonstrate CI feasibility.