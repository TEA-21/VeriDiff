import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchRepos, fetchRunDetail, fetchRuns } from './api/client';
import { CliSetupView } from './components/CliSetupView';
import { RunDetailView } from './components/RunDetailView';
import { RunsTableView } from './components/RunsTableView';
import { Sidebar, type ActiveSection } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { UploadReportModal } from './components/UploadReportModal';
import type { RepoSummary, RunSummary, VeriDiffReport } from './types/report';

export function App() {
  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<ActiveSection>('runs');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('run');
  });
  const [selectedReport, setSelectedReport] = useState<VeriDiffReport | null>(null);

  const [loadingRuns, setLoadingRuns] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('veridiff-theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      window.localStorage.setItem('veridiff-theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage failures in restricted frames
    }
  }, [darkMode]);

  const loadWorkspaceData = useCallback(async (repoId: string | null) => {
    setLoadingRuns(true);
    setError(null);
    try {
      const [repoList, runList] = await Promise.all([fetchRepos(), fetchRuns(repoId)]);
      setRepos(repoList);
      setRuns(runList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch VeriDiff data');
    } finally {
      setLoadingRuns(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspaceData(selectedRepoId);
  }, [loadWorkspaceData, selectedRepoId]);

  useEffect(() => {
    if (!selectedRunId) {
      setSelectedReport(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setError(null);
    fetchRunDetail(selectedRunId)
      .then((detail) => {
        if (!cancelled) setSelectedReport(detail);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load run details');
          setSelectedReport(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedRunId]);

  const updateUrlRunParam = (runId: string | null) => {
    const url = new URL(window.location.href);
    if (runId) {
      url.searchParams.set('run', runId);
    } else {
      url.searchParams.delete('run');
    }
    window.history.replaceState({}, '', url.toString());
  };

  const handleSelectRun = (runId: string) => {
    setActiveSection('runs');
    setSelectedRunId(runId);
    updateUrlRunParam(runId);
  };

  const handleBackToRuns = () => {
    setSelectedRunId(null);
    setSelectedReport(null);
    updateUrlRunParam(null);
  };

  const handleSelectAllRuns = () => {
    setActiveSection('runs');
    setSelectedRepoId(null);
    handleBackToRuns();
  };

  const handleSelectRepo = (repoId: string) => {
    setActiveSection('runs');
    setSelectedRepoId(repoId);
    handleBackToRuns();
  };

  const handleSelectSetup = () => {
    setActiveSection('setup');
    handleBackToRuns();
  };

  const handleUploaded = async (newRunId: string) => {
    await loadWorkspaceData(selectedRepoId);
    handleSelectRun(newRunId);
  };

  const selectedRepo = useMemo(
    () => repos.find((r) => r.id === selectedRepoId) ?? null,
    [repos, selectedRepoId]
  );

  const breadcrumbs = useMemo(() => {
    const items: Array<{ label: string; onClick?: () => void }> = [
      { label: 'VeriDiff', onClick: handleSelectAllRuns },
    ];
    if (activeSection === 'setup') {
      items.push({ label: 'CLI & CI Setup' });
      return items;
    }
    if (selectedRepo) {
      items.push({
        label: selectedRepo.full_name,
        onClick: selectedRunId ? handleBackToRuns : undefined,
      });
    } else {
      items.push({
        label: 'All Repositories',
        onClick: selectedRunId ? handleBackToRuns : undefined,
      });
    }
    if (selectedReport) {
      items.push({
        label:
          selectedReport.pr_number !== null
            ? `PR #${selectedReport.pr_number}`
            : `Run ${selectedReport.run_id.slice(0, 8)}`,
      });
    }
    return items;
  }, [activeSection, selectedRepo, selectedRunId, selectedReport]);

  return (
    <div className="min-h-screen flex bg-[#F6F6F7] dark:bg-[#09090B] text-zinc-950 dark:text-[#EDEDEF]">
      <Sidebar
        repos={repos}
        selectedRepoId={selectedRepoId}
        activeSection={activeSection}
        onSelectAllRuns={handleSelectAllRuns}
        onSelectRepo={handleSelectRepo}
        onSelectSetup={handleSelectSetup}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((prev) => !prev)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          breadcrumbs={breadcrumbs}
          onOpenUpload={() => setUploadOpen(true)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 bg-[#F6F6F7] dark:bg-[#09090B]">
          {activeSection === 'setup' ? (
            <CliSetupView onKeyProvisioned={() => loadWorkspaceData(selectedRepoId)} />
          ) : selectedRunId ? (
            loadingDetail ? (
              <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-4">
                <div className="h-5 w-32 bg-zinc-200/80 dark:bg-white/[0.05] rounded" />
                <div className="h-32 w-full bg-zinc-200/70 dark:bg-white/[0.04] rounded-lg" />
                <div className="h-48 w-full bg-zinc-200/70 dark:bg-white/[0.04] rounded-lg" />
              </div>
            ) : selectedReport ? (
              <RunDetailView report={selectedReport} onBack={handleBackToRuns} />
            ) : (
              <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 text-center space-y-3">
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  {error || 'Pull request run not found.'}
                </p>
                <button
                  type="button"
                  onClick={handleBackToRuns}
                  className="px-3.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#111113] border border-zinc-200 dark:border-white/[0.09] rounded-md hover:bg-zinc-50 dark:hover:bg-white/[0.05]"
                >
                  Return to PR Runs
                </button>
              </div>
            )
          ) : (
            <RunsTableView
              title={selectedRepo ? selectedRepo.full_name : 'Pull Request Runs'}
              runs={runs}
              loading={loadingRuns}
              error={error}
              onSelectRun={handleSelectRun}
              onOpenUpload={() => setUploadOpen(true)}
              onRetry={() => loadWorkspaceData(selectedRepoId)}
            />
          )}
        </main>
      </div>

      <UploadReportModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={handleUploaded}
      />
    </div>
  );
}

export default App;
