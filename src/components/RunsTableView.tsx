import {
  AlertTriangle,
  Check,
  ChevronRight,
  GitCommitHorizontal,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { RunSummary, Verdict } from '../types/report';
import {
  computeRunStats,
  filterRuns,
  formatDuration,
  formatShortSha,
  formatTimestamp,
} from '../utils/reportValidation';
import { StatusLabel } from './StatusLabel';

interface RunsTableViewProps {
  title: string;
  runs: RunSummary[];
  loading: boolean;
  error: string | null;
  onSelectRun: (runId: string) => void;
  onOpenUpload: () => void;
  onRetry: () => void;
}

const VERDICT_OPTIONS: Array<{ value: 'ALL' | Verdict; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'BLOCK', label: 'Block' },
  { value: 'ADVISORY', label: 'Advisory' },
  { value: 'PASS', label: 'Pass' },
];

const GATE_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: 'All Gates' },
  { value: 'ast_test_integrity', label: 'AST' },
  { value: 'protected_contracts', label: 'Contracts' },
  { value: 'slopsquatting', label: 'Slopsquat' },
];

function extractAiAgentLabel(trailers: string[] | undefined): string | null {
  if (!trailers || trailers.length === 0) return null;
  const joined = trailers.join(' ').toLowerCase();
  if (joined.includes('copilot')) return 'Copilot';
  if (joined.includes('claude')) return 'Claude';
  if (joined.includes('cursor')) return 'Cursor';
  if (joined.includes('codex')) return 'Codex';
  if (joined.includes('gemini')) return 'Gemini';
  return 'AI-Assisted';
}

function GateInlineCell({ label, status }: { label: string; status: Verdict }) {
  if (status === 'BLOCK') {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-red-700 dark:text-[#E56B6F]">
        <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'ADVISORY') {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-700 dark:text-[#D9A04A]">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-500 dark:text-zinc-500">
      <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-[#3FA876]" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function RunsTableView({
  title,
  runs,
  loading,
  error,
  onSelectRun,
  onOpenUpload,
  onRetry,
}: RunsTableViewProps) {
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | Verdict>('ALL');
  const [gateFilter, setGateFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const stats = useMemo(() => computeRunStats(runs), [runs]);
  const filteredRuns = useMemo(
    () => filterRuns(runs, verdictFilter, searchQuery, gateFilter),
    [runs, verdictFilter, searchQuery, gateFilter]
  );

  const hasActiveFilters =
    verdictFilter !== 'ALL' || gateFilter !== 'ALL' || searchQuery.trim().length > 0;

  const passPct = stats.total > 0 ? (stats.passed / stats.total) * 100 : 0;
  const advPct = stats.total > 0 ? (stats.advisory / stats.total) * 100 : 0;
  const blockPct = stats.total > 0 ? (stats.blocked / stats.total) * 100 : 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-[#EDEDEF]">
            {title}
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Deterministic zero-LLM verification across AST test-integrity, protected contracts, and supply-chain dependencies.
          </p>
        </div>
        {!loading && stats.total > 0 && (
          <div className="text-xs font-mono text-zinc-500 dark:text-zinc-500 tabular-nums whitespace-nowrap">
            {stats.aiAttributedRuns} of {stats.total} runs AI-attributed · {stats.totalFindings} findings
          </div>
        )}
      </div>

      {/* Executive Telemetry Band: Left KPI Strip + Distribution Bar | Right Gate Trigger Breakdown */}
      <section
        aria-label="Pull request verification summary"
        className="grid grid-cols-1 lg:grid-cols-12 gap-5"
      >
        <div className="lg:col-span-7 border border-zinc-200/90 dark:border-white/[0.08] rounded-lg bg-white dark:bg-[#111113] flex flex-col justify-between overflow-hidden">
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200/80 dark:divide-white/[0.06] flex-1">
            <div className="px-5 py-4 flex flex-col justify-center">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-500">Total Runs</p>
              <div className="mt-1.5">
                <p className="font-mono text-2xl font-semibold text-zinc-950 dark:text-[#EDEDEF] tabular-nums">
                  {loading ? '—' : stats.total}
                </p>
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-500 tabular-nums">
                  {loading ? 'Loading...' : `${stats.totalFindings} total findings`}
                </p>
              </div>
            </div>

            <div className="px-5 py-4 flex flex-col justify-center">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-500">Blocked PRs</p>
              <div className="mt-1.5">
                <p className="font-mono text-2xl font-semibold text-zinc-950 dark:text-[#EDEDEF] tabular-nums">
                  {loading ? '—' : stats.blocked}
                </p>
                <p className="mt-1 text-[11px] text-red-700 dark:text-[#E56B6F] tabular-nums">
                  {loading ? 'Loading...' : `${stats.blockRatePct}% block rate`}
                </p>
              </div>
            </div>

            <div className="px-5 py-4 flex flex-col justify-center">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-500">Advisory PRs</p>
              <div className="mt-1.5">
                <p className="font-mono text-2xl font-semibold text-zinc-950 dark:text-[#EDEDEF] tabular-nums">
                  {loading ? '—' : stats.advisory}
                </p>
                <p className="mt-1 text-[11px] text-amber-700 dark:text-[#D9A04A]">
                  Review flagged
                </p>
              </div>
            </div>

            <div className="px-5 py-4 flex flex-col justify-center">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-500">Pass Rate</p>
              <div className="mt-1.5">
                <p className="font-mono text-2xl font-semibold text-zinc-950 dark:text-[#EDEDEF] tabular-nums">
                  {loading ? '—' : `${stats.passRatePct}%`}
                </p>
                <p className="mt-1 text-[11px] text-emerald-700 dark:text-[#49B983] tabular-nums">
                  {loading ? 'Loading...' : `${stats.passed} clean merges`}
                </p>
              </div>
            </div>
          </div>

          {/* Verdict Proportion Strip */}
          <div className="px-5 py-3 border-t border-zinc-200/80 dark:border-white/[0.06] bg-zinc-50/70 dark:bg-white/[0.02] space-y-2">
            <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-500">
              <span className="font-medium text-zinc-700 dark:text-zinc-400">Verdict Distribution</span>
              <span className="font-mono tabular-nums">
                {stats.passed} pass · {stats.advisory} advisory · {stats.blocked} block
              </span>
            </div>
            <div className="h-1 w-full rounded-full bg-zinc-200/80 dark:bg-white/[0.07] overflow-hidden flex">
              {passPct > 0 && (
                <div
                  className="h-full bg-emerald-600/85 dark:bg-[#3FA876] transition-all duration-200"
                  style={{ width: `${passPct}%` }}
                  title={`Pass: ${stats.passed}`}
                />
              )}
              {advPct > 0 && (
                <div
                  className="h-full bg-amber-500/85 dark:bg-[#C9943E] transition-all duration-200"
                  style={{ width: `${advPct}%` }}
                  title={`Advisory: ${stats.advisory}`}
                />
              )}
              {blockPct > 0 && (
                <div
                  className="h-full bg-red-600/85 dark:bg-[#D1565A] transition-all duration-200"
                  style={{ width: `${blockPct}%` }}
                  title={`Block: ${stats.blocked}`}
                />
              )}
            </div>
          </div>
        </div>

        {/* Gate Trigger Breakdown */}
        <div className="lg:col-span-5 border border-zinc-200/90 dark:border-white/[0.08] rounded-lg bg-white dark:bg-[#111113] p-5 flex flex-col justify-between space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-medium text-zinc-900 dark:text-zinc-200">
              Gate Trigger Breakdown
            </h2>
            {gateFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setGateFilter('ALL')}
                className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white underline underline-offset-2"
              >
                Reset filter
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {stats.gateBreakdown.map((g) => {
              const isSelected = gateFilter === g.gateId;
              const blockW = stats.total > 0 ? (g.blocked / stats.total) * 100 : 0;
              const advW = stats.total > 0 ? (g.advisory / stats.total) * 100 : 0;
              return (
                <button
                  key={g.gateId}
                  type="button"
                  onClick={() => setGateFilter(isSelected ? 'ALL' : g.gateId)}
                  aria-pressed={isSelected}
                  className={`w-full text-left rounded-md px-2.5 py-2 -mx-2.5 transition-colors focus-visible:outline-2 focus-visible:outline-zinc-500 ${
                    isSelected
                      ? 'bg-zinc-100 dark:bg-white/[0.07]'
                      : 'hover:bg-zinc-50 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-medium text-zinc-800 dark:text-zinc-300">
                      {g.label}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-500 tabular-nums">
                      {g.blocked > 0 && (
                        <span className="text-red-700 dark:text-[#E56B6F] font-medium">
                          {g.blocked} block
                        </span>
                      )}
                      {g.blocked > 0 && g.advisory > 0 && ' · '}
                      {g.advisory > 0 && (
                        <span className="text-amber-700 dark:text-[#D9A04A] font-medium">
                          {g.advisory} adv
                        </span>
                      )}
                      {g.triggered === 0 && (
                        <span className="text-emerald-700 dark:text-[#49B983]">0 triggered</span>
                      )}
                    </span>
                  </div>
                  <div className="h-1 w-full rounded-full bg-zinc-100 dark:bg-white/[0.06] overflow-hidden flex">
                    {blockW > 0 && (
                      <div className="h-full bg-red-600/85 dark:bg-[#D1565A]" style={{ width: `${blockW}%` }} />
                    )}
                    {advW > 0 && (
                      <div className="h-full bg-amber-500/85 dark:bg-[#C9943E]" style={{ width: `${advW}%` }} />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Filter by verdict"
            className="inline-flex items-center gap-0.5 p-1 bg-zinc-200/70 dark:bg-[#141417] dark:border dark:border-white/[0.06] rounded-lg"
          >
            {VERDICT_OPTIONS.map((opt) => {
              const active = verdictFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setVerdictFilter(opt.value)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white dark:bg-[#232329] text-zinc-950 dark:text-zinc-100 shadow-2xs dark:ring-1 dark:ring-white/[0.08]'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label="Filter by triggered gate"
            className="inline-flex items-center gap-0.5 p-1 bg-zinc-200/70 dark:bg-[#141417] dark:border dark:border-white/[0.06] rounded-lg"
          >
            {GATE_FILTER_OPTIONS.map((opt) => {
              const active = gateFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setGateFilter(opt.value)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white dark:bg-[#232329] text-zinc-950 dark:text-zinc-100 shadow-2xs dark:ring-1 dark:ring-white/[0.08]'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="relative w-full md:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search pull requests"
            placeholder="Search PR #, repo, SHA, or agent..."
            className="w-full rounded-md border border-zinc-200/90 dark:border-white/[0.08] bg-white dark:bg-[#111113] pl-9 pr-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:border-zinc-400 dark:focus:border-white/[0.2] focus:outline-none"
          />
        </div>
      </div>

      {/* Error state */}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 border border-red-200 dark:border-[#432227] bg-red-50/80 dark:bg-[#231417] rounded-lg px-4 py-3 text-sm text-red-800 dark:text-[#E5989B]"
        >
          <span>Failed to load PR runs: {error}</span>
          <button
            type="button"
            onClick={onRetry}
            className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-[#161619] border border-red-200 dark:border-white/[0.1] rounded-md text-red-800 dark:text-zinc-200 hover:bg-red-50 dark:hover:bg-white/[0.06] whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* PR Runs Data Grid */}
      <div className="border border-zinc-200/90 dark:border-white/[0.08] rounded-lg overflow-hidden bg-white dark:bg-[#111113]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50/80 dark:bg-white/[0.02] text-[11px] font-medium text-zinc-500 dark:text-zinc-500">
                <th scope="col" className="py-2.5 px-4">
                  Pull Request
                </th>
                <th scope="col" className="py-2.5 px-4">
                  Verdict
                </th>
                <th scope="col" className="py-2.5 px-4">
                  Gate Matrix
                </th>
                <th scope="col" className="py-2.5 px-4">
                  Commit Diff
                </th>
                <th scope="col" className="py-2.5 px-4 text-right">
                  Findings
                </th>
                <th scope="col" className="py-2.5 px-4 text-right">
                  Duration
                </th>
                <th scope="col" className="py-2.5 px-4 text-right">
                  Evaluated
                </th>
                <th scope="col" className="py-2.5 px-3 w-10">
                  <span className="sr-only">Inspect</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200/70 dark:divide-white/[0.05] text-sm">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={`skel-${i}`} className="h-12">
                    <td className="px-4 py-3">
                      <div className="h-4 w-40 bg-zinc-100 dark:bg-white/[0.05] rounded" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 w-16 bg-zinc-100 dark:bg-white/[0.05] rounded" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 w-44 bg-zinc-100 dark:bg-white/[0.05] rounded" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 w-28 bg-zinc-100 dark:bg-white/[0.05] rounded" />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="h-4 w-8 bg-zinc-100 dark:bg-white/[0.05] rounded ml-auto" />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="h-4 w-14 bg-zinc-100 dark:bg-white/[0.05] rounded ml-auto" />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="h-4 w-24 bg-zinc-100 dark:bg-white/[0.05] rounded ml-auto" />
                    </td>
                    <td className="px-3 py-3" />
                  </tr>
                ))
              ) : filteredRuns.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-14 text-center">
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {hasActiveFilters
                        ? 'No PR runs match the current filters.'
                        : 'No VeriDiff runs ingested yet.'}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-500">
                      {hasActiveFilters ? (
                        'Adjust your verdict filter, gate filter, or search term to see matching runs.'
                      ) : (
                        <>
                          Run <code className="font-mono text-zinc-700 dark:text-zinc-300">veridiff run --push</code> in CI or upload a canonical JSON report manually.
                        </>
                      )}
                    </p>
                    <div className="mt-4">
                      {hasActiveFilters ? (
                        <button
                          type="button"
                          onClick={() => {
                            setVerdictFilter('ALL');
                            setGateFilter('ALL');
                            setSearchQuery('');
                          }}
                          className="px-3.5 py-2 text-xs font-medium text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-white/[0.1] rounded-md hover:bg-zinc-50 dark:hover:bg-white/[0.05]"
                        >
                          Clear Filters
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={onOpenUpload}
                          className="px-3.5 py-2 text-xs font-medium text-white dark:text-zinc-950 bg-zinc-900 dark:bg-zinc-100 rounded-md hover:bg-zinc-800 dark:hover:bg-white"
                        >
                          Upload First JSON Report
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRuns.map((run) => {
                  const g1 = run.gate_statuses?.ast_test_integrity ?? 'PASS';
                  const g2 = run.gate_statuses?.protected_contracts ?? 'PASS';
                  const g3 = run.gate_statuses?.slopsquatting ?? 'PASS';
                  const prLabel = run.pr_number !== null ? `PR #${run.pr_number}` : 'Local Diff';
                  const aiAgent = extractAiAgentLabel(run.provenance?.trailers);

                  return (
                    <tr
                      key={run.run_id}
                      className="group hover:bg-zinc-50/90 dark:hover:bg-white/[0.025] transition-colors"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelectRun(run.run_id)}
                          className="text-left focus-visible:outline-2 focus-visible:outline-zinc-500 rounded"
                        >
                          <div className="font-medium text-zinc-950 dark:text-[#EDEDEF] group-hover:underline underline-offset-4 decoration-zinc-400 dark:decoration-zinc-600 transition-colors">
                            {prLabel}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-zinc-500 dark:text-zinc-500">
                            <span>{run.repository}</span>
                            {aiAgent && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-zinc-600 dark:text-zinc-400">{aiAgent}</span>
                              </>
                            )}
                          </div>
                        </button>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusLabel status={run.verdict} />
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <GateInlineCell label="AST" status={g1} />
                          <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">·</span>
                          <GateInlineCell label="Contracts" status={g2} />
                          <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">·</span>
                          <GateInlineCell label="Slopsquat" status={g3} />
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap font-mono text-xs text-zinc-600 dark:text-zinc-400 tabular-nums">
                        <span className="inline-flex items-center gap-1.5">
                          <GitCommitHorizontal className="h-3.5 w-3.5 text-zinc-400 dark:text-zinc-600 shrink-0" aria-hidden="true" />
                          <span>
                            {formatShortSha(run.base_sha)}..{formatShortSha(run.head_sha)}
                          </span>
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap text-right font-mono text-xs font-medium tabular-nums">
                        <span
                          className={
                            run.findings_count > 0
                              ? 'text-zinc-950 dark:text-[#EDEDEF]'
                              : 'text-zinc-400 dark:text-zinc-600 font-normal'
                          }
                        >
                          {run.findings_count}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap text-right font-mono text-xs text-zinc-600 dark:text-zinc-400 tabular-nums">
                        {formatDuration(run.duration_ms)}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap text-right font-mono text-xs text-zinc-500 dark:text-zinc-500 tabular-nums">
                        {formatTimestamp(run.timestamp)}
                      </td>

                      <td className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectRun(run.run_id)}
                          aria-label={`Inspect ${prLabel} in ${run.repository}`}
                          className="inline-flex items-center justify-center p-1.5 text-zinc-400 dark:text-zinc-600 group-hover:text-zinc-950 dark:group-hover:text-zinc-200 rounded focus-visible:outline-2 focus-visible:outline-zinc-500 transition-colors"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
