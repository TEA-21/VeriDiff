import type { RepoSummary, RunSummary, VeriDiffReport } from '../types/report';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const detail =
      data && typeof data === 'object' && 'detail' in data
        ? String((data as { detail: unknown }).detail)
        : `Request failed with status ${res.status}`;
    throw new Error(detail);
  }

  return data as T;
}

export async function fetchRepos(): Promise<RepoSummary[]> {
  const data = await requestJson<{ repos: RepoSummary[] }>('/api/v1/repos');
  return data.repos;
}

export async function fetchRuns(repoId?: string | null): Promise<RunSummary[]> {
  const path = repoId
    ? `/api/v1/repos/${encodeURIComponent(repoId)}/runs?limit=100`
    : '/api/v1/runs?limit=100';
  const data = await requestJson<{ total: number; runs: RunSummary[] }>(path);
  return data.runs;
}

export async function fetchRunDetail(runId: string): Promise<VeriDiffReport> {
  return requestJson<VeriDiffReport>(`/api/v1/runs/${encodeURIComponent(runId)}`);
}

export async function uploadReport(
  report: VeriDiffReport
): Promise<{ run_id: string; repo_id: string; verdict: string; dashboard_url: string }> {
  return requestJson('/api/v1/runs/upload', {
    method: 'POST',
    body: JSON.stringify(report),
  });
}

export async function createRepoApiKey(
  repository: string
): Promise<{ key_id: string; repo_id: string; repository: string; api_key: string }> {
  return requestJson('/api/v1/repos/keys', {
    method: 'POST',
    body: JSON.stringify({ repository }),
  });
}
