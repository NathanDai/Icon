import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { defaultNamespace, digest, pluginFor, providers, requireThat, workspaceFor } from './plugin.mjs';
import { checkNativeUntrackedNames, fingerprint, hasTrackedChanges, normalizePaths, preflightWorkingTree } from './fingerprint.mjs';
import { validStructuredReport } from './report.mjs';

const commands = new Map(Object.entries({
  'codex-review': ['codex', 'review'], 'codex-adv': ['codex', 'adversarial-review'],
  'codex-status': ['codex', 'status'], 'codex-result': ['codex', 'result'],
  'grok-review': ['grok', 'review'], 'grok-critique': ['grok', 'critique'],
  'grok-runs': ['grok', 'runs'], 'grok-show': ['grok', 'show'],
}));
const idPattern = /^review-[a-zA-Z0-9]+-[a-zA-Z0-9]+$/;
const reviewNames = {review: 'Review', 'adversarial-review': 'Adversarial Review', critique: 'Critique'};
const states = new Set(['queued', 'running', 'completed', 'failed', 'cancelled']);
const emit = value => console.log(JSON.stringify(value));
const same = isDeepStrictEqual;
let evidence = {};

function options(argv, allowed) {
  const result = {positional: [], paths: []};
  for (let i = 0; i < argv.length; ++i) {
    const arg = argv[i];
    if (!arg.startsWith('-')) { result.positional.push(arg); continue; }
    const key = arg === '-m' ? '--model' : arg;
    requireThat(allowed.includes(key), 'argument-outside-allowlist');
    const value = argv[++i];
    requireThat(value && (!value.startsWith('-') || (key === '--receipt' && value === '-')), 'missing-option-value');
    if (key === '--path') result.paths.push(value);
    else {
      requireThat(result[key] === undefined, 'duplicate-option');
      result[key] = value;
    }
  }
  return result;
}

function bridge(ctx, sub, args, env = {}) {
  const run = spawnSync(process.execPath, [ctx.plugin.entry, sub, ...args, '--json'], {
    cwd: ctx.workspace, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024,
    env: {...process.env, ...env, CLAUDE_PLUGIN_DATA: ctx.namespace},
  });
  if (run.status !== 0) {
    let diagnostic = '';
    if (ctx.provider === 'codex' && Object.hasOwn(reviewNames, sub)) {
      try {
        const failure = JSON.parse(run.stdout);
        if (typeof failure.threadId === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(failure.threadId))
          evidence.threadId = failure.threadId;
        if (typeof failure.codex?.stderr === 'string') diagnostic = failure.codex.stderr;
      } catch { /* 一些启动失败只有进程 stderr。 */ }
    }
    const quota = /usage limit|quota exceeded|rate limit|too many requests|\b(?:429|402)\b/i.test([run.stderr, diagnostic].join('\n'));
    throw new Error('bridge-exit-' + (run.status ?? 'unknown') + (quota ? '-quota' : ''));
  }
  try { return JSON.parse(run.stdout); } catch { throw new Error('invalid-bridge-json'); }
}

function evidenceDirectory(workspace) {
  const configured = process.env.RC_EVIDENCE_DIR;
  requireThat(configured && path.isAbsolute(configured), 'private-evidence-directory-required');
  const directory = fs.realpathSync(configured);
  const stat = fs.statSync(directory);
  const relative = path.relative(workspace, directory);
  requireThat(stat.isDirectory() && stat.uid === process.getuid() && (stat.mode & 0o077) === 0
    && (relative === '..' || relative.startsWith('..' + path.sep)), 'unsafe-evidence-directory');
  return directory;
}

// The key only depends on the actual invocation context and exact plugin job id.
function issuedFile(directory, ctx, jobId) {
  const key = digest(JSON.stringify([ctx.provider, ctx.workspace, ctx.namespace, jobId]));
  return path.join(directory, '.issued-' + key + '.json');
}

function readReceiptFile(directory, file) {
  const absolute = path.resolve(file);
  // Caller receipt files are direct children. Never resolve or open an untrusted link target.
  const parent = path.dirname(absolute);
  requireThat((parent === directory || parent === path.resolve(process.env.RC_EVIDENCE_DIR))
    && absolute.endsWith('.json'), 'unsafe-receipt-path');
  const candidate = path.join(directory, path.basename(absolute));
  const before = fs.lstatSync(candidate);
  requireThat(before.isFile() && before.nlink === 1, 'unsafe-receipt-path');
  const fd = fs.openSync(candidate, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    requireThat(stat.isFile() && stat.nlink === 1 && stat.ino === before.ino && stat.dev === before.dev, 'unsafe-receipt-path');
    return JSON.parse(fs.readFileSync(fd, 'utf8'));
  } finally { fs.closeSync(fd); }
}

function hasCompleteInlineInput(context, inline) {
  if (context.inputMode !== 'inline-diff' || !inline.patches) return false;
  const section = (title, text) => '## ' + title + '\n\n' + (text || '(none)') + '\n';
  if (context.target.mode === 'branch') {
    return context.content.endsWith('\n' + section('Branch Diff', inline.patches[0]));
  }
  const files = [];
  for (const [name, bytes] of inline.untracked) {
    if (!bytes) return false;
    const text = bytes.toString('utf8');
    if (!Buffer.from(text).equals(bytes) || (text && !text.trimEnd())) return false;
    files.push(['### ' + name, '```', text.trimEnd(), '```'].join('\n'));
  }
  // Compare the whole suffix. A heading or a fence inside a file is ordinary data.
  return context.content.endsWith('\n' + [
    section('Staged Diff', inline.patches[0]),
    section('Unstaged Diff', inline.patches[1]),
    section('Untracked Files', files.join('\n\n')),
  ].join('\n'));
}

async function issue(ctx, sub, argv) {
  const allowed = ['--base', '--scope', '--path', '--model'];
  if (ctx.provider === 'grok') allowed.push('--effort');
  const opts = options(argv, allowed);
  requireThat(ctx.provider !== 'codex' || sub !== 'review' || !opts.positional.length, 'native-review-has-no-focus');
  const paths = normalizePaths(opts.paths);
  const directory = evidenceDirectory(ctx.workspace);
  fs.accessSync(directory, fs.constants.W_OK);
  const untracked = preflightWorkingTree(ctx.workspace);
  const {resolveReviewTarget, collectAuthorizedReviewContext} = await import(pathToFileURL(path.join(ctx.plugin.root, 'scripts/lib/git.mjs')));
  let scope = opts['--scope'];
  if (!opts['--base'] && (!scope || scope === 'auto') && (untracked.length || hasTrackedChanges(ctx.workspace))) {
    scope = 'working-tree';
  }
  const resolved = resolveReviewTarget(ctx.workspace, {base: opts['--base'], scope});
  const target = resolved.mode === 'branch' ? {mode: 'branch', baseRef: resolved.baseRef} : {mode: 'working-tree'};
  if (sub === 'adversarial-review' && target.mode === 'working-tree') {
    checkNativeUntrackedNames(ctx.workspace, untracked);
  }
  const inline = ctx.provider === 'grok' ? {} : undefined;
  const content = await fingerprint(ctx.workspace, target, paths, inline);
  const model = opts['--model'] || (ctx.provider === 'codex'
    ? process.env.RC_CODEX_MODEL || 'gpt-6.2-sol' : process.env.RC_GROK_MODEL || 'grok-4.6');
  const args = target.mode === 'branch' ? ['--base', target.baseRef] : ['--scope', 'working-tree'];
  args.push('--model', model);
  if (ctx.provider === 'grok') args.push('--background', '--effort', opts['--effort'] || process.env.RC_GROK_EFFORT || 'high');
  evidence = {...ctx, taskId: process.env.RC_TASK_ID || null, attempt: process.env.RC_ATTEMPT || null,
    kind: sub, requestedModel: model, paths, target, content};
  const env = {};
  if (ctx.provider === 'grok') {
    const context = collectAuthorizedReviewContext(ctx.workspace, resolved, paths);
    evidence.contextSha256 = digest(context.content);
    evidence.completeInlineInput = hasCompleteInlineInput(context, inline);
    env.RC_GROK_INPUT_PATHS = JSON.stringify(paths);
    env.RC_GROK_FINGERPRINT_SHA256 = content.sha256;
    env.RC_GROK_CONTEXT_SHA256 = evidence.contextSha256;
    // Definitely not issued: the worker would see an incomplete body. Never conflate with UNKNOWN.
    if (evidence.completeInlineInput !== true) {
      emit({...evidence, status: 'NEEDS_SNAPSHOT', error: 'inline-input-incomplete', launched: false});
      process.exitCode = 3;
      return;
    }
  }
  const launch = bridge(ctx, sub, [...args, ...opts.positional], env);
  evidence.launchSha256 = digest(JSON.stringify(launch));
  let jobId = launch.jobId;
  if (ctx.provider === 'codex') {
    requireThat(typeof launch.threadId === 'string' && launch.threadId.length > 0, 'missing-launch-thread');
    evidence.threadId = launch.threadId;
    if (!jobId) {
      const list = bridge(ctx, 'status', ['--all']);
      requireThat(list.workspaceRoot === ctx.workspace, 'status-workspace-mismatch');
      const matches = [...list.running, list.latestFinished, ...list.recent].filter(job =>
        job && job.threadId === launch.threadId && job.kind === sub && job.workspaceRoot === ctx.workspace);
      requireThat(matches.length === 1, 'launch-thread-has-no-unique-job');
      jobId = matches[0].id;
    }
  }
  requireThat(idPattern.test(jobId), 'invalid-launch-job-id');
  evidence.jobId = jobId;
  requireThat(same(content, await fingerprint(ctx.workspace, target, paths)), 'review-input-changed');
  // Never replace a previous job binding, even across multiple concurrent dispatches.
  fs.writeFileSync(issuedFile(directory, ctx, jobId), JSON.stringify(evidence), {flag: 'wx', mode: 0o400});
  emit(evidence);
}

function checkJob(job, receipt) {
  requireThat(job?.id === receipt.jobId && job.workspaceRoot === receipt.workspace && job.kind === receipt.kind
    && (!receipt.sessionId || job.sessionId === receipt.sessionId) && states.has(job.status), 'job-identity-mismatch');
  if (receipt.threadId) requireThat(job.threadId === receipt.threadId, 'job-thread-mismatch');
}

async function query(ctx, sub, argv) {
  const isStatus = sub === 'status' || sub === 'runs';
  if (isStatus && (argv.length === 0 || same(argv, ['--all']))) {
    const list = bridge(ctx, sub, ['--all']);
    const candidates = [...list.running, list.latestFinished, ...list.recent].filter(Boolean);
    emit({workspace: ctx.workspace, inventoryOnly: true, jobIds: candidates.map(job => job.id)});
    return;
  }
  const opts = options(argv, isStatus ? ['--receipt', '--wait-min'] : ['--receipt']);
  requireThat(opts.positional.length === 1 && idPattern.test(opts.positional[0]) && opts['--receipt'], 'exact-id-and-receipt-required');
  const directory = evidenceDirectory(ctx.workspace);
  const source = opts['--receipt'] === '-' ? JSON.parse(fs.readFileSync(0, 'utf8')) : readReceiptFile(directory, opts['--receipt']);
  requireThat(!source.error && !source.report && !source.status, 'dispatch-receipt-required');
  // Use the supplied namespace only for the lookup hash until the private record matches.
  requireThat(typeof source.namespace === 'string' && path.isAbsolute(source.namespace), 'receipt-identity-mismatch');
  const original = issuedFile(directory, {...ctx, namespace: source.namespace}, opts.positional[0]);
  requireThat(fs.existsSync(original), 'dispatch-record-missing');
  const receipt = readReceiptFile(directory, original);
  requireThat(same(source, receipt), 'dispatch-record-mismatch');
  requireThat((!process.env.RC_TASK_ID || process.env.RC_TASK_ID === receipt.taskId)
    && (!process.env.RC_ATTEMPT || process.env.RC_ATTEMPT === receipt.attempt), 'receipt-task-attempt-mismatch');
  requireThat(receipt.jobId === opts.positional[0] && receipt.provider === ctx.provider
    && receipt.workspace === ctx.workspace
    && same(receipt.plugin, ctx.plugin) && receipt.sessionId === ctx.sessionId, 'receipt-identity-mismatch');
  requireThat([...commands.values()].some(([p, kind]) => p === ctx.provider && kind === receipt.kind
    && ['review', 'adversarial-review', 'critique'].includes(kind)), 'receipt-kind-mismatch');
  ctx = {...ctx, namespace: receipt.namespace};
  evidence = receipt;
  const verify = async () => requireThat(same(receipt.content,
    await fingerprint(ctx.workspace, receipt.target, normalizePaths(receipt.paths))), 'review-input-changed');
  if (ctx.provider === 'codex') await verify();
  const args = [receipt.jobId];
  if (opts['--wait-min']) {
    const minutes = Number(opts['--wait-min']);
    requireThat(Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 1440, 'invalid-wait');
    args.push('--wait', '--timeout-ms', String(minutes * 60000));
  }
  const snapshot = bridge(ctx, ctx.provider === 'codex' ? 'status' : 'runs', args);
  checkJob(snapshot.job, receipt);
  requireThat(snapshot.workspaceRoot === receipt.workspace, 'status-workspace-mismatch');
  const status = snapshot.job.status;
  if (isStatus && (ctx.provider === 'codex' || status !== 'completed')) {
    if (ctx.provider === 'codex') await verify();
    emit({...receipt, status, waitTimedOut: snapshot.waitTimedOut === true});
    return;
  }
  evidence = {...receipt, jobStatus: status};
  requireThat(!snapshot.waitTimedOut && status === 'completed', 'no-completed-review');
  const output = bridge(ctx, isStatus ? 'show' : sub, [receipt.jobId]);
  checkJob(output.job, receipt);
  checkJob(output.storedJob, receipt);
  const payload = output.storedJob.result;
  requireThat(typeof payload?.threadId === 'string' && payload.threadId.trim()
    && [snapshot.job, output.job, output.storedJob].every(job => job.threadId === payload.threadId)
    && payload.review === reviewNames[receipt.kind], 'result-identity-mismatch');
  requireThat(output.job.status === status && output.storedJob.status === status
    && payload?.[ctx.provider]?.status === 0 && payload.target?.mode === receipt.target.mode
    && (receipt.target.mode !== 'branch' || payload.target.baseRef === receipt.target.baseRef), 'result-mismatch');
  if (ctx.provider === 'codex') requireThat(digest(JSON.stringify(payload)) === receipt.launchSha256, 'launch-result-mismatch');
  const structured = ['adversarial-review', 'critique'].includes(receipt.kind);
  const report = structured ? payload.result : payload[ctx.provider].stdout;
  requireThat(structured ? payload.parseError === null && validStructuredReport(report)
    : typeof report === 'string' && report.trim(), 'invalid-review-report');
  if (ctx.provider === 'grok') {
    const input = output.storedJob.workerInput;
    requireThat(input?.jobId === receipt.jobId && input.threadId === payload.threadId
      && input.workspace === receipt.workspace && input.inputMode === 'inline-diff'
      && typeof receipt.contextSha256 === 'string' && input.contextSha256 === receipt.contextSha256
      && same(input.before, receipt.content) && same(input.after, receipt.content), 'worker-input-unverified');
    requireThat(receipt.completeInlineInput === true,
      receipt.completeInlineInput === false ? 'review-body-omitted' : 'inline-coverage-unverified');
    if (isStatus) {
      emit({...receipt, status, waitTimedOut: false});
      return;
    }
  } else {
    await verify();
  }
  emit({...receipt, status, reportSha256: digest(JSON.stringify(report)), report});
}

async function main() {
  const [cmd, ...argv] = process.argv.slice(2);
  const workspace = workspaceFor(process.cwd(), cmd !== 'paths');
  if (cmd === 'paths') {
    requireThat(!argv.length, 'unexpected-argument');
    for (const provider of Object.keys(providers)) {
      try { console.log(provider, pluginFor(provider, workspace)?.entry || '<disabled>'); }
      catch { console.log(provider, '<unresolved>'); }
    }
    return;
  }
  requireThat(commands.has(cmd), 'command-outside-allowlist');
  const [provider, sub] = commands.get(cmd);
  const plugin = pluginFor(provider, workspace);
  requireThat(plugin, 'plugin-disabled');
  const configured = process.env.CLAUDE_PLUGIN_DATA && path.resolve(process.env.CLAUDE_PLUGIN_DATA);
  const namespace = !configured || Object.keys(providers).some(peer => peer !== provider && configured === defaultNamespace(peer))
    ? defaultNamespace(provider) : configured;
  const sessionId = process.env[providers[provider].session] || null;
  const ctx = {provider, plugin, workspace, namespace, sessionId};
  if (['review', 'adversarial-review', 'critique'].includes(sub)) await issue(ctx, sub, argv);
  else await query(ctx, sub, argv);
}

main().catch(error => {
  const reason = /^[a-z0-9-]+$/.test(error.message) ? error.message : 'local-read-or-schema-failure';
  const {provider, workspace, namespace, taskId, attempt, jobId, jobStatus, threadId} = evidence;
  emit({provider, workspace, namespace, taskId, attempt, jobId, jobStatus, threadId, error: reason, status: 'UNKNOWN'});
  process.exitCode = 2;
});
