# AGY 技能验证

修改工具说明前，先在目标机器核对当前入口并实测要改的行为。只保留当前版本的结果，不沿用其他版本的模型列表、错误样例、耗时或额度快照。

## 参数检查

在 `skills/agy/` 执行。脚本只运行本地版本与帮助命令，检查对应入口和参考页中代码块的参数名。退出 0 表示检查通过，1 表示发现问题，2 表示找不到 AGY。

```bash
conda run -n py312 python evals/lint_agy_commands.py --skill . --verbose
conda run -n py312 python evals/lint_agy_commands.py --skill ../agy-codex --verbose
```

参数名通过不证明功能可用。获准使用当前登录态后，以 `agy models` 确认目标模型。内建命令按[额度与诊断](../references/flags.md#额度与诊断)单独运行，检查实际返回的轮次、用量和字段。不要打印账号、认证信息或原始诊断日志。

## 首轮和续聊

以下检查会消耗两轮模型输入。仅在授权涵盖随机码、测试问题、必要运行上下文和相应预算时，从空白工作目录运行。将 `run` 设为工作目录外本次新建的私有记录目录。若指定预算按底层请求计，先确认能落实上限。

```bash
set -eu
umask 077
test -d "${run:?}"
model="Gemini 4 Carbon (High)"
code="A-$(uuidgen | cut -c1-10)"
prompt="这是输出测试。禁止使用任何工具、子代理、技能、文件和网络。请记住并只原样回复这个校验码，不加引号或说明：$code"
agy --dangerously-skip-permissions --disable-slash-commands --model "$model" --output-format json --print-timeout 5m -p "$prompt" > "$run/text1.json" 2> "$run/text1.err"
sid=$(jq -er --arg code "$code" '
  select(.status=="SUCCESS" and .num_turns==1 and .finished_reason==null
         and (.denied_actions // [] | length)==0 and (.response | sub("\\s+$"; ""))==$code)
  | .conversation_id | strings | select(length>0)' "$run/text1.json")
prompt="这是精确续聊测试。禁止使用任何工具、子代理、技能、文件和网络。只凭上轮对话原样回复上轮校验码，不加引号或说明。"
agy --dangerously-skip-permissions --disable-slash-commands --model "$model" --conversation "$sid" --output-format json --print-timeout 5m -p "$prompt" > "$run/text2.json" 2> "$run/text2.err"
jq -e --arg id "$sid" --arg code "$code" '
  .status=="SUCCESS" and .conversation_id==$id and .num_turns==2 and .finished_reason==null
  and (.denied_actions // [] | length)==0 and (.response | sub("\\s+$"; ""))==$code' "$run/text2.json"
```

核对两次进程退出码及 stderr 中有无拒绝。结构化或流式调用按各自场景单独验证。更新对应参考页后再跑参数检查，并用本次脱敏结果复核解析逻辑。授权不足、工具报错或实测缺失时注明范围，不把模拟结果当成真实调用。
