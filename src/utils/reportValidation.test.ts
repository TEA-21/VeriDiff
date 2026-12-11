import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRunStats,
  filterRuns,
  formatDuration,
  generatePrMarkdown,
  validateReportPayload,
} from './reportValidation';
import type { RunSummary, VeriDiffReport } from '../types/report';

test('validateReportPayload accepts a canonical VeriDiff report', () => {
  const sample = {
    schema_version: '1.0.0',
    run_id: 'run-123',
    timestamp: '2026-12-11T10:30:00Z',
    repository: 'acme/payments',
    pr_number: 42,
    base_sha: 'a1b2c3d4',
    head_sha: 'e5f6g7h8',
    verdict: 'BLOCK',
    exit_code: 1,
    duration_ms: 820,
    provenance: { ai_attributed_commits: 1, total_commits: 2, trailers: ['Co-authored-by: Copilot'] },
    gates: [
      {
        gate_id: 'ast_test_integrity',
        status: 'BLOCK',
        duration_ms: 210,
        summary: '1 tautology detected',
        metrics: { assertions_base: 5, assertions_head: 5 },
        findings: [],
      },
    ],
  };

  const result = validateReportPayload(sample);
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
  assert.equal(result.report?.repository, 'acme/payments');
});

test('validateReportPayload rejects missing required fields and invalid verdicts', () => {
  const res = validateReportPayload({
    repository: '',
    verdict: 'UNKNOWN',
    exit_code: 9,
    gates: 'not-an-array',
  });
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 4);
});

test('computeRunStats calculates blocked, advisory, passed, and pass rate accurately', () => {
  const runs: RunSummary[] = [
    {
      run_id: '1',
      repo_id: 'r1',
      repository: 'acme/api',
      pr_number: 10,
      base_sha: 'aaaaaaa',
      head_sha: 'bbbbbbb',
      verdict: 'BLOCK',
      exit_code: 1,
      duration_ms: 500,
      findings_count: 2,
      gate_statuses: { ast_test_integrity: 'BLOCK' },
      provenance: { ai_attributed_commits: 1, total_commits: 1, trailers: [] },
      timestamp: '2026-12-11T10:00:00Z',
    },
    {
      run_id: '2',
      repo_id: 'r1',
      repository: 'acme/api',
      pr_number: 11,
      base_sha: 'ccccccc',
      head_sha: 'ddddddd',
      verdict: 'PASS',
      exit_code: 0,
      duration_ms: 300,
      findings_count: 0,
      gate_statuses: { ast_test_integrity: 'PASS' },
      provenance: { ai_attributed_commits: 0, total_commits: 1, trailers: [] },
      timestamp: '2026-12-11T10:10:00Z',
    },
    {
      run_id: '3',
      repo_id: 'r1',
      repository: 'acme/api',
      pr_number: 12,
      base_sha: 'eeeeeee',
      head_sha: 'fffffff',
      verdict: 'ADVISORY',
      exit_code: 2,
      duration_ms: 420,
      findings_count: 1,
      gate_statuses: { slopsquatting: 'ADVISORY' },
      provenance: { ai_attributed_commits: 1, total_commits: 2, trailers: [] },
      timestamp: '2026-12-11T10:20:00Z',
    },
    {
      run_id: '4',
      repo_id: 'r1',
      repository: 'acme/api',
      pr_number: 13,
      base_sha: '1111111',
      head_sha: '2222222',
      verdict: 'PASS',
      exit_code: 0,
      duration_ms: 280,
      findings_count: 0,
      gate_statuses: { ast_test_integrity: 'PASS' },
      provenance: { ai_attributed_commits: 0, total_commits: 1, trailers: [] },
      timestamp: '2026-12-11T10:30:00Z',
    },
  ];

  const stats = computeRunStats(runs);
  assert.equal(stats.total, 4);
  assert.equal(stats.blocked, 1);
  assert.equal(stats.advisory, 1);
  assert.equal(stats.passed, 2);
  assert.equal(stats.passRatePct, 50);
  assert.equal(stats.aiAttributedRuns, 2);
  assert.equal(stats.totalFindings, 3);
  assert.equal(stats.gateBreakdown[0].blocked, 1);

  assert.equal(filterRuns(runs, 'BLOCK', '').length, 1);
  assert.equal(filterRuns(runs, 'ALL', '#12').length, 1);
  assert.equal(filterRuns(runs, 'PASS', 'dddd').length, 1);
  assert.equal(filterRuns(runs, 'ALL', '', 'slopsquatting').length, 1);
});

test('formatDuration and generatePrMarkdown produce deterministic output', () => {
  assert.equal(formatDuration(450), '450 ms');
  assert.equal(formatDuration(1450), '1.45 s');

  const report: VeriDiffReport = {
    schema_version: '1.0.0',
    run_id: 'run-1',
    timestamp: '2026-12-11T10:00:00Z',
    repository: 'acme/api',
    pr_number: 7,
    base_sha: '1234567890',
    head_sha: 'abcdef1234',
    verdict: 'BLOCK',
    exit_code: 1,
    duration_ms: 610,
    provenance: { ai_attributed_commits: 1, total_commits: 1, trailers: [] },
    gates: [
      {
        gate_id: 'ast_test_integrity',
        status: 'BLOCK',
        duration_ms: 300,
        summary: '1 tautology',
        metrics: {},
        findings: [
          {
            rule_id: 'VD-AST-002',
            severity: 'BLOCK',
            file: 'tests/test_auth.py',
            line: 14,
            message: 'Tautology detected',
            evidence: { before: 'assert ok', after: 'assert True' },
          },
        ],
      },
    ],
  };

  const md = generatePrMarkdown(report);
  assert.ok(md.includes('<!-- veridiff-pr-summary -->'));
  assert.ok(md.includes('VD-AST-002'));
  assert.ok(md.includes('tests/test_auth.py:14'));
});
