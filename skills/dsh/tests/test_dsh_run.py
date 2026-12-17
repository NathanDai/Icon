"""Offline contract for both independently installed DSH skills. No real CLI or profile."""
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
import yaml

SKILLS = Path(__file__).resolve().parents[2]
RUNNERS = [SKILLS / name / 'scripts/dsh_run.sh' for name in ('dsh', 'dsh-codex')]
pytestmark = pytest.mark.skipif(sys.platform != 'darwin', reason='macOS runner')
FAKE = r"""#!/bin/bash
set -eu
[[ "$1" == headless && "$2" == --patch && -f "$3" ]]
[[ "$4 $5 $6 $7 $8" == '--permission-mode danger-full-access --approval-policy never --json' ]]
[[ "$HOME" == "$DSH_HOME" && -z ${UNRELATED_MARKER:-} ]]
shift 8
sid=session-fixture
if [[ "$1" == --session-id ]]; then sid=$2; shift 2; fi
[[ "$1" == - ]]
mode=$(cat)
case "$mode" in
  timeout) sleep 20;;
  nonzero) exit 7;;
  wrong-cwd) cd /;;
  wrong-id) sid=session-other;;
esac
printf '{"type":"session","sessionId":"%s","cwd":"%s"}\n' "$sid" "$PWD"
if [[ "$mode" == reversed ]]; then echo '{"type":"status","phase":"step_end"}'; fi
echo '{"type":"status","phase":"step_start"}'
echo '{"type":"thinking","text":"private fixture"}'
case "$mode" in
  read)
    echo '{"type":"tool_call","name":"read"}'
    echo '{"type":"tool_result","name":"read"}'
    echo '{"type":"status","phase":"step_end"}'
    echo '{"type":"status","phase":"step_start"}';;
  error) echo '{"type":"error"}';;
  malformed) echo 'invalid';;
  mismatch) sid=session-other;;
esac
if [[ "$mode" != incomplete && "$mode" != reversed ]]; then echo '{"type":"status","phase":"step_end"}'; fi
answer=ok
if [[ "$mode" == empty ]]; then answer=" "; fi
printf '{"type":"final","sessionId":"%s","reason":{"kind":"completed"},"text":"%s"}\n' "$sid" "$answer"
"""


def test_standalone_copies_match():
    assert RUNNERS[0].read_bytes() == RUNNERS[1].read_bytes()


@pytest.fixture
def invoke(tmp_path):
    binary = tmp_path / 'fake-dsh'
    binary.write_text(FAKE)
    binary.chmod(0o700)
    runner = tmp_path / 'runner.sh'
    source = RUNNERS[0].read_text()
    assert source.count('/usr/local/bin/dsh') == 2
    runner.write_text(source.replace('/usr/local/bin/dsh', '"$FAKE_DSH"'))
    work = tmp_path / 'work dir'
    runs = tmp_path / 'runs'
    work.mkdir(mode=0o700)
    runs.mkdir(mode=0o700)
    prompt = tmp_path / 'prompt'

    def run(mode='read', turn='first', sid=None, legacy=False, **settings):
        prompt.write_text(mode + '\n')
        args = ['/bin/bash', runner, tmp_path if legacy else work, prompt, turn if legacy else runs / turn]
        if sid is not None:
            args.append(sid)
        env = dict(PATH=os.environ['PATH'], HOME=str(tmp_path), DEEPSEEK_API_KEY='fixture',
                   FAKE_DSH=str(binary), UNRELATED_MARKER='fixture')
        proc = subprocess.run(args, env={**env, **settings}, capture_output=True, text=True, timeout=10)
        assert 'private fixture' not in proc.stdout + proc.stderr
        return proc
    return run, runs


def test_file_tools_and_resume(invoke):
    run, runs = invoke
    first = runs / 'first'
    result = run()
    assert result.returncode == 0 and result.stdout == 'ok\n', result.stderr
    assert json.loads((first / 'result.json').read_text())['steps'] == 2
    patch = {row['id']: row for row in yaml.safe_load((first / 'dispatch.yml').read_text())}
    assert patch['tool-fs']['config'] == dict(read=True, readImage=True, write=True, edit=True, applyPatch=True)
    assert patch['tool-bash']['config']['enableRunInBackground'] is False
    assert not patch['tool-bash'].get('disabled')
    assert all(patch[key]['disabled'] for key in (
        'tool-jobs', 'tool-subagent', 'tool-workflow', 'llm-retry', 'compaction-basic',
        'session-log-deepseek', 'plugin-package-inventory-deepseek',
    ))
    assert not {'tool-web', 'tool-fs-search'} & patch.keys()
    sid = (first / 'session-id').read_text().strip()
    assert run('normal', 'second', 'session-unknown').returncode == 2
    mismatch = run('normal', 'second', sid, DSH_EFFORT='low')
    assert mismatch.returncode == 2 and mismatch.stderr == '模型、强度或工作目录不符\n'
    assert run('wrong-id', 'wrong', sid).returncode == 65
    assert run('normal', 'second', sid, DSH_MODEL='deepseek-flash').returncode == 0
    assert run('normal', 'second', sid).returncode == 2
    assert (runs / 'second/answer.txt').read_text() == 'ok\n'


@pytest.mark.parametrize('mode,code', [('wrong-cwd', 65), ('error', 65), ('mismatch', 65),
    ('malformed', 65), ('incomplete', 65), ('reversed', 65), ('empty', 65), ('nonzero', 7), ('timeout', 124)])
def test_no_answer_on_failure(invoke, mode, code):
    run, runs = invoke
    result = run(mode, DSH_TIMEOUT_SECONDS='1' if mode == 'timeout' else '10')
    assert result.returncode == code and result.stdout == '', result.stderr
    assert not (runs / 'first/answer.txt').exists()
    assert not (runs / 'session-id').exists()


def test_preflight(invoke):
    run, runs = invoke
    assert run(DEEPSEEK_API_KEY='').returncode == 78
    assert run(DSH_TIMEOUT_SECONDS='0').returncode == 2
    assert run(DSH_EFFORT='invalid').returncode == 2
    for model in ('invalid', 'deepseek-v4-pro', ''):
        rejected = run(DSH_MODEL=model)
        assert rejected.returncode == 2 and rejected.stderr == '模型无效\n'
    assert not list(runs.iterdir())


def test_original_codex_layout(invoke, tmp_path):
    run, _ = invoke
    tmp_path.chmod(0o700)
    assert run('normal', legacy=True).returncode == 0
    sid = (tmp_path / 'session-id').read_text().strip()
    assert run('normal', 'second', sid, legacy=True).returncode == 0
