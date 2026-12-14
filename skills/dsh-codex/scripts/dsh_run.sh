#!/bin/bash
# One topic per private base, one new result directory per authorized turn.
set -eu
umask 077
die() { printf '%s\n' "$1" >&2; exit 2; }
[[ $# == 3 || $# == 4 ]] || die '用法：dsh_run.sh BASE PROMPT_FILE TURN [SESSION_ID]'
base=$(cd -- "$1" && pwd -P)
[[ -O "$base" && $(stat -f %Lp "$base") == 700 ]] || die '需要本用户的私有临时目录（700）'
[[ -f "$2" && ! -L "$2" && -s "$2" ]] || die '需要非空提示文件'
exec 5<"$2"
[[ "$3" =~ ^[a-zA-Z0-9_-]+$ ]] || die '轮次名无效'
run="$base/$3"
work="$base/work"
state="$base/dsh-state"
model=${DSH_MODEL:-deepseek-flash}
case "$model" in deepseek-flash|deepseek-v4-pro) ;; *) die '模型无效';; esac
effort=${DSH_EFFORT:-high}
case "$effort" in off|low|high|max) ;; *) die '推理强度无效';; esac
seconds=${DSH_TIMEOUT_SECONDS:-120}
[[ "$seconds" =~ ^[1-9][0-9]{0,5}$ ]] || die '超时须为正整数秒（最多六位）'
command -v jq >/dev/null || die '需要 jq'
[[ -x /usr/local/bin/dsh && -x /usr/bin/ruby ]] || die '缺少本机 dsh 或系统 Ruby'
[[ -n ${DEEPSEEK_API_KEY:-} ]] || { echo '启动环境缺少 DEEPSEEK_API_KEY' >&2; exit 78; }

args=(/usr/local/bin/dsh headless --patch "$run/dispatch.yml" --permission-mode read-only --approval-policy never --json)
if [[ $# == 4 ]]; then
  [[ -n "$4" && -d "$work" && -d "$state" && ! -L "$work" && ! -L "$state" ]] || die '续聊需要原目录和会话 ID'
  [[ $(cat "$base/route") == "$model $effort" && $(cat "$base/session-id") == "$4" ]] || die '模型、强度或会话 ID 不符'
  args+=(--session-id "$4")
else
  mkdir "$work" "$state"
  printf '%s %s\n' "$model" "$effort" > "$base/route"
fi
for path in "$work/.env" "$state/.env"; do
  [[ ! -e "$path" && ! -L "$path" ]] || die '拒绝加载 .env'
done
mkdir "$run"
{
  printf '%s\n' '- id: agent-default-model' '  config:' '    provider: deepseek-official' \
    "    model: $model" "    reasoningEffort: \"$effort\""
  for id in session-title-llm llm-retry compaction-basic command-compact session-telemetry-otel otel \
    agent-instructions skill-filesystem upstream-skills tool-skill tool-web tool-bash tool-pwsh \
    tool-fs tool-fs-search tool-subagent tool-subagent-fork tool-subagent-control \
    tool-agent-team tool-workflow tool-jobs tool-todo tool-goal; do
    printf '%s\n' "- id: $id" '  disabled: true'
  done
} > "$run/dispatch.yml"

# Keep the key out of argv. Do not inherit the user's profile, endpoint or other keys.
rc=0
/usr/bin/ruby -rtimeout -e '
  seconds, work, state = ARGV.shift(3)
  env = { "HOME" => state, "DSH_HOME" => state, "PATH" => "/usr/bin:/bin:/usr/sbin:/sbin",
          "DEEPSEEK_API_KEY" => ENV.fetch("DEEPSEEK_API_KEY") }
  pid = Process.spawn(env, *ARGV, chdir: work, pgroup: true, unsetenv_others: true)
  begin
    _, status = Timeout.timeout(Integer(seconds)) { Process.wait2(pid) }
    exit(status.exitstatus || 128 + status.termsig)
  rescue Timeout::Error
    Process.kill("TERM", -pid) rescue nil
    sleep 1
    Process.kill("KILL", -pid) rescue nil
    Process.wait(pid) rescue nil
    exit 124
  end
' "$seconds" "$work" "$state" "${args[@]}" - <&5 >"$run/events.jsonl" 2>"$run/stderr.log" || rc=$?
printf '%s\n' "$rc" > "$run/exit-code"
(( rc == 0 )) || { echo "dsh 退出码 $rc" >&2; exit "$rc"; }

jq -nec --arg id "${4:-}" --arg work "$work" '
  reduce inputs as $e ({first:null,last:null,starts:0,ends:0};
    .first //= $e | .last=$e |
    if $e.type=="status" and $e.phase=="step_start" then .starts+=1
    elif $e.type=="status" and $e.phase=="step_end" then .ends+=1
    elif ($e.type=="tool_call" or $e.type=="tool_result" or $e.type=="error") then .failed=true else . end)
  | select(.failed!=true and .starts==1 and .ends==1 and .first.cwd==$work
           and .first.type=="session" and (.first.sessionId|type)=="string"
           and (.first.sessionId|test("^session-[A-Za-z0-9-]+$")) and .first.sessionId==.last.sessionId
           and ($id=="" or .first.sessionId==$id) and .last.type=="final"
           and .last.reason.kind=="completed" and (.last.text|type)=="string"
           and (.last.text|test("\\S")))
  | .last | {sessionId,text}
' "$run/events.jsonl" > "$run/result.json" 2>>"$run/stderr.log" || { echo '事件校验失败' >&2; exit 65; }
jq -r '.sessionId' "$run/result.json" > "$base/session-id"
jq -r '.text' "$run/result.json" > "$run/answer.txt"
cat "$run/answer.txt"
