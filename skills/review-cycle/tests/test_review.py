"""Offline review-cycle integration: disposable repository and inert Node bridges only."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import zlib

import pytest

RC = Path(__file__).resolve().parents[1] / 'scripts/review.mjs'
JOB = 'review-aaaa-1111'
OTHR = 'review-bbbb-2222'

BRIDGE = """
import fs from 'node:fs';
const [cmd, ...args] = process.argv.slice(2);
const provider = process.env.FAKE_PROVIDER;
const mode = process.env.FAKE_MODE || '';
if (process.env.EXPECTED_NAMESPACE && process.env.CLAUDE_PLUGIN_DATA !== process.env.EXPECTED_NAMESPACE) process.exit(9);
const record = {id: 'review-aaaa-1111', workspaceRoot: process.cwd(), kind: process.env.FAKE_KIND || 'review',
  sessionId: 'session-one', title: 'same title', status: ['running','failed','cancelled'].includes(mode) ? mode : 'completed', threadId: 'exact-thread'};
const other = {...record, id: 'review-bbbb-2222', threadId: mode === 'ambiguous' ? record.threadId : 'other-thread'};
const target = process.env.FAKE_BASE ? {mode: 'branch', baseRef: process.env.FAKE_BASE} : {mode: 'working-tree'};
const labels = {'adversarial-review':'Adversarial Review', critique:'Critique', review:'Review'};
const payload = {review: labels[record.kind], threadId: record.threadId, target, [provider]: {status: 0, stdout: 'actual report'}};
if (process.env.FAKE_STRUCTURED) { payload.result = JSON.parse(process.env.FAKE_STRUCTURED); payload.parseError = null; }
if (mode === 'bad-text') payload[provider].stdout = {text:'not review text'};
if (mode === 'quota-stdout') {
  console.log(JSON.stringify({threadId:record.threadId, codex:{status:7,stderr:'quota exceeded private-detail'}}));
  process.exit(7);
}
fs.appendFileSync(process.env.FAKE_CALLS, JSON.stringify([cmd, ...args]) + '\\n');
let output;
if (mode === 'exit') process.exit(7);
if (['review','adversarial-review','critique'].includes(cmd)) {
  output = provider === 'codex' ? payload : {jobId: record.id, status:'queued'};
} else if (['status','runs'].includes(cmd) && args.includes('--all')) {
  output = {workspaceRoot: process.cwd(), recent:[record], running:[], latestFinished:other};
} else if (['status','runs'].includes(cmd)) {
  output = {workspaceRoot: process.cwd(), job: mode === 'wrong-id' ? other : record, waitTimedOut: mode === 'running'};
} else if (['result','show'].includes(cmd)) {
  if (mode === 'changed-result') payload[provider].stdout = 'different report';
  if (mode === 'payload-kind') payload.review = 'Critique';
  if (mode === 'payload-thread') payload.threadId = 'different-thread';
  if (mode === 'absent-thread') delete payload.threadId;
  const stored = {...(mode === 'wrong-stored-id' ? other : record), result: payload};
  if (mode === 'stored-thread') stored.threadId = 'different-thread';
  const job = {...record};
  if (mode === 'index-thread') job.threadId = 'different-thread';
  output = {job, storedJob: stored};
} else { process.exit(8); }
console.log(JSON.stringify(output));
"""


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data))


def fixed_history(repo):
    # Materialize fixed, inert Git fixture objects. No git commit, identity or hooks.
    def obj(kind, data):
        raw = f'{kind} {len(data)}\0'.encode() + data
        oid = hashlib.sha1(raw).hexdigest()
        file = repo / '.git/objects' / oid[:2] / oid[2:]
        file.parent.mkdir(exist_ok=True)
        file.write_bytes(zlib.compress(raw))
        return oid
    blob = obj('blob', b'base\n')
    tree = obj('tree', b'100644 a.txt\0' + bytes.fromhex(blob))
    header = b'author Fixture <nobody@invalid> 0 +0000\ncommitter Fixture <nobody@invalid> 0 +0000\n'
    parent = obj('commit', f'tree {tree}\n'.encode() + header + b'\nfixture\n')
    child = obj('commit', f'tree {tree}\nparent {parent}\n'.encode() + header + b'\nfixture two\n')
    (repo / '.git/refs/heads/main').write_text(child + '\n')
    (repo / '.git/refs/heads/base').write_text(parent + '\n')
    return parent


@pytest.fixture
def setup(tmp_path):
    home = tmp_path / 'home'
    repo = tmp_path / 'repo'
    repo.mkdir()
    home.mkdir()
    config = home / '.claude'
    evidence = tmp_path / 'evidence'
    evidence.mkdir(mode=0o700)
    env = dict(HOME=str(home), PATH=os.environ['PATH'], GIT_CONFIG_NOSYSTEM='1', CLAUDE_CONFIG_DIR=str(config),
               FAKE_CALLS=str(tmp_path / 'calls'), CODEX_COMPANION_SESSION_ID='session-one', GROK_CC_SESSION_ID='session-one',
               RC_TASK_ID='test-review', RC_ATTEMPT='1', RC_EVIDENCE_DIR=str(evidence))

    def git(*args):
        return subprocess.run(['git', *args], cwd=repo, env=env, capture_output=True, check=True).stdout

    git('init', '-q', '-b', 'main')
    base = fixed_history(repo)
    git('read-tree', '--reset', '-u', 'HEAD')
    (repo / 'a.txt').write_text('changed once\n')
    entries = {}
    for provider, key, entry in [('codex', 'codex@openai-codex', 'codex-companion.mjs'),
                                 ('grok', 'grok-build@xai-grok-build', 'grok-bridge.mjs')]:
        plugin = tmp_path / provider
        write_json(plugin / '.claude-plugin/plugin.json', {'name': key.split('@')[0], 'version': '1'})
        (plugin / 'scripts/lib').mkdir(parents=True)
        (plugin / 'scripts' / entry).write_text(BRIDGE)
        (plugin / 'scripts/lib/git.mjs').write_text(
            "import fs from 'node:fs'; import cp from 'node:child_process';"
            # Complete inline body built like fingerprint.mjs, so launches are not blocked as NEEDS_SNAPSHOT.
            "export function collectAuthorizedReviewContext(cwd, target, paths) {"
            "const g = a => cp.execFileSync('git', a, {cwd}).toString().trim();"
            "const d = a => g(['diff','--no-textconv','--binary','--no-ext-diff','--submodule=diff',...a,'--',...paths]);"
            "const sec = (t, x) => '## ' + t + '\\n\\n' + (x || '(none)') + '\\n';"
            "if (target.mode === 'branch') return {inputMode:'inline-diff', target,"
            " content:'fixture\\n' + sec('Branch Diff', d([g(['merge-base', target.baseRef, 'HEAD']), g(['rev-parse','HEAD'])]))};"
            "const files = g(['ls-files','--others','--exclude-standard','-z','--',...paths]).split('\\0').filter(Boolean)"
            ".map(f => ['### ' + f, '```', fs.readFileSync(cwd + '/' + f, 'utf8').trimEnd(), '```'].join('\\n'));"
            "return {inputMode:'inline-diff', target, content:'fixture\\n' + [sec('Staged Diff', d(['--cached','HEAD'])),"
            " sec('Unstaged Diff', d([])), sec('Untracked Files', files.join('\\n\\n'))].join('\\n')};}"
            "export function resolveReviewTarget(cwd,opts) {"
            "if(process.env.FAKE_TARGET_CALLS) fs.appendFileSync(process.env.FAKE_TARGET_CALLS, 'called');"
            "return opts.base ? {mode:'branch',baseRef:opts.base} : {mode:'working-tree'};}")
        entries[key] = [dict(scope='user', version='1', installPath=str(plugin))]
    write_json(config / 'plugins/installed_plugins.json', {'plugins': entries})
    write_json(config / 'settings.json', {'enabledPlugins': dict.fromkeys(entries, True)})

    def run(*args, stdin=None, **overrides):
        proc = subprocess.run(['node', str(RC), *map(str, args)], cwd=repo,
                              env={**env, 'FAKE_PROVIDER': args[0].split('-')[0], **overrides}, input=stdin, capture_output=True, text=True)
        return proc.returncode, json.loads(proc.stdout)
    return run, repo, evidence / 'receipt.json', git, base


@pytest.mark.parametrize('provider,query,result', [('codex','codex-status','codex-result'), ('grok','grok-runs','grok-show')])
def test_exact_result(setup, provider, query, result):
    run, _, file, _, _ = setup
    code, receipt = run(provider + '-review', '--path', 'a.txt')
    assert code == 0 and receipt['jobId'] == JOB and receipt['taskId'] == 'test-review'
    assert len(receipt['content']['sha256']) == 64
    write_json(file, receipt)
    terminal_status = 'UNKNOWN' if provider == 'grok' else 'completed'
    assert run(query, JOB, '--receipt', '-', stdin=json.dumps(receipt))[1]['status'] == terminal_status
    for terminal in ['failed', 'cancelled']:
        assert run(query, JOB, '--receipt', file, FAKE_MODE=terminal)[1]['status'] == terminal
        assert run(result, JOB, '--receipt', file, FAKE_MODE=terminal)[0]
    code, report = run(result, JOB, '--receipt', file)
    if provider == 'codex':
        assert code == 0 and report['report'] == 'actual report' and report['jobId'] == receipt['jobId']
    else:
        assert code and report['error'] == 'worker-input-unverified' and 'report' not in report
    assert run(result, JOB, '--receipt', file, CLAUDE_PLUGIN_DATA='/other-namespace',
               EXPECTED_NAMESPACE=receipt['namespace']) == (code, report)
    assert run(query, '--all')[1]['inventoryOnly']
    assert run(query, JOB, '--receipt', file, RC_ATTEMPT='2')[0]
    output_file = file.with_name('completed.json')
    write_json(output_file, report)
    rejected = run(result, JOB, '--receipt', output_file, FAKE_MODE='wrong-id')
    assert rejected[0] and 'report' not in rejected[1]
    for cmd, job, mode in [(query, JOB, 'wrong-id'), (result, JOB, 'wrong-stored-id'), (result, OTHR, ''), (result, JOB, 'exit')]:
        code, output = run(cmd, job, '--receipt', file, FAKE_MODE=mode)
        assert code and output['status'] == 'UNKNOWN' and 'report' not in output
    assert run(query, JOB, '--receipt', file, FAKE_MODE='running')[1]['status'] == 'running'
    assert run(result, JOB, '--receipt', file, FAKE_MODE='running')[0]


@pytest.mark.parametrize('provider,own,peer', [
    ('codex', 'codex-openai-codex', 'grok-build-xai-grok-build'),
    ('grok', 'grok-build-xai-grok-build', 'codex-openai-codex'),
])
@pytest.mark.parametrize('custom', [False, True])
def test_dispatch_namespace(setup, tmp_path, provider, own, peer, custom):
    run, _, _, _, _ = setup
    data = tmp_path / 'home/.claude/plugins/data'
    inherited = (tmp_path / 'custom' if custom else data) / peer
    expected = str(inherited if custom else data / own)
    code, receipt = run(provider + '-review', '--path', '.', CLAUDE_PLUGIN_DATA=str(inherited) + '/.',
                        EXPECTED_NAMESPACE=expected)
    assert code == 0 and receipt['namespace'] == expected
    query = 'codex-status' if provider == 'codex' else 'grok-runs'
    code, output = run(query, JOB, '--receipt', '-', stdin=json.dumps(receipt),
                       FAKE_MODE='running', EXPECTED_NAMESPACE=expected)
    assert code == 0 and output['status'] == 'running'


def test_old_codex_receipt_in_grok_namespace_requires_issued_record(setup, tmp_path):
    run, _, file, _, _ = setup
    _, current = run('codex-review', '--path', '.')
    namespace = str(tmp_path / 'home/.claude/plugins/data/grok-build-xai-grok-build')
    legacy = dict(current, namespace=namespace)
    write_json(file, legacy)
    calls = (tmp_path / 'calls').read_text()
    assert run('codex-result', JOB, '--receipt', file)[1]['error'] == 'dispatch-record-missing'
    assert (tmp_path / 'calls').read_text() == calls
    # Reproduce the pre-fix private record for the same job ID under the other namespace.
    key = json.dumps(['codex', legacy['workspace'], namespace, JOB], ensure_ascii=False, separators=(',', ':'))
    write_json(file.parent / ('.issued-' + hashlib.sha256(key.encode()).hexdigest() + '.json'), legacy)
    code, result = run('codex-result', JOB, '--receipt', file, EXPECTED_NAMESPACE=namespace)
    assert code == 0 and result['namespace'] == namespace and result['report'] == 'actual report'


def test_codex_stdout_not_time_or_title(setup):
    run, _, file, _, _ = setup
    assert run('codex-review', '--path', '.', FAKE_MODE='ambiguous')[1]['error'] == 'launch-thread-has-no-unique-job'
    _, receipt = run('codex-review', '--path', '.')
    write_json(file, receipt)
    assert run('codex-result', JOB, '--receipt', file, FAKE_MODE='changed-result')[1]['error'] == 'launch-result-mismatch'


@pytest.mark.parametrize('what', ['working','index','untracked','baseline'])
@pytest.mark.parametrize('provider,expected', [('codex', 'review-input-changed'), ('grok', 'worker-input-unverified')])
def test_fingerprint_invalidates(setup, what, provider, expected):
    run, repo, file, git, base = setup
    (repo / 'new.bin').write_bytes(b'one\x00')
    if what == 'index':
        git('add', '--', 'a.txt')
        (repo / 'a.txt').write_text('worktree independent\n')
    args = ['--base','base'] if what == 'baseline' else ['--scope','working-tree']
    env = {'FAKE_BASE':'base'} if what == 'baseline' else {}
    code, receipt = run(provider + '-review','--path','.', *args, **env)
    assert code == 0
    write_json(file, receipt)
    if what == 'baseline':
        git('update-ref', 'refs/heads/base', git('rev-parse','HEAD').decode().strip(), base)
    elif what == 'untracked':
        (repo / 'new.bin').write_bytes(b'two\x00')
    elif what == 'index':
        (repo / 'a.txt').write_text('index only\n')
        git('add', '--', 'a.txt')
        (repo / 'a.txt').write_text('worktree independent\n')
    else:
        (repo / 'a.txt').write_text('changed twice\n')
    cmd = 'codex-result' if provider == 'codex' else 'grok-show'
    assert run(cmd, JOB,'--receipt',file, **env)[1]['error'] == expected


def test_scope_before_dispatch_and_allowlist(setup):
    run, repo, file, _, _ = setup
    (repo / 'other').write_text('outside')
    assert run('codex-review','--path','a.txt')[1]['error'] == 'diff-outside-authorized-paths'
    # 空占位，无任何密钥数据。存在本身就要阻止整仓审查。
    (repo / '.dev.vars.local').touch()
    assert run('grok-review','--path','.')[1]['error'] == 'credential-file-in-review-scope'
    for cmd in ['cancel','stop','task','run','grok-stop','codex-cancel']:
        assert run(cmd)[0]
    for flag in ['--write','--resume','--resume-last','--write=true','--cwd','--always-approve']:
        assert run('grok-review', flag)[0]
    assert not (repo.parent / 'calls').exists()


def test_sensitive_tracked_name_and_duplicate_attempt_binding(setup):
    run, repo, file, git, _ = setup
    # 纯空的测试路径，暂存索引持有空 blob，fixture 不含凭据。
    stub = repo / '.env.fixture'
    stub.touch()
    git('add', '--', stub.name)
    assert run('codex-review', '--path', '.')[1]['error'] == 'credential-file-in-review-scope'
    assert not (repo.parent / 'calls').exists()


def test_sensitive_name_precedes_plugin_target_resolution(setup):
    run, repo, _, _, _ = setup
    (repo / '.env.fixture').touch()  # empty inert filename marker
    marker = repo.parent / 'target-resolver-called'
    code, result = run('codex-review', '--path', '.', FAKE_TARGET_CALLS=str(marker))
    assert code and result['error'] == 'credential-file-in-review-scope'
    assert not marker.exists()


@pytest.mark.parametrize('launch,query', [('codex-review', 'codex-result'), ('grok-review', 'grok-runs')])
def test_dispatch_binds_original_job_and_content(setup, launch, query):
    run, repo, _, _, _ = setup
    _, first = run(launch, '--path', '.')
    (repo / 'a.txt').write_text('second revision\n')
    # A second independent fixture dispatch has the same stdout but different content.
    reserve = repo.parent / 'other-evidence'
    reserve.mkdir(mode=0o700)
    _, second = run(launch, '--path', '.', RC_EVIDENCE_DIR=str(reserve))
    mixed = {**first, 'content':second['content']}
    code, result = run(query, JOB, '--receipt', '-', stdin=json.dumps(mixed))
    assert code and result['error'] == 'dispatch-record-mismatch' and 'report' not in result


@pytest.mark.parametrize('location', ['outside', 'symlink', 'parent-link'])
def test_receipt_file_must_be_regular_and_confined(setup, location):
    run, repo, file, _, _ = setup
    _, receipt = run('codex-review', '--path', '.')
    outside = repo.parent / 'outside.json'
    write_json(outside, receipt)
    if location == 'outside':
        file = outside
    elif location == 'symlink':
        file.symlink_to(outside)
    else:
        alias = file.parent / 'alias'
        alias.symlink_to(repo.parent, target_is_directory=True)
        file = alias / outside.name
    code, result = run('codex-result', JOB, '--receipt', file)
    assert code and result['error'] == 'unsafe-receipt-path'


def test_grok_background_needs_worker_input_evidence(setup):
    run, repo, _, _, _ = setup
    _, receipt = run('grok-review', '--path', '.')
    original = (repo / 'a.txt').read_bytes()
    (repo / 'a.txt').write_text('worker observed another revision\n')
    (repo / 'a.txt').write_bytes(original)
    code, result = run('grok-show', JOB, '--receipt', '-', stdin=json.dumps(receipt))
    assert code and result['error'] == 'worker-input-unverified' and result['jobStatus'] == 'completed'
    assert 'report' not in result


@pytest.mark.parametrize('mode', ['stored-thread', 'index-thread', 'payload-thread', 'absent-thread', 'payload-kind'])
def test_grok_report_identity(setup, mode):
    run, _, _, _, _ = setup
    _, receipt = run('grok-review', '--path', '.')
    code, result = run('grok-show', JOB, '--receipt', '-', stdin=json.dumps(receipt), FAKE_MODE=mode)
    assert code and result['error'] == 'result-identity-mismatch' and 'report' not in result


@pytest.mark.parametrize('provider,query,kind', [('codex-adv','codex-result','adversarial-review'),
                                                ('grok-critique','grok-show','critique')])
@pytest.mark.parametrize('invalid', [{}, [], 'json text', {'verdict':'approve','summary':'ok','findings':[{}],'next_steps':[]}])
def test_structured_report_schema(setup, provider, query, kind, invalid):
    run, _, _, _, _ = setup
    env = dict(FAKE_KIND=kind, FAKE_STRUCTURED=json.dumps(invalid))
    _, receipt = run(provider, '--path', '.', **env)
    code, result = run(query, JOB, '--receipt', '-', stdin=json.dumps(receipt), **env)
    assert code and result['error'] == 'invalid-review-report' and 'report' not in result


def test_valid_codex_structured_report(setup):
    run, _, _, _, _ = setup
    report = dict(verdict='needs-attention', summary='fix line', next_steps=['edit'],
                  findings=[dict(severity='high', title='x', body='y', file='a.txt',
                                 line_start=1, line_end=1, confidence=0.8, recommendation='')])
    env = dict(FAKE_KIND='adversarial-review', FAKE_STRUCTURED=json.dumps(report))
    _, receipt = run('codex-adv', '--path', '.', **env)
    code, output = run('codex-result', JOB, '--receipt', '-', stdin=json.dumps(receipt), **env)
    assert code == 0 and output['report'] == report


def test_plain_report_requires_text(setup):
    run, _, _, _, _ = setup
    _, receipt = run('codex-review', '--path', '.', FAKE_MODE='bad-text')
    code, result = run('codex-result', JOB, '--receipt', '-', stdin=json.dumps(receipt), FAKE_MODE='bad-text')
    assert code and result['error'] == 'invalid-review-report'


def test_nonzero_codex_stdout_keeps_only_identity_and_category(setup):
    run, _, _, _, _ = setup
    code, result = run('codex-review', '--path', '.', FAKE_MODE='quota-stdout')
    assert code and result['error'] == 'bridge-exit-7-quota' and result['threadId'] == 'exact-thread'
    assert 'private-detail' not in json.dumps(result)


@pytest.fixture
def worker(setup, tmp_path):
    """Queue without spawning, then run just the patched worker against an inert CLI."""
    run, repo, receipt_file, _, _ = setup
    skill = RC.parents[1]
    plugin = Path(os.environ.get('RC_TEST_GROK_PLUGIN', Path.home() /
                  '.claude/plugins/cache/xai-grok-build/grok-build/0.2.1')).resolve()
    bridge = plugin / 'scripts/grok-bridge.mjs'
    assert bridge.is_file(), 'Set RC_TEST_GROK_PLUGIN to the locally patched Grok plugin'
    fake_scripts = tmp_path / 'grok/scripts'
    (fake_scripts / 'lib/git.mjs').write_text(
        f'export * from {json.dumps((plugin / "scripts/lib/git.mjs").as_uri())};')
    # Import only handlers from a fixture copy. Neither plugin CLI entry point runs.
    fixture_scripts = tmp_path / 'worker-plugin/scripts'
    fixture_scripts.mkdir(parents=True)
    for name in ['schemas', 'prompts']:
        (fixture_scripts.parent / name).symlink_to(plugin / name)
    (fixture_scripts / 'lib').symlink_to(plugin / 'scripts/lib')
    module = fixture_scripts / 'handlers.mjs'
    module.write_text(bridge.read_text() +
                      '\nexport {handleReviewCommand, handleTaskWorker, handleStatus, handleResult};\n')
    (fake_scripts / bridge.name).write_text(f"""
import fs from 'node:fs';
import cp from 'node:child_process';
import {{syncBuiltinESMExports}} from 'node:module';
const handlers = await import({json.dumps(module.as_uri())});
const [cmd, ...args] = process.argv.slice(2);
if (['review', 'critique'].includes(cmd)) {{
  cp.spawn = (exe, argv, options) => {{
    if (exe !== process.execPath || argv[1] !== 'run-worker') throw Error('unexpected spawn');
    const env = Object.fromEntries(Object.entries(options.env).filter(([k]) => k.startsWith('RC_GROK_')));
    fs.writeFileSync(process.env.HANDOFF, JSON.stringify(env));
    return {{unref() {{}}}};
  }};
  syncBuiltinESMExports();
  await handlers.handleReviewCommand(args, {{reviewName: cmd === 'critique' ? 'Critique' : 'Review'}});
}} else if (cmd === 'fixture-worker') {{
  try {{ await handlers.handleTaskWorker(args); }}
  catch (error) {{ console.error(error.message); process.exitCode = 1; }}
}} else if (cmd === 'runs') await handlers.handleStatus(args);
else if (cmd === 'show') handlers.handleResult(args);
else process.exit(8);
""")
    home = tmp_path / 'home'
    (home / '.claude/skills').mkdir()
    (home / '.claude/skills/review-cycle').symlink_to(skill)
    binary = tmp_path / 'fake-grok'
    binary.write_text("""#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CLI_CALLS, 'called\\n');
if (args[0] === 'version') process.exit(0);
if (!args.includes('-p') || !args.includes('--session-id')) process.exit(9);
const archived = JSON.parse(fs.readFileSync(process.env.JOB_ARCHIVE, 'utf8'));
if (archived.status !== 'running' || archived.workerInput.threadId !== args[args.indexOf('--session-id') + 1])
  process.exit(10);
fs.writeFileSync(process.env.PROMPT_CAPTURE, args[args.indexOf('-p') + 1]);
console.log(args.includes('--json-schema')
  ? JSON.stringify({verdict:'approve',summary:'checked',findings:[],next_steps:[]}) : 'fixture report');
""")
    binary.chmod(0o700)
    state = tmp_path / 'state-root'
    handoff = tmp_path / 'authorized-paths'
    captured = tmp_path / 'prompt'
    env = dict(CLAUDE_PLUGIN_DATA=str(state), GROK_BINARY=str(binary), HANDOFF=str(handoff),
               PROMPT_CAPTURE=str(captured), CLI_CALLS=str(tmp_path / 'cli-calls'))

    def launch(kind, *args, authorized='.'):
        code, receipt = run('grok-' + kind, '--path', authorized, *args, **env)
        assert code == 0, receipt
        write_json(receipt_file, receipt)
        return receipt

    def collect(failure=None, **worker_env):
        job = json.loads(receipt_file.read_text())['jobId']
        archive, = state.glob(f'state/*/jobs/{job}.json')
        proc = subprocess.run(['node', str(fake_scripts / bridge.name), 'fixture-worker', '--job-id', job, '--cwd', str(repo)],
                       cwd=repo, capture_output=True, text=True,
                       env={**env, 'GROK_CC_SESSION_ID':'session-one', **json.loads(handoff.read_text()),
                            'JOB_ARCHIVE':str(archive),
                            'HOME':str(home), 'PATH':os.environ['PATH'], 'GIT_CONFIG_NOSYSTEM':'1', **worker_env})
        if failure:
            record = json.loads(archive.read_text())
            assert proc.returncode != 0 and proc.stderr.strip() == failure
            assert record['status'] == 'failed' and record['errorMessage'] == failure
            assert not Path(env['CLI_CALLS']).exists() and not captured.exists()
            return
        assert proc.returncode == 0 and captured.is_file(), proc.stderr
        return archive, captured.read_text()

    def query(cmd='show'):
        job = json.loads(receipt_file.read_text())['jobId']
        return run('grok-' + cmd, job, '--receipt', receipt_file, **env)
    return repo, launch, collect, query


@pytest.mark.parametrize('kind', ['review', 'critique'])
def test_worker_archive_survives_later_edits(worker, kind):
    repo, launch, collect, query = worker
    receipt = launch(kind, '--scope', 'working-tree', authorized='a.txt')
    archive, prompt = collect()
    assert '+changed once' in prompt
    evidence = json.loads(archive.read_text())['workerInput']
    assert evidence['before'] == evidence['after'] == receipt['content']
    assert evidence['contextSha256'] == receipt['contextSha256']
    for text in ['later change\n', 'changed once\n']:
        (repo / 'a.txt').write_text(text)
        code, output = query()
        assert code == 0 and output['status'] == 'completed', output
        assert query('runs')[1]['status'] == 'completed'
    for field in ['threadId', 'jobId', 'workspace', 'before', 'after', 'contextSha256', 'inputMode']:
        job = json.loads(archive.read_text())
        job['workerInput'] = {**evidence, field:'different'}
        write_json(archive, job)
        code, output = query()
        assert code and output['error'] == 'worker-input-unverified' and 'report' not in output
    del job['workerInput']
    write_json(archive, job)
    assert query()[1]['status'] == query('runs')[1]['status'] == 'UNKNOWN'


@pytest.mark.parametrize('what', ['worktree', 'baseline', 'self-collect'])
def test_unverifiable_worker_inputs(worker, what, tmp_path):
    repo, launch, collect, query = worker
    if what == 'self-collect':
        for file in ['two', 'three']:
            (repo / file).write_text(file)
        assert_not_launched(worker_blocked(repo, tmp_path, '--scope', 'working-tree'), tmp_path)
        return
    launch('review', *(['--base', 'base'] if what == 'baseline' else ['--scope', 'working-tree']))
    base = repo / '.git/refs/heads/base'
    if what == 'worktree':
        (repo / 'a.txt').write_text('worker revision\n')
    elif what == 'baseline':
        base.write_bytes((base.parent / 'main').read_bytes())
    collect(failure='worker-before-fingerprint-mismatch')
    assert query('runs')[1]['status'] == 'failed'


@pytest.mark.parametrize('change,reason', [
    ('during-read', 'worker-context-mismatch'),
    ('after-read', 'worker-after-fingerprint-mismatch'),
    ('second-error', 'worker-after-fingerprint-failed'),
    ('outside', 'diff-outside-authorized-paths'),
    ('transient-outside', 'diff-outside-authorized-paths'),
])
def test_managed_worker_rejects_before_cli(worker, change, reason, tmp_path):
    repo, launch, collect, query = worker
    launch('review', '--scope', 'working-tree', authorized='a.txt')
    # Inject the change at the collector listing, diff read, or subsequent fingerprint.
    hook = tmp_path / 'interpose.mjs'
    hook.write_text("""
import fs from 'node:fs';
import cp from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
const spawnSync = cp.spawnSync;
let count = 0;
const execFileSync = cp.execFileSync;
cp.execFileSync = function(command, args, options) {
  if (process.env.FIXTURE_CHANGE === 'transient-outside' && command === 'git' &&
      args[0] === '--no-optional-locks' && args[1] === '--literal-pathspecs' &&
      args[2] === '-C' && args[3] === process.cwd() &&
      args.slice(4).join(' ') === 'ls-files --others --exclude-standard -z --') {
    fs.writeFileSync('范围外.txt', 'fixture');
    try {
      fs.writeFileSync(process.env.INJECTION_MARKER, 'injected', {flag: 'wx'});
      return execFileSync(command, args, options);
    } finally { fs.unlinkSync('范围外.txt'); }
  }
  return execFileSync(command, args, options);
};
cp.spawnSync = function(command, args, options) {
  if (count === 2 && process.env.FIXTURE_CHANGE === 'second-error' && args.includes('-C'))
    throw Error('private diagnostic must not reach the job');
  if (command !== 'git' || args.join(' ') !== '--literal-pathspecs diff --binary --no-ext-diff --submodule=diff -- a.txt' || ++count !== 2)
    return spawnSync(command, args, options);
  const during = process.env.FIXTURE_CHANGE === 'during-read';
  if (during) fs.writeFileSync('a.txt', 'interposed revision\\n');
  const result = spawnSync(command, args, options);
  if (process.env.FIXTURE_CHANGE === 'outside') fs.writeFileSync('outside.txt', 'fixture');
  else if (process.env.FIXTURE_CHANGE !== 'second-error')
    fs.writeFileSync('a.txt', during ? 'changed once\\n' : 'interposed revision\\n');
  return result;
};
syncBuiltinESMExports();
""")
    marker = tmp_path / 'injection'
    collect(failure=reason, NODE_OPTIONS='--import=' + hook.as_uri(), FIXTURE_CHANGE=change,
            INJECTION_MARKER=str(marker))
    if change == 'transient-outside':
        assert marker.read_text() == 'injected'
        assert not (repo / '范围外.txt').exists()
    assert query('runs')[1]['status'] == 'failed'


def test_worker_binds_untracked_raw_bytes(worker, tmp_path):
    repo, launch, collect, query = worker
    (repo / 'new.bin').write_bytes(b'a\x00')
    assert_not_launched(worker_blocked(repo, tmp_path, '--scope', 'working-tree'), tmp_path)
    text = repo / 'new.txt'
    (repo / 'new.bin').unlink()
    text.write_text('a\n')
    launch('review', '--scope', 'working-tree')
    text.write_text('b\n')
    collect(failure='worker-before-fingerprint-mismatch')
    assert query('runs')[1]['status'] == 'failed'


@pytest.mark.parametrize('omitted', ['first', 'last', None])
def test_untracked_body_coverage(worker, omitted, tmp_path):
    repo, launch, collect, query = worker
    (repo / 'a.txt').write_text('base\n')
    body = 'fixture body\n### example\n(skipped: binary file)'
    for name in ['first', 'last']:
        (repo / name).write_text('x' * 25000 if name == omitted else body)
    if omitted:
        assert_not_launched(worker_blocked(repo, tmp_path, '--scope', 'working-tree'), tmp_path)
        return
    launch('review', '--scope', 'working-tree')
    _, prompt = collect()
    assert body in prompt and 'exceeds 24576 byte limit' not in prompt
    for cmd in ['show', 'runs']:
        code, output = query(cmd)
        assert code == 0 and output['status'] == 'completed'


def worker_blocked(repo, tmp_path, *args):
    """Launch through the real patched collector and return (code, output)."""
    rc = RC
    env = dict(HOME=str(tmp_path / 'home'), PATH=os.environ['PATH'], GIT_CONFIG_NOSYSTEM='1',
               CLAUDE_CONFIG_DIR=str(tmp_path / 'home/.claude'), GROK_CC_SESSION_ID='session-one',
               RC_TASK_ID='test-review', RC_ATTEMPT='1', RC_EVIDENCE_DIR=str(tmp_path / 'evidence'),
               CLAUDE_PLUGIN_DATA=str(tmp_path / 'state-root'), GROK_BINARY=str(tmp_path / 'fake-grok'),
               HANDOFF=str(tmp_path / 'authorized-paths'), PROMPT_CAPTURE=str(tmp_path / 'prompt'),
               CLI_CALLS=str(tmp_path / 'cli-calls'), FAKE_CALLS=str(tmp_path / 'calls'), FAKE_PROVIDER='grok')
    proc = subprocess.run(['node', str(rc), 'grok-review', '--path', '.', *args], cwd=repo, env=env,
                          capture_output=True, text=True)
    return proc.returncode, json.loads(proc.stdout)


def assert_not_launched(result, tmp_path):
    code, output = result
    assert code == 3 and output['status'] == 'NEEDS_SNAPSHOT' and output['launched'] is False, output
    assert output['error'] == 'inline-input-incomplete' and 'jobId' not in output
    assert not (tmp_path / 'authorized-paths').exists() and not (tmp_path / 'cli-calls').exists()
    assert not list((tmp_path / 'state-root').glob('state/*/jobs/*.json'))
    assert not list((tmp_path / 'evidence').glob('*.json')) or all(
        'jobId' not in json.loads(f.read_text()) for f in (tmp_path / 'evidence').glob('*.json'))


def _git_diff_bytes(repo):
    return len(subprocess.run(['git', 'diff', '--binary', '--no-ext-diff', '--submodule=diff'], cwd=repo,
                              env=dict(PATH=os.environ['PATH'], GIT_CONFIG_NOSYSTEM='1', HOME=str(repo)),
                              capture_output=True, check=True).stdout)


@pytest.mark.parametrize('case,launches', [
    ('two-files', True), ('three-files', False),
    ('untracked-24576', True), ('untracked-24577', False),
    ('patch-262144', True), ('patch-262145', False),
])
def test_incomplete_inline_input_never_launches(worker, tmp_path, case, launches):
    repo, launch, collect, query = worker
    if case in ('two-files', 'three-files'):
        (repo / 'two').write_text('two\n')
        if case == 'three-files':
            (repo / 'three').write_text('three\n')
    elif case.startswith('untracked-'):
        (repo / 'a.txt').write_text('base\n')
        (repo / 'big.txt').write_text('x' * (int(case.split('-')[1]) - 1) + '\n')
    else:
        target = int(case.split('-')[1])
        (repo / 'a.txt').write_text('x' * 1000 + '\n')
        size = 1000 + target - _git_diff_bytes(repo)
        (repo / 'a.txt').write_text('x' * size + '\n')
        assert _git_diff_bytes(repo) == target
    if launches:
        receipt = launch('review', '--scope', 'working-tree')
        assert receipt['completeInlineInput'] is True and receipt['jobId']
        collect()
        assert query()[1]['status'] == 'completed'
    else:
        assert_not_launched(worker_blocked(repo, tmp_path, '--scope', 'working-tree'), tmp_path)


@pytest.mark.parametrize('quote_path', ['true', 'false'])
@pytest.mark.parametrize('name', ['中文.txt', '带 空格.txt'])
def test_worker_reads_authorized_raw_path(worker, setup, quote_path, name):
    repo, launch, collect, query = worker
    git = setup[3]
    git('config', 'core.quotepath', quote_path)
    (repo / 'a.txt').write_text('base\n')
    (repo / name).write_text('authorized fixture body\n')
    # An ignored file can literally have the printable name emitted by Git.
    display = git('ls-files', '--others', '--exclude-standard').decode().rstrip('\n')
    if display != name:
        (repo / '.git/info/exclude').write_text('"*\n')
        (repo / display).write_text('wrong fixture body')
    launch('review', '--scope', 'working-tree', authorized=name)
    _, prompt = collect()
    assert f'### {name}\n```\nauthorized fixture body\n```' in prompt
    assert 'wrong fixture body' not in prompt
    assert query()[1]['status'] == 'completed'


@pytest.mark.parametrize('quote_path', ['true', 'false'])
def test_worker_rejects_outside_chinese_before_cli(worker, setup, quote_path):
    repo, launch, collect, query = worker
    setup[3]('config', 'core.quotepath', quote_path)
    launch('review', '--scope', 'working-tree', authorized='a.txt')
    (repo / '范围外.txt').write_text('outside fixture body')
    collect(failure='diff-outside-authorized-paths')
    assert query('runs')[1]['status'] == 'failed'


def fixture_head(git, repo):
    """Advance only the disposable fixture ref, without commit hooks or user identity."""
    tree = git('write-tree').decode().strip()
    parent = git('rev-parse', 'HEAD').decode().strip()
    identity = 'Fixture <nobody@invalid> 0 +0000'
    data = repo / '.git/fixture'
    data.write_text(f'tree {tree}\nparent {parent}\nauthor {identity}\ncommitter {identity}\n\nfixture\n')
    head = git('hash-object', '-w', '-t', 'commit', str(data))
    (repo / '.git/refs/heads/main').write_bytes(head)


@pytest.mark.parametrize('scope', ['staged', 'unstaged', 'branch'])
def test_worker_reads_tracked_raw_path(worker, setup, scope):
    repo, launch, collect, query = worker
    git = setup[3]
    (repo / 'a.txt').write_text('base\n')
    name = '[1] 中文.txt'
    file = repo / name
    file.write_text('original fixture\n' if scope == 'unstaged' else 'tracked fixture change\n')
    git('--literal-pathspecs', 'add', '--', name)
    if scope != 'staged':
        fixture_head(git, repo)
    if scope == 'unstaged':
        file.write_text('tracked fixture change\n')
    target = ['--base', 'base'] if scope == 'branch' else ['--scope', 'working-tree']
    launch('review', *target, authorized=name)
    _, prompt = collect()
    assert '+tracked fixture change' in prompt
    assert query()[1]['status'] == 'completed'


def test_whitespace_filename_selects_worktree(worker):
    repo, launch, collect, query = worker
    (repo / 'a.txt').write_text('base\n')
    (repo / ' ').write_text('untracked text\n')
    receipt = launch('review')
    assert receipt['target']['mode'] == 'working-tree'
    _, prompt = collect()
    assert 'untracked text' in prompt
    assert query()[1]['status'] == 'completed'


def test_codex_adv_rejects_lossy_untracked_name(setup):
    run, repo, _, _, _ = setup
    (repo / ' leading').write_text('untracked text\n')
    code, result = run('codex-adv', '--scope', 'working-tree', '--path', '.')
    assert code and result['error'] == 'untracked-name-mismatch'
    assert not (repo.parent / 'calls').exists()


def test_whitespace_body_is_not_empty_file(worker, tmp_path):
    repo, launch, collect, query = worker
    (repo / 'blank.txt').write_text(' \t\n')
    assert_not_launched(worker_blocked(repo, tmp_path, '--scope', 'working-tree'), tmp_path)


@pytest.mark.parametrize('branch', [False, True])
def test_textconv_cannot_hide_a_patch(worker, setup, branch, tmp_path):
    repo, launch, collect, query = worker
    git = setup[3]
    (repo / '.git/info/attributes').write_text('a.txt diff=fixture\n')
    git('config', 'diff.fixture.textconv', 'echo constant #')
    if branch:
        git('add', '--', 'a.txt')
        fixture_head(git, repo)
    target = ['--base', 'base'] if branch else ['--scope', 'working-tree']
    assert_not_launched(worker_blocked(repo, tmp_path, *target), tmp_path)
