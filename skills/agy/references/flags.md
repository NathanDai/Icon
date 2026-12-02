# `agy` (Antigravity CLI) reference

Model list checked with agy 1.5.21 (2026-12-02). The functional results below are historical, from tests on agy 1.5.16 and earlier. The mode and stability details also draw on release notes.

## Top-level flags

`agy --help` (Go-flag format — note the single-dash long flags work too):

| Flag | Meaning |
|------|---------|
| `-p`, `--print`, `--prompt` | Run a single prompt **non-interactively** and print the response. The delegation entry point. |
| `-i`, `--prompt-interactive` | Run an initial prompt, then continue interactively (not for delegation). |
| `--model <display string>` | Model for this session. Verbatim string from `agy models` (see below). |
| `-c`, `--continue` | Continue the **most recent** conversation. |
| `--conversation <id>` | Resume a **specific** conversation by its UUID. Cwd-independent — the reliable resume. |
| `--add-dir <dir>` | Add a directory to the workspace (repeatable). |
| `--dangerously-skip-permissions` | Auto-approve tool-permission requests; required on every call in this configuration by user decision (2026-11-16). It is **not isolation**; see [Safety / permissions](#safety--permissions). |
| `--effort <level>` | This skill chooses the reasoning tier through the full display name in `--model` and omits `--effort`. |
| `--mode <accept-edits\|auto\|plan>` | Without a saved Agent Mode, headless `-p` defaults to Auto where available. See [Safety / permissions](#safety--permissions) for mode details. **`plan` is not read-only.** With `--dangerously-skip-permissions`, it can answer a write request by writing `implementation_plan.md` under `~/.gemini/antigravity-cli/brain/<conversation_id>/` or by writing the requested workspace file itself. |
| `--output-format <text\|json\|stream-json>` | Print-mode output format. Use **`json`** — see [JSON output](#json-output). |
| `--input-format`, `--json-schema` | stream-json input; JSON schema for structured final output. Not used by the skill. |
| `--project`, `--new-project`, `--agent`, `--disable-slash-commands`, `--remote-control` | Project / agent selection and other session options. Not used by the skill. |
| `--sandbox` | Run with terminal restrictions (network / out-of-workspace). **Not** a read-only mode — local writes still happen. |
| `--print-timeout <dur>` | Time limit for `-p`. Default **`0s` = no limit**, so it waits indefinitely for background tasks to finish. Always pass it (`20m` normal, `60m` broad exploration, reviews, writing). On expiry the run exits 3 with `"status":"ERROR"`, `"error":"print timeout after 5s with the turn still in progress; the response is partial"`, `"finished_reason":"print_timeout"`, empty `response`, and `AGY_ERROR` (`"status":"DEADLINE_EXCEEDED"`, `"reason":"print_timeout"`, `"retryable":false`) on stderr. |
| `--log-file <path>` | Override the CLI log path (logs default to `~/.gemini/antigravity-cli/log/`). |
| `--settings <json\|path>` | Settings for this session only, never saved: a JSON object of `settings.json` keys, inline or as a file path. Not used by the skill; must not be used in place of `--dangerously-skip-permissions` (user decision, 2026-11-16). |

## JSON output

`--output-format json` prints **one JSON object on stdout**; diagnostics go to stderr. Examples:

```text
success:  {"conversation_id":"<uuid>","status":"SUCCESS","response":"正常\n","duration_seconds":6.6,"num_turns":1,"usage":{...}}           exit 0
timeout:  {"conversation_id":"<uuid>","status":"ERROR","response":"","error":"print timeout after 5s with the turn still in progress; the response is partial","duration_seconds":0,"num_turns":1,"usage":{...},"finished_reason":"print_timeout"}   exit 3
          stderr: [agy] print timeout after 5s with turn in progress; returning partial output
                  error: print timeout after 5s with the turn still in progress; the response is partial
                  AGY_ERROR: {"short_error":"print timeout after 5s with the turn still in progress; the response is partial","status":"DEADLINE_EXCEEDED","retryable":false,"reason":"print_timeout"}
denied:   {"conversation_id":"<uuid>","status":"SUCCESS","response":"","denied_actions":[{"action":"write_file",...}],...}               exit 0
          stderr: jetski: no output produced — a tool required the "write_file" permission ...
quota:    {"conversation_id":"<uuid>","status":"ERROR","response":"","error":"Your AI credits balance is too low to continue.","finished_reason":"error",...}   exit 3
          stderr: error: Your AI credits balance is too low to continue.
                  AGY_ERROR: {"short_error":"RESOURCE_EXHAUSTED (code 429) ...","status":"RESOURCE_EXHAUSTED","error_code":429,"retryable":true,...}
bad model: {"conversation_id":"","status":"ERROR","response":"","error":"invalid model selection …","duration_seconds":0,"num_turns":0,"usage":{...},"finished_reason":"error"}   exit 1
          stderr: error: invalid model selection ... (+ available list for a bad model)
```

- The `denied` example illustrates a tool permission denial, which can occur outside Auto mode. Every call in this configuration must include `--dangerously-skip-permissions` (user decision, 2026-11-16).
- `conversation_id` is the id to store for resume (replaces reading the cache file).
- A resumed call (`--conversation <uuid>`) returned the same `conversation_id`, advanced `num_turns` from 1 to 2 and recalled the previous turn.
- `finished_reason` appears only when a turn ended early: `print_timeout`, `interrupted` or `error`. It is omitted on a normal finish.
- Success requires exit 0, `status == "SUCCESS"`, and no `denied_actions` or `finished_reason`. For text, also require a non-empty `response`. For images, verify the saved file as described under Gotchas. Since both `--print-timeout` expiry and quota exhaustion return exit 3 with `status == "ERROR"`, distinguish them by `finished_reason` (`print_timeout` vs `error`), `error` text, and `AGY_ERROR.status` (`DEADLINE_EXCEEDED` vs `RESOURCE_EXHAUSTED` / 429).

## Subcommands

- `agy models` — list available models, one `model id<TAB>display name` per row.
- `agy --dangerously-skip-permissions -p "/usage"` — print remaining quota per pool with reset times (UTC when piped). The account has reported weekly and five-hour limits for `Gemini Models` and `Claude and GPT models`. A historical Carbon (High) smoke test drew from the `Gemini Models` pool. The built-in query showed `num_turns: 0` and zero tokens. It does not count against the model-call budget. The permission flag is still required.
- `mcp` — manage MCP servers (add, remove, list, enable, disable).
- `agents` (alias `agent`) — list available agents.
- `mic-serve` — serve this machine's microphone to a CLI on another host (not used).
- `remote-control` — manage the remote-control daemon.
- `plugin <cmd>` (alias `plugins`): `list`, `import [gemini|claude]`, `install <target>` (e.g. `name@marketplace`), `uninstall <name>`, `enable <name>`, `disable <name>`, `validate [path]`, `link <mp> <target>`, `help`. (Importing the `nanobanana` extension is optional — agy generates images natively; see Images below.)
- `install` — configure PATH / shell aliases (`--dir`, `--skip-aliases`, `--skip-path`).
- `agy changelog` — release notes.
- `update` — update the CLI.
- `help [subcommand]` — help (subcommands also take `-h`/`--help`).

## Models

`agy models` snapshot for this Google account on 2026-12-02. Each row is `model id<TAB>display name`; summarized display names below:

```
Gemini 4 Carbon (High) | (Medium) | (Low)  ← High id gemini-4-carbon-high, the default
Gemini 4 Neon (High) | (XHigh) | (Medium) | (Low)
Gemini 4 Hydrogen (Low) | (Medium) | (High) | (XHigh)
Orchestrator (Neon)                       ← id gemini-pro-orchestrator-neon
Orchestrator (Carbon)                     ← id gemini-pro-orchestrator
Orchestrator (Argon)                      ← id gemini-pro-orchestrator-argon
Claude Opus 5.5 (High) | (Medium) | (Low)
Claude Sonnet 5.5 (High) | (Medium) | (Low)
```

- **Carbon smoke test:** `Gemini 4 Carbon (High)` historically returned exit 0, `SUCCESS` and `正常` in about 5.2 s, with no `denied_actions` or `finished_reason`. At 1% display precision, `Gemini Models` fell from 83% to 82% weekly and 30% to 29% over five hours. The Claude/GPT pool was unchanged. Carbon prose, images and resume remain unverified.
- **Default choice:** explicitly pass `--model "Gemini 4 Carbon (High)"` for every AGY role and omit `--effort`. Other visible models, including the Orchestrator entries, sit outside this skill's routing and fallbacks. For quota errors follow the role-based fallback in global CLAUDE.md.
- `--model` takes the **verbatim display string**. Its suffix is the reasoning tier. An unknown name returns exit 1 and an available-model list. Check `agy models` for live availability.

## Conversations & resume (the id mechanism)

- You can't set an id (no `--session-id` like gemini). With `--output-format json` the id is returned as `conversation_id`; in text mode it isn't printed.
- State lives under **`~/.gemini/antigravity-cli/`**:
  - `conversations/<UUID>.db` — one SQLite DB per conversation. Ids are standard UUIDs.
  - **`cache/last_conversations.json`** — maps each **workspace dir → its latest conversation UUID**. Rewritten after every `-p` run for that cwd. Keys are real paths (e.g. `/private/tmp/…`). Not a source of identity for a specific call: any `-p` run from that cwd (in any session) overwrites it. Take the id from the call's JSON `conversation_id`; if it is missing, record UNKNOWN.
  - `history.jsonl` — prompt log (no ids).
- **Resume by id:** `agy --dangerously-skip-permissions --conversation <uuid> --model "Gemini 4 Carbon (High)" -p "<prompt>"`. Use it for Carbon conversations and verify the resumed result. For a conversation on a different model, start a new Carbon session with a bridge. Historical exact-ID tests used other models.
- **`-c` / `--continue`** resumes the latest conversation. From the matching workspace it's instant; from a different/empty dir it resorts to agentically grepping transcripts to find one — slow and side-effecty. Prefer `--conversation <uuid>` for topic routing.

## Safety / permissions

- **No usable read-only mode.** Sessions without a saved Agent Mode, including headless `-p`, default to Auto where available (Default elsewhere). `"agentMode": ""` in `settings.json` restores Default; Tool Permission `strict` takes precedence over Auto and still requires approval for edits. In historical tests with the flag, Auto shell ran `ls`, `wc -l` and file reads successfully and left the workspace unchanged. **Every Claude/Commander-initiated agy call must include `--dangerously-skip-permissions`**, including smoke tests, `/usage`, resumed conversations and image generation (user decision, 2026-11-16); this also applies when executing abbreviated command references in this document. Do not investigate or test behavior without the flag or seek alternatives via restricted allow-lists, `--settings` or deny rules. It is a headless compatibility method, **not isolation**. System-blocklisted commands and explicit deny rules still apply, and headless out-of-workspace reads and writes can proceed without waiting for approval. Do not rely on deny rules to protect secret files such as `.env`. The user's own independent AGY sessions are unaffected.
- **`--mode plan` is not read-only.** With `--dangerously-skip-permissions`, a workspace write request may produce a plan artifact under `~/.gemini/antigravity-cli/brain/<conversation_id>/` or write the requested workspace file itself. Behavior has varied between builds, so never use it as isolation.
- `--sandbox` gates network / full-disk / out-of-workspace operations behind confirmation, but **did not block a local `/tmp` write** — treat it as "restrict escape", not "read-only".
- For read-only intent, constrain via the **prompt** ("analyze and answer only; don't modify files or run shell; do not use run_workflow, swarm or any parallel subagents") and/or scope the workspace (`--add-dir` / cwd). `/swarm` is a quota-heavy preview. `run_workflow` is available to everyone and can fan out to parallel subagents that consume quota.

## Gotchas

- **First call may be slower** (observed cold call ~12 s, warm calls 5–20 s). Headless `-p` shutdown after printing a result completes within 30 s. Stale network connections retry on a fresh connection. When admin settings configure a proxy or custom CA, slow responses no longer time out at 60 s. `--print-timeout` defaults to no limit and waits indefinitely for background tasks. Always set it.
- **Empty piped stdout.** If print mode (`-p`) exits 0 with **empty** piped stdout, retry once. [antigravity-cli#76](https://github.com/google-antigravity/antigravity-cli/issues/76)
- **Shared `~/.gemini/` lineage** — agy reuses gemini-cli's config/auth dir (`oauth_creds.json`, `settings.json`, plugins). Per-model settings live in `~/.gemini/antigravity-cli/settings.json` and interactive use can mutate them under a script.
- **Images**: agy generates images on the Google subscription through the built-in `image-generator` subagent. A historical test on another model produced a PNG at the requested absolute path. Verify that the target file exists, check its format, and open it to inspect the content. JSON `response` may contain only progress text.
- **Auth** = free Google account OAuth ("oauth-personal"); the sanctioned successor to gemini-cli's deprecated individual tier. No API key. `/logout` (interactive) signs out.
- **Quotas** — `agy --dangerously-skip-permissions -p "/usage"` shows weekly and five-hour limits for `Gemini Models` and `Claude and GPT models`. When Carbon is unavailable, read-only work and technical docs return to Codex under global CLAUDE.md, and prose writing waits for quota to reset.

## Docs

- Antigravity — https://antigravity.google
- CLI repo (issues / README; proprietary) — https://github.com/google-antigravity/antigravity-cli
- Gemini-CLI → Antigravity migration — https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/
