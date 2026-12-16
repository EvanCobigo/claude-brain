#!/usr/bin/env python3
"""claude-brain cloud hook.

Claude Code runs this for each hook event. It forwards the event, plus any new
token usage from the session transcripts, to a claude-brain relay, so a cloud
session can be watched from a phone or the claude-brain terminal app.

Usage (from .claude/settings.json):  python3 claude_brain_relay.py <relay-url>

Auth: either add a network secret for the relay's host on the cloud
environment (recommended: the key never enters the session), or set
CLAUDE_BRAIN_KEY in the environment's variables.

By default it only runs in cloud sessions (CLAUDE_CODE_REMOTE=true).
Set CLAUDE_BRAIN_LOCAL=1 to also forward local sessions.
Any failure is silent: watching must never get in Claude's way.
"""

import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import datetime

MAX_STR = 2000


def shrink(v):
    """Cut long strings but keep their line count, so +/- line stats survive."""
    if isinstance(v, str):
        if len(v) <= MAX_STR:
            return v
        rest = v[MAX_STR:]
        return v[:MAX_STR] + "\n" * rest.count("\n")
    if isinstance(v, list):
        return [shrink(x) for x in v[:200]]
    if isinstance(v, dict):
        return {k: shrink(x) for k, x in v.items()}
    return v


def parse_ts(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except Exception:
        return time.time()


def usage_event(line, session, agent):
    if line.get("type") != "assistant":
        return None
    msg = line.get("message") or {}
    u = msg.get("usage")
    if not isinstance(u, dict):
        return None
    cc = u.get("cache_creation")
    if isinstance(cc, dict):
        w5 = cc.get("ephemeral_5m_input_tokens", 0) or 0
        w1 = cc.get("ephemeral_1h_input_tokens", 0) or 0
    else:
        w5, w1 = u.get("cache_creation_input_tokens", 0) or 0, 0
    requested = line.get("requestedModel") or ""
    ev = {
        "hook_event_name": "Usage",
        "session_id": session,
        "think": thinking_tokens(msg),
        # the 1M window's "[1m]" suffix is only on the requested model
        "model": requested if requested.lower().endswith("[1m]") else msg.get("model", ""),
        "message_id": msg.get("id") or line.get("uuid", ""),
        "input": u.get("input_tokens", 0) or 0,
        "output": u.get("output_tokens", 0) or 0,
        "cache_write_5m": w5,
        "cache_write_1h": w1,
        "cache_read": u.get("cache_read_input_tokens", 0) or 0,
    }
    if agent:
        ev["agent_id"] = agent
    return {"ts": parse_ts(line.get("timestamp", "")), "event": ev}


def thinking_tokens(msg):
    """Thinking tokens of one model call: the count Claude Code writes into the usage block, else an
    estimate (thinking text at ~4 characters a token, or the output the visible text doesn't explain)."""
    u = msg.get("usage") or {}
    details = u.get("output_tokens_details")
    if isinstance(details, dict) and isinstance(details.get("thinking_tokens"), int):
        return details["thinking_tokens"]
    blocks = msg.get("content")
    if not isinstance(blocks, list):
        return 0
    seen, think, visible = False, 0, 0
    for b in blocks:
        if not isinstance(b, dict):
            continue
        t = b.get("type")
        if t == "thinking":
            seen = True
            think += len(b.get("thinking") or "")
        elif t == "redacted_thinking":
            seen = True
        elif t == "text":
            visible += len(b.get("text") or "")
        elif t == "tool_use":
            visible += len(json.dumps(b.get("input")))
    if not seen:
        return 0
    return think // 4 if think else max(0, (u.get("output_tokens") or 0) - visible // 4)


MAX_TYPED = 16000


def typed_events(line, session, fresh_only):
    """Each block of text Claude wrote in a main-transcript line: its full words go to the relay, at the
    moment they landed. `fresh_only`: a transcript read for the first time is history, so only the last
    couple of minutes count."""
    if line.get("type") != "assistant" or line.get("isSidechain"):
        return []
    ts = parse_ts(line.get("timestamp", ""))
    if fresh_only and time.time() - ts > 120:
        return []
    out = []
    content = (line.get("message") or {}).get("content")
    for b in content if isinstance(content, list) else []:
        text = b.get("text") if isinstance(b, dict) and b.get("type") == "text" else None
        if isinstance(text, str) and text.strip():
            full = text.strip()[:MAX_TYPED]
            out.append({"ts": ts, "event": {"hook_event_name": "Typed", "session_id": session, "words": len(text.split()),
                                             "chars": len(text), "preview": " ".join(text.split())[:60], "text": full}})
    return out


def line_text(line):
    content = (line.get("message") or {}).get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and isinstance(b.get("text"), str))
    return ""


def limit_event(line, session):
    """A usage-limit message ("5-hour limit reached ∙ resets 4:20 PM"): a synthetic assistant line."""
    if line.get("type") != "assistant" or line.get("isSidechain"):
        return None
    msg = line.get("message") or {}
    text = line_text(line)
    low = text.lower()
    if not (line.get("isApiErrorMessage") or msg.get("model") == "<synthetic>"):
        return None
    if "limit" not in low or not any(w in low for w in ("reached", "hit", "resets")):
        return None
    ts = parse_ts(line.get("timestamp", ""))
    if time.time() - ts > 6 * 3600:
        return None
    # The viewer reads the reset time out of the text, in the viewer's local time.
    return {"ts": ts, "event": {"hook_event_name": "Limit", "session_id": session, "text": " ".join(text.split())[:200]}}


def interrupt_event(line, session):
    """You pressed Esc while Claude was writing: Claude Code logs "[Request interrupted by user]".

    No hook fires for that, so it is only seen when the next hook runs (an interrupt during
    a running tool is caught at once by PostToolUseFailure's is_interrupt instead)."""
    if line.get("type") != "user" or line.get("isSidechain"):
        return None
    if not line_text(line).lstrip().startswith("[Request interrupted by user"):
        return None
    ts = parse_ts(line.get("timestamp", ""))
    if time.time() - ts > 600:
        return None
    return {"ts": ts, "event": {"hook_event_name": "Interrupt", "session_id": session}}


def effort_event(line, session):
    """The level from a /effort command or its reply, e.g. <command-args>high</command-args>."""
    if line.get("type") != "user":
        return None
    text = line_text(line)
    if not text.lstrip().startswith(("<command-name>", "<local-command-stdout>")):
        return None
    low = text.lower()
    at = low.find("effort")
    if at < 0:
        return None
    hits = [(m.start(), m.group()) for m in re.finditer(r"xhigh|medium|high|low|max|auto", low[at : at + 120])]
    if not hits:
        return None
    ev = {"hook_event_name": "Effort", "session_id": session, "effort": min(hits)[1]}
    return {"ts": parse_ts(line.get("timestamp", "")), "event": ev}


def git_event(cwd, session):
    """Branch, uncommitted files and open PR (if `gh` is installed), at most every 20 s."""
    state_path = os.path.join(tempfile.gettempdir(), "claude-brain-git-%s.json" % (session or "x"))
    try:
        with open(state_path) as f:
            last = json.load(f)
    except Exception:
        last = {}
    if time.time() - last.get("t", 0) < 20 or not cwd:
        return None

    def run(*cmd):
        r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=6, env=dict(os.environ, GH_PROMPT_DISABLED="1", GIT_OPTIONAL_LOCKS="0"))
        return r.stdout.strip() if r.returncode == 0 else None

    ev = {"hook_event_name": "Git", "session_id": session}
    try:
        branch = run("git", "rev-parse", "--abbrev-ref", "HEAD")
        if branch is None:
            return None
        ev["branch"] = branch if branch != "HEAD" else "detached " + (run("git", "rev-parse", "--short", "HEAD") or "")
        ev["dirty"] = len((run("git", "status", "--porcelain") or "").splitlines())
        if shutil.which("gh") and time.time() - last.get("pr_t", 0) > 120:
            num = run("gh", "pr", "view", "--json", "number,state", "-q", 'select(.state=="OPEN") | .number')
            last["pr"] = int(num) if num and num.isdigit() else None
            last["pr_t"] = time.time()
        if last.get("pr"):
            ev["pr"] = last["pr"]
    except Exception:
        return None
    last["t"] = time.time()
    try:
        with open(state_path, "w") as f:
            json.dump(last, f)
    except Exception:
        pass
    return {"ts": time.time(), "event": ev}


def new_usage(transcript, session):
    """Usage lines appended to the transcript and its subagent transcripts since last time."""
    out = []
    state_path = os.path.join(tempfile.gettempdir(), "claude-brain-relay-%s.json" % (session or "x"))
    lock = None
    try:
        import fcntl

        lock = open(state_path + ".lock", "w")
        fcntl.flock(lock, fcntl.LOCK_EX)
    except Exception:
        pass
    try:
        try:
            with open(state_path) as f:
                offsets = json.load(f)
        except Exception:
            offsets = {}
        files = [(transcript, None)]
        base = os.path.splitext(transcript)[0]
        for p in sorted(glob.glob(os.path.join(base, "subagents", "*.jsonl"))):
            stem = os.path.splitext(os.path.basename(p))[0]
            files.append((p, stem[6:] if stem.startswith("agent-") else stem))
        for path, forced in files:
            try:
                size = os.path.getsize(path)
            except OSError:
                continue
            first_look = path not in offsets
            off = offsets.get(path, 0)
            if size < off:
                off = 0
            if size == off:
                continue
            with open(path, "rb") as f:
                f.seek(off)
                data = f.read(size - off)
            end = data.rfind(b"\n")
            if end < 0:
                continue
            offsets[path] = off + end + 1
            for raw in data[:end].splitlines():
                try:
                    line = json.loads(raw)
                except Exception:
                    continue
                agent = forced
                if agent is None and line.get("isSidechain"):
                    agent = line.get("agentId")
                ev = usage_event(line, session, agent)
                if ev:
                    out.append(ev)
                if agent is None:
                    out += typed_events(line, session, first_look)
                    for extra in (limit_event(line, session), effort_event(line, session), interrupt_event(line, session)):
                        if extra:
                            out.append(extra)
        with open(state_path, "w") as f:
            json.dump(offsets, f)
    finally:
        if lock:
            lock.close()
    return out


def settle(transcript):
    """At Stop the last line of text may not be in the transcript yet: wait (this hook runs in the
    background) until the file stops growing, for at most about a second and a half."""
    try:
        last = os.path.getsize(transcript)
        for _ in range(6):
            time.sleep(0.25)
            cur = os.path.getsize(transcript)
            if cur == last:
                break
            last = cur
    except OSError:
        pass


def main():
    if os.environ.get("CLAUDE_CODE_REMOTE") != "true" and os.environ.get("CLAUDE_BRAIN_LOCAL") != "1":
        return
    relay = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("CLAUDE_BRAIN_RELAY", "")).rstrip("/")
    if not relay.startswith("https://") and not relay.startswith("http://"):
        return
    event = json.loads(sys.stdin.read() or "{}")
    if not isinstance(event, dict):
        return
    items = [{"ts": time.time(), "event": shrink(event)}]
    transcript = event.get("transcript_path")
    if transcript and event.get("hook_event_name") == "Stop":
        settle(transcript)
    if transcript:
        items += new_usage(transcript, event.get("session_id", ""))
    git = git_event(event.get("cwd") or os.environ.get("CLAUDE_PROJECT_DIR"), event.get("session_id", ""))
    if git:
        items.append(git)
    headers = {"Content-Type": "application/json", "User-Agent": "claude-brain-hook"}
    key = os.environ.get("CLAUDE_BRAIN_KEY")
    if key:
        headers["Authorization"] = "Bearer " + key
    req = urllib.request.Request(relay + "/event", data=json.dumps(items).encode(), headers=headers, method="POST")
    urllib.request.urlopen(req, timeout=8).read()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass
