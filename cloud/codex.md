# Codex on Windows

The sender is opt-in. It forwards prompts, working directories, commands, responses, changed lines and final messages. Use a trusted destination. Keep the two Python files together. Nothing reads transcripts.

## Cloud checkout experiment

The repository includes `.codex/hooks.json` for a Linux Codex session started in this checkout. It is an experiment for Codex Cloud: automatic discovery, trust and execution in the Cloud chat have not yet been verified. It does not install hooks for chats rooted outside the checkout or for other repositories.

Configure `CODEX_BRAIN_RELAY` as the HTTPS base URL (without `/event`) and `CLAUDE_BRAIN_KEY` privately as the relay's `POST_KEY` in the Cloud environment used by the new chat. Both variables must be present: the hook does nothing otherwise. Do not put the key in a project file. Allow the relay hostname in the environment's network settings. The handler requires Python 3 and Git and resolves the sender from the Git checkout root.

Start a new Cloud chat on a revision containing the hook file, with this repository as its working directory. If the interface offers hook trust controls, review and enable the handlers. Submit a distinctive test prompt and look for it in the relay viewer. If it does not appear, the sender's standalone success does not prove that the Cloud chat loaded or ran the hooks.

## Try a field-names-only hook

Run this in PowerShell with Python 3 and Codex CLI installed. It creates a new temporary project and leaves existing hooks alone.

```powershell
$demo = New-Item -ItemType Directory (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
Set-Location $demo
git init -q
New-Item -ItemType Directory .codex
@'
import json, pathlib, sys
with pathlib.Path(__file__).with_name("fields.txt").open("a", encoding="utf-8") as out:
    print(*sorted(json.load(sys.stdin.buffer).keys()), file=out)
'@ | Set-Content -Encoding ascii names.py
'{"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"py -3 names.py","timeout":3}]}]}}' | Set-Content -Encoding ascii .codex/hooks.json
codex
```

Trust this new folder if prompted. Choose **Review hooks** or type `/hooks` and press Enter. Select **UserPromptSubmit**, press Enter, highlight **py -3 names.py**, then press **t** on the handler screen. On the event list, **t** trusts everything. Escape back to the prompt. Type `Reply OK` and press Enter. Exit Codex and run `Get-Content .\fields.txt`. Expect field names including `cwd hook_event_name`, `prompt`, and `session_id`. The probe saves no values. Remove the temporary project's hook before using that folder for real work.

## Connect the office

1. In your checkout, edit a copy of [codex-hooks.example.json](codex-hooks.example.json). Replace every example sender path with your absolute path, using forward slashes. Keep the quotes around it. Merge the entries into `%USERPROFILE%\.codex\hooks.json` for all projects, or `.codex\hooks.json` in a project you choose. If CODEX_HOME is set, use that directory for global hooks. Don't overwrite other handlers or mix TOML and JSON hooks in the same layer.
2. Start the Rust collector on port 7878. The sender defaults to that collector. For local relay testing instead, start `node relay/dev-relay.mjs 8787` from the checkout and set `$env:CODEX_BRAIN_RELAY = "http://127.0.0.1:8787"` in the PowerShell window that launches Codex. For a private hosted relay, supply its HTTPS base URL without /event through CODEX_BRAIN_RELAY and supply CLAUDE_BRAIN_KEY privately through the process environment. Never store credentials in hooks.json.
3. Restart Codex and approve each sender command using the handler screen above. Open the office and submit a sample prompt. Look for ChatGPT on the terminal. Unsent events stay on disk for retry on subsequent hooks in the same session, subject to the queue's age and size limits. Concurrent asynchronous events can arrive out of order. Codex runs SessionEnd synchronously. The sender exits after at most two seconds of processing.

## What reaches the office

Based on [Codex cfbdbdc](https://github.com/openai/codex/tree/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/hooks/schema/generated) and its [hook tests](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/tests/suite/hooks.rs). Local CLI 0.172.0-alpha.2 recognized the example in an isolated configuration. No hook was trusted or run here.

The sender relays lifecycle events, prompts, tool calls, permission requests, subagents, interrupts and pre-compaction. Stop messages become Typed. PostModelRequest usage excludes cached input from fresh input and counts reasoning within output. No usage is inferred for a missing report. Each file in apply_patch has a paired Edit ID. Explicit additions and removals are counted. A deletion without old lines has no recoverable line count. A move uses its destination. Large payloads are subject to relay truncation.

No PreModelRequest, PostCompact, transcript replay, intermediate prose, TaskNews, Effort, Limit, separate cache-write duration, invented permission decisions or inferred failures. Built-in server-side search has no confirmed tool event. MCP tools can report only the calls they receive. No OpenAI rates are assumed. At session start, prompts and stops, a short Git check lets Claude and ChatGPT share an office across checkouts of the same repository. Without Git metadata, the working directory groups sessions.

Run `py -3 cloud/test_codex_brain.py` from the checkout for synthetic checks. Python and Node are required. The collector payload is mocked.
