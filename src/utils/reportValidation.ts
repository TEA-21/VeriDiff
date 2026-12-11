import type { RunSummary, Verdict, VeriDiffReport } from '../types/report';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  report?: VeriDiffReport;
}

const VALID_VERDICTS = new Set<string>(['PASS', 'ADVISORY', 'BLOCK']);

export function validateReportPayload(raw: unknown): ValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Report must be a JSON object.'] };
  }

  const obj = raw as Record<string, unknown>;

  if (typeof obj.repository !== 'string' || !obj.repository.trim()) {
    errors.push('Field "repository" must be a non-empty string (e.g., "org/repo").');
  }
  if (typeof obj.base_sha !== 'string' || !obj.base_sha.trim()) {
    errors.push('Field "base_sha" must be a non-empty commit SHA or ref.');
  }
  if (typeof obj.head_sha !== 'string' || !obj.head_sha.trim()) {
    errors.push('Field "head_sha" must be a non-empty commit SHA or ref.');
  }
  if (typeof obj.verdict !== 'string' || !VALID_VERDICTS.has(obj.verdict)) {
    errors.push('Field "verdict" must be one of "PASS", "ADVISORY", or "BLOCK".');
  }
  if (typeof obj.exit_code !== 'number' || ![0, 1, 2].includes(obj.exit_code)) {
    errors.push('Field "exit_code" must be 0 (PASS), 1 (BLOCK), or 2 (ADVISORY).');
  }
  if (!Array.isArray(obj.gates)) {
    errors.push('Field "gates" must be an array of gate results.');
  } else {
    obj.gates.forEach((g, idx) => {
      if (!g || typeof g !== 'object') {
        errors.push(`Gate at index ${idx} must be an object.`);
        return;
      }
      const gate = g as Record<string, unknown>;
      if (typeof gate.gate_id !== 'string' || !gate.gate_id.trim()) {
        errors.push(`Gate at index ${idx} is missing "gate_id".`);
      }
      if (typeof gate.status !== 'string' || !VALID_VERDICTS.has(gate.status)) {
        errors.push(`Gate at index ${idx} has invalid "status".`);
      }
      if (!Array.isArray(gate.findings)) {
        errors.push(`Gate at index ${idx} must include a "findings" array.`);
      }
    });
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const normalized: VeriDiffReport = {
    schema_version: typeof obj.schema_version === 'string' ? obj.schema_version : '1.0.0',
    run_id: typeof obj.run_id === 'string' && obj.run_id.trim() ? obj.run_id : '',
    timestamp:
      typeof obj.timestamp === 'string' && obj.timestamp.trim()
        ? obj.timestamp
        : new Date().toISOString(),
    repository: String(obj.repository).trim(),
    pr_number: typeof obj.pr_number === 'number' ? obj.pr_number : null,
    base_sha: String(obj.base_sha).trim(),
    head_sha: String(obj.head_sha).trim(),
    verdict: obj.verdict as Verdict,
    exit_code: obj.exit_code as number,
    duration_ms: typeof obj.duration_ms === 'number' ? Math.max(0, obj.duration_ms) : 0,
    provenance:
      obj.provenance && typeof obj.provenance === 'object'
        ? {
            ai_attributed_commits: Number(
              (obj.provenance as Record<string, unknown>).ai_attributed_commits ?? 0
            ),
            total_commits: Number((obj.provenance as Record<string, unknown>).total_commits ?? 0),
            trailers: Array.isArray((obj.provenance as Record<string, unknown>).trailers)
              ? ((obj.provenance as Record<string, unknown>).trailers as string[])
              : [],
          }
        : { ai_attributed_commits: 0, total_commits: 0, trailers: [] },
    gates: obj.gates as VeriDiffReport['gates'],
  };

  return { valid: true, errors: [], report: normalized };
}

export interface GateBreakdownStat {
  gateId: string;
  label: string;
  blocked: number;
  advisory: number;
  passed: number;
  triggered: number;
}

export interface RunStats {
  total: number;
  blocked: number;
  advisory: number;
  passed: number;
  passRatePct: number;
  blockRatePct: number;
  aiAttributedRuns: number;
  totalFindings: number;
  gateBreakdown: GateBreakdownStat[];
}

export function computeRunStats(runs: RunSummary[]): RunStats {
  const total = runs.length;
  const blocked = runs.filter((r) => r.verdict === 'BLOCK').length;
  const advisory = runs.filter((r) => r.verdict === 'ADVISORY').length;
  const passed = runs.filter((r) => r.verdict === 'PASS').length;
  const passRatePct = total === 0 ? 0 : Math.round((passed / total) * 100);
  const blockRatePct = total === 0 ? 0 : Math.round((blocked / total) * 100);
  const aiAttributedRuns = runs.filter(
    (r) => (r.provenance?.ai_attributed_commits ?? 0) > 0
  ).length;
  const totalFindings = runs.reduce((acc, r) => acc + (r.findings_count ?? 0), 0);

  const gateDefs = [
    { gateId: 'ast_test_integrity', label: 'Gate 1 · AST Integrity' },
    { gateId: 'protected_contracts', label: 'Gate 2 · Contracts' },
    { gateId: 'slopsquatting', label: 'Gate 3 · Slopsquatting' },
  ];

  const gateBreakdown: GateBreakdownStat[] = gateDefs.map(({ gateId, label }) => {
    let gBlocked = 0;
    let gAdvisory = 0;
    let gPassed = 0;
    for (const r of runs) {
      const st = r.gate_statuses?.[gateId] ?? 'PASS';
      if (st === 'BLOCK') gBlocked += 1;
      else if (st === 'ADVISORY') gAdvisory += 1;
      else gPassed += 1;
    }
    return {
      gateId,
      label,
      blocked: gBlocked,
      advisory: gAdvisory,
      passed: gPassed,
      triggered: gBlocked + gAdvisory,
    };
  });

  return {
    total,
    blocked,
    advisory,
    passed,
    passRatePct,
    blockRatePct,
    aiAttributedRuns,
    totalFindings,
    gateBreakdown,
  };
}

export function filterRuns(
  runs: RunSummary[],
  verdictFilter: 'ALL' | Verdict,
  searchQuery: string,
  gateFilter: string = 'ALL'
): RunSummary[] {
  const q = searchQuery.trim().toLowerCase();
  return runs.filter((run) => {
    if (verdictFilter !== 'ALL' && run.verdict !== verdictFilter) {
      return false;
    }
    if (gateFilter !== 'ALL') {
      const gateStatus = run.gate_statuses?.[gateFilter] ?? 'PASS';
      if (gateStatus === 'PASS') return false;
    }
    if (!q) return true;
    const prText = run.pr_number !== null ? `#${run.pr_number}` : '';
    const trailers = (run.provenance?.trailers ?? []).join(' ');
    const haystack = [
      run.repository,
      prText,
      String(run.pr_number ?? ''),
      run.base_sha,
      run.head_sha,
      run.run_id,
      run.verdict,
      trailers,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatShortSha(sha: string): string {
  return sha.slice(0, 7);
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export const GATE_METADATA: Record<string, { title: string; shortTitle: string; description: string }> = {
  ast_test_integrity: {
    title: 'Gate 1: AST Test-Integrity Differ',
    shortTitle: 'AST Integrity',
    description:
      'Compares base and head ASTs of modified Python and TypeScript test files for assertion deletions, tautologies, skips, exception swallowing, and SUT mocking.',
  },
  protected_contracts: {
    title: 'Gate 2: Protected Contracts Guard',
    shortTitle: 'Contracts',
    description:
      'Monitors protected tests-as-data golden files and verifies CODEOWNERS enforcement when modified alongside production code.',
  },
  slopsquatting: {
    title: 'Gate 3: Slopsquatting Guard',
    shortTitle: 'Slopsquatting',
    description:
      'Scores newly added PyPI and npm dependencies across registry existence, publication age, repository provenance, and Levenshtein typosquat distance.',
  },
};

export function generatePrMarkdown(report: VeriDiffReport): string {
  const lines = [
    '<!-- veridiff-pr-summary -->',
    `## VeriDiff Verification Report — **${report.verdict} (Exit ${report.exit_code})**`,
    '',
    `- **Repository:** \`${report.repository}\``,
    `- **Commit Range:** \`${formatShortSha(report.base_sha)}..${formatShortSha(report.head_sha)}\``,
    `- **Duration:** \`${formatDuration(report.duration_ms)}\``,
    '',
    '| Gate | Status | Duration | Summary |',
    '| :--- | :--- | ---: | :--- |',
  ];

  for (const gate of report.gates) {
    const label = GATE_METADATA[gate.gate_id]?.title ?? gate.gate_id;
    lines.push(`| ${label} | **${gate.status}** | \`${gate.duration_ms} ms\` | ${gate.summary} |`);
  }

  const allFindings = report.gates.flatMap((g) => g.findings);
  if (allFindings.length > 0) {
    lines.push('', '### Findings', '');
    for (const f of allFindings) {
      lines.push(`- **[${f.severity}] \`${f.rule_id}\`** (\`${f.file}:${f.line}\`) — ${f.message}`);
    }
  }
  return lines.join('\n');
}
