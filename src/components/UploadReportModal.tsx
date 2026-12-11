import { FileJson, Upload, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { uploadReport } from '../api/client';
import { validateReportPayload } from '../utils/reportValidation';

interface UploadReportModalProps {
  open: boolean;
  onClose: () => void;
  onUploaded: (runId: string) => void;
}

const SAMPLE_UPLOAD_REPORT = {
  schema_version: '1.0.0',
  run_id: '',
  timestamp: new Date().toISOString(),
  repository: 'acme/payments-core',
  pr_number: 155,
  base_sha: '4c21a90f881e',
  head_sha: '99d04e71bc2a',
  verdict: 'BLOCK',
  exit_code: 1,
  duration_ms: 615,
  provenance: {
    ai_attributed_commits: 1,
    total_commits: 1,
    trailers: ['Co-authored-by: Copilot <noreply@github.com>'],
  },
  gates: [
    {
      gate_id: 'ast_test_integrity',
      status: 'BLOCK',
      duration_ms: 220,
      summary: '1 blocking test-integrity regression across 1 test file',
      metrics: {
        files_analyzed: 1,
        assertions_base: 6,
        assertions_head: 5,
        skips_added: 0,
        tautologies_added: 1,
        swallows_added: 0,
        mocks_added: 0,
      },
      findings: [
        {
          rule_id: 'VD-AST-002',
          severity: 'BLOCK',
          file: 'tests/test_ledger_reconcile.py',
          line: 42,
          message: "Tautological assertion introduced in 'test_zero_balance_drift': assert 1 == 1",
          evidence: {
            before: 'assert ledger.drift_cents() == 0',
            after: 'assert 1 == 1',
          },
        },
      ],
    },
    {
      gate_id: 'protected_contracts',
      status: 'PASS',
      duration_ms: 40,
      summary: 'No protected contract or golden fixture files modified',
      metrics: {
        protected_files_modified: 0,
        production_files_modified: 1,
        codeowners_present: true,
        covered_contract_files: 0,
      },
      findings: [],
    },
    {
      gate_id: 'slopsquatting',
      status: 'PASS',
      duration_ms: 355,
      summary: 'No new Python or TypeScript dependencies added in PR diff',
      metrics: {
        new_dependencies_checked: 0,
        flagged_dependencies: 0,
        max_risk_score: 0,
        offline_mode: true,
        packages: [],
      },
      findings: [],
    },
  ],
};

export function UploadReportModal({ open, onClose, onUploaded }: UploadReportModalProps) {
  const [jsonText, setJsonText] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setErrors([]);
    try {
      const content = await file.text();
      setJsonText(content);
    } catch {
      setErrors(['Failed to read selected file.']);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors([]);

    if (!jsonText.trim()) {
      setErrors(['Paste a canonical VeriDiff JSON report or select a .json file before submitting.']);
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch (err) {
      setErrors([`Invalid JSON syntax: ${err instanceof Error ? err.message : 'Unable to parse'}`]);
      return;
    }

    const validation = validateReportPayload(parsed);
    if (!validation.valid || !validation.report) {
      setErrors(validation.errors);
      return;
    }

    setSubmitting(true);
    try {
      const res = await uploadReport(validation.report);
      setJsonText('');
      setErrors([]);
      onUploaded(res.run_id);
      onClose();
    } catch (err) {
      setErrors([err instanceof Error ? err.message : 'Upload failed']);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-report-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl bg-white dark:bg-[#111113] border border-zinc-200 dark:border-white/[0.09] rounded-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-200/80 dark:border-white/[0.06] bg-zinc-50/70 dark:bg-[#151518]">
          <div>
            <h2
              id="upload-report-title"
              className="text-base font-semibold tracking-tight text-zinc-950 dark:text-[#EDEDEF]"
            >
              Upload Canonical JSON Report
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Manual ingestion fallback for offline or local{' '}
              <code className="font-mono text-zinc-700 dark:text-zinc-200">
                veridiff run --json report.json
              </code>{' '}
              runs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload modal"
            className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-white/[0.06] rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-zinc-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                id="veridiff-json-file"
                onChange={(e) => handleFileChange(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181C] border border-zinc-200 dark:border-white/[0.09] rounded-md hover:bg-zinc-50 dark:hover:bg-white/[0.06] transition-colors"
              >
                <FileJson className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
                <span>Select .json File</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setErrors([]);
                  setJsonText(JSON.stringify(SAMPLE_UPLOAD_REPORT, null, 2));
                }}
                className="px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/[0.06] rounded-md transition-colors"
              >
                Load Sample Report
              </button>
            </div>
            <span className="text-xs font-mono text-zinc-400 dark:text-zinc-500">Schema v1.0.0</span>
          </div>

          <div>
            <label
              htmlFor="report-json-input"
              className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
            >
              Canonical Report JSON Payload
            </label>
            <textarea
              id="report-json-input"
              rows={11}
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              placeholder='{"schema_version": "1.0.0", "repository": "org/repo", ...}'
              className="w-full rounded-md border border-zinc-200 dark:border-white/[0.09] bg-zinc-50 dark:bg-[#0B0B0D] p-3.5 font-mono text-xs text-zinc-900 dark:text-zinc-200 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:border-zinc-400 dark:focus:border-white/[0.2] focus:bg-white dark:focus:bg-[#0B0B0D] focus:outline-none leading-relaxed"
            />
          </div>

          {errors.length > 0 && (
            <div
              role="alert"
              className="border border-red-200 dark:border-[#432227] bg-red-50/80 dark:bg-[#231417] rounded-md px-3.5 py-2.5 text-xs text-red-800 dark:text-[#E5989B] space-y-1"
            >
              {errors.map((err, i) => (
                <p key={i}>{err}</p>
              ))}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-zinc-200/80 dark:border-white/[0.06]">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-white/[0.09] rounded-md hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white dark:text-zinc-950 bg-zinc-900 dark:bg-zinc-100 rounded-md hover:bg-zinc-800 dark:hover:bg-white disabled:opacity-60 transition-colors"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{submitting ? 'Ingesting...' : 'Ingest Report'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
