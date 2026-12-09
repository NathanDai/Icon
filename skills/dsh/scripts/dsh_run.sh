#!/bin/bash
# Usage: bash dsh_run.sh WORKDIR PROMPT_FILE NEW_RUN_DIR [SESSION_ID]
set -eu
umask 077
die() { printf '%s\n' "$1" >&2; exit 2; }
[[ $# -ge 3 && $# -le 4 ]] || die "需要工作目录、提示文件、新输出目录及可选 session ID"
work=$(cd -- "$1" && pwd -P)
[[ -f "$2" && -r "$2" && -s "$2" ]] || die "提示文件不可读或为空"
exec 5<"$2"
parent=$(cd -- "$(dirname -- "$3")" && pwd -P)
run="$parent/$(basename -- "$3")"
state="$parent/dsh-state"
model=${DSH_MODEL:-deepseek-flash}
case "$model" in deepseek-flash|deepseek-v4-pro) ;; *) die "模型不在已验证列表内";; esac
effort=${DSH_EFFORT:-}
case "$effort" in ''|off|low|high|max) ;; *) die "推理强度无效";; esac
seconds=${DSH_TIMEOUT_SECONDS:-120}
[[ "$seconds" =~ ^[1-9][0-9]{0,5}$ ]] || die "超时须为正整数秒（最多六位）"
for path in "$work/.env" "$state/.env"; do
  [[ ! -e "$path" && ! -L "$path" ]] || die "请使用不含 .env 的专用目录"
done
[[ "$work" != "$parent" && "$parent/" != "$work/"* ]] || die "请将运行记录与模型工作目录分开"
command -v jq >/dev/null || die "需要 jq"
[[ -x /usr/local/bin/dsh && -x /usr/bin/ruby ]] || die "缺少本机 dsh 或系统 Ruby"
mkdir -- "$run"
mkdir -p -- "$state"
patch="$run/dispatch.yml"
cat > "$patch" <<EOF
- id: session-title-llm
  disabled: true
- id: llm-retry
  disabled: true
- id: agent-default-model
  config:
    provider: deepseek-official
    model: $model
EOF
if [[ -n "$effort" ]]; then printf '    reasoningEffort: "%s"\n' "$effort" >> "$patch"; fi
if [[ ${DSH_ALLOW_WEB:-} != 1 ]]; then
  printf '%s\n' '- id: tool-web' '  disabled: true' >> "$patch"
fi
cat >> "$patch" <<'EOF'
- id: tool-bash
  disabled: true
- id: tool-subagent
  disabled: true
- id: tool-subagent-fork
  disabled: true
- id: tool-subagent-control
  disabled: true
- id: tool-agent-team
  disabled: true
- id: tool-workflow
  disabled: true
- id: tool-jobs
  disabled: true
- id: tool-skill
  disabled: true
- id: skill-filesystem
  disabled: true
- id: agent-instructions
  disabled: true
- id: tool-fs
  config:
    read: true
    readImage: true
    write: false
    edit: false
    applyPatch: false
EOF
args=(/usr/local/bin/dsh headless --patch "$patch" --permission-mode read-only --approval-policy never --json)
if [[ $# == 4 ]]; then
  [[ -n "$4" ]] || die "session ID 为空"
  args+=(--session-id "$4")
fi
# Pass paths and argv separately; suppress interactive startup chatter before opening dsh streams.
launch='
  unset HISTFILE
  cd -- "$1" || exit 2
  export DSH_HOME="$2"
  shift 2
  [[ -n ${DEEPSEEK_API_KEY:-} ]] || exit 78
  export DEEPSEEK_API_KEY
  exec "$@" >&3 2>&4
'
shell_flags=-fc
if [[ -z ${DEEPSEEK_API_KEY:-} ]]; then shell_flags=-ic; fi
# Give the child its own process group so a deadline covers its foreground descendants.
rc=0
/usr/bin/ruby -rtimeout -e '
  timeout = Integer(ARGV.shift)
  pid = Process.spawn(*ARGV, pgroup: true, 3 => 3, 4 => 4)
  begin
    _, status = Timeout.timeout(timeout) { Process.wait2(pid) }
    exit(status.exitstatus || 128 + status.termsig)
  rescue Timeout::Error
    Process.kill("TERM", -pid) rescue nil
    sleep 1
    Process.kill("KILL", -pid) rescue nil
    Process.wait(pid) rescue nil
    exit 124
  end
' "$seconds" /bin/zsh "$shell_flags" "$launch" dsh-run "$work" "$state" "${args[@]}" - \
  <&5 3>"$run/events.jsonl" 4>"$run/stderr.log" >/dev/null 2>/dev/null || rc=$?
printf '%s\n' "$rc" > "$run/exit-code"
if (( rc != 0 )); then
  case "$rc" in
    78) echo "启动 shell 缺少 DEEPSEEK_API_KEY" >&2;;
    124) echo "dsh 达到外层超时" >&2;;
    *) echo "dsh 启动或运行失败，退出码 $rc" >&2;;
  esac
  exit "$rc"
fi
# Keep only the boundary events in memory; never return thinking or tool messages.
jq -nec --arg id "${4:-}" '
  reduce inputs as $e ({first:null,last:null}; .first //= $e | .last=$e)
  | select(.first.type=="session" and (.first.sessionId|type)=="string"
           and (.first.sessionId|length)>0 and .first.sessionId==.last.sessionId
           and ($id=="" or .first.sessionId==$id) and .last.type=="final"
           and .last.reason.kind=="completed" and (.last.text|type)=="string"
           and (.last.text|test("\\S")))
  | .last | {sessionId,text}
' "$run/events.jsonl" > "$run/result.json" || { echo "缺少有效的完成事件或答案" >&2; exit 65; }
jq -r '.sessionId' "$run/result.json" > "$run/session-id"
jq -r '.text' "$run/result.json" > "$run/answer.txt"
cat "$run/answer.txt"
