export type Verdict = 'PASS' | 'ADVISORY' | 'BLOCK';
export type FindingSeverity = 'ADVISORY' | 'BLOCK';

export interface FindingEvidence {
  before?: string;
  after?: string;
  contract_path?: string;
  production_files?: string[];
  codeowners?: string[];
  codeowners_present?: boolean;
  modified_contracts?: string[];
  package?: string;
  ecosystem?: string;
  risk_score?: number;
  reasons?: string[];
  signals?: SlopsquattingSignals;
  [key: string]: unknown;
}

export interface SlopsquattingSignals {
  registry_exists: boolean;
  registry_source: string;
  published_at: string | null;
  age_days: number | null;
  repo_url: string | null;
  closest_top_package: string | null;
  levenshtein_distance: number | null;
}

export interface SlopsquattingPackageEval {
  package: string;
  ecosystem: 'pypi' | 'npm' | string;
  manifest_file: string;
  line: number;
  risk_score: number;
  reasons: string[];
  signals: SlopsquattingSignals;
}

export interface Finding {
  rule_id: string;
  severity: FindingSeverity;
  file: string;
  line: number;
  message: string;
  evidence: FindingEvidence;
}

export interface GateResult {
  gate_id: string;
  status: Verdict;
  duration_ms: number;
  summary: string;
  metrics: Record<string, unknown>;
  findings: Finding[];
}

export interface ProvenanceInfo {
  ai_attributed_commits: number;
  total_commits: number;
  trailers: string[];
}

export interface VeriDiffReport {
  schema_version: string;
  run_id: string;
  repo_id?: string;
  timestamp: string;
  repository: string;
  pr_number: number | null;
  base_sha: string;
  head_sha: string;
  verdict: Verdict;
  exit_code: number;
  duration_ms: number;
  provenance: ProvenanceInfo;
  gates: GateResult[];
}

export interface RepoSummary {
  id: string;
  full_name: string;
  run_count: number;
  latest_verdict: Verdict | null;
  latest_run_at: string | null;
  created_at: string;
}

export interface RunSummary {
  run_id: string;
  repo_id: string;
  repository: string;
  pr_number: number | null;
  base_sha: string;
  head_sha: string;
  verdict: Verdict;
  exit_code: number;
  duration_ms: number;
  findings_count: number;
  gate_statuses: Record<string, Verdict>;
  provenance: ProvenanceInfo;
  timestamp: string;
}
