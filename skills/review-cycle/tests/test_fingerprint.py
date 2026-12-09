"""Fingerprint only, with disposable Git objects, an empty HOME and no plugin entry points."""
import json
import os
from pathlib import Path
import subprocess

import pytest

from test_review import fixed_history


MODULE = (Path(__file__).resolve().parents[1] / 'scripts/fingerprint.mjs').as_uri()
DRIVER = """
import fs from 'node:fs';
import child from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
const [module, target] = process.argv.slice(1);
if (process.env.GUARD_CONTENT) {
  const spawn = child.spawnSync;
  child.spawnSync = (cmd, args, opts) => {
    if (args.includes('--binary')) throw Error('patch-requested-before-rejection');
    return spawn(cmd, args, opts);
  };
  fs.createReadStream = () => { throw Error('content-requested-before-rejection'); };
  syncBuiltinESMExports();
}
const {fingerprint} = await import(module);
try {
  console.log(JSON.stringify(await fingerprint(process.cwd(), JSON.parse(target), ['.'])));
} catch (err) {
  console.log(JSON.stringify({error: err.message}));
}
"""


@pytest.fixture
def workspace(tmp_path):
    repo = tmp_path / 'repo'
    repo.mkdir()
    home = tmp_path / 'home'
    home.mkdir()
    env = dict(HOME=str(home), PATH=os.environ['PATH'], GIT_CONFIG_NOSYSTEM='1')

    def git(*args, data=None):
        return subprocess.run(['git', *args], input=data, env=env, cwd=repo,
                              capture_output=True, check=True).stdout.strip().decode()

    def snapshot(target=None, **extra):
        return json.loads(subprocess.run(
            ['node', '--input-type=module', '-e', DRIVER, MODULE,
             json.dumps(target or {'mode': 'working-tree'})],
            env={**env, **extra}, cwd=repo, capture_output=True, check=True).stdout)

    git('init', '--quiet', '-b', 'main')
    return repo, git, snapshot


def hydrate(repo, git):
    fixed_history(repo)
    git('read-tree', '-m', '-u', 'HEAD')


@pytest.mark.parametrize('filename', ['service-private.pem', 'ssh/id_ed25519', 'credentials.json', '.npmrc', 'private/opaque.bin'])
@pytest.mark.parametrize('staged', [False, True], ids=['untracked', 'tracked'])
def test_sensitive_paths_rejected_before_content(workspace, filename, staged):
    repo, git, snapshot = workspace
    hydrate(repo, git)
    placeholder = repo / filename
    placeholder.parent.mkdir(exist_ok=True)
    placeholder.touch()
    if staged:
        # Register a synthetic empty blob directly. No credential bytes exist or are read.
        empty = git('hash-object', '-w', '--stdin', data=b'')
        git('update-index', '--add', '--cacheinfo', f'100644,{empty},{filename}')
    assert snapshot(GUARD_CONTENT='1', RC_SENSITIVE_PATHS='["private"]') == {
        'error': 'credential-file-in-review-scope'}


def test_changed_tracked_raw_bytes(workspace):
    repo, git, snapshot = workspace
    hydrate(repo, git)
    (repo / '.git/info/attributes').write_text('a.txt text\n')
    tracked = repo / 'a.txt'
    tracked.write_bytes(b'changed\n')
    lf_digest = snapshot()['sha256']
    tracked.write_bytes(b'changed\r\n')
    assert snapshot()['sha256'] != lf_digest


def test_tracked_type_and_index_identity(workspace):
    repo, git, snapshot = workspace
    hydrate(repo, git)
    tracked = repo / 'a.txt'
    tracked.write_text('link-target')
    before = snapshot()['sha256']
    tracked.unlink()
    tracked.symlink_to('link-target')
    link = snapshot()['sha256']
    assert before != link
    oid = git('hash-object', '-w', '--stdin', data=b'index-only\n')
    git('update-index', '--cacheinfo', f'100644,{oid},a.txt')
    assert snapshot()['sha256'] != link


def test_unborn_worktree_uses_empty_tree(workspace):
    repo, git, snapshot = workspace
    (repo / 'a.txt').write_text('new file\n')
    untracked = snapshot()
    empty_tree = git('hash-object', '-t', 'tree', '--stdin', data=b'')
    assert untracked.get('unborn') is True
    assert untracked['head'] is None and untracked['base'] == untracked['mergeBase'] == empty_tree
    git('add', 'a.txt')
    staged = snapshot()
    assert staged['sha256'] != untracked['sha256']
    (repo / 'a.txt').write_text('changed after staging\n')
    assert staged['sha256'] != snapshot()['sha256']
    assert snapshot({'mode': 'branch', 'baseRef': 'main'}) == {'error': 'fingerprint-git-failed'}


def test_sensitive_unstaged_rejected_before_git_clean_filter(workspace):
    repo, git, snapshot = workspace
    hydrate(repo, git)
    (repo / '.git/info/attributes').write_text('a.txt filter=probe\n')
    # The filter records that Git tried to load the file. It never consumes stdin.
    git('config', 'filter.probe.clean', 'touch .git/content-requested')
    (repo / 'a.txt').write_bytes(b'fixture marker\n')
    assert snapshot(RC_SENSITIVE_PATHS='["a.txt"]') == {'error': 'credential-file-in-review-scope'}
    assert not (repo / '.git/content-requested').exists()


def test_git_clean_raw_change_only_bound_if_in_review_target(workspace):
    repo, git, snapshot = workspace
    hydrate(repo, git)
    (repo / '.git/info/attributes').write_text('a.txt text\n')
    clean = snapshot()['sha256']
    (repo / 'a.txt').write_bytes(b'base\r\n')
    assert git('diff', '--name-only') == ''
    assert snapshot()['sha256'] == clean
    (repo / 'a.txt').write_bytes(b'staged\n')
    git('add', '--', 'a.txt')
    staged = snapshot()['sha256']
    (repo / 'a.txt').write_bytes(b'staged\r\n')
    assert git('diff', '--name-only') == ''
    assert snapshot()['sha256'] != staged


def test_clean_protected_file_does_not_block_unrelated_review(workspace):
    repo, git, snapshot = workspace
    hydrate(repo, git)
    (repo / '.git/info/attributes').write_text('a.txt filter=probe\n')
    git('config', 'filter.probe.clean', 'touch .git/content-requested')
    (repo / 'public.txt').write_text('public fixture')
    index = repo / '.git/index'
    stamp = (repo / 'a.txt').stat().st_mtime_ns + 2_000_000_000
    os.utime(index, ns=(stamp, stamp))
    assert len(snapshot(RC_SENSITIVE_PATHS='["a.txt"]')['sha256']) == 64
    assert not (repo / '.git/content-requested').exists()


def test_unmerged_index_ancestor_is_bound(workspace):
    repo, git, snapshot = workspace
    hydrate(repo, git)
    ids = [git('hash-object', '-w', '--stdin', data=data) for data in (b'base', b'ours', b'theirs', b'other base')]
    git('update-index', '--force-remove', 'a.txt')
    stages = ''.join(f'100644 {oid} {stage}\ta.txt\n' for stage, oid in enumerate(ids[:3], 1))
    git('update-index', '--index-info', data=stages.encode())
    first = snapshot()['sha256']
    git('update-index', '--index-info', data=f'100644 {ids[3]} 1\ta.txt\n'.encode())
    assert first != snapshot()['sha256']


@pytest.mark.parametrize('declaration', ['not json', '"path"', '["../outside"]', '[""]'])
def test_malformed_sensitive_declaration_fails_closed(workspace, declaration):
    _, _, snapshot = workspace
    assert 'error' in snapshot(RC_SENSITIVE_PATHS=declaration, GUARD_CONTENT='1')


def test_sensitive_branch_blob_rejected_before_patch(workspace):
    repo, git, snapshot = workspace
    hydrate(repo, git)
    empty = git('hash-object', '-w', '--stdin', data=b'')
    tree = git('mktree', data=f'100644 blob {empty}\tservice-private.pem\n'.encode())
    parent = git('rev-parse', 'HEAD')
    identity = 'Fixture <nobody@invalid> 0 +0000'
    fixture = f'tree {tree}\nparent {parent}\nauthor {identity}\ncommitter {identity}\n\nfixture\n'
    head = git('hash-object', '-w', '-t', 'commit', '--stdin', data=fixture.encode())
    (repo / '.git/refs/heads/main').write_text(head + '\n')
    assert snapshot({'mode': 'branch', 'baseRef': 'base'}, GUARD_CONTENT='1') == {
        'error': 'credential-file-in-review-scope'}


def test_task_sensitive_declaration_bound_to_digest(workspace):
    repo, git, snapshot = workspace
    hydrate(repo, git)
    (repo / 'a.txt').write_text('changed')
    assert snapshot()['sha256'] != snapshot(RC_SENSITIVE_PATHS='["extra"]')['sha256']
