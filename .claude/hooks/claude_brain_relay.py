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
    ev = {
        "hook_event_name": "Usage",
        "session_id": session,
        "model": msg.get("model", ""),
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
                    for extra in (limit_event(line, session), effort_event(line, session), interrupt_event(line, session)):
                        if extra:
                            out.append(extra)
        with open(state_path, "w") as f:
            json.dump(offsets, f)
    finally:
        if lock:
            lock.close()
    return out


def typed_this_turn(transcript):
    """What Claude typed in the turn that just ended, from the transcript's tail.

    Hooks don't carry Claude's own words, so at Stop we read them here and send
    only the size and a short preview."""
    try:
        size = os.path.getsize(transcript)
        with open(transcript, "rb") as f:
            f.seek(max(0, size - 600000))
            lines = f.read().decode("utf-8", "replace").splitlines()
    except Exception:
        return None
    texts = []
    for raw in reversed(lines):
        try:
            line = json.loads(raw)
        except Exception:
            continue
        if line.get("isSidechain"):
            continue
        content = (line.get("message") or {}).get("content")
        if line.get("type") == "assistant" and isinstance(content, list):
            texts += [b.get("text", "") for b in reversed(content) if b.get("type") == "text"]
        elif line.get("type") == "user" and not line.get("isMeta"):
            tool_result = isinstance(content, list) and any(b.get("type") == "tool_result" for b in content)
            if not tool_result:
                break
    text = "\n".join(reversed(texts)).strip()
    if not text:
        return None
    return {"words": len(text.split()), "chars": len(text), "preview": " ".join(text.split())[:60]}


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
        typed = typed_this_turn(transcript)
        if typed:
            typed.update({"hook_event_name": "Typed", "session_id": event.get("session_id", "")})
            items.append({"ts": time.time(), "event": typed})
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
