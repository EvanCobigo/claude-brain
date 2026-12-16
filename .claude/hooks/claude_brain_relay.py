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
