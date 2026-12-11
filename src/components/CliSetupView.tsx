import { AlertTriangle, Check, CheckCircle2, Copy, FileCode2, KeyRound, OctagonX, Terminal, Workflow } from 'lucide-react';
import { useState } from 'react';
import { createRepoApiKey } from '../api/client';

const CLI_SNIPPET = `python3 -m veridiff run \\
  --base origin/main \\
  --head HEAD \\
  --config veridiff.yml \\
  --json veridiff-report.json \\
  --push \\
  --api-url http://localhost:3000 \\
  --api-key "$VERIDIFF_API_KEY"`;

const GITHUB_ACTION_SNIPPET = `permissions:
  contents: read
  pull-requests: write

jobs:
  veridiff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: ./.github/actions/veridiff
        with:
          base-ref: \${{ github.event.pull_request.base.sha }}
          head-ref: \${{ github.event.pull_request.head.sha }}
          push: true
          api-url: \${{ vars.VERIDIFF_API_URL }}
          api-key: \${{ secrets.VERIDIFF_API_KEY }}`;

const VERIDIFF_YML_SNIPPET = `version: 1
languages: [python, typescript]

gates:
  ast_test_integrity:
    enabled: true
    mode: block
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
    min_age_days: 30`;

interface CliSetupViewProps {
  onKeyProvisioned: () => void;
}

export function CliSetupView({ onKeyProvisioned }: CliSetupViewProps) {
  const [repoSlug, setRepoSlug] = useState('acme/payments-core');
  const [provisionedKey, setProvisionedKey] = useState<{ repository: string; api_key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      setCopiedId(null);
    }
  };

  const handleGenerateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!repoSlug.trim() || !repoSlug.includes('/')) {
      setError('Enter a repository slug in "org/repo" format.');
      return;
    }
    setLoading(true);
    try {
      const res = await createRepoApiKey(repoSlug.trim());
      setProvisionedKey({ repository: res.repository, api_key: res.api_key });
      onKeyProvisioned();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API key');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-[#EDEDEF]">
          CLI &amp; GitHub Action Setup
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Configure deterministic zero-LLM PR verification locally or in GitHub Actions with repository-scoped API key ingestion.
        </p>
      </div>

      {/* Repository API Key Provisioning */}
      <section className="border border-zinc-200/90 dark:border-white/[0.08] rounded-lg bg-white dark:bg-[#111113] p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-950 dark:text-[#EDEDEF]">
              Provision Repository API Key
            </h2>
            <p className="mt-0.5 text-xs text-zinc-600 dark:text-zinc-400">
              Keys are stored exclusively as SHA-256 hashes in SQLite/PostgreSQL and authorize{' '}
              <code className="font-mono text-zinc-800 dark:text-zinc-200">POST /api/v1/runs</code> writes for a single repository.
            </p>
          </div>
          <span className="hidden sm:inline font-mono text-[11px] text-zinc-400 dark:text-zinc-500 shrink-0">
            SHA-256 scoped
          </span>
        </div>

        <form onSubmit={handleGenerateKey} className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1">
            <label htmlFor="repo-slug-input" className="sr-only">
              Repository slug
            </label>
            <input
              id="repo-slug-input"
              type="text"
              value={repoSlug}
              onChange={(e) => setRepoSlug(e.target.value)}
              placeholder="org/repository-name"
              className="w-full rounded-md border border-zinc-200/90 dark:border-white/[0.09] bg-zinc-50/70 dark:bg-[#0B0B0D] px-3.5 py-2 font-mono text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:border-zinc-400 dark:focus:border-white/[0.2] focus:bg-white dark:focus:bg-[#0B0B0D] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-zinc-950 bg-zinc-900 dark:bg-zinc-100 rounded-md hover:bg-zinc-800 dark:hover:bg-white disabled:opacity-60 whitespace-nowrap shrink-0 transition-colors"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{loading ? 'Generating...' : 'Generate API Key'}</span>
          </button>
        </form>

        {error && (
          <p role="alert" className="text-xs text-red-700 dark:text-[#E56B6F]">
            {error}
          </p>
        )}

        {provisionedKey && (
          <div className="border border-emerald-200 dark:border-[#234334] bg-emerald-50/60 dark:bg-[#111F18] rounded-md p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-emerald-900 dark:text-[#8AD4B0]">
                API key created for <span className="font-mono">{provisionedKey.repository}</span> (shown once)
              </span>
              <button
                type="button"
                onClick={() => handleCopy('api-key', provisionedKey.api_key)}
                className="inline-flex items-center gap-1 text-emerald-800 dark:text-[#8AD4B0] hover:text-emerald-950 dark:hover:text-white font-medium"
              >
                {copiedId === 'api-key' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedId === 'api-key' ? 'Copied' : 'Copy Key'}</span>
              </button>
            </div>
            <pre className="font-mono text-xs text-zinc-200 bg-[#0D0D10] border border-white/[0.08] rounded px-3.5 py-2.5 overflow-x-auto">
              {provisionedKey.api_key}
            </pre>
          </div>
        )}
      </section>

      {/* Exit codes reference */}
      <section className="grid grid-cols-1 md:grid-cols-3 border border-zinc-200/90 dark:border-white/[0.08] rounded-lg divide-y md:divide-y-0 md:divide-x divide-zinc-200/80 dark:divide-white/[0.06] bg-white dark:bg-[#111113] overflow-hidden">
        <div className="p-4 space-y-1.5">
          <div className="flex items-center gap-1.5 font-mono text-xs font-medium text-emerald-700 dark:text-[#49B983]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Exit Code 0 · PASS</span>
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            All enabled gates passed with zero blocking or advisory findings.
          </p>
        </div>
        <div className="p-4 space-y-1.5">
          <div className="flex items-center gap-1.5 font-mono text-xs font-medium text-red-700 dark:text-[#E56B6F]">
            <OctagonX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Exit Code 1 · BLOCK</span>
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            One or more block-mode gates detected testwashing, contract drift, or slopsquatting.
          </p>
        </div>
        <div className="p-4 space-y-1.5">
          <div className="flex items-center gap-1.5 font-mono text-xs font-medium text-amber-700 dark:text-[#D9A04A]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Exit Code 2 · ADVISORY</span>
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            No blocking failures, but advisory findings (e.g., new SUT mocks) require reviewer attention.
          </p>
        </div>
      </section>

      {/* Carbon terminal code frames */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="border border-zinc-800 dark:border-white/[0.08] rounded-lg bg-[#0D0D10] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/[0.06] bg-[#141418]">
            <div className="flex items-center gap-2 min-w-0">
              <Terminal className="h-3.5 w-3.5 text-zinc-500 shrink-0" aria-hidden="true" />
              <h3 className="text-xs font-medium text-zinc-200 truncate">Local CLI Execution</h3>
              <span className="font-mono text-[11px] text-zinc-500">bash</span>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('cli', CLI_SNIPPET)}
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-zinc-100 transition-colors shrink-0"
            >
              {copiedId === 'cli' ? <Check className="h-3.5 w-3.5 text-[#49B983]" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedId === 'cli' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="p-4 text-xs font-mono text-zinc-300 overflow-x-auto leading-relaxed flex-1">
            {CLI_SNIPPET}
          </pre>
        </section>

        <section className="border border-zinc-800 dark:border-white/[0.08] rounded-lg bg-[#0D0D10] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/[0.06] bg-[#141418]">
            <div className="flex items-center gap-2 min-w-0">
              <FileCode2 className="h-3.5 w-3.5 text-zinc-500 shrink-0" aria-hidden="true" />
              <h3 className="text-xs font-medium text-zinc-200 truncate">Repository Policy</h3>
              <span className="font-mono text-[11px] text-zinc-500">veridiff.yml</span>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('yml', VERIDIFF_YML_SNIPPET)}
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-zinc-100 transition-colors shrink-0"
            >
              {copiedId === 'yml' ? <Check className="h-3.5 w-3.5 text-[#49B983]" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedId === 'yml' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="p-4 text-xs font-mono text-zinc-300 overflow-x-auto leading-relaxed flex-1">
            {VERIDIFF_YML_SNIPPET}
          </pre>
        </section>
      </div>

      <section className="border border-zinc-800 dark:border-white/[0.08] rounded-lg bg-[#0D0D10] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/[0.06] bg-[#141418]">
          <div className="flex items-center gap-2 min-w-0">
            <Workflow className="h-3.5 w-3.5 text-zinc-500 shrink-0" aria-hidden="true" />
            <h3 className="text-xs font-medium text-zinc-200 truncate">GitHub Actions Workflow</h3>
            <span className="font-mono text-[11px] text-zinc-500 truncate">.github/workflows/veridiff.yml</span>
          </div>
          <button
            type="button"
            onClick={() => handleCopy('gha', GITHUB_ACTION_SNIPPET)}
            className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-zinc-100 transition-colors shrink-0"
          >
            {copiedId === 'gha' ? <Check className="h-3.5 w-3.5 text-[#49B983]" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedId === 'gha' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <pre className="p-4 text-xs font-mono text-zinc-300 overflow-x-auto leading-relaxed">
          {GITHUB_ACTION_SNIPPET}
        </pre>
      </section>
    </div>
  );
}
