import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileCode2,
  GitCommitHorizontal,
  ShieldCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { GateResult, SlopsquattingPackageEval, VeriDiffReport } from '../types/report';
import {
  formatDuration,
  formatShortSha,
  formatTimestamp,
  GATE_METADATA,
  generatePrMarkdown,
} from '../utils/reportValidation';
import { StatusLabel } from './StatusLabel';

interface RunDetailViewProps {
  report: VeriDiffReport;
  onBack: () => void;
}

function renderAstMetrics(gate: GateResult) {
  const m = gate.metrics ?? {};
  const assertionsBase = Number(m.assertions_base ?? 0);
  const assertionsHead = Number(m.assertions_head ?? 0);
  const delta = assertionsHead - assertionsBase;
  const skips = Number(m.skips_added ?? 0);
  const tautologies = Number(m.tautologies_added ?? 0);
  const mocks = Number(m.mocks_added ?? 0);

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 border border-zinc-200/80 dark:border-white/[0.07] rounded-md divide-y sm:divide-y-0 sm:divide-x divide-zinc-200/80 dark:divide-white/[0.06] bg-zinc-50/70 dark:bg-white/[0.02]">
      <div className="px-4 py-3">
        <p className="text-xs text-zinc-500 dark:text-zinc-500">Assertions (Base → Head)</p>
        <p className="mt-1 font-mono text-sm font-medium text-zinc-950 dark:text-[#EDEDEF] tabular-nums">
          {assertionsBase} → {assertionsHead}{' '}
          <span
            className={
              delta < 0
                ? 'text-red-700 dark:text-[#E56B6F]'
                : 'text-emerald-700 dark:text-[#49B983]'
            }
          >
            ({delta >= 0 ? `+${delta}` : delta})
          </span>
        </p>
      </div>
      <div className="px-4 py-3">
        <p className="text-xs text-zinc-500 dark:text-zinc-500">Tautologies Added</p>
        <p
          className={`mt-1 font-mono text-sm font-medium tabular-nums ${
            tautologies > 0
              ? 'text-red-700 dark:text-[#E56B6F]'
              : 'text-zinc-950 dark:text-[#EDEDEF]'
          }`}
        >
          {tautologies}
        </p>
      </div>
      <div className="px-4 py-3">
        <p className="text-xs text-zinc-500 dark:text-zinc-500">Skips / Disables Added</p>
        <p
          className={`mt-1 font-mono text-sm font-medium tabular-nums ${
            skips > 0
              ? 'text-red-700 dark:text-[#E56B6F]'
              : 'text-zinc-950 dark:text-[#EDEDEF]'
          }`}
        >
          {skips}
        </p>
      </div>
      <div className="px-4 py-3">
        <p className="text-xs text-zinc-500 dark:text-zinc-500">New SUT Mocks</p>
        <p
          className={`mt-1 font-mono text-sm font-medium tabular-nums ${
            mocks > 0
              ? 'text-amber-700 dark:text-[#D9A04A]'
              : 'text-zinc-950 dark:text-[#EDEDEF]'
          }`}
        >
          {mocks}
        </p>
      </div>
    </div>
  );
}

function renderContractsMetrics(gate: GateResult) {
  const m = gate.metrics ?? {};
  const protectedCount = Number(m.protected_files_modified ?? 0);
  const prodCount = Number(m.production_files_modified ?? 0);
  const codeownersPresent = Boolean(m.codeowners_present);
  const coveredCount = Number(m.covered_contract_files ?? 0);

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 border border-zinc-200/80 dark:border-white/[0.07] rounded-md divide-y sm:divide-y-0 sm:divide-x divide-zinc-200/80 dark:divide-white/[0.06] bg-zinc-50/70 dark:bg-white/[0.02]">
      <div className="px-4 py-3">
        <p className="text-xs text-zinc-500 dark:text-zinc-500">Protected Contracts Changed</p>
        <p
          className={`mt-1 font-mono text-sm font-medium tabular-nums ${
            protectedCount > 0
              ? 'text-red-700 dark:text-[#E56B6F]'
              : 'text-zinc-950 dark:text-[#EDEDEF]'
          }`}
        >
          {protectedCount}
        </p>
      </div>
      <div className="px-4 py-3">
        <p className="text-xs text-zinc-500 dark:text-zinc-500">Production Files Changed</p>
        <p className="mt-1 font-mono text-sm font-medium text-zinc-950 dark:text-[#EDEDEF] tabular-nums">
          {prodCount}
        </p>
      </div>
      <div className="px-4 py-3">
        <p className="text-xs text-zinc-500 dark:text-zinc-500">CODEOWNERS File</p>
        <p
          className={`mt-1 font-mono text-sm font-medium ${
            codeownersPresent
              ? 'text-emerald-700 dark:text-[#49B983]'
              : 'text-red-700 dark:text-[#E56B6F]'
          }`}
        >
          {codeownersPresent ? 'Present' : 'Missing'}
        </p>
      </div>
      <div className="px-4 py-3">
        <p className="text-xs text-zinc-500 dark:text-zinc-500">Owner-Covered Contracts</p>
        <p className="mt-1 font-mono text-sm font-medium text-zinc-950 dark:text-[#EDEDEF] tabular-nums">
          {coveredCount} / {protectedCount}
        </p>
      </div>
    </div>
  );
}

function renderSlopsquattingTable(gate: GateResult) {
  const packages = Array.isArray(gate.metrics?.packages)
    ? (gate.metrics.packages as SlopsquattingPackageEval[])
    : [];

  if (packages.length === 0) {
    return (
      <p className="text-sm text-zinc-500 dark:text-zinc-500">
        No newly added Python or npm dependencies detected in manifest diffs.
      </p>
    );
  }

  return (
    <div className="border border-zinc-200/80 dark:border-white/[0.07] rounded-md overflow-hidden">
      <div className="px-4 py-2.5 bg-zinc-50/80 dark:bg-white/[0.025] border-b border-zinc-200/80 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-500">
        <span className="font-medium text-zinc-700 dark:text-zinc-300">
          4-Signal Supply-Chain Risk Evaluation
        </span>
        <span className="font-mono tabular-nums">
          Thresholds: &lt;35 Pass · 35–69 Advisory · ≥70 Block
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-200/80 dark:border-white/[0.06] bg-zinc-50/50 dark:bg-white/[0.015] text-zinc-500 dark:text-zinc-500 font-medium">
              <th scope="col" className="py-2.5 px-3.5">Package</th>
              <th scope="col" className="py-2.5 px-3.5">Ecosystem</th>
              <th scope="col" className="py-2.5 px-3.5">Registry Existence</th>
              <th scope="col" className="py-2.5 px-3.5 text-right">Age (Days)</th>
              <th scope="col" className="py-2.5 px-3.5">Repo Provenance</th>
              <th scope="col" className="py-2.5 px-3.5">Typosquat Match</th>
              <th scope="col" className="py-2.5 px-3.5 text-right">Risk Score</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200/70 dark:divide-white/[0.05]">
            {packages.map((pkg) => {
              const sig = pkg.signals;
              const scoreColor =
                pkg.risk_score >= 70
                  ? 'text-red-700 dark:text-[#E56B6F] font-medium'
                  : pkg.risk_score >= 35
                  ? 'text-amber-700 dark:text-[#D9A04A] font-medium'
                  : 'text-emerald-700 dark:text-[#49B983] font-medium';
              const barColor =
                pkg.risk_score >= 70
                  ? 'bg-red-600/85 dark:bg-[#D1565A]'
                  : pkg.risk_score >= 35
                  ? 'bg-amber-500/85 dark:bg-[#C9943E]'
                  : 'bg-emerald-600/85 dark:bg-[#3FA876]';

              return (
                <tr key={`${pkg.ecosystem}-${pkg.package}`} className="bg-white dark:bg-[#111113]">
                  <td className="py-3 px-3.5 font-mono font-medium text-zinc-950 dark:text-[#EDEDEF] whitespace-nowrap">
                    {pkg.package}
                    <div className="text-[11px] font-normal text-zinc-500 dark:text-zinc-500">
                      {pkg.manifest_file}:{pkg.line}
                    </div>
                  </td>
                  <td className="py-3 px-3.5 font-mono uppercase text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                    {pkg.ecosystem}
                  </td>
                  <td className="py-3 px-3.5 whitespace-nowrap">
                    {sig.registry_exists ? (
                      <span className="text-emerald-700 dark:text-[#49B983] font-medium">
                        Exists ({sig.registry_source})
                      </span>
                    ) : (
                      <span className="text-red-700 dark:text-[#E56B6F] font-medium">
                        404 Not Found (+100)
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {sig.age_days === null || sig.age_days === undefined ? (
                      <span className="text-zinc-400 dark:text-zinc-600">—</span>
                    ) : (
                      <span
                        className={
                          sig.age_days < 30
                            ? 'text-amber-700 dark:text-[#D9A04A] font-medium'
                            : 'text-zinc-700 dark:text-zinc-300'
                        }
                      >
                        {sig.age_days}d{sig.age_days < 30 ? ' (+35)' : ''}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3.5 max-w-[210px] truncate font-mono text-zinc-600 dark:text-zinc-400">
                    {sig.repo_url ? (
                      <span title={sig.repo_url}>{sig.repo_url.replace(/^https?:\/\//, '')}</span>
                    ) : (
                      <span className="text-amber-700 dark:text-[#D9A04A] font-medium">Missing (+25)</span>
                    )}
                  </td>
                  <td className="py-3 px-3.5 font-mono whitespace-nowrap">
                    {sig.closest_top_package &&
                    sig.levenshtein_distance &&
                    sig.levenshtein_distance > 0 ? (
                      <span className="text-red-700 dark:text-[#E56B6F] font-medium">
                        d={sig.levenshtein_distance} → {sig.closest_top_package} (+40)
                      </span>
                    ) : sig.levenshtein_distance === 0 ? (
                      <span className="text-emerald-700 dark:text-[#49B983]">Exact top pkg</span>
                    ) : (
                      <span className="text-zinc-400 dark:text-zinc-600">None</span>
                    )}
                  </td>
                  <td className="py-3 px-3.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center justify-end gap-2.5">
                      <div className="relative w-24 h-1.5 bg-zinc-100 dark:bg-white/[0.07] rounded-full overflow-hidden">
                        <div
                          className={`h-full ${barColor}`}
                          style={{ width: `${Math.min(100, pkg.risk_score)}%` }}
                        />
                        <span
                          aria-hidden="true"
                          className="absolute top-0 bottom-0 left-[35%] w-px bg-zinc-400/70 dark:bg-white/25"
                        />
                        <span
                          aria-hidden="true"
                          className="absolute top-0 bottom-0 left-[70%] w-px bg-zinc-600/80 dark:bg-white/40"
                        />
                      </div>
                      <span className={`font-mono tabular-nums w-12 text-right ${scoreColor}`}>
                        {pkg.risk_score}/100
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function RunDetailView({ report, onBack }: RunDetailViewProps) {
  const [selectedGateId, setSelectedGateId] = useState<string>('ALL');
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [copiedSha, setCopiedSha] = useState(false);

  const visibleGates = useMemo(() => {
    if (selectedGateId === 'ALL') return report.gates;
    return report.gates.filter((g) => g.gate_id === selectedGateId);
  }, [report.gates, selectedGateId]);

  const prTitle = report.pr_number !== null ? `Pull Request #${report.pr_number}` : 'Local Git Diff';
  const totalFindings = report.gates.reduce((sum, g) => sum + g.findings.length, 0);

  const handleCopyMarkdown = async () => {
    const md = generatePrMarkdown(report);
    try {
      await navigator.clipboard.writeText(md);
      setCopiedMarkdown(true);
      setTimeout(() => setCopiedMarkdown(false), 1800);
    } catch {
      setCopiedMarkdown(false);
    }
  };

  const handleCopySha = async () => {
    try {
      await navigator.clipboard.writeText(`${report.base_sha}..${report.head_sha}`);
      setCopiedSha(true);
      setTimeout(() => setCopiedSha(false), 1500);
    } catch {
      setCopiedSha(false);
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `veridiff-${report.repository.replace('/', '-')}-pr-${report.pr_number ?? 'local'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors focus-visible:outline-2 focus-visible:outline-zinc-500 rounded"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to PR Runs</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#111113] border border-zinc-200/90 dark:border-white/[0.09] rounded-md hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
          >
            {copiedMarkdown ? (
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-[#49B983]" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-500" aria-hidden="true" />
            )}
            <span>{copiedMarkdown ? 'Copied Markdown' : 'Copy PR Comment'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#111113] border border-zinc-200/90 dark:border-white/[0.09] rounded-md hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-500" aria-hidden="true" />
            <span>Download JSON</span>
          </button>
        </div>
      </div>

      {/* Executive PR Summary Header */}
      <section className="border border-zinc-200/90 dark:border-white/[0.08] rounded-lg bg-white dark:bg-[#111113] overflow-hidden">
        <div className="p-5 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-[#EDEDEF]">
                {prTitle}
              </h1>
              <StatusLabel status={report.verdict} size="sm" />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-500 font-mono">
              <span className="text-zinc-800 dark:text-zinc-200 font-medium">
                {report.repository}
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={handleCopySha}
                title="Copy commit range"
                className="inline-flex items-center gap-1 hover:text-zinc-950 dark:hover:text-zinc-200 transition-colors"
              >
                <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {formatShortSha(report.base_sha)}..{formatShortSha(report.head_sha)}
                </span>
                {copiedSha && <Check className="h-3 w-3 text-emerald-600 dark:text-[#49B983]" aria-hidden="true" />}
              </button>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Exit {report.exit_code}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{totalFindings} findings</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatDuration(report.duration_ms)}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatTimestamp(report.timestamp)}</span>
            </div>
          </div>

          {report.provenance && report.provenance.total_commits > 0 && (
            <div className="text-left sm:text-right text-xs text-zinc-500 dark:text-zinc-500">
              <div className="font-mono tabular-nums text-zinc-800 dark:text-zinc-300 font-medium">
                AI-attributed commits: {report.provenance.ai_attributed_commits} /{' '}
                {report.provenance.total_commits}
              </div>
              {report.provenance.trailers.length > 0 && (
                <div className="mt-0.5 font-mono text-[11px] text-zinc-500 dark:text-zinc-500">
                  {report.provenance.trailers[0]}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4-Column Interactive Gate Selector Strip */}
        <div
          role="tablist"
          aria-label="Filter gate breakdown"
          className="grid grid-cols-1 md:grid-cols-4 border-t border-zinc-200/80 dark:border-white/[0.06] divide-y md:divide-y-0 md:divide-x divide-zinc-200/80 dark:divide-white/[0.06] bg-zinc-50/70 dark:bg-white/[0.02]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedGateId === 'ALL'}
            onClick={() => setSelectedGateId('ALL')}
            className={`px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-zinc-500 ${
              selectedGateId === 'ALL'
                ? 'bg-white dark:bg-[#18181C] border-b-2 border-b-zinc-900 dark:border-b-zinc-200'
                : 'hover:bg-white/70 dark:hover:bg-white/[0.03] border-b-2 border-b-transparent'
            }`}
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-900 dark:text-zinc-100">All Gates</span>
              <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-500 tabular-nums">
                {report.gates.length} active
              </span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-500 truncate font-mono tabular-nums">
              {totalFindings} finding(s) · {formatDuration(report.duration_ms)}
            </p>
          </button>

          {report.gates.map((gate) => {
            const meta = GATE_METADATA[gate.gate_id];
            const active = selectedGateId === gate.gate_id;
            return (
              <button
                key={gate.gate_id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedGateId(gate.gate_id)}
                className={`px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-zinc-500 ${
                  active
                    ? 'bg-white dark:bg-[#18181C] border-b-2 border-b-zinc-900 dark:border-b-zinc-200'
                    : 'hover:bg-white/70 dark:hover:bg-white/[0.03] border-b-2 border-b-transparent'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    {meta?.shortTitle ?? gate.gate_id}
                  </span>
                  <StatusLabel status={gate.status} />
                </div>
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-500 truncate font-mono tabular-nums">
                  {gate.findings.length} finding(s) · {formatDuration(gate.duration_ms)}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Gate Breakdown Sections */}
      <div className="space-y-6">
        {visibleGates.map((gate) => {
          const meta = GATE_METADATA[gate.gate_id];
          return (
            <section
              key={gate.gate_id}
              aria-label={meta?.title ?? gate.gate_id}
              className="border border-zinc-200/90 dark:border-white/[0.08] rounded-lg bg-white dark:bg-[#111113] overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-zinc-200/80 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-3">
                    <h2 className="text-base font-semibold text-zinc-950 dark:text-[#EDEDEF]">
                      {meta?.title ?? gate.gate_id}
                    </h2>
                    <StatusLabel status={gate.status} />
                  </div>
                  <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{gate.summary}</p>
                </div>
                <span className="font-mono text-xs text-zinc-500 dark:text-zinc-500 tabular-nums">
                  {formatDuration(gate.duration_ms)}
                </span>
              </div>

              <div className="p-5 space-y-5">
                {gate.gate_id === 'ast_test_integrity' && renderAstMetrics(gate)}
                {gate.gate_id === 'protected_contracts' && renderContractsMetrics(gate)}
                {gate.gate_id === 'slopsquatting' && renderSlopsquattingTable(gate)}

                {gate.findings.length === 0 ? (
                  <div className="flex items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400 py-1">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-[#49B983] shrink-0" aria-hidden="true" />
                    <span>Zero findings emitted by this gate.</span>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {gate.findings.map((finding, idx) => (
                      <article
                        key={`${finding.rule_id}-${finding.file}-${finding.line}-${idx}`}
                        className="border border-zinc-200/80 dark:border-white/[0.07] rounded-md overflow-hidden bg-white dark:bg-[#0D0D10]"
                      >
                        <div className="px-4 py-2.5 bg-zinc-50/90 dark:bg-white/[0.025] border-b border-zinc-200/80 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                            <StatusLabel status={finding.severity} />
                            <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">·</span>
                            <span className="font-medium text-zinc-900 dark:text-zinc-200">
                              {finding.rule_id}
                            </span>
                            <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
                              <FileCode2 className="h-3.5 w-3.5 text-zinc-400 dark:text-zinc-600" aria-hidden="true" />
                              {finding.file}:{finding.line}
                            </span>
                          </div>
                        </div>

                        <div className="p-4 space-y-3">
                          <p className="text-sm text-zinc-800 dark:text-zinc-300">
                            {finding.message}
                          </p>

                          {/* GitHub/Graphite-style Split AST Code Diff */}
                          {(finding.evidence?.before || finding.evidence?.after) && (
                            <div className="grid grid-cols-1 md:grid-cols-2 border border-zinc-200/80 dark:border-white/[0.07] rounded-md overflow-hidden text-xs font-mono">
                              <div className="bg-red-50/70 dark:bg-[#1E1315] border-b md:border-b-0 md:border-r border-zinc-200/80 dark:border-white/[0.07]">
                                <div className="px-3 py-1.5 text-[11px] font-sans font-medium text-red-800 dark:text-[#D99599] border-b border-red-200/70 dark:border-[#3A2024] bg-red-100/50 dark:bg-[#261619]">
                                  Base Commit (Before)
                                </div>
                                <div className="flex">
                                  <span className="select-none px-2.5 py-2.5 text-right text-red-400 dark:text-[#8E5357] border-r border-red-200/50 dark:border-[#3A2024] tabular-nums w-11 shrink-0">
                                    {finding.line}
                                  </span>
                                  <pre className="px-3 py-2.5 whitespace-pre-wrap break-all text-red-950 dark:text-[#EDBFC2] overflow-x-auto">
                                    {`- ${finding.evidence.before ?? '(none)'}`}
                                  </pre>
                                </div>
                              </div>

                              <div className="bg-zinc-50/80 dark:bg-[#121215]">
                                <div className="px-3 py-1.5 text-[11px] font-sans font-medium text-zinc-700 dark:text-zinc-400 border-b border-zinc-200/80 dark:border-white/[0.06] bg-zinc-100/80 dark:bg-[#17171B]">
                                  PR Head (After)
                                </div>
                                <div className="flex">
                                  <span className="select-none px-2.5 py-2.5 text-right text-zinc-400 dark:text-zinc-600 border-r border-zinc-200/80 dark:border-white/[0.06] tabular-nums w-11 shrink-0">
                                    {finding.line}
                                  </span>
                                  <pre className="px-3 py-2.5 whitespace-pre-wrap break-all text-zinc-900 dark:text-zinc-200 overflow-x-auto">
                                    {`+ ${finding.evidence.after ?? '(none)'}`}
                                  </pre>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Protected Contracts Co-Modification Breakdown */}
                          {Array.isArray(finding.evidence?.production_files) &&
                            finding.evidence.production_files.length > 0 && (
                              <div className="grid grid-cols-1 md:grid-cols-3 border border-zinc-200/80 dark:border-white/[0.07] rounded-md divide-y md:divide-y-0 md:divide-x divide-zinc-200/80 dark:divide-white/[0.06] bg-zinc-50/70 dark:bg-white/[0.02] text-xs">
                                <div className="p-3">
                                  <div className="font-medium text-zinc-500 dark:text-zinc-500 mb-1">
                                    Protected Contract
                                  </div>
                                  <div className="font-mono text-zinc-900 dark:text-zinc-200 break-all">
                                    {finding.evidence.contract_path ?? finding.file}
                                  </div>
                                </div>
                                <div className="p-3">
                                  <div className="font-medium text-zinc-500 dark:text-zinc-500 mb-1">
                                    Co-Modified Production Files
                                  </div>
                                  <div className="font-mono text-zinc-800 dark:text-zinc-300 space-y-0.5">
                                    {finding.evidence.production_files.map((pf) => (
                                      <div key={pf} className="truncate" title={pf}>
                                        {pf}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                                <div className="p-3">
                                  <div className="font-medium text-zinc-500 dark:text-zinc-500 mb-1">
                                    CODEOWNERS Required Sign-Off
                                  </div>
                                  <div className="font-mono text-zinc-900 dark:text-zinc-200">
                                    {Array.isArray(finding.evidence.codeowners) &&
                                    finding.evidence.codeowners.length > 0
                                      ? finding.evidence.codeowners.join(', ')
                                      : 'Unassigned'}
                                  </div>
                                </div>
                              </div>
                            )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
