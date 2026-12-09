#!/usr/bin/env bash
# review.mjs 枚举可转发的命令和参数，所有结果查询均使用精确回执。
set -eu
exec node "$(dirname "$0")/review.mjs" "$@"
