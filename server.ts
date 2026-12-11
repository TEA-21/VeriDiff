import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { SEED_REPORTS } from './src/data/seedReports.ts';
import { validateReportPayload } from './src/utils/reportValidation.ts';
import type { Verdict, VeriDiffReport } from './src/types/report.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DB_PATH = process.env.VERIDIFF_DB_PATH || path.join(__dirname, 'veridiff.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS repositories (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    repo_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    key_hash TEXT NOT NULL UNIQUE,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    repo_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    pr_number INTEGER,
    base_sha TEXT NOT NULL,
    head_sha TEXT NOT NULL,
    verdict TEXT NOT NULL,
    exit_code INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    provenance_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS gate_results (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    gate_id TEXT NOT NULL,
    status TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL DEFAULT '',
    metrics_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS findings (
    id TEXT PRIMARY KEY,
    gate_result_id TEXT NOT NULL REFERENCES gate_results(id) ON DELETE CASCADE,
    rule_id TEXT NOT NULL,
    severity TEXT NOT NULL,
    file_path TEXT NOT NULL,
    line_number INTEGER NOT NULL DEFAULT 1,
    message TEXT NOT NULL,
    evidence_json TEXT NOT NULL
  );
`);

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

function getOrCreateRepo(fullName: string): { id: string; full_name: string } {
  const existing = db
    .prepare('SELECT id, full_name FROM repositories WHERE full_name = ?')
    .get(fullName) as { id: string; full_name: string } | undefined;
  if (existing) return existing;

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO repositories (id, full_name, created_at) VALUES (?, ?, ?)').run(
    id,
    fullName,
    now
  );
  return { id, full_name: fullName };
}

function persistReport(report: VeriDiffReport, forcedRepoId?: string): { runId: string; repoId: string } {
  const repo = forcedRepoId
    ? { id: forcedRepoId, full_name: report.repository }
    : getOrCreateRepo(report.repository);

  let runId = report.run_id && report.run_id.trim() ? report.run_id.trim() : crypto.randomUUID();
  const exists = db.prepare('SELECT id FROM runs WHERE id = ?').get(runId);
  if (exists) {
    runId = crypto.randomUUID();
  }

  const createdAt = report.timestamp || new Date().toISOString();
  db.prepare(
    `INSERT INTO runs (id, repo_id, pr_number, base_sha, head_sha, verdict, exit_code, duration_ms, provenance_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    runId,
    repo.id,
    report.pr_number ?? null,
    report.base_sha,
    report.head_sha,
    report.verdict,
    report.exit_code,
    report.duration_ms ?? 0,
    JSON.stringify(report.provenance ?? { ai_attributed_commits: 0, total_commits: 0, trailers: [] }),
    createdAt
  );

  const insertGate = db.prepare(
    `INSERT INTO gate_results (id, run_id, gate_id, status, duration_ms, summary, metrics_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insertFinding = db.prepare(
    `INSERT INTO findings (id, gate_result_id, rule_id, severity, file_path, line_number, message, evidence_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const gate of report.gates) {
    const gateRowId = crypto.randomUUID();
    insertGate.run(
      gateRowId,
      runId,
      gate.gate_id,
      gate.status,
      gate.duration_ms ?? 0,
      gate.summary ?? '',
      JSON.stringify(gate.metrics ?? {})
    );
    for (const f of gate.findings ?? []) {
      insertFinding.run(
        crypto.randomUUID(),
        gateRowId,
        f.rule_id,
        f.severity,
        f.file,
        f.line ?? 1,
        f.message,
        JSON.stringify(f.evidence ?? {})
      );
    }
  }

  return { runId, repoId: repo.id };
}

function seedIfEmpty(): void {
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM repositories').get() as { cnt: number };
  if (row && Number(row.cnt) > 0) return;
  for (const report of SEED_REPORTS) {
    persistReport(report);
  }
}

seedIfEmpty();

function buildRunSummaryRow(runRow: Record<string, unknown>) {
  const runId = String(runRow.id);
  const gates = db
    .prepare('SELECT id, gate_id, status FROM gate_results WHERE run_id = ?')
    .all(runId) as Array<{ id: string; gate_id: string; status: Verdict }>;

  const gateStatuses: Record<string, Verdict> = {};
  let findingsCount = 0;
  const countStmt = db.prepare('SELECT COUNT(*) AS cnt FROM findings WHERE gate_result_id = ?');
  for (const g of gates) {
    gateStatuses[g.gate_id] = g.status;
    const c = countStmt.get(g.id) as { cnt: number };
    findingsCount += Number(c?.cnt ?? 0);
  }

  return {
    run_id: runId,
    repo_id: String(runRow.repo_id),
    repository: String(runRow.repository),
    pr_number: runRow.pr_number === null || runRow.pr_number === undefined ? null : Number(runRow.pr_number),
    base_sha: String(runRow.base_sha),
    head_sha: String(runRow.head_sha),
    verdict: String(runRow.verdict) as Verdict,
    exit_code: Number(runRow.exit_code),
    duration_ms: Number(runRow.duration_ms),
    findings_count: findingsCount,
    gate_statuses: gateStatuses,
    provenance: JSON.parse(String(runRow.provenance_json || '{}')),
    timestamp: String(runRow.created_at),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/v1/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', database: 'sqlite', version: '0.1.0' });
  });

  app.post('/api/v1/runs', (req, res) => {
    const rawKey = req.header('X-API-Key');
    if (!rawKey) {
      res.status(401).json({ detail: 'Missing X-API-Key header' });
      return;
    }

    const keyRow = db
      .prepare(
        `SELECT k.id, k.repo_id, r.full_name
         FROM api_keys k
         JOIN repositories r ON r.id = k.repo_id
         WHERE k.key_hash = ? AND k.is_active = 1`
      )
      .get(hashApiKey(rawKey)) as { id: string; repo_id: string; full_name: string } | undefined;

    if (!keyRow) {
      res.status(401).json({ detail: 'Invalid or inactive API key' });
      return;
    }

    const validation = validateReportPayload(req.body);
    if (!validation.valid || !validation.report) {
      res.status(422).json({ detail: validation.errors.join(' ') });
      return;
    }

    if (validation.report.repository !== keyRow.full_name) {
      res.status(403).json({
        detail: `API key is scoped to '${keyRow.full_name}', not '${validation.report.repository}'`,
      });
      return;
    }

    const { runId, repoId } = persistReport(validation.report, keyRow.repo_id);
    const host = req.get('host') || 'localhost:3000';
    res.status(201).json({
      run_id: runId,
      repo_id: repoId,
      verdict: validation.report.verdict,
      dashboard_url: `${req.protocol}://${host}/?run=${runId}`,
    });
  });

  app.post('/api/v1/runs/upload', (req, res) => {
    const validation = validateReportPayload(req.body);
    if (!validation.valid || !validation.report) {
      res.status(422).json({ detail: validation.errors.join(' ') });
      return;
    }

    const { runId, repoId } = persistReport(validation.report);
    const host = req.get('host') || 'localhost:3000';
    res.status(201).json({
      run_id: runId,
      repo_id: repoId,
      verdict: validation.report.verdict,
      dashboard_url: `${req.protocol}://${host}/?run=${runId}`,
    });
  });

  app.post('/api/v1/repos/keys', (req, res) => {
    const repository = typeof req.body?.repository === 'string' ? req.body.repository.trim() : '';
    if (!repository || !repository.includes('/')) {
      res.status(422).json({ detail: 'Repository slug must follow "org/repo" format.' });
      return;
    }
    const repo = getOrCreateRepo(repository);
    const rawKey = `vd_${crypto.randomBytes(24).toString('base64url')}`;
    const keyId = crypto.randomUUID();
    db.prepare(
      'INSERT INTO api_keys (id, repo_id, key_hash, is_active, created_at) VALUES (?, ?, ?, 1, ?)'
    ).run(keyId, repo.id, hashApiKey(rawKey), new Date().toISOString());

    res.status(201).json({
      key_id: keyId,
      repo_id: repo.id,
      repository: repo.full_name,
      api_key: rawKey,
    });
  });

  app.get('/api/v1/repos', (_req, res) => {
    const repos = db
      .prepare('SELECT id, full_name, created_at FROM repositories ORDER BY full_name ASC')
      .all() as Array<{ id: string; full_name: string; created_at: string }>;

    const countStmt = db.prepare('SELECT COUNT(*) AS cnt FROM runs WHERE repo_id = ?');
    const latestStmt = db.prepare(
      'SELECT verdict, created_at FROM runs WHERE repo_id = ? ORDER BY created_at DESC LIMIT 1'
    );

    const items = repos.map((repo) => {
      const cnt = countStmt.get(repo.id) as { cnt: number };
      const latest = latestStmt.get(repo.id) as { verdict: Verdict; created_at: string } | undefined;
      return {
        id: repo.id,
        full_name: repo.full_name,
        run_count: Number(cnt?.cnt ?? 0),
        latest_verdict: latest?.verdict ?? null,
        latest_run_at: latest?.created_at ?? null,
        created_at: repo.created_at,
      };
    });

    res.json({ repos: items });
  });

  app.get('/api/v1/runs', (req, res) => {
    const repoId = typeof req.query.repo_id === 'string' ? req.query.repo_id : '';
    const verdict = typeof req.query.verdict === 'string' ? req.query.verdict.toUpperCase() : '';
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (repoId) {
      conditions.push('r.repo_id = ?');
      params.push(repoId);
    }
    if (['PASS', 'ADVISORY', 'BLOCK'].includes(verdict)) {
      conditions.push('r.verdict = ?');
      params.push(verdict);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM runs r ${where}`)
      .get(...params) as { cnt: number };

    const rows = db
      .prepare(
        `SELECT r.*, repo.full_name AS repository
         FROM runs r
         JOIN repositories repo ON repo.id = r.repo_id
         ${where}
         ORDER BY r.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    res.json({
      total: Number(totalRow?.cnt ?? 0),
      runs: rows.map(buildRunSummaryRow),
    });
  });

  app.get('/api/v1/repos/:repoId/runs', (req, res) => {
    const { repoId } = req.params;
    const repo = db.prepare('SELECT id, full_name FROM repositories WHERE id = ?').get(repoId) as
      | { id: string; full_name: string }
      | undefined;

    if (!repo) {
      res.status(404).json({ detail: 'Repository not found' });
      return;
    }

    const verdict = typeof req.query.verdict === 'string' ? req.query.verdict.toUpperCase() : '';
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const conditions = ['r.repo_id = ?'];
    const params: unknown[] = [repoId];
    if (['PASS', 'ADVISORY', 'BLOCK'].includes(verdict)) {
      conditions.push('r.verdict = ?');
      params.push(verdict);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM runs r ${where}`)
      .get(...params) as { cnt: number };

    const rows = db
      .prepare(
        `SELECT r.*, repo.full_name AS repository
         FROM runs r
         JOIN repositories repo ON repo.id = r.repo_id
         ${where}
         ORDER BY r.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    res.json({
      total: Number(totalRow?.cnt ?? 0),
      runs: rows.map(buildRunSummaryRow),
    });
  });

  app.get('/api/v1/runs/:runId', (req, res) => {
    const { runId } = req.params;
    const runRow = db
      .prepare(
        `SELECT r.*, repo.full_name AS repository
         FROM runs r
         JOIN repositories repo ON repo.id = r.repo_id
         WHERE r.id = ?`
      )
      .get(runId);

    if (!runRow) {
      res.status(404).json({ detail: 'Run not found' });
      return;
    }

    const gateRows = db
      .prepare('SELECT * FROM gate_results WHERE run_id = ?')
      .all(runId) as Array<Record<string, unknown>>;

    const findingStmt = db.prepare(
      'SELECT * FROM findings WHERE gate_result_id = ? ORDER BY file_path ASC, line_number ASC'
    );

    res.json({
      schema_version: '1.0.0',
      run_id: String(runRow.id),
      repo_id: String(runRow.repo_id),
      repository: String(runRow.repository),
      pr_number: runRow.pr_number === null || runRow.pr_number === undefined ? null : Number(runRow.pr_number),
      base_sha: String(runRow.base_sha),
      head_sha: String(runRow.head_sha),
      verdict: String(runRow.verdict),
      exit_code: Number(runRow.exit_code),
      duration_ms: Number(runRow.duration_ms),
      timestamp: String(runRow.created_at),
      provenance: JSON.parse(String(runRow.provenance_json || '{}')),
      gates: gateRows.map((g) => {
        const findings = findingStmt.all(String(g.id)) as Array<Record<string, unknown>>;
        return {
          gate_id: String(g.gate_id),
          status: String(g.status),
          duration_ms: Number(g.duration_ms),
          summary: String(g.summary),
          metrics: JSON.parse(String(g.metrics_json || '{}')),
          findings: findings.map((f) => ({
            rule_id: String(f.rule_id),
            severity: String(f.severity),
            file: String(f.file_path),
            line: Number(f.line_number),
            message: String(f.message),
            evidence: JSON.parse(String(f.evidence_json || '{}')),
          })),
        };
      }),
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true,
      },
      appType: 'spa',
    });

    // HMR is disabled in this environment; serve a WebSocket-free client shim so Vite
    // style injection works without attempting unreachable port-24678 WebSocket connections.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return \`\${pathname}?\${queryToInject}\${search ? '&' + search.slice(1) : ''}\${hash || ''}\`;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`VeriDiff Dashboard server listening on http://localhost:${port}`);
  });
}

startServer();
