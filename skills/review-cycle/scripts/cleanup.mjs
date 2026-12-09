import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { configDir, defaultNamespace, digest, pluginFor, readJson, requireThat, workspaceFor } from './plugin.mjs';
import { validStructuredReport } from './report.mjs';

const terminal = new Set(['completed', 'failed', 'cancelled']);
const privateId = value => digest(value).slice(0, 16);
function inactive(job) {
  return ['pid', 'bridgePid', 'companionPid', 'agentPid'].every(key => {
    const pid = job[key];
    if (pid == null) return true;
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return false; } // signal 0 仅探测 PID 存在性
    catch (error) { return error.code === 'ESRCH'; }
  });
}
let session = {};
function audit(fields) {
  const record = JSON.stringify({time: new Date().toISOString(), ...session, ...fields}) + '\n';
  const directory = path.join(configDir, 'logs');
  fs.mkdirSync(directory, {recursive: true, mode: 0o700});
  requireThat(fs.realpathSync(directory) === path.join(fs.realpathSync(configDir), 'logs'), 'audit-location-invalid');
  const flags = fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW;
  const fd = fs.openSync(path.join(directory, 'cross-cleanup.jsonl'), flags, 0o600);
  try {
    requireThat(fs.fstatSync(fd).isFile() && fs.fstatSync(fd).nlink === 1, 'audit-location-invalid');
    fs.writeFileSync(fd, record);
  } finally { fs.closeSync(fd); }
}

function regular(file) {
  const stat = fs.lstatSync(file);
  requireThat(stat.isFile() && fs.realpathSync(file) === file && stat.nlink === 1, 'unsafe-state-path');
  return stat;
}

function usableReview(job, stored, provider) {
  const payload = stored.result;
  const run = payload[provider];
  const structured = provider === 'codex' ? 'adversarial-review' : 'critique';
  const name = {review: 'Review', 'adversarial-review': 'Adversarial Review', critique: 'Critique'};
  if (stored.kind !== job.kind || (job.kind !== 'review' && job.kind !== structured)
      || payload.review !== name[job.kind] || !Number.isInteger(run.status)) return false;
  const hasText = value => typeof value === 'string' && value.trim().length > 0;
  if (job.status !== 'completed') return run.status !== 0 && hasText(run.stderr);
  if (run.status !== 0) return false;
  return job.kind === 'review' ? hasText(run.stdout) : !payload.parseError && validStructuredReport(payload.result);
}

function requireExclusiveProgress(jobs, owner, progress, stat) {
  for (const job of jobs) {
    if (job === owner || job?.logFile == null) continue;
    requireThat(typeof job.logFile === 'string' && path.isAbsolute(job.logFile), 'unknown-log-location');
    requireThat(job.logFile !== progress, 'shared-progress-log');
    const other = fs.statSync(job.logFile, {throwIfNoEntry: false});
    requireThat(!other || other.dev !== stat.dev || other.ino !== stat.ino, 'shared-progress-log');
  }
}

async function cleanup(provider, peer, workspace, sessionId) {
  const plugin = pluginFor(provider, workspace);
  const log = (reason, fields = {}) => audit({provider, reason, exit: 0, ...fields});
  if (!plugin) { log('plugin-disabled'); return; }
  requireThat(/^[a-zA-Z0-9.+-]{1,80}$/.test(plugin.version), 'invalid-plugin-version');
  const namespace = defaultNamespace(peer);
  const scope = {version: plugin.version, namespace: peer};
  const canonical = path.join(fs.realpathSync(configDir), 'plugins/data', path.basename(namespace));
  if (!fs.existsSync(namespace)) { log('namespace-absent', scope); return; }
  requireThat(fs.realpathSync(namespace) === canonical, 'unsafe-namespace');
  // 从注册版本的纯路径解析函数定位，绝不调用 lifecycle、loadState、saveState 或 broker。
  process.env.CLAUDE_PLUGIN_DATA = canonical;
  const {resolveStateDir} = await import(pathToFileURL(path.join(plugin.root, 'scripts/lib/state.mjs')));
  const stateDir = resolveStateDir(workspace);
  requireThat(path.dirname(stateDir) === path.join(canonical, 'state'), 'state-layout-unknown');
  const indexPath = path.join(stateDir, 'state.json');
  if (!fs.lstatSync(indexPath, {throwIfNoEntry: false})) { log('index-absent', scope); return; }
  const indexStat = regular(indexPath);
  const index = readJson(indexPath);
  requireThat(index.version === 1 && Array.isArray(index.jobs), 'state-format-unknown');
  const candidates = index.jobs.filter(job => job?.sessionId === sessionId);
  if (!candidates.length) { log('no-session-jobs', scope); return; }
  for (const job of candidates) {
    requireThat(typeof job.id === 'string' && /^[a-z0-9]+-[a-z0-9]+-[a-z0-9]+$/i.test(job.id)
      && index.jobs.filter(entry => entry?.id === job.id).length === 1, 'ambiguous-job-id');
    const fields = {...scope, job: privateId(job.id)};
    if (!terminal.has(job.status) || !inactive(job)) { log('active-or-unconfirmed', fields); continue; }
    requireThat(job.workspaceRoot === workspace, 'job-workspace-mismatch');
    const file = path.join(stateDir, 'jobs', job.id + '.json');
    regular(file);
    const stored = readJson(file);
    requireThat(stored.id === job.id && stored.sessionId === sessionId && stored.workspaceRoot === workspace
      && stored.status === job.status && stored.completedAt && stored.completedAt === job.completedAt,
      'job-record-mismatch');
    if (!inactive(stored)) { log('job-pid-present', fields); continue; }
    // 索引本身共享且 Codex 无写锁。保留索引与最终报告，仅在二者一致时移除专属、可重建的进度日志。
    // 缺少 provider 归属或最终回报的记录保留其唯一诊断证据。
    if (!stored.result?.[provider] || stored.result?.[peer]) { log('no-owned-final-result', fields); continue; }
    requireThat(usableReview(job, stored, provider), 'incomplete-final-result');
    const progress = path.join(stateDir, 'jobs', job.id + '.log');
    requireThat(job.logFile === progress && stored.logFile === progress, 'log-location-mismatch');
    if (!fs.existsSync(progress)) { log('already-clean', fields); continue; }
    const stat = regular(progress);
    requireExclusiveProgress(index.jobs, job, progress, stat);
    log('remove-progress-start', fields);
    const latest = regular(indexPath);
    requireThat(latest.dev === indexStat.dev && latest.ino === indexStat.ino && latest.size === indexStat.size
      && latest.ctimeMs === indexStat.ctimeMs && latest.mtimeMs === indexStat.mtimeMs, 'index-changed');
    const current = regular(progress);
    requireThat(current.dev === stat.dev && current.ino === stat.ino, 'progress-changed');
    fs.unlinkSync(progress);
    log('removed-progress', fields);
  }
}

async function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  requireThat(input.hook_event_name === 'SessionEnd' && typeof input.session_id === 'string'
    && /^[\w-]{1,160}$/.test(input.session_id) && typeof input.cwd === 'string'
    && path.isAbsolute(input.cwd) && fs.statSync(input.cwd).isDirectory(), 'unconfirmed-session-end');
  const workspace = workspaceFor(input.cwd);
  session = {session: privateId(input.session_id), workspace: privateId(workspace)};
  for (const [provider, peer] of [['codex', 'grok'], ['grok', 'codex']]) {
    try { await cleanup(provider, peer, workspace, input.session_id); }
    catch (error) {
      const reason = safeReason(error);
      audit({provider, reason, exit: 1});
      process.stderr.write('cross-cleanup: ' + provider + ' ' + reason + '\n');
      process.exitCode = 1;
    }
  }
}
function safeReason(error) {
  return /^[a-z0-9-]+$/.test(error.message) ? error.message : 'io-or-schema-error';
}
main().catch(error => {
  const reason = safeReason(error);
  try { audit({reason, exit: 1}); } catch { /* stderr remains available if the audit destination fails. */ }
  process.stderr.write('cross-cleanup: ' + reason + '\n');
  process.exitCode = 1;
});
