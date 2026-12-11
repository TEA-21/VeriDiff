import { FolderGit2, GitPullRequest, Moon, Sun, Terminal, X } from 'lucide-react';
import type { RepoSummary } from '../types/report';

export type ActiveSection = 'runs' | 'setup';

interface SidebarProps {
  repos: RepoSummary[];
  selectedRepoId: string | null;
  activeSection: ActiveSection;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSelectAllRuns: () => void;
  onSelectRepo: (repoId: string) => void;
  onSelectSetup: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function VeriDiffMark() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#EDEDEF" />
      <path
        d="M7.5 8.5L11.2 15.5L16.5 8.5"
        stroke="#09090B"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15.2 15.5H17.5"
        stroke="#71717A"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Sidebar({
  repos,
  selectedRepoId,
  activeSection,
  darkMode,
  onToggleDarkMode,
  onSelectAllRuns,
  onSelectRepo,
  onSelectSetup,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const totalRuns = repos.reduce((acc, r) => acc + r.run_count, 0);

  const navContent = (
    <div className="flex h-full flex-col bg-[#111113] dark:bg-[#0C0C0E] text-zinc-300 border-r border-zinc-800/80 dark:border-white/[0.07]">
      <div className="flex h-14 items-center justify-between px-4 border-b border-white/[0.06]">
        <button
          type="button"
          onClick={() => {
            onSelectAllRuns();
            onCloseMobile();
          }}
          className="inline-flex items-center gap-2.5 text-left font-display text-[16px] font-semibold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400 rounded"
        >
          <VeriDiffMark />
          <span>VeriDiff</span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-2 text-zinc-400 hover:text-zinc-100 rounded-md focus-visible:outline-2 focus-visible:outline-zinc-400"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
        <div className="space-y-0.5">
          <p className="px-2.5 pb-1.5 text-[11px] font-medium text-zinc-500">
            Workspace
          </p>
          <button
            type="button"
            onClick={() => {
              onSelectAllRuns();
              onCloseMobile();
            }}
            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-[13px] font-medium rounded-md transition-colors whitespace-nowrap ${
              activeSection === 'runs' && selectedRepoId === null
                ? 'bg-white/[0.08] text-zinc-100'
                : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <GitPullRequest
                className={`h-3.5 w-3.5 shrink-0 ${
                  activeSection === 'runs' && selectedRepoId === null
                    ? 'text-zinc-100'
                    : 'text-zinc-500'
                }`}
                aria-hidden="true"
              />
              <span className="truncate">All PR Runs</span>
            </span>
            <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{totalRuns}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectSetup();
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] font-medium rounded-md transition-colors whitespace-nowrap ${
              activeSection === 'setup'
                ? 'bg-white/[0.08] text-zinc-100'
                : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
            }`}
          >
            <Terminal
              className={`h-3.5 w-3.5 shrink-0 ${
                activeSection === 'setup' ? 'text-zinc-100' : 'text-zinc-500'
              }`}
              aria-hidden="true"
            />
            <span className="truncate">CLI &amp; CI Setup</span>
          </button>
        </div>

        <div className="space-y-0.5">
          <div className="flex items-center justify-between px-2.5 pb-1.5">
            <p className="text-[11px] font-medium text-zinc-500">Repositories</p>
            <span className="font-mono text-[11px] text-zinc-600 tabular-nums">{repos.length}</span>
          </div>

          {repos.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-zinc-500">No repositories ingested yet.</p>
          ) : (
            repos.map((repo) => {
              const isSelected = activeSection === 'runs' && selectedRepoId === repo.id;
              const verdictTint =
                repo.latest_verdict === 'BLOCK'
                  ? 'text-[#E56B6F]'
                  : repo.latest_verdict === 'ADVISORY'
                  ? 'text-[#D9A04A]'
                  : 'text-[#49B983]';

              return (
                <button
                  key={repo.id}
                  type="button"
                  onClick={() => {
                    onSelectRepo(repo.id);
                    onCloseMobile();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left rounded-md transition-colors ${
                    isSelected
                      ? 'bg-white/[0.08] text-zinc-100 font-medium'
                      : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-zinc-600" aria-hidden="true" />
                    <span className="truncate font-mono text-xs">{repo.full_name}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 shrink-0 font-mono text-[11px] tabular-nums">
                    {repo.latest_verdict && (
                      <span className={verdictTint}>{repo.latest_verdict[0]}</span>
                    )}
                    <span className="text-zinc-600">·</span>
                    <span className="text-zinc-500">{repo.run_count}</span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </nav>

      <div className="px-3 py-3 border-t border-white/[0.06] flex items-center justify-between gap-2">
        <span className="px-1.5 text-[11px] text-zinc-500 whitespace-nowrap">
          Deterministic Gates 1–3
        </span>
        <button
          type="button"
          onClick={onToggleDarkMode}
          aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:text-zinc-100 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-zinc-400"
        >
          {darkMode ? (
            <>
              <Sun className="h-3.5 w-3.5 text-zinc-300" aria-hidden="true" />
              <span>Light</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
              <span>Dark</span>
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">{navContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-72 max-w-[85vw] h-full">{navContent}</aside>
        </div>
      )}
    </>
  );
}
