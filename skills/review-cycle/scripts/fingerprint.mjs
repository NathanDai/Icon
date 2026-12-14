import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { requireThat } from './plugin.mjs';

export function normalizePaths(paths) {
  requireThat(Array.isArray(paths) && paths.length > 0, 'authorized-paths-required');
  for (const name of paths) {
    requireThat(typeof name === 'string' && name && !name.includes('\0') && !path.isAbsolute(name)
      && !name.split('/').some(p => p === '..' || p === '.git'), 'invalid-authorized-path');
  }
  return [...new Set(paths.map(name => path.normalize(name).replace(/\/$/, '')))].sort();
}

function taskSensitivePaths() {
  if (process.env.RC_SENSITIVE_PATHS === undefined) return [];
  let paths;
  try {
    paths = JSON.parse(process.env.RC_SENSITIVE_PATHS);
  } catch {
    throw new Error('invalid-sensitive-paths');
  }
  requireThat(Array.isArray(paths), 'invalid-sensitive-paths');
  return paths.length ? normalizePaths(paths) : [];
}

const covers = (name, file) => name === '.' || file === name || file.startsWith(name + '/');
const fold = name => name.normalize('NFC').toLowerCase();
function sensitive(file, extra) {
  const name = fold(file);
  return name.split('/').some(part =>
    /(?:\.env|^\.dev\.vars)(?:\.|$)/.test(part)
    || /\.(?:pem|key|p12|pfx|ppk|jks|keystore)$/.test(part)
    || /^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$/.test(part)
    || /^(?:\.ssh|\.aws|\.kube|kubeconfig|\.gnupg|\.?netrc|_netrc|\.npmrc|\.pypirc|\.envrc|\.pgpass|\.git-credentials)$/.test(part)
    || /^(?:\.?credentials?|\.?secrets?)(?:$|\.(?:json|ya?ml|toml|ini|conf|cfg|xml|properties))$/.test(part)
    || /^(?:auth|application_default_credentials|service[-_]account|client[-_]secrets?)(?:[-_.].*)?\.json$/.test(part))
    || /(?:^|\/)\.docker\/config\.json$/.test(name) || extra.some(p => covers(fold(p), name));
}

function gitAt(workspace) {
  const run = args => spawnSync('git', ['--no-optional-locks', '--literal-pathspecs', '-C', workspace, ...args],
    {maxBuffer: 128 * 1024 * 1024});
  function git(...args) {
    const proc = run(args);
    requireThat(proc.status === 0, 'fingerprint-git-failed');
    return proc.stdout;
  }
  return {git, run};
}
const list = bytes => new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes).split('\0').filter(Boolean);

export function preflightWorkingTree(workspace) {
  const {git} = gitAt(workspace);
  const extra = taskSensitivePaths();
  const check = files => requireThat(files.every(file => !sensitive(file, extra)), 'credential-file-in-review-scope');
  const others = list(git('ls-files', '--others', '--exclude-standard', '-z'));
  check(others);
  check(list(git('diff', '--cached', '--no-renames', '--no-ext-diff', '--no-textconv', '--name-only', '-z', '--')));

  // Porcelain diff (including --name-only) can open files and run clean filters.
  // For protected index entries first rule out racy mtimes, then compare stat data
  // through diff-files. A possibly touched credential is deliberately left unread.
  const protectedFiles = list(git('ls-files', '--cached', '-z')).filter(file => sensitive(file, extra));
  if (protectedFiles.length) {
    const index = git('rev-parse', '--path-format=absolute', '--git-path', 'index').toString().trimEnd();
    const indexTime = fs.statSync(index, {bigint: true}).mtimeNs;
    for (const file of protectedFiles) {
      const stat = fs.lstatSync(path.join(workspace, file), {bigint: true, throwIfNoEntry: false});
      requireThat(stat && !stat.isDirectory() && stat.mtimeNs < indexTime, 'credential-file-in-review-scope');
    }
    check(list(git('diff-files', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all',
      '--name-only', '-z', '--', ...protectedFiles)));
  }
  return others;
}

// Both plugins use trim() for auto detection. A path containing only spaces survives -z.
export function hasTrackedChanges(workspace) {
  const {git} = gitAt(workspace);
  return [[], ['--cached']].some(args =>
    git('diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', ...args, '--').length > 0);
}

export function checkNativeUntrackedNames(workspace, untracked) {
  const {git} = gitAt(workspace);
  const names = git('ls-files', '--others', '--exclude-standard').toString().trim().split('\n').filter(Boolean);
  requireThat(names.length === untracked.length && names.every((name, i) => name === untracked[i]),
    'untracked-name-mismatch');
}

// 插件实际审整个 target。先只枚举名称拒绝越界 diff，再读取授权字节。
export async function fingerprint(workspace, target, paths, inline) {
  const hash = createHash('sha256');
  function add(value) {
    const bytes = Buffer.from(value);
    hash.update(String(bytes.length)).update(':').update(bytes);
  }
  const {git, run} = gitAt(workspace);
  const extra = taskSensitivePaths();
  function authorize(files) {
    requireThat(files.every(file => !sensitive(file, extra)), 'credential-file-in-review-scope');
    requireThat(files.every(file => paths.some(p => covers(p, file))), 'diff-outside-authorized-paths');
  }
  const rev = ref => git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').toString().trim();
  const branch = target.mode === 'branch';
  const current = run(['rev-parse', '--quiet', '--verify', 'HEAD^{commit}']);
  let head = null;
  if (current.status === 0) {
    head = current.stdout.toString().trim();
  } else {
    requireThat(!branch && current.status === 1, 'fingerprint-git-failed');
    // A missing branch ref is unborn. Broken or detached HEADs still fail.
    const ref = git('symbolic-ref', '--quiet', 'HEAD').toString().trim();
    requireThat(ref.startsWith('refs/heads/') && run(['show-ref', '--exists', ref]).status === 2,
      'fingerprint-git-failed');
  }
  const base = branch ? rev(target.baseRef) : head ?? git('hash-object', '-t', 'tree', '--stdin').toString().trim();
  const mergeBase = branch ? git('merge-base', base, head).toString().trim() : base;
  const comparisons = branch ? [[mergeBase, head]] : [['--cached', base], []];
  const baseline = head === null ? {head, base, mergeBase, unborn: true} : {head, base, mergeBase};
  add(JSON.stringify({workspace, target, paths, baseline, sensitivePaths: extra}));
  const diff = (...args) => git('diff', '--no-ext-diff', '--no-textconv', '--no-renames',
    '--ignore-submodules=none', ...args);
  const untracked = branch ? [] : preflightWorkingTree(workspace);
  authorize(untracked);
  // Keep at most the two small files the managed collector can inline. Never put bodies in receipts.
  if (inline && untracked.length <= 2) inline.untracked = new Map(untracked.map(file => [file, null]));
  const changed = new Set();
  for (const args of comparisons) {
    const raw = list(diff('--raw', '-z', ...args, '--'));
    const names = raw.filter((entry, i) => i % 2);
    authorize(names);
    requireThat(raw.every((entry, i) => i % 2 || !/^:(?:160000 |\d{6} 160000 )/.test(entry)),
      'submodule-needs-separate-snapshot');
    for (const file of names) changed.add(file);
  }

  if (!branch) {
    // Include all index stages of the changed paths, including unmerged entries.
    for (const entry of list(git('ls-files', '--stage', '-z', '--', ...paths))) {
      const file = entry.slice(entry.indexOf('\t') + 1);
      if (changed.has(file)) {
        requireThat(!entry.startsWith('160000 '), 'submodule-needs-separate-snapshot');
        add('index');
        add(entry);
      }
    }
    const others = new Set(untracked);
    for (const file of [...new Set([...changed, ...others])].sort()) {
      add(others.has(file) ? 'untracked' : 'tracked');
      add(file);
      const name = path.join(workspace, file);
      let stat;
      try {
        const parent = path.dirname(name);
        requireThat(fs.realpathSync(parent) === parent, 'noncanonical-review-path');
        stat = fs.lstatSync(name);
      } catch (error) {
        if (others.has(file) || !['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
        add('absent');
        continue;
      }
      requireThat(!others.has(file) || stat.isFile(), 'untracked-nonregular-file');
      add(String(stat.mode));
      if (stat.isSymbolicLink()) {
        add(fs.readlinkSync(name, {encoding: 'buffer'}));
      } else if (!stat.isDirectory()) {
        requireThat(stat.isFile(), 'tracked-nonregular-file');
        const content = createHash('sha256');
        const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
        const capture = inline?.untracked?.has(file);
        let body = capture ? Buffer.alloc(0) : null;
        for await (const chunk of fs.createReadStream(name, {flags})) {
          content.update(chunk);
          if (body) body = body.length + chunk.length <= 24 * 1024 ? Buffer.concat([body, chunk]) : null;
        }
        if (body) inline.untracked.set(file, body);
        add(content.digest());
      }
    }
  }
  for (const args of comparisons) add(diff('--binary', '--full-index', ...args, '--', ...paths));
  if (inline?.untracked && changed.size <= 2) {
    // Match the collector's patch format independently, with textconv disabled.
    const patches = comparisons.map(args => git('diff', '--no-textconv', '--binary', '--no-ext-diff',
      '--submodule=diff', ...args, '--', ...paths));
    if (patches.every(patch => patch.length <= 256 * 1024 && Buffer.from(patch.toString()).equals(patch))) {
      inline.patches = patches.map(patch => patch.toString().trim());
    }
  }
  return {...baseline, sha256: hash.digest('hex')};
}
